import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ZodRawShape } from 'zod';

export const MAX_LIST_TEXT = 300;

/** Recorta textos largos para los listados. */
export function trunc(s: string | null | undefined, max = MAX_LIST_TEXT): string | null {
  if (s == null) return null;
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

export type Lite = { id: string; name: string } | null;
export const lite = (u: { id: string; name: string } | null | undefined): Lite => (u ? { id: u.id, name: u.name } : null);

export interface ToolDef<S extends ZodRawShape> {
  name: string;
  title: string;
  description: string;
  inputSchema: S;
  /** true = solo lectura; false = escribe (nunca destructivo). */
  readOnly: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (args: any) => Promise<unknown>;
}

export const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});

export type ExtraContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

const EXTRA = Symbol('extraContent');

/** Un handler devuelve esto para añadir bloques de contenido (p. ej. una imagen) tras el JSON principal. */
export function withContent(value: unknown, extra: ExtraContent[]) {
  return { [EXTRA]: true as const, value, extra };
}

/** Registra una herramienta; cualquier error se devuelve como { isError: true } en lugar de romper el servidor. */
export function defineTool<S extends ZodRawShape>(server: McpServer, def: ToolDef<S>): void {
  server.registerTool(
    def.name,
    {
      title: def.title,
      description: def.description,
      inputSchema: def.inputSchema,
      annotations: def.readOnly
        ? { readOnlyHint: true, openWorldHint: false }
        : { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (async (args: unknown) => {
      try {
        const out = await def.handler(args);
        if (out && typeof out === 'object' && EXTRA in out) {
          const r = out as ReturnType<typeof withContent>;
          return { content: [...text(r.value).content, ...r.extra] };
        }
        return text(out);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { isError: true, content: [{ type: 'text' as const, text: msg }] };
      }
    }) as never,
  );
}
