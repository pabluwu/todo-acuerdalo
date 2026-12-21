import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { api } from '../client.js';
import { defineTool, lite, trunc } from '../util.js';

const uuid = z.string().uuid();
const COLORS = ['accent', 'emerald', 'amber', 'rose', 'sky', 'zinc'] as const;
const REMINDERS = [5, 15, 30, 60, 1440] as const;
const REMINDER_DOC = 'Minutos antes del evento: 5, 15, 30, 60 o 1440 (1 día); null = sin recordatorio';

interface RawEvent {
  id: string; title: string; description: string; location: string; startAt: string; endAt: string; allDay: boolean;
  color: string; reminderMinutes: number | null; createdBy: { id: string; name: string } | null;
  participants: { id: string; name: string; email: string }[];
  externalContacts: { id: string; name: string; email?: string | null }[];
  seriesId: string | null;
  recurrence: { freq: string; interval: number; byWeekday: number[] | null; until: string | null; count: number | null } | null;
  isException: boolean;
}

const summary = (e: RawEvent) => ({
  id: e.id, title: e.title, startAt: e.startAt, endAt: e.endAt, allDay: e.allDay, location: trunc(e.location, 100) || null,
  participants: e.participants.map((p) => ({ id: p.id, name: p.name })),
  externalContacts: e.externalContacts.map((c) => c.name),
  recurring: !!e.seriesId, createdBy: lite(e.createdBy),
});

const detail = (e: RawEvent) => ({
  id: e.id, title: e.title, description: e.description, location: e.location, startAt: e.startAt, endAt: e.endAt,
  allDay: e.allDay, color: e.color, reminderMinutes: e.reminderMinutes, createdBy: lite(e.createdBy),
  participants: e.participants.map((p) => ({ id: p.id, name: p.name, email: p.email })),
  externalContacts: e.externalContacts.map((c) => ({ id: c.id, name: c.name, email: c.email ?? null })),
  seriesId: e.seriesId, recurrence: e.recurrence, isException: e.isException,
});

const recurrence = z.object({
  freq: z.enum(['daily', 'weekly', 'monthly']),
  interval: z.number().int().min(1).max(52).describe('Cada cuántos días/semanas/meses'),
  byWeekday: z.array(z.number().int().min(0).max(6)).optional().describe('Solo semanal. 0 = domingo … 6 = sábado (por defecto el día del inicio)'),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Último día YYYY-MM-DD (inclusive). Excluyente con count'),
  count: z.number().int().min(1).max(500).optional().describe('Cantidad de repeticiones. Excluyente con until'),
});

const externalContacts = z
  .array(z.object({ id: uuid.optional(), name: z.string().min(1).max(200).optional(), email: z.string().email().optional() }))
  .optional()
  .describe('Contactos externos: { id } de uno existente, o { name, email } para uno nuevo');

export function registerCalendarTools(server: McpServer) {
  defineTool(server, {
    name: 'listar_eventos',
    title: 'Listar eventos del calendario',
    description:
      'Eventos del calendario en un rango (from y to son obligatorios, ISO 8601 con zona America/Santiago). Las series recurrentes llegan ya expandidas. ' +
      'userIds (separados por coma) filtra por participante/creador; mine=true deja solo los del usuario actual.',
    inputSchema: {
      from: z.string().describe('Inicio del rango, ISO 8601 con zona'),
      to: z.string().describe('Fin del rango, ISO 8601 con zona'),
      userIds: z.array(uuid).optional().describe('Solo eventos donde participan o que crearon estos usuarios'),
      contactIds: z.array(uuid).optional().describe('Solo eventos con estos contactos externos'),
      mine: z.boolean().optional().describe('Solo mis eventos'),
    },
    readOnly: true,
    handler: async (a) => {
      const rows = await api<RawEvent[]>('/events', {
        query: {
          from: a.from, to: a.to, userIds: a.userIds?.join(','), contactIds: a.contactIds?.join(','),
          mine: a.mine ? 'true' : undefined,
        },
      });
      return { total: rows.length, events: rows.map(summary) };
    },
  });

  defineTool(server, {
    name: 'ver_evento',
    title: 'Ver evento',
    description: 'Detalle completo de un evento (descripción, participantes, contactos externos, recurrencia).',
    inputSchema: { id: uuid.describe('ID del evento') },
    readOnly: true,
    handler: async (a) => detail(await api<RawEvent>(`/events/${a.id}`)),
  });

  defineTool(server, {
    name: 'crear_evento',
    title: 'Crear evento',
    description:
      'Crea un evento. Invita por correo a los participantes. Antes de crear, usa conflictos_evento si hay participantes. ' +
      'Fechas ISO 8601 con zona America/Santiago; endAt no puede ser anterior a startAt. Con recurrence se crea una serie. Confirma con el usuario antes.',
    inputSchema: {
      title: z.string().min(1).max(300),
      startAt: z.string().describe('Inicio ISO 8601 con zona'),
      endAt: z.string().describe('Fin ISO 8601 con zona'),
      description: z.string().max(10000).optional(),
      location: z.string().max(300).optional(),
      allDay: z.boolean().optional(),
      color: z.enum(COLORS).optional().describe(`Color: ${COLORS.join(', ')}`),
      reminderMinutes: z.union([z.literal(5), z.literal(15), z.literal(30), z.literal(60), z.literal(1440), z.null()]).optional().describe(REMINDER_DOC),
      participantIds: z.array(uuid).optional().describe('IDs de usuarios invitados (ver listar_usuarios)'),
      externalContacts,
      recurrence: recurrence.optional().describe('Regla de repetición'),
    },
    readOnly: false,
    handler: async (a) => detail(await api<RawEvent>('/events', { method: 'POST', body: a })),
  });

  defineTool(server, {
    name: 'editar_evento',
    title: 'Editar evento',
    description:
      'Modifica un evento (solo los campos indicados). Solo el creador del evento o un administrador pueden editarlo; el usuario bot solo edita los que él creó. ' +
      'participantIds y externalContacts REEMPLAZAN las listas. En eventos de una serie, scope define el alcance: this (solo esta ocurrencia, por defecto), following (esta y las siguientes) o all (toda la serie). ' +
      'recurrence (con scope following/all) cambia la regla; null deja de repetir; en un evento suelto, una regla lo convierte en serie.',
    inputSchema: {
      id: uuid.describe('ID del evento'),
      scope: z.enum(['this', 'following', 'all']).optional().describe('Alcance en series: this, following o all'),
      title: z.string().min(1).max(300).optional(),
      startAt: z.string().optional(),
      endAt: z.string().optional(),
      description: z.string().max(10000).optional(),
      location: z.string().max(300).optional(),
      allDay: z.boolean().optional(),
      color: z.enum(COLORS).optional(),
      reminderMinutes: z.union([z.literal(5), z.literal(15), z.literal(30), z.literal(60), z.literal(1440), z.null()]).optional().describe(REMINDER_DOC),
      participantIds: z.array(uuid).optional().describe('Lista completa de participantes (reemplaza la anterior)'),
      externalContacts,
      recurrence: recurrence.nullable().optional().describe('Nueva regla, o null para dejar de repetir'),
    },
    readOnly: false,
    handler: async ({ id, scope, ...body }) =>
      detail(await api<RawEvent>(`/events/${id}`, { method: 'PATCH', query: { scope }, body })),
  });

  defineTool(server, {
    name: 'conflictos_evento',
    title: 'Conflictos de agenda',
    description:
      'Para un rango horario y una lista de usuarios, devuelve los eventos que ya tienen en ese rango (por usuario). Resultado vacío = sin conflictos. ' +
      'excludeId ignora un evento (útil al reprogramarlo).',
    inputSchema: {
      userIds: z.array(uuid).min(1).describe('IDs de los usuarios a revisar'),
      startAt: z.string().describe('Inicio ISO 8601 con zona'),
      endAt: z.string().describe('Fin ISO 8601 con zona'),
      excludeId: uuid.optional().describe('Evento a excluir'),
    },
    readOnly: true,
    handler: async (a) => {
      const res = await api<Record<string, { id: string; title: string; startAt: string; endAt: string }[]>>('/events/conflicts', {
        query: { userIds: a.userIds.join(','), startAt: a.startAt, endAt: a.endAt, excludeId: a.excludeId },
      });
      return { hasConflicts: Object.keys(res).length > 0, byUser: res };
    },
  });
}
