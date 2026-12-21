import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { api } from '../client.js';
import { defineTool } from '../util.js';

interface Me { id: string; name: string; email: string; role: string }
interface UserRow { id: string; name: string; email: string; role: string }
interface TaskType { id: string; name: string; isActive: boolean }

export function registerContextTools(server: McpServer) {
  defineTool(server, {
    name: 'quien_soy',
    title: 'Quién soy',
    description: 'Devuelve el usuario con el que actúa Claude en Acuérdalo (id, nombre, correo, rol). Útil para verificar la conexión.',
    inputSchema: {},
    readOnly: true,
    handler: async () => {
      const me = await api<Me>('/auth/me');
      return { id: me.id, name: me.name, email: me.email, role: me.role };
    },
  });

  defineTool(server, {
    name: 'listar_usuarios',
    title: 'Listar usuarios',
    description:
      'Lista los usuarios activos del equipo (id, nombre, correo, rol). Úsalo para resolver nombres a IDs (asignados, revisores, participantes, menciones).',
    inputSchema: {},
    readOnly: true,
    handler: async () => {
      const users = await api<UserRow[]>('/users');
      return users.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role }));
    },
  });

  defineTool(server, {
    name: 'listar_tipos_tarea',
    title: 'Listar tipos de tarea',
    description: 'Lista los tipos de tarea activos (id y nombre). El typeId es obligatorio al crear una tarea.',
    inputSchema: {},
    readOnly: true,
    handler: async () => {
      const types = await api<TaskType[]>('/task-types');
      return types.map((t) => ({ id: t.id, name: t.name }));
    },
  });
}
