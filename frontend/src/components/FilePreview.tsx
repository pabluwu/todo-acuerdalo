'use client';

import {
  ChevronLeft, ChevronRight, Download, ExternalLink, File as FileIcon, Maximize, Minimize,
  Printer, RotateCw, X, ZoomIn, ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { formatSize } from '@/lib/api';
import { previewKind, type PreviewFile } from '@/lib/files';
import { icon } from '@/lib/icons';
import { Dialog } from './Dialog';

const ZOOM_MIN = 0.25;
const ZOOM_MAX = 5;
const bar = 'inline-flex h-9 w-9 items-center justify-center rounded-lg text-zinc-200 hover:bg-white/10 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-white';

/** Imprime una imagen desde un iframe oculto (así no se imprime la página completa). */
function printImage(url: string, name: string) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write('<!doctype html><title></title><style>@page{margin:10mm}body{margin:0}img{max-width:100%;max-height:100vh;display:block;margin:0 auto}</style><img alt="">');
  doc.close();
  doc.title = name;
  const img = doc.querySelector('img')!;
  const done = () => setTimeout(() => frame.remove(), 1000);
  img.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); done(); };
  img.onerror = done;
  img.src = url;
}

/**
 * Visor a pantalla completa de imágenes, PDF y video: zoom y giro (imágenes), imprimir, descargar,
 * pantalla completa real y navegación entre los archivos de la lista (← →). Escape cierra.
 * Las URL son del mismo origen, así que la cookie de sesión viaja sola.
 */
export function FilePreview({ files, index, onClose }: { files: PreviewFile[]; index: number; onClose: () => void }) {
  const titleId = useId();
  const [i, setI] = useState(index);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [native, setNative] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const pdfRef = useRef<HTMLIFrameElement>(null);
  const file = files[i];
  const many = files.length > 1;
  const kind = file ? previewKind(file.mimeType) : null;

  const reset = () => { setZoom(1); setRotation(0); };
  const go = useCallback((d: number) => { setI((cur) => (cur + d + files.length) % files.length); setZoom(1); setRotation(0); }, [files.length]);
  const zoomBy = useCallback((f: number) => setZoom((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, +(z * f).toFixed(3)))), []);

  const print = () => {
    if (!file) return;
    if (kind === 'image') return printImage(file.url, file.name);
    try {
      const w = pdfRef.current?.contentWindow;
      if (!w) throw new Error('sin visor');
      w.focus();
      w.print();
    } catch {
      window.open(file.url, '_blank', 'noopener'); // el visor del navegador trae su propio botón de imprimir
    }
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.().catch(() => undefined);
  };
  useEffect(() => {
    const sync = () => setNative(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      if (document.fullscreenElement) void document.exitFullscreen();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && ['INPUT', 'TEXTAREA', 'VIDEO'].includes(t.tagName)) return;
      if (e.key === 'ArrowLeft' && many) go(-1);
      else if (e.key === 'ArrowRight' && many) go(1);
      else if (kind === 'image' && (e.key === '+' || e.key === '=')) zoomBy(1.25);
      else if (kind === 'image' && (e.key === '-' || e.key === '_')) zoomBy(0.8);
      else if (kind === 'image' && e.key === '0') reset();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [many, go, zoomBy, kind]);

  if (!file) return null;
  const isImage = kind === 'image';

  return (
    <Dialog variant="full" labelledBy={titleId} onClose={onClose}>
      <div ref={rootRef} className="flex min-h-0 flex-1 flex-col bg-zinc-950">
        <div className="flex items-center gap-1 border-b border-white/10 bg-zinc-900 px-3 py-2">
          <div className="min-w-0 flex-1 pr-2">
            <h2 id={titleId} className="truncate text-sm font-semibold text-white">{file.name}</h2>
            <p className="text-xs tabular-nums text-zinc-400">
              {formatSize(file.size)}{many && ` · ${i + 1} de ${files.length}`}
            </p>
          </div>

          {isImage && (
            <>
              <button type="button" className={bar} onClick={() => zoomBy(0.8)} disabled={zoom <= ZOOM_MIN} aria-label="Alejar"><ZoomOut {...icon} /></button>
              <button type="button" className="hidden h-9 min-w-[3.5rem] rounded-lg px-2 text-xs tabular-nums text-zinc-200 hover:bg-white/10 sm:inline-flex sm:items-center sm:justify-center" onClick={reset} aria-label="Restablecer zoom">{Math.round(zoom * 100)}%</button>
              <button type="button" className={bar} onClick={() => zoomBy(1.25)} disabled={zoom >= ZOOM_MAX} aria-label="Acercar"><ZoomIn {...icon} /></button>
              <button type="button" className={bar} onClick={() => setRotation((r) => (r + 90) % 360)} aria-label="Girar"><RotateCw {...icon} /></button>
              <span aria-hidden className="mx-1 hidden h-5 w-px bg-white/15 sm:block" />
            </>
          )}
          {(isImage || kind === 'pdf') && (
            <button type="button" className={bar} onClick={print} aria-label="Imprimir"><Printer {...icon} /></button>
          )}
          <a href={`${file.url}?download=1`} download={file.name} className={bar} aria-label={`Descargar ${file.name}`}><Download {...icon} /></a>
          <a href={file.url} target="_blank" rel="noopener noreferrer" className={`${bar} max-sm:hidden`} aria-label="Abrir en una pestaña nueva"><ExternalLink {...icon} /></a>
          <button type="button" className={`${bar} max-sm:hidden`} onClick={toggleFullscreen} aria-label={native ? 'Salir de pantalla completa' : 'Pantalla completa'}>
            {native ? <Minimize {...icon} /> : <Maximize {...icon} />}
          </button>
          <span aria-hidden className="mx-1 h-5 w-px bg-white/15" />
          <button type="button" className={bar} onClick={onClose} aria-label="Cerrar vista previa" autoFocus><X {...icon} /></button>
        </div>

        <div className="relative min-h-0 flex-1">
          {isImage && (
            // al hacer zoom la imagen crece dentro de un contenedor con scroll (se desplaza para moverse por ella)
            <div className="flex h-full w-full overflow-auto" onDoubleClick={() => (zoom === 1 ? zoomBy(2) : reset())}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                key={file.id}
                src={file.url}
                alt={file.name}
                draggable={false}
                style={{
                  transform: `rotate(${rotation}deg)`,
                  width: zoom === 1 ? undefined : `${zoom * 100}%`,
                  maxWidth: zoom === 1 ? '100%' : 'none',
                  maxHeight: zoom === 1 ? '100%' : 'none',
                  height: zoom === 1 ? 'auto' : undefined,
                }}
                className="m-auto select-none object-contain transition-[width] duration-150"
              />
            </div>
          )}
          {kind === 'pdf' && <iframe ref={pdfRef} key={file.id} src={file.url} title={file.name} className="h-full w-full border-0 bg-white" />}
          {kind === 'video' && (
            <div className="flex h-full w-full items-center justify-center">
              <video key={file.id} src={file.url} controls className="max-h-full max-w-full" />
            </div>
          )}
          {!kind && (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <FileIcon size={48} strokeWidth={1.25} aria-hidden className="text-zinc-500" />
              <p className="text-sm text-zinc-300">No hay vista previa para este tipo de archivo.</p>
              <a href={`${file.url}?download=1`} download={file.name} className="btn-accent inline-flex"><Download {...icon} /> Descargar</a>
            </div>
          )}
          {many && (
            <>
              <button type="button" onClick={() => go(-1)} aria-label="Archivo anterior" className="absolute left-3 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white shadow hover:bg-black/80"><ChevronLeft size={24} strokeWidth={1.75} aria-hidden /></button>
              <button type="button" onClick={() => go(1)} aria-label="Archivo siguiente" className="absolute right-3 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white shadow hover:bg-black/80"><ChevronRight size={24} strokeWidth={1.75} aria-hidden /></button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
