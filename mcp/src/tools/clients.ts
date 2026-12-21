import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { api } from '../client.js';
import { defineTool, lite, trunc } from '../util.js';

const uuid = z.string().uuid();

interface Lite { id: string; name: string }
interface ClientRow {
  id: string; name: string; rut: string | null; matter: string | null; defendantName: string | null;
  updatedBy: Lite | null; noteCount: number; fileCount: number; updatedAt: string;
}
interface ClientFull {
  id: string; name: string; rut: string | null; claveUnica: string | null; address: string | null; email: string | null;
  phone: string | null; occupation: string | null; maritalStatus: string | null; matter: string | null;
  defendantName: string | null; defendantRut: string | null; defendantAddress: string | null; defendantIncome: string | null;
  caseHistory: string; createdBy: Lite | null; updatedBy: Lite | null; createdAt: string; updatedAt: string;
}
interface ClientNote {
  id: string; clientId: string; title: string; body?: string; excerpt?: string;
  author: Lite | null; updatedBy: Lite | null; createdAt: string; updatedAt: string;
}
interface NoteSummary {
  id: string; title: string; excerpt: string; visibility: string; folderId: string | null; fileCount: number;
  owner: Lite | null; updatedBy: Lite | null; myAccess: string; shared: boolean; updatedAt: string;
}
interface NoteFull {
  id: string; title: string; body: string; visibility: string; folderId: string | null; owner: Lite | null;
  updatedBy: Lite | null; myAccess: string; files: { originalName: string; mimeType: string; size: number }[];
  createdAt: string; updatedAt: string;
}
interface NoteList {
  folder: { id: string; name: string } | null;
  breadcrumb: Lite[];
  folders: { id: string; name: string; parentId: string | null; itemCount: number }[];
  notes: NoteSummary[];
  sharedWithMe: NoteSummary[];
}

const clientNote = (n: ClientNote) => ({
  id: n.id, clientId: n.clientId, title: n.title,
  ...(n.body !== undefined ? { body: n.body } : { excerpt: trunc(n.excerpt) }),
  author: lite(n.author), updatedBy: lite(n.updatedBy), createdAt: n.createdAt, updatedAt: n.updatedAt,
});

const noteSummary = (n: NoteSummary) => ({
  id: n.id, title: n.title, excerpt: trunc(n.excerpt), visibility: n.visibility, folderId: n.folderId,
  fileCount: n.fileCount, owner: lite(n.owner), myAccess: n.myAccess, shared: n.shared, updatedAt: n.updatedAt,
});

const noteFull = (n: NoteFull) => ({
  id: n.id, title: n.title, body: n.body, visibility: n.visibility, folderId: n.folderId, owner: lite(n.owner),
  updatedBy: lite(n.updatedBy), myAccess: n.myAccess,
  files: n.files.map((f) => ({ name: f.originalName, mimeType: f.mimeType, size: f.size })),
  createdAt: n.createdAt, updatedAt: n.updatedAt,
});

export function registerClientTools(server: McpServer) {
  defineTool(server, {
    name: 'listar_clientes',
    title: 'Listar clientes',
    description: 'Lista clientes (más recientemente actualizados primero). q busca por nombre, RUT, materia o nombre del demandado. Devuelve conteos de notas y archivos.',
    inputSchema: { q: z.string().max(100).optional().describe('Texto a buscar (nombre, RUT, materia, demandado)') },
    readOnly: true,
    handler: async (a) => {
      const rows = await api<ClientRow[]>('/clients', { query: { q: a.q } });
      return {
        total: rows.length,
        clients: rows.map((c) => ({
          id: c.id, name: c.name, rut: c.rut, matter: trunc(c.matter, 100), defendantName: c.defendantName,
          noteCount: c.noteCount, fileCount: c.fileCount, updatedAt: c.updatedAt,
        })),
      };
    },
  });

  defineTool(server, {
    name: 'ver_cliente',
    title: 'Ver cliente',
    description: 'Ficha completa de un cliente (datos de contacto, materia, demandado e historia del caso). Contiene datos personales y sensibles: úsalo solo si hace falta.',
    inputSchema: { id: uuid.describe('ID del cliente') },
    readOnly: true,
    handler: async (a) => {
      const c = await api<ClientFull>(`/clients/${a.id}`);
      return {
        id: c.id, name: c.name, rut: c.rut, email: c.email, phone: c.phone, address: c.address, occupation: c.occupation,
        maritalStatus: c.maritalStatus, matter: c.matter, defendantName: c.defendantName, defendantRut: c.defendantRut,
        defendantAddress: c.defendantAddress, defendantIncome: c.defendantIncome, caseHistory: c.caseHistory,
        createdBy: lite(c.createdBy), updatedBy: lite(c.updatedBy), createdAt: c.createdAt, updatedAt: c.updatedAt,
      };
    },
  });

  defineTool(server, {
    name: 'notas_cliente',
    title: 'Notas de un cliente',
    description: 'Lista las notas de un cliente (título y extracto de ~300 caracteres). Usa ver_nota_cliente para el texto completo.',
    inputSchema: { clientId: uuid.describe('ID del cliente') },
    readOnly: true,
    handler: async (a) => (await api<ClientNote[]>(`/clients/${a.clientId}/notes`)).map(clientNote),
  });

  defineTool(server, {
    name: 'ver_nota_cliente',
    title: 'Ver nota de cliente',
    description: 'Texto completo de una nota de cliente.',
    inputSchema: { clientId: uuid, noteId: uuid },
    readOnly: true,
    handler: async (a) => clientNote(await api<ClientNote>(`/clients/${a.clientId}/notes/${a.noteId}`)),
  });

  defineTool(server, {
    name: 'crear_nota_cliente',
    title: 'Crear nota de cliente',
    description: 'Crea una nota en la ficha de un cliente (queda registrada en la auditoría con Claude como autor). Confirma con el usuario antes.',
    inputSchema: {
      clientId: uuid,
      title: z.string().min(1).max(300),
      body: z.string().max(200000).optional().describe('Contenido de la nota'),
    },
    readOnly: false,
    handler: async ({ clientId, ...body }) => clientNote(await api<ClientNote>(`/clients/${clientId}/notes`, { method: 'POST', body })),
  });

  defineTool(server, {
    name: 'listar_notas',
    title: 'Listar notas',
    description:
      'Lista notas generales. scope: common (compartidas del equipo, por defecto) o private (las del usuario actual y las que le compartieron). ' +
      'Sin q devuelve el contenido de una carpeta (folder = ID de carpeta; raíz si se omite) con sus subcarpetas; con q busca en título y texto en todo el ámbito.',
    inputSchema: {
      scope: z.enum(['common', 'private']).optional().describe('common (por defecto) o private'),
      folder: uuid.optional().describe('ID de carpeta; omitido = raíz'),
      q: z.string().max(100).optional().describe('Texto a buscar (ignora folder)'),
    },
    readOnly: true,
    handler: async (a) => {
      const r = await api<NoteList>('/notes', { query: { scope: a.scope, folder: a.folder, q: a.q } });
      return {
        folder: r.folder ? { id: r.folder.id, name: r.folder.name } : null,
        breadcrumb: r.breadcrumb,
        folders: r.folders.map((f) => ({ id: f.id, name: f.name, itemCount: f.itemCount })),
        notes: r.notes.map(noteSummary),
        sharedWithMe: r.sharedWithMe.map(noteSummary),
      };
    },
  });

  defineTool(server, {
    name: 'ver_nota',
    title: 'Ver nota',
    description: 'Texto completo de una nota general.',
    inputSchema: { id: uuid.describe('ID de la nota') },
    readOnly: true,
    handler: async (a) => noteFull(await api<NoteFull>(`/notes/${a.id}`)),
  });

  defineTool(server, {
    name: 'crear_nota',
    title: 'Crear nota',
    description:
      'Crea una nota general. visibility: common (visible para todo el equipo) o private (solo el usuario bot; nadie más la verá salvo que se comparta desde la app). ' +
      'Confirma con el usuario antes, sobre todo si es common.',
    inputSchema: {
      title: z.string().min(1).max(300),
      visibility: z.enum(['common', 'private']),
      body: z.string().max(200000).optional(),
      folderId: uuid.nullable().optional().describe('ID de carpeta (de listar_notas) del mismo ámbito; null/omitido = raíz'),
    },
    readOnly: false,
    handler: async (a) => noteFull(await api<NoteFull>('/notes', { method: 'POST', body: a })),
  });

  defineTool(server, {
    name: 'editar_nota',
    title: 'Editar nota',
    description:
      'Modifica título, texto, visibilidad o carpeta de una nota (solo los campos indicados). body REEMPLAZA todo el texto: lee la nota con ver_nota antes y devuelve el texto completo. ' +
      'Requiere permiso de edición (myAccess owner o edit).',
    inputSchema: {
      id: uuid.describe('ID de la nota'),
      title: z.string().min(1).max(300).optional(),
      body: z.string().max(200000).optional().describe('Texto completo nuevo (reemplaza el anterior)'),
      visibility: z.enum(['common', 'private']).optional(),
      folderId: uuid.nullable().optional().describe('ID de carpeta, o null para la raíz'),
    },
    readOnly: false,
    handler: async ({ id, ...body }) => noteFull(await api<NoteFull>(`/notes/${id}`, { method: 'PATCH', body })),
  });
}
