import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { api } from '../client.js';
import { prepareUploads, publicationMaxMb, uploadFiles } from '../files.js';
import { defineTool, trunc } from '../util.js';

const uuid = z.string().uuid();
const PUB_STATUSES = ['idea', 'edicion', 'por_publicar', 'publicada', 'cancelada'] as const;
const STATUS_DOC =
  'idea, edicion (en edición, esperando aprobaciones), por_publicar (todos aprobaron), publicada, cancelada';
const PLATFORM_DOC = 'video: tiktok, reels (por defecto ambas); post: instagram, facebook (por defecto instagram)';

interface Lite { id: string; name: string }
interface PubSummary {
  id: string; title: string; format: string; platforms: string[]; status: string; scheduledAt: string;
  createdBy: Lite | null; latestVersion: number | null; approvals: number; reviewersCount: number;
  myPendingApproval: boolean; commentsCount: number;
}
interface PubDetail extends PubSummary {
  caption: string; brief: string; cancelledFrom: string | null; publishedAt: string | null;
  createdAt: string; updatedAt: string;
  reviewers: { id: string; name: string; isActive: boolean }[];
  versions: {
    id: string; number: number; note: string; uploadedBy: Lite | null; createdAt: string;
    files: { id: string; originalName: string; mimeType: string; size: number }[];
    approvals: { userId: string; decision: string; createdAt: string }[];
  }[];
  comments: {
    id: string; versionId: string | null; versionNumber: number | null; author: Lite | null; body: string;
    timecodeSec: number | null; slideIndex: number | null; createdAt: string;
  }[];
}

const summary = (p: PubSummary) => ({
  id: p.id, title: p.title, format: p.format, platforms: p.platforms, status: p.status, scheduledAt: p.scheduledAt,
  createdBy: p.createdBy, latestVersion: p.latestVersion, approvals: `${p.approvals}/${p.reviewersCount}`,
  myPendingApproval: p.myPendingApproval, commentsCount: p.commentsCount,
});

const detail = (p: PubDetail) => ({
  ...summary(p),
  caption: p.caption,
  brief: p.brief,
  publishedAt: p.publishedAt,
  cancelledFrom: p.cancelledFrom,
  createdAt: p.createdAt,
  updatedAt: p.updatedAt,
  reviewers: p.reviewers,
  versions: p.versions.map((v) => ({
    id: v.id, number: v.number, note: v.note, uploadedBy: v.uploadedBy, createdAt: v.createdAt,
    files: v.files.map((f) => ({ id: f.id, name: f.originalName, mimeType: f.mimeType, size: f.size })),
    approvals: v.approvals.map((a) => ({ userId: a.userId, decision: a.decision, createdAt: a.createdAt })),
  })),
  comments: p.comments.map((c) => ({
    id: c.id, versionNumber: c.versionNumber, author: c.author, body: c.body,
    timecodeSec: c.timecodeSec, slideIndex: c.slideIndex, createdAt: c.createdAt,
  })),
});

export function registerPublicationTools(server: McpServer) {
  defineTool(server, {
    name: 'listar_publicaciones',
    title: 'Listar publicaciones',
    description:
      `Lista publicaciones de marketing (ordenadas por fecha programada). Estados: ${STATUS_DOC}. Formatos: video, post. ` +
      'from/to filtran por fecha programada (ISO 8601; to es exclusivo). pendingMine=true deja solo las que esperan la decisión del usuario actual. ' +
      'approvals indica aprobaciones/revisores de la última versión.',
    inputSchema: {
      status: z.enum(PUB_STATUSES).optional().describe(STATUS_DOC),
      format: z.enum(['video', 'post']).optional(),
      from: z.string().optional().describe('Desde (ISO 8601 con zona)'),
      to: z.string().optional().describe('Hasta, exclusivo (ISO 8601 con zona)'),
      pendingMine: z.boolean().optional().describe('Solo las pendientes de mi decisión'),
    },
    readOnly: true,
    handler: async (a) => {
      const rows = await api<PubSummary[]>('/publications', {
        query: { status: a.status, format: a.format, from: a.from, to: a.to, pendingMine: a.pendingMine ? '1' : undefined },
      });
      return { total: rows.length, publications: rows.map(summary) };
    },
  });

  defineTool(server, {
    name: 'ver_publicacion',
    title: 'Ver publicación',
    description:
      'Detalle completo de una publicación: texto (caption), brief, revisores, versiones (con archivos —id, nombre, tipo, tamaño— y decisiones) y comentarios. Para bajar un archivo usa descargar_archivo con origen=publicacion y fileId.',
    inputSchema: { id: uuid.describe('ID de la publicación') },
    readOnly: true,
    handler: async (a) => detail(await api<PubDetail>(`/publications/${a.id}`)),
  });

  defineTool(server, {
    name: 'crear_publicacion',
    title: 'Crear publicación',
    description:
      'Crea una publicación (queda en idea; sin archivos: las versiones se suben con subir_version_publicacion). Por defecto TODOS los usuarios activos pasan a ser revisores y se les notifica; ' +
      'indica reviewerIds para limitarlo (los bots nunca son revisores). Confirma con el usuario antes. ' +
      `Plataformas — ${PLATFORM_DOC}.`,
    inputSchema: {
      title: z.string().min(1).max(200),
      format: z.enum(['video', 'post']).describe('video o post (carrusel/imagen)'),
      scheduledAt: z.string().describe('Fecha programada ISO 8601 con zona America/Santiago'),
      platforms: z.array(z.enum(['tiktok', 'reels', 'instagram', 'facebook'])).max(5).optional().describe(PLATFORM_DOC),
      caption: z.string().max(20000).optional().describe('Texto/leyenda de la publicación'),
      brief: z.string().max(20000).optional().describe('Brief o instrucciones para el equipo'),
      reviewerIds: z.array(uuid).optional().describe('IDs de los revisores (ver listar_usuarios); omitido = todos los activos'),
    },
    readOnly: false,
    handler: async (a) => detail(await api<PubDetail>('/publications', { method: 'POST', body: a })),
  });

  defineTool(server, {
    name: 'editar_publicacion',
    title: 'Editar publicación',
    description:
      'Modifica título, formato, plataformas, fecha, caption, brief o revisores (solo los campos indicados). reviewerIds REEMPLAZA la lista de revisores. ' +
      'El formato no se puede cambiar si ya hay versiones.',
    inputSchema: {
      id: uuid.describe('ID de la publicación'),
      title: z.string().min(1).max(200).optional(),
      format: z.enum(['video', 'post']).optional(),
      platforms: z.array(z.enum(['tiktok', 'reels', 'instagram', 'facebook'])).max(5).optional().describe(PLATFORM_DOC),
      scheduledAt: z.string().optional().describe('ISO 8601 con zona'),
      caption: z.string().max(20000).optional(),
      brief: z.string().max(20000).optional(),
      reviewerIds: z.array(uuid).optional().describe('Lista completa de revisores (reemplaza la anterior)'),
    },
    readOnly: false,
    handler: async ({ id, ...body }) => detail(await api<PubDetail>(`/publications/${id}`, { method: 'PATCH', body })),
  });

  defineTool(server, {
    name: 'cambiar_estado_publicacion',
    title: 'Cambiar estado de publicación',
    description:
      'Aplica una acción de estado: publish (marcar como publicada; el silencio otorga, requiere al menos una versión y sin cambios pedidos vigentes), ' +
      'cancel (cancelar), restore (restaurar una cancelada), reopen (reabrir una publicada). Notifica al equipo. Confirma con el usuario antes.',
    inputSchema: {
      id: uuid.describe('ID de la publicación'),
      action: z.enum(['publish', 'cancel', 'restore', 'reopen']),
    },
    readOnly: false,
    handler: async (a) => detail(await api<PubDetail>(`/publications/${a.id}/status`, { method: 'POST', body: { action: a.action } })),
  });

  defineTool(server, {
    name: 'comentar_publicacion',
    title: 'Comentar publicación',
    description:
      'Agrega un comentario a una publicación. Opcionalmente ligado a una versión, a un minuto del video (timecodeSec, solo formato video) o a una lámina (slideIndex desde 0, solo formato post). ' +
      'Notifica a los mencionados.',
    inputSchema: {
      id: uuid.describe('ID de la publicación'),
      body: z.string().min(1).max(5000),
      versionId: uuid.optional().describe('ID de la versión comentada'),
      timecodeSec: z.number().min(0).max(999999).optional().describe('Segundo del video (solo video)'),
      slideIndex: z.number().int().min(0).max(19).optional().describe('Índice de lámina desde 0 (solo post)'),
      mentionIds: z.array(uuid).max(50).optional().describe('IDs de usuarios a mencionar'),
    },
    readOnly: false,
    handler: async ({ id, ...body }) => {
      const p = await api<PubDetail>(`/publications/${id}/comments`, { method: 'POST', body });
      return { publication: { id: p.id, title: p.title }, comments: detail(p).comments.slice(-3) };
    },
  });

  defineTool(server, {
    name: 'actividad_publicaciones',
    title: 'Actividad reciente de publicaciones',
    description: 'Últimos eventos de publicaciones (creación, aprobaciones, cambios pedidos, publicación, comentarios…).',
    inputSchema: { limit: z.number().int().min(1).max(50).default(10).describe('Cantidad de eventos (1-50)') },
    readOnly: true,
    handler: async (a) => {
      const rows = await api<
        { publicationId: string; publicationTitle: string; actor: Lite | null; action: string; detail: string | null; createdAt: string }[]
      >('/publications/activity', { query: { limit: a.limit ?? 10 } });
      return rows.map((r) => ({
        publicationId: r.publicationId, publicationTitle: r.publicationTitle, actor: r.actor?.name ?? null,
        action: r.action, detail: trunc(r.detail), createdAt: r.createdAt,
      }));
    },
  });

  defineTool(server, {
    name: 'subir_version_publicacion',
    title: 'Subir versión de publicación',
    description:
      'Sube una nueva versión (archivos) a una publicación. Solo posible mientras está en idea o en edición (pasa a edición y notifica a los revisores; las aprobaciones previas dejan de contar). ' +
      'Formato video: exactamente 1 archivo de video (mp4, mov, webm…). Formato post: de 1 a 20 imágenes (la primera es la lámina 1). ' +
      'archivos: rutas locales absolutas (o con ~) dentro de la carpeta permitida (ACUERDALO_FILES_ROOT, por defecto el home), sin rutas ocultas ni claves/.env. ' +
      `Máximo ${publicationMaxMb()} MB por archivo; los videos grandes pueden tardar (espera de hasta 30 min). Confirma con el usuario antes.`,
    inputSchema: {
      id: uuid.describe('ID de la publicación'),
      archivos: z.array(z.string().min(1)).min(1).max(20).describe('Rutas locales de los archivos (video: 1; post: 1-20 imágenes)'),
      nota: z.string().max(5000).optional().describe('Nota de la versión (qué cambió)'),
    },
    readOnly: false,
    handler: async ({ id, archivos, nota }) => {
      const pub = await api<PubDetail & { format: string }>(`/publications/${id}`);
      if (pub.status !== 'idea' && pub.status !== 'edicion') {
        throw new Error(`Solo se pueden subir versiones mientras la publicación está en idea o en edición (ahora: ${pub.status})`);
      }
      const files = await prepareUploads(archivos, publicationMaxMb());
      if (pub.format === 'video') {
        if (files.length !== 1) throw new Error('Una versión de video lleva exactamente 1 archivo');
        if (!files[0].mimeType.startsWith('video/')) throw new Error(`«${files[0].name}» no parece un video (tipo ${files[0].mimeType})`);
      } else {
        if (files.length > 20) throw new Error('Una versión admite hasta 20 imágenes');
        const bad = files.find((f) => !f.mimeType.startsWith('image/'));
        if (bad) throw new Error(`«${bad.name}» no es una imagen (tipo ${bad.mimeType}): un post solo admite imágenes`);
      }
      return detail(await uploadFiles<PubDetail>(`/publications/${id}/versions`, files, { note: nota }, 'publication'));
    },
  });
}
