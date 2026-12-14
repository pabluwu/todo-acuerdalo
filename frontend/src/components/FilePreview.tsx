'use client';

import { ChevronLeft, ChevronRight, Download, ExternalLink, File as FileIcon, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { formatSize } from '@/lib/api';
import { previewKind, type PreviewFile } from '@/lib/files';
import { icon } from '@/lib/icons';
import { Dialog } from './Dialog';

/**
 * Vista previa de imágenes, PDF y video en un modal, con navegación entre los archivos de la lista.
 * Las URL son del mismo origen, así que la cookie de sesión viaja sola.
 */
export function FilePreview({ files, index, onClose }: { files: PreviewFile[]; index: number; onClose: () => void }) {
  const titleId = useId();
  const [i, setI] = useState(index);
  const file = files[i];
  const many = files.length > 1;
  const go = (d: number) => setI((cur) => (cur + d + files.length) % files.length);

  useEffect(() => {
    if (!many) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && ['INPUT', 'TEXTAREA', 'VIDEO'].includes(t.tagName)) return;
      if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [many, files.length]);

  if (!file) return null;
  const kind = previewKind(file.mimeType);

  return (
    <Dialog variant="modal" labelledBy={titleId} onClose={onClose}>
      <div className="flex h-[85vh] w-[min(64rem,94vw)] flex-col">
        <div className="flex items-center gap-2 border-b border-zinc-100 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="truncate text-sm font-semibold text-zinc-900">{file.name}</h2>
            <p className="text-xs tabular-nums text-zinc-500">
              {formatSize(file.size)}{many && ` · ${i + 1} de ${files.length}`}
            </p>
          </div>
          <a href={file.url} target="_blank" rel="noopener noreferrer" className="btn-ghost btn-icon btn-sm" aria-label="Abrir en una pestaña nueva"><ExternalLink {...icon} /></a>
          <a href={`${file.url}?download=1`} download={file.name} className="btn-ghost btn-icon btn-sm" aria-label={`Descargar ${file.name}`}><Download {...icon} /></a>
          <button type="button" onClick={onClose} className="btn-ghost btn-icon btn-sm" aria-label="Cerrar vista previa"><X {...icon} /></button>
        </div>

        <div className="relative flex min-h-0 flex-1 items-center justify-center bg-zinc-50">
          {kind === 'image' && (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={file.id} src={file.url} alt={file.name} className="max-h-full max-w-full object-contain" />
          )}
          {kind === 'pdf' && <iframe key={file.id} src={file.url} title={file.name} className="h-full w-full border-0 bg-white" />}
          {kind === 'video' && <video key={file.id} src={file.url} controls autoPlay={false} className="max-h-full max-w-full" />}
          {!kind && (
            <div className="space-y-3 p-6 text-center">
              <FileIcon size={40} strokeWidth={1.25} aria-hidden className="mx-auto text-zinc-400" />
              <p className="text-sm text-zinc-600">No hay vista previa para este tipo de archivo.</p>
              <a href={`${file.url}?download=1`} download={file.name} className="btn-accent inline-flex"><Download {...icon} /> Descargar</a>
            </div>
          )}
          {many && (
            <>
              <button type="button" onClick={() => go(-1)} aria-label="Archivo anterior" className="btn btn-icon absolute left-2 top-1/2 -translate-y-1/2 shadow"><ChevronLeft {...icon} /></button>
              <button type="button" onClick={() => go(1)} aria-label="Archivo siguiente" className="btn btn-icon absolute right-2 top-1/2 -translate-y-1/2 shadow"><ChevronRight {...icon} /></button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
