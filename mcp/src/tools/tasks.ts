import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { api, apiMultipart } from '../client.js';
import { prepareUploads, uploadFiles, uploadMaxMb } from '../files.js';
import { defineTool, lite, trunc } from '../util.js';

const STATUSES = ['not_started', 'in_progress', 'completed'] as const;
const PRIORITIES = ['high', 'medium', 'low'] as const;
const STATUS_DOC = 'not_started (sin iniciar), in_progress (en proceso), completed (completada)';
const PRIORITY_DOC = 'high (alta), medium (media), low (baja)';
const uuid = z.string().uuid();

interface RawTask {
  id: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  type: { id: string; name: string } | null;
  dueDate: string | null;
  client: { id: string; name: string } | null;
  position: number;
  createdBy: { id: string; name: string } | null;
  assignees: { id: string; name: string; email: string }[];
  createdAt: string;
  updatedAt: string;
}

interface RawComment {
  id: string;
  body: string;
  createdAt: string;
  author: { id: string; name: string } | null;
  attachments: { id: string; originalName: string; mimeType: string; size: number }[];
}

const isOverdue = (t: RawTask) => !!t.dueDate && t.status !== 'completed' && new Date(t.dueDate).getTime() < Date.now();

function summary(t: RawTask) {
  return {
    id: t.id,
    title: t.title,
    description: trunc(t.description),
    status: t.status,
    priority: t.priority,
    type: t.type?.name ?? null,
    dueDate: t.dueDate,
    overdue: isOverdue(t),
    client: lite(t.client),
    assignees: t.assignees.map((a) => ({ id: a.id, name: a.name })),
  };
}

function detail(t: RawTask) {
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    type: t.type ? { id: t.type.id, name: t.type.name } : null,
    dueDate: t.dueDate,
    overdue: isOverdue(t),
    client: lite(t.client),
    assignees: t.assignees.map((a) => ({ id: a.id, name: a.name, email: a.email })),
    createdBy: lite(t.createdBy),
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

const comment = (c: RawComment) => ({
  id: c.id,
  author: lite(c.author),
  createdAt: c.createdAt,
  body: c.body,
  attachments: c.attachments.map((a) => ({ id: a.id, name: a.originalName, mimeType: a.mimeType, size: a.size })),
});

export function registerTaskTools(server: McpServer) {
  defineTool(server, {
    name: 'listar_tareas',
    title: 'Listar tareas',
    description:
      'Lista tareas del tablero. Filtros del servidor: assigneeId, priority, typeId, clientId y rango de fechas (from/to, ISO 8601; por defecto sobre la fecha de creación, o la de cierre con dateField=closed). ' +
      'Filtros locales: estado y vencidas. Las descripciones se recortan a ~300 caracteres; usa ver_tarea para el detalle. ' +
      `Estados: ${STATUS_DOC}. Prioridades: ${PRIORITY_DOC}.`,
    inputSchema: {
      assigneeId: uuid.optional().describe('ID del usuario asignado (ver listar_usuarios)'),
      priority: z.enum(PRIORITIES).optional().describe(PRIORITY_DOC),
      typeId: uuid.optional().describe('ID del tipo de tarea (ver listar_tipos_tarea)'),
      clientId: uuid.optional().describe('ID del cliente (ver listar_clientes)'),
      dateField: z.enum(['created', 'closed']).optional().describe('Campo al que se aplica from/to: created (por defecto) o closed'),
      from: z.string().optional().describe('Inicio del rango, ISO 8601 con zona (p. ej. 2026-01-05T00:00:00-03:00)'),
      to: z.string().optional().describe('Fin del rango, ISO 8601 con zona'),
      estado: z.enum(STATUSES).optional().describe(`Filtra por estado (se aplica aquí, el servidor no filtra): ${STATUS_DOC}`),
      vencidas: z.boolean().optional().describe('true = solo tareas no completadas con fecha límite pasada'),
      limit: z.number().int().min(1).max(200).default(50).describe('Máximo de tareas a devolver (por defecto 50)'),
    },
    readOnly: true,
    handler: async (a) => {
      const rows = await api<RawTask[]>('/tasks', {
        query: {
          assigneeId: a.assigneeId, priority: a.priority, typeId: a.typeId, clientId: a.clientId,
          dateField: a.dateField, from: a.from, to: a.to,
        },
      });
      let list = rows;
      if (a.estado) list = list.filter((t) => t.status === a.estado);
      if (a.vencidas) list = list.filter(isOverdue);
      const limit = a.limit ?? 50;
      return { total: list.length, returned: Math.min(limit, list.length), tasks: list.slice(0, limit).map(summary) };
    },
  });

  defineTool(server, {
    name: 'ver_tarea',
    title: 'Ver tarea',
    description: 'Detalle completo de una tarea, incluidos sus comentarios (cada adjunto con id, nombre, tipo y tamaño; para bajarlo usa descargar_archivo con origen=tarea y fileId = id del adjunto).',
    inputSchema: { id: uuid.describe('ID de la tarea') },
    readOnly: true,
    handler: async (a) => {
      const [task, comments] = await Promise.all([
        api<RawTask>(`/tasks/${a.id}`),
        api<RawComment[]>(`/tasks/${a.id}/comments`),
      ]);
      return { ...detail(task), comments: comments.map(comment) };
    },
  });

  defineTool(server, {
    name: 'crear_tarea',
    title: 'Crear tarea',
    description:
      'Crea una tarea. Asigna a las personas y les envía correo; queda registrada en la auditoría. Confirma con el usuario antes. ' +
      'typeId es obligatorio: obtén los IDs con listar_tipos_tarea. Asignados con listar_usuarios, cliente con listar_clientes.',
    inputSchema: {
      title: z.string().min(1).max(300).describe('Título de la tarea'),
      typeId: uuid.describe('ID del tipo de tarea (obligatorio; ver listar_tipos_tarea)'),
      description: z.string().optional().describe('Descripción'),
      status: z.enum(STATUSES).optional().describe(`Estado inicial: ${STATUS_DOC}`),
      priority: z.enum(PRIORITIES).optional().describe(`Prioridad: ${PRIORITY_DOC}`),
      dueDate: z.string().nullable().optional().describe('Fecha límite ISO 8601 con zona America/Santiago (p. ej. 2026-03-20T18:00:00-03:00)'),
      assigneeIds: z.array(uuid).optional().describe('IDs de los usuarios asignados'),
      clientId: uuid.optional().describe('ID del cliente al que pertenece'),
    },
    readOnly: false,
    handler: async (a) => detail(await api<RawTask>('/tasks', { method: 'POST', body: a })),
  });

  defineTool(server, {
    name: 'editar_tarea',
    title: 'Editar tarea',
    description:
      'Modifica campos de una tarea (solo se envían los indicados). Notifica por correo a asignados y administradores. ' +
      'assigneeIds REEMPLAZA la lista completa de asignados. dueDate y clientId aceptan null para quitarlos. Para cambiar solo el estado usa mover_tarea.',
    inputSchema: {
      id: uuid.describe('ID de la tarea'),
      title: z.string().min(1).max(300).optional(),
      description: z.string().optional(),
      status: z.enum(STATUSES).optional().describe(STATUS_DOC),
      priority: z.enum(PRIORITIES).optional().describe(PRIORITY_DOC),
      typeId: uuid.optional().describe('ID del tipo (ver listar_tipos_tarea)'),
      dueDate: z.string().nullable().optional().describe('Fecha límite ISO 8601 con zona, o null para quitarla'),
      assigneeIds: z.array(uuid).optional().describe('Lista completa de asignados (reemplaza la anterior)'),
      clientId: uuid.nullable().optional().describe('ID del cliente, o null para desvincular'),
    },
    readOnly: false,
    handler: async ({ id, ...body }) => detail(await api<RawTask>(`/tasks/${id}`, { method: 'PATCH', body })),
  });

  defineTool(server, {
    name: 'mover_tarea',
    title: 'Mover tarea',
    description:
      `Cambia el estado de una tarea (columna del tablero) y su posición dentro de la columna. Estados: ${STATUS_DOC}. ` +
      'position es el índice dentro de la columna (0 = arriba); beforeId coloca la tarea justo antes de otra.',
    inputSchema: {
      id: uuid.describe('ID de la tarea'),
      status: z.enum(STATUSES).describe(STATUS_DOC),
      position: z.number().int().min(0).default(0).describe('Posición en la columna (0 = al inicio)'),
      beforeId: uuid.optional().describe('ID de la tarea delante de la cual colocarla'),
    },
    readOnly: false,
    handler: async ({ id, status, position, beforeId }) =>
      detail(await api<RawTask>(`/tasks/${id}/move`, { method: 'PATCH', body: { status, position: position ?? 0, beforeId } })),
  });

  defineTool(server, {
    name: 'listar_comentarios',
    title: 'Listar comentarios de una tarea',
    description: 'Lista los comentarios de una tarea, del más antiguo al más reciente.',
    inputSchema: { taskId: uuid.describe('ID de la tarea') },
    readOnly: true,
    handler: async (a) => (await api<RawComment[]>(`/tasks/${a.taskId}/comments`)).map(comment),
  });

  defineTool(server, {
    name: 'comentar_tarea',
    title: 'Comentar tarea',
    description:
      'Agrega un comentario a una tarea, con archivos adjuntos opcionales. Notifica por correo a asignados y administradores, y a los usuarios mencionados. ' +
      'mentionIds: IDs de usuarios a etiquetar (ver listar_usuarios). ' +
      'archivos: hasta 10 rutas locales absolutas (o con ~); deben estar dentro de la carpeta permitida (ACUERDALO_FILES_ROOT, por defecto el home), sin rutas ocultas ni claves/.env. ' +
      'Máximo ' + uploadMaxMb() + ' MB por archivo. body puede ir vacío si se adjunta al menos un archivo. Confirma con el usuario antes de subir archivos.',
    inputSchema: {
      taskId: uuid.describe('ID de la tarea'),
      body: z.string().default('').describe('Texto del comentario (puede ser vacío si hay archivos)'),
      mentionIds: z.array(uuid).optional().describe('IDs de los usuarios a mencionar'),
      archivos: z.array(z.string().min(1)).max(10).optional().describe('Rutas locales de archivos a adjuntar (máx. 10)'),
    },
    readOnly: false,
    handler: async ({ taskId, body, mentionIds, archivos }) => {
      const text = (body ?? '').trim();
      if (!text && !archivos?.length) throw new Error('El comentario no puede estar vacío: indica body o archivos');
      const files = archivos?.length ? await prepareUploads(archivos, uploadMaxMb()) : [];
      return comment(await uploadFiles<RawComment>(`/tasks/${taskId}/comments`, files, { body: text, mentionIds }));
    },
  });
}
