/** Tipos que el backend sirve inline (ver backend/src/common/send-file.ts); el resto solo se descarga. */
export type PreviewKind = 'image' | 'pdf' | 'video' | null;

export function previewKind(mimeType: string): PreviewKind {
  if (/^image\/(png|jpe?g|gif|webp|avif)$/i.test(mimeType)) return 'image';
  if (mimeType === 'application/pdf') return 'pdf';
  if (/^video\/(mp4|quicktime|webm)$/i.test(mimeType)) return 'video';
  return null;
}

export interface PreviewFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  url: string;
}
