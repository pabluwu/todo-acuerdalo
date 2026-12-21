// Cliente HTTP mínimo para la API de Acuérdalo. Nunca registra el token.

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

async function send<T>(url: string, init: RequestInit, method: string, path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    const err = e as Error & { cause?: { code?: string; message?: string } };
    const detail = err.cause?.code ?? err.cause?.message ?? err.message;
    throw new Error(`No se pudo conectar con la API (${method} ${path}): ${detail}`);
  }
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

/** POST multipart/form-data. Un campo con array se repite una vez por elemento. */
export async function apiMultipart<T = unknown>(
  path: string,
  fields: Record<string, string | string[] | undefined>,
): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) for (const item of v) form.append(k, item);
    else form.append(k, v);
  }
  // sin Content-Type: fetch pone el boundary
  return send<T>(buildUrl(path), { method: 'POST', headers: headers(), body: form }, 'POST', path);
}
