import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { downloadResult } from '../files.js';
import { defineTool } from '../util.js';

const uuid = z.string().uuid();

export function registerFileTools(server: McpServer) {
  defineTool(server, {
    name: 'descargar_archivo',
    title: 'Descargar archivo',
    description:
      'Descarga un archivo de la app al disco local (no modifica nada en la app). Origen y qué ID usar: ' +
      'tarea = adjunto de un comentario (fileId = id del adjunto, de ver_tarea/listar_comentarios); ' +
      'publicacion = archivo de una versión (fileId, de ver_publicacion); ' +
      'cliente = archivo de un cliente (fileId de archivos_cliente, padreId = ID del cliente); ' +
      'nota = archivo de una nota (fileId de ver_nota, padreId = ID de la nota). ' +
      'Se guarda en ACUERDALO_DOWNLOAD_DIR (por defecto ~/Downloads/acuerdalo) o en destino (carpeta dentro de la raíz permitida, sin rutas ocultas); nunca sobrescribe: añade « (1)», « (2)». ' +
      'Devuelve ruta absoluta, tamaño y tipo; si es una imagen png/jpeg/gif/webp de hasta 3 MB, también te la muestra.',
    inputSchema: {
      origen: z.enum(['tarea', 'publicacion', 'cliente', 'nota']).describe('De dónde viene el archivo'),
      fileId: uuid.describe('ID del archivo/adjunto'),
      padreId: uuid.optional().describe('Obligatorio para cliente (ID del cliente) y nota (ID de la nota)'),
      destino: z.string().optional().describe('Carpeta local de destino (se crea si no existe); por defecto ACUERDALO_DOWNLOAD_DIR'),
    },
    readOnly: true,
    handler: async (a) => {
      let apiPath: string;
      switch (a.origen) {
        case 'tarea':
          apiPath = `/attachments/${a.fileId}`;
          break;
        case 'publicacion':
          apiPath = `/publications/files/${a.fileId}`;
          break;
        case 'cliente':
          if (!a.padreId) throw new Error('padreId es obligatorio para origen=cliente (ID del cliente)');
          apiPath = `/clients/${a.padreId}/files/${a.fileId}`;
          break;
        default:
          if (!a.padreId) throw new Error('padreId es obligatorio para origen=nota (ID de la nota)');
          apiPath = `/notes/${a.padreId}/files/${a.fileId}`;
      }
      return downloadResult(`${apiPath}?download=1`, { destino: a.destino });
    },
  });
}
