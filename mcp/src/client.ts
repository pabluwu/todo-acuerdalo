// Cliente HTTP mínimo para la API de Acuérdalo. Nunca registra el token.
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';

export interface Config {
  baseUrl: string;
  token: string;
}

let config: Config | null = null;

/** Lee y valida el entorno. Lanza un Error con un mensaje claro si falta algo. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const url = (env.ACUERDALO_URL ?? '').trim();
  const token = (env.ACUERDALO_TOKEN ?? '').trim();
  const problems: string[] = [];
  if (!url) problems.push('Falta ACUERDALO_URL (p. ej. http://localhost:3000/api o https://api-todo.acuerdalo.cl/api)');
  else if (!/^https?:\/\//i.test(url)) problems.push('ACUERDALO_URL debe empezar por http:// o https://');
  if (!token) problems.push('Falta ACUERDALO_TOKEN (token de API que empieza por acu_; ver `npm run api-token` en backend)');
  else if (!token.startsWith('acu_')) problems.push('ACUERDALO_TOKEN no parece un token de API (debe empezar por acu_)');
  if (problems.length) throw new Error(problems.join('\n'));
  config = { baseUrl: url.replace(/\/+$/, ''), token };
  return config;
}

function cfg(): Config {
  if (!config) throw new Error('Cliente no configurado');
  return config;
}

const TIMEOUT_MS = 30_000;

type Query = Record<string, string | number | boolean | undefined | null>;

function buildUrl(path: string, query?: Query): string {
  const url = new URL(cfg().baseUrl + (path.startsWith('/') ? path : `/${path}`));
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  return url.toString();
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return {
    Authorization: `Bearer ${cfg().token}`,
    Accept: 'application/json',
    'User-Agent': 'acuerdalo-mcp/0.1',
    ...extra,
  };
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

async function doFetch(url: string, init: RequestInit, method: string, path: string, timeoutMs: number): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const err = e as Error & { cause?: { code?: string; message?: string } };
    const detail = err.cause?.code ?? err.cause?.message ?? err.message;
    if (err.name === 'TimeoutError') throw new Error(`Tiempo de espera agotado en ${method} ${path} (${Math.round(timeoutMs / 1000)} s)`);
    throw new Error(`No se pudo conectar con la API (${method} ${path}): ${detail}`);
  }
}

/** Convierte una respuesta de error en ApiError con el mensaje del servidor. */
async function failure(res: Response, method: string, path: string): Promise<ApiError> {
  const text = await res.text().catch(() => '');
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* texto plano */
  }
  let msg = res.statusText || 'Error';
  if (data && typeof data === 'object' && 'message' in data) {
    const m = (data as { message: unknown }).message;
    msg = Array.isArray(m) ? m.join('; ') : String(m);
  } else if (typeof data === 'string' && data) {
    msg = data.slice(0, 300);
  }
  return new ApiError(res.status, `Error ${res.status} en ${method} ${path}: ${msg}`);
}

async function send<T>(url: string, init: RequestInit, method: string, path: string, timeoutMs = TIMEOUT_MS): Promise<T> {
  const res = await doFetch(url, init, method, path, timeoutMs);
  const text = await res.text();
  let data: unknown = undefined;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    let msg = res.statusText || 'Error';
    if (data && typeof data === 'object' && 'message' in data) {
      const m = (data as { message: unknown }).message;
      msg = Array.isArray(m) ? m.join('; ') : String(m);
    } else if (typeof data === 'string' && data) {
      msg = data.slice(0, 300);
    }
    throw new ApiError(res.status, `Error ${res.status} en ${method} ${path}: ${msg}`);
  }
  return data as T;
}

export async function api<T = unknown>(
  path: string,
  opts: { method?: 'GET' | 'POST' | 'PATCH' | 'PUT'; query?: Query; body?: unknown } = {},
): Promise<T> {
  const method = opts.method ?? 'GET';
  const hasBody = opts.body !== undefined;
  return send<T>(
    buildUrl(path, opts.query),
    {
      method,
      headers: headers(hasBody ? { 'Content-Type': 'application/json' } : {}),
      body: hasBody ? JSON.stringify(opts.body) : undefined,
    },
    method,
    path,
  );
}

export interface UploadPart {
  field: string;
  /** Ruta ya validada del archivo local. */
  path: string;
  /** Nombre original que verá el servidor. */
  name: string;
  mimeType: string;
  size: number;
}

const quote = (s: string) => s.replace(/[\r\n]/g, ' ').replace(/"/g, '%22');

/**
 * Cuerpo multipart propio: FormData de undici NO hace streaming (carga el archivo entero en memoria),
 * así que los archivos se leen de disco por tramos. Devuelve el tamaño exacto para fijar Content-Length.
 */
function multipartStream(fields: [string, string][], parts: UploadPart[]) {
  const boundary = `----acuerdalo${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  const enc = new TextEncoder();
  const head = (p: UploadPart) =>
    enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${p.field}"; filename="${quote(p.name)}"\r\nContent-Type: ${p.mimeType}\r\n\r\n`);
  const fieldChunks = fields.map(([k, v]) =>
    enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${quote(k)}"\r\n\r\n${v}\r\n`),
  );
  const tail = enc.encode(`--${boundary}--\r\n`);
  const crlf = enc.encode('\r\n');
  const length =
    fieldChunks.reduce((n, c) => n + c.length, 0) +
    parts.reduce((n, p) => n + head(p).length + p.size + crlf.length, 0) +
    tail.length;

  async function* gen(): AsyncGenerator<Uint8Array> {
    for (const c of fieldChunks) yield c;
    for (const p of parts) {
      yield head(p);
      let sent = 0;
      for await (const chunk of createReadStream(p.path)) {
        sent += (chunk as Buffer).length;
        yield chunk as Buffer;
      }
      if (sent !== p.size) throw new Error(`El archivo «${p.name}» cambió mientras se subía`);
      yield crlf;
    }
    yield tail;
  }
  return { body: Readable.toWeb(Readable.from(gen())) as ReadableStream<Uint8Array>, boundary, length };
}

/** POST multipart/form-data. Un campo con array se repite una vez por elemento. Los archivos se envían en streaming. */
export async function apiMultipart<T = unknown>(
  path: string,
  fields: Record<string, string | string[] | undefined>,
  opts: { files?: UploadPart[]; timeoutMs?: number } = {},
): Promise<T> {
  const flat: [string, string][] = [];
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) for (const item of v) flat.push([k, item]);
    else flat.push([k, v]);
  }
  const { body, boundary, length } = multipartStream(flat, opts.files ?? []);
  return send<T>(
    buildUrl(path),
    {
      method: 'POST',
      headers: headers({ 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': String(length) }),
      body,
      // @ts-expect-error duplex es obligatorio para cuerpos en streaming (undici) y falta en los tipos DOM
      duplex: 'half',
    },
    'POST',
    path,
    opts.timeoutMs ?? TIMEOUT_MS,
  );
}

/** GET de un archivo: devuelve la respuesta sin consumir el cuerpo (el llamador lo hace en streaming). */
export async function apiDownload(path: string, timeoutMs: number): Promise<Response> {
  const res = await doFetch(buildUrl(path), { method: 'GET', headers: headers({ Accept: '*/*' }) }, 'GET', path, timeoutMs);
  if (!res.ok) throw await failure(res, 'GET', path);
  if (!res.body) throw new Error(`Respuesta vacía en GET ${path}`);
  return res;
}
