// Subida y descarga de archivos locales. Todo acceso al disco pasa por aquí, con restricciones de seguridad:
// raíz permitida, sin rutas ocultas ni archivos sensibles, tamaños acotados y escritura sin sobrescribir.
import { createWriteStream, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { apiDownload, apiMultipart } from './client.js';
import { withContent, type ExtraContent } from './util.js';

const MB = 1024 * 1024;

function envMb(name: string, def: number): number {
  const n = Number((process.env[name] ?? '').trim());
  return Number.isFinite(n) && n > 0 ? n : def;
}

/** Límite por archivo (MB) en comentarios, clientes y notas. Debe coincidir con UPLOAD_MAX_MB del backend. */
export const uploadMaxMb = () => envMb('ACUERDALO_UPLOAD_MAX_MB', 10);
/** Límite por archivo (MB) en versiones de publicaciones (PUBLICATION_UPLOAD_MAX_MB del backend). */
export const publicationMaxMb = () => envMb('ACUERDALO_PUBLICATION_UPLOAD_MAX_MB', 500);

const UPLOAD_TIMEOUT_MS = 5 * 60_000;
const PUBLICATION_TIMEOUT_MS = 30 * 60_000;
const INLINE_IMAGE_MAX = 3 * MB;
const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

// ------------------------------------------------------------------ rutas

const expandHome = (p: string) => (p === '~' ? os.homedir() : p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);

async function allowedRoot(): Promise<string> {
  const raw = (process.env.ACUERDALO_FILES_ROOT ?? '').trim();
  const root = path.resolve(expandHome(raw || os.homedir()));
  try {
    return await fs.realpath(root);
  } catch {
    throw new Error(`La raíz permitida (ACUERDALO_FILES_ROOT) no existe: ${root}`);
  }
}

const SENSITIVE = [
  /^\.env/i, /\.pem$/i, /\.key$/i, /^id_rsa/i, /^id_ed25519/i, /\.p12$/i, /\.pfx$/i, /^credentials/i, /\.kdbx$/i,
];
export const isSensitiveName = (name: string) => SENSITIVE.some((re) => re.test(name));

/** Comprueba que `target` (ya resuelto con realpath) esté dentro de `root` y sin segmentos ocultos. Devuelve el relativo. */
function checkInside(target: string, root: string, original: string): string {
  const rel = path.relative(root, target);
  if (rel === '' ) return rel;
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Ruta fuera de la carpeta permitida (${root}): ${original}. Ajusta ACUERDALO_FILES_ROOT si es intencional.`);
  }
  const hidden = rel.split(path.sep).find((seg) => seg.startsWith('.'));
  if (hidden) throw new Error(`No se permiten rutas ocultas (segmento «${hidden}»): ${original}`);
  return rel;
}

export interface LocalFile {
  path: string;
  name: string;
  size: number;
  mimeType: string;
}

/** Valida una ruta local de subida y devuelve su ruta real. Lanza errores en español. */
export async function resolveUploadPath(p: string): Promise<string> {
  if (typeof p !== 'string' || !p.trim()) throw new Error('Ruta de archivo vacía');
  const resolved = path.resolve(expandHome(p.trim()));
  const root = await allowedRoot();
  let real: string;
  try {
    real = await fs.realpath(resolved);
  } catch {
    throw new Error(`No existe el archivo: ${p}`);
  }
  // se revisa la ruta tal como se escribió (por si es un enlace a algo permitido) y la real
  const resolvedReal = path.resolve(resolved);
  if (resolvedReal.startsWith(root + path.sep) || resolvedReal === root) checkInside(resolvedReal, root, p);
  checkInside(real, root, p);
  const st = await fs.stat(real);
  if (!st.isFile()) throw new Error(`No es un archivo regular: ${p}`);
  const name = path.basename(real);
  const visible = path.basename(resolved);
  if (isSensitiveName(name) || isSensitiveName(visible)) {
    throw new Error(`Archivo sensible no permitido (${visible}): claves, credenciales y .env no se suben`);
  }
  return real;
}

// ------------------------------------------------------------------ mime

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  svg: 'image/svg+xml', bmp: 'image/bmp', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', m4v: 'video/x-m4v',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac',
  pdf: 'application/pdf',
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html', json: 'application/json', xml: 'application/xml',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet',
  rtf: 'application/rtf', zip: 'application/zip', gz: 'application/gzip', tar: 'application/x-tar', '7z': 'application/x-7z-compressed',
};

export function mimeFromName(name: string): string {
  const ext = path.extname(name).slice(1).toLowerCase();
  return MIME[ext] ?? 'application/octet-stream';
}

// ------------------------------------------------------------------ subida

/** Valida rutas, cantidad y tamaños. `maxMb` es el límite por archivo. */
export async function prepareUploads(paths: string[], maxMb: number): Promise<LocalFile[]> {
  const out: LocalFile[] = [];
  for (const p of paths) {
    const real = await resolveUploadPath(p);
    const st = await fs.stat(real);
    const name = path.basename(real);
    if (st.size === 0) throw new Error(`El archivo está vacío: ${name}`);
    if (st.size > maxMb * MB) {
      throw new Error(`«${name}» pesa ${(st.size / MB).toFixed(1)} MB y el máximo es ${maxMb} MB por archivo (ACUERDALO_UPLOAD_MAX_MB / ACUERDALO_PUBLICATION_UPLOAD_MAX_MB; debe coincidir con el servidor)`);
    }
    out.push({ path: real, name, size: st.size, mimeType: mimeFromName(name) });
  }
  return out;
}

/** Sube archivos como multipart (campo `files`) leyéndolos de disco en streaming (sin cargarlos en memoria). */
export async function uploadFiles<T>(
  apiPath: string,
  files: LocalFile[],
  fields: Record<string, string | string[] | undefined> = {},
  kind: 'normal' | 'publication' = 'normal',
): Promise<T> {
  const parts = files.map((f) => ({ field: 'files', path: f.path, name: f.name, mimeType: f.mimeType, size: f.size }));
  return apiMultipart<T>(apiPath, fields, {
    files: parts,
    timeoutMs: kind === 'publication' ? PUBLICATION_TIMEOUT_MS : UPLOAD_TIMEOUT_MS,
  });
}

// ------------------------------------------------------------------ descarga

export function defaultDownloadDir(): string {
  const env = (process.env.ACUERDALO_DOWNLOAD_DIR ?? '').trim();
  return path.resolve(expandHome(env || path.join(os.homedir(), 'Downloads', 'acuerdalo')));
}

/** Directorio de destino: el indicado debe pasar las mismas comprobaciones de raíz/ocultos; se crea si no existe. */
async function resolveDestDir(destino?: string): Promise<string> {
  if (!destino?.trim()) {
    const dir = defaultDownloadDir();
    await fs.mkdir(dir, { recursive: true });
    return fs.realpath(dir);
  }
  const root = await allowedRoot();
  const resolved = path.resolve(expandHome(destino.trim()));
  // realpath del ancestro existente más cercano + el resto, antes de crear nada
  let existing = resolved;
  const rest: string[] = [];
  for (;;) {
    try {
      existing = await fs.realpath(existing);
      break;
    } catch {
      const parent = path.dirname(existing);
      if (parent === existing) throw new Error(`Destino no válido: ${destino}`);
      rest.unshift(path.basename(existing));
      existing = parent;
    }
  }
  const target = path.join(existing, ...rest);
  checkInside(target, root, destino);
  await fs.mkdir(target, { recursive: true });
  const real = await fs.realpath(target);
  checkInside(real, root, destino);
  if (!(await fs.stat(real)).isDirectory()) throw new Error(`El destino no es una carpeta: ${destino}`);
  return real;
}

export function sanitizeFilename(raw: string): string {
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]/g, '_')
    .replace(/^[.\s]+/, '')
    .trim()
    .slice(0, 200);
  return cleaned && cleaned !== '..' ? cleaned : 'archivo';
}

export function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*([^;]+)/i.exec(header);
  if (star) {
    const v = star[1].trim().replace(/^"|"$/g, '');
    const m = /^([\w-]+)'[^']*'(.*)$/.exec(v);
    try {
      return decodeURIComponent(m ? m[2] : v);
    } catch {
      /* cae al filename simple */
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(header);
  return plain ? (plain[2] ?? plain[1]).trim() : null;
}

/** Abre un archivo nuevo sin sobrescribir: «nombre.ext», «nombre (1).ext», «nombre (2).ext»… */
async function openUnique(dir: string, name: string): Promise<{ file: string; stream: ReturnType<typeof createWriteStream> }> {
  const ext = path.extname(name);
  const base = ext ? name.slice(0, -ext.length) : name;
  for (let i = 0; i < 1000; i++) {
    const file = path.join(dir, i === 0 ? name : `${base} (${i})${ext}`);
    try {
      const stream = createWriteStream(file, { flags: 'wx', mode: 0o600 });
      await new Promise<void>((resolve, reject) => {
        stream.once('open', () => resolve());
        stream.once('error', reject);
      });
      return { file, stream };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  throw new Error(`No se pudo elegir un nombre libre para ${name} en ${dir}`);
}

export async function downloadToDisk(apiPath: string, opts: { destino?: string; timeoutMs?: number }) {
  const dir = await resolveDestDir(opts.destino);
  const res = await apiDownload(apiPath, opts.timeoutMs ?? PUBLICATION_TIMEOUT_MS);
  const name = sanitizeFilename(filenameFromDisposition(res.headers.get('content-disposition')) ?? 'archivo');
  const mimeFromHeader = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const { file, stream } = await openUnique(dir, name);
  try {
    await pipeline(Readable.fromWeb(res.body as never), stream);
  } catch (e) {
    await fs.unlink(file).catch(() => undefined);
    throw new Error(`Falló la descarga de ${name}: ${(e as Error).message}`);
  }
  const size = (await fs.stat(file)).size;
  // el servidor responde octet-stream en lo que no muestra en línea: se deduce por extensión
  const mimeType = !mimeFromHeader || mimeFromHeader === 'application/octet-stream' ? mimeFromName(file) : mimeFromHeader;
  return { path: file, name: path.basename(file), size, mimeType };
}

/** Descarga y, si es una imagen pequeña, añade un bloque de imagen para que el modelo la vea. */
export async function downloadResult(apiPath: string, opts: { destino?: string; timeoutMs?: number }) {
  const info = await downloadToDisk(apiPath, opts);
  if (INLINE_IMAGE_TYPES.has(info.mimeType) && info.size <= INLINE_IMAGE_MAX) {
    const data = (await fs.readFile(info.path)).toString('base64');
    const extra: ExtraContent[] = [{ type: 'image', data, mimeType: info.mimeType }];
    return withContent(info, extra);
  }
  return info;
}
