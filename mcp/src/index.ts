#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './client.js';
import { registerCalendarTools } from './tools/calendar.js';
import { registerClientTools } from './tools/clients.js';
import { registerContextTools } from './tools/context.js';
import { registerPublicationTools } from './tools/publications.js';
import { registerTaskTools } from './tools/tasks.js';

const INSTRUCTIONS = `Acuérdalo es la app interna del equipo: tareas en un tablero (sin iniciar / en proceso / completada), publicaciones de marketing con versiones y aprobaciones, calendario, clientes con sus notas, y notas generales.
- Todos los IDs son UUID. Resuelve nombres a IDs antes de usarlos: listar_usuarios (personas), listar_tipos_tarea (tipo de tarea, obligatorio al crear) y listar_clientes.
- Las fechas van en ISO 8601 con zona horaria de Chile (America/Santiago, p. ej. 2026-03-20T18:00:00-03:00).
- Actúas como un usuario bot: cada acción queda auditada con tu nombre y muchas notifican por correo a personas reales. Confirma con el usuario antes de crear o editar, y no inventes datos.
- No hay herramientas para eliminar ni para subir/descargar archivos.`;

async function main() {
  try {
    loadConfig();
  } catch (e) {
    console.error(`[acuerdalo-mcp] Configuración inválida:\n${(e as Error).message}`);
    process.exit(1);
  }

  const server = new McpServer({ name: 'acuerdalo', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  registerContextTools(server);
  registerTaskTools(server);
  registerPublicationTools(server);
  registerCalendarTools(server);
  registerClientTools(server);

  await server.connect(new StdioServerTransport());
  console.error('[acuerdalo-mcp] listo (stdio)');
}

main().catch((e) => {
  console.error('[acuerdalo-mcp] error fatal:', e instanceof Error ? e.message : e);
  process.exit(1);
});
