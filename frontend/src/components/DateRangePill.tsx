'use client';

import { CalendarRange, ChevronDown, X } from 'lucide-react';
import { useCallback, useId, useRef, useState } from 'react';
import { icon } from '@/lib/icons';
import { useDismiss } from '@/lib/useDismiss';
import { Dialog } from './Dialog';

export type DateField = 'created' | 'closed';

const FIELDS: { id: DateField; label: string }[] = [
  { id: 'created', label: 'Creadas' },
  { id: 'closed', label: 'Cerradas' },
];

const pad = (n: number) => String(n).padStart(2, '0');
/** yyyy-mm-dd en hora local (lo que entiende <input type="date">). */
export function toDay(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** Inicio o fin del día local como instante ISO, para enviarlo al API sin desfase horario. */
export function dayBound(day: string, end: boolean) {
  const [y, m, d] = day.split('-').map(Number);
  return (end ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d)).toISOString();
}
function formatDay(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' });
}

const PRESETS: { label: string; range: () => [string, string] }[] = [
  { label: 'Hoy', range: () => { const t = toDay(new Date()); return [t, t]; } },
  { label: 'Últimos 7 días', range: () => { const d = new Date(); d.setDate(d.getDate() - 6); return [toDay(d), toDay(new Date())]; } },
  { label: 'Últimos 30 días', range: () => { const d = new Date(); d.setDate(d.getDate() - 29); return [toDay(d), toDay(new Date())]; } },
  { label: 'Este mes', range: () => { const n = new Date(); return [toDay(new Date(n.getFullYear(), n.getMonth(), 1)), toDay(n)]; } },
];

/**
 * Rango de fechas sobre la fecha de creación o de cierre de las tareas.
 * Popover en escritorio, hoja inferior en móvil (igual que FilterPill).
 */
export function DateRangePill({
  field,
  from,
  to,
  sheet,
  onChange,
}: {
  field: DateField;
  from: string;
  to: string;
  sheet: boolean;
  onChange: (next: { field: DateField; from: string; to: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open && !sheet, close, btn);

  const active = !!from || !!to;
  const fieldLabel = FIELDS.find((f) => f.id === field)?.label ?? '';
  const summary = from && to ? (from === to ? formatDay(from) : `${formatDay(from)} – ${formatDay(to)}`)
    : from ? `desde ${formatDay(from)}` : to ? `hasta ${formatDay(to)}` : '';

  const set = (patch: Partial<{ field: DateField; from: string; to: string }>) => {
    const next = { field, from, to, ...patch };
    // si quedan al revés, el límite recién editado arrastra al otro
    if (next.from && next.to && next.from > next.to) {
      if (patch.from !== undefined) next.to = next.from; else next.from = next.to;
    }
    onChange(next);
  };

  const body = (
    <div className="space-y-3 p-2 max-md:px-5 max-md:pb-5">
      <div role="group" aria-label="Fecha a filtrar" className="seg w-full">
        {FIELDS.map((f) => (
          <button key={f.id} type="button" aria-pressed={field === f.id} className="flex-1" onClick={() => set({ field: f.id })}>
            {f.label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-zinc-500">
          Desde
          <input type="date" className="w-full rounded-lg border border-zinc-200 px-2 py-1.5 text-sm text-zinc-900" value={from} max={to || undefined} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="space-y-1 text-xs text-zinc-500">
          Hasta
          <input type="date" className="w-full rounded-lg border border-zinc-200 px-2 py-1.5 text-sm text-zinc-900" value={to} min={from || undefined} onChange={(e) => set({ to: e.target.value })} />
        </label>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button key={p.label} type="button" className="pill" onClick={() => { const [f, t] = p.range(); set({ from: f, to: t }); }}>
            {p.label}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div ref={ref} className="relative shrink-0">
      <span data-active={active} className={`pill ${active ? 'pr-1' : ''}`}>
        <button
          ref={btn}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="-my-1 inline-flex items-center gap-1.5 rounded-full py-1 outline-offset-4"
        >
          <CalendarRange {...icon} />
          {active ? <span className="max-w-[14rem] truncate"><span className="sr-only">Fechas: </span>{fieldLabel} · {summary}</span> : 'Fechas'}
          {!active && <ChevronDown size={14} strokeWidth={1.5} aria-hidden />}
        </button>
        {active && (
          <button type="button" onClick={() => onChange({ field, from: '', to: '' })} aria-label="Quitar filtro fechas" className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-indigo-200/60">
            <X size={14} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      </span>
      {open && !sheet && <div className="popover !w-72" role="dialog" aria-label="Rango de fechas">{body}</div>}
      {open && sheet && (
        <Dialog variant="bottom" labelledBy={titleId} onClose={close}>
          <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3">
            <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold tracking-tight"><CalendarRange {...icon} className="text-accent" /> Fechas</h2>
            <button type="button" onClick={close} aria-label="Cerrar" className="btn-ghost btn-icon btn-sm -mr-2"><X {...icon} /></button>
          </div>
          <div className="pt-3">{body}</div>
        </Dialog>
      )}
    </div>
  );
}
