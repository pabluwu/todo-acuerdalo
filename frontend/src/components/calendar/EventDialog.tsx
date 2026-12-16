'use client';

import { Check, Clock, Repeat, X } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { api, fromLocalInput, toLocalInput } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import {
  addDaysStr, describeRecurrence, eventClock, EVENT_COLORS, localDateStr, pad, REMINDERS, startParts, utcDateStr,
  WEEKDAY_CHIPS, WEEKDAY_ORDER, weekdayName,
} from '@/lib/calendar';
import { icon } from '@/lib/icons';
import type { CalendarEvent, RecurrenceRule, SeriesScope, UserLite } from '@/lib/types';
import { AssigneePicker } from '../AssigneePicker';
import { Dialog } from '../Dialog';
import { Field } from '../Field';
import { ContactPicker, type ContactValue } from './ContactPicker';
import { SeriesScopeDialog } from './SeriesScopeDialog';

export interface EventDraft {
  start: Date;
  /** Fin exclusivo cuando allDay */
  end: Date;
  allDay: boolean;
}

type Conflicts = Record<string, { id: string; title: string; startAt: string; endAt: string }[]>;

function defaultDraft(): EventDraft {
  const s = new Date();
  s.setMinutes(0, 0, 0);
  s.setHours(s.getHours() + 1);
  return { start: s, end: new Date(s.getTime() + 3600_000), allDay: false };
}

type RepeatMode = 'none' | 'daily' | 'weekly' | 'monthly' | 'custom';
type EndMode = 'never' | 'until' | 'count';
type Freq = RecurrenceRule['freq'];

const FREQ_LABELS: Record<Freq, [string, string]> = { daily: ['día', 'días'], weekly: ['semana', 'semanas'], monthly: ['mes', 'meses'] };

/** Forma comparable de una regla: la semanal sin días toma el de la fecha de inicio. */
function normalizeRule(r: RecurrenceRule, start: string | Date): string {
  const wd = r.freq === 'weekly' ? [...(r.byWeekday?.length ? r.byWeekday : [startParts(start).weekday])].sort() : null;
  return JSON.stringify([r.freq, r.interval, wd, r.until ?? null, r.count ?? null]);
}

/** Modo del selector que corresponde a una regla ya guardada. */
function modeOf(r: RecurrenceRule | null, start: string | Date): RepeatMode {
  if (!r) return 'none';
  if (r.interval !== 1 || r.until || r.count) return 'custom';
  if (r.freq === 'weekly' && normalizeRule(r, start) !== normalizeRule({ freq: 'weekly', interval: 1 }, start)) return 'custom';
  return r.freq;
}

const dtInput = (d: Date) => `${localDateStr(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function EventDialog({
  users,
  event,
  draft,
  initialTitle,
  initialExternals,
  onClose,
  onSaved,
}: {
  users: UserLite[];
  event?: CalendarEvent | null;
  draft?: EventDraft | null;
  /** Valores de partida al crear (p. ej. desde la ficha de un cliente). */
  initialTitle?: string;
  initialExternals?: ContactValue[];
  onClose: () => void;
  onSaved: (e: CalendarEvent) => void;
}) {
  const { user } = useAuth();
  const marketing = user?.role === 'marketing'; // no ve contactos externos
  const headingId = useId();
  const editing = !!event;
  const init = useMemo(() => draft ?? defaultDraft(), [draft]);

  const [title, setTitle] = useState(event?.title ?? initialTitle ?? '');
  const [allDay, setAllDay] = useState(event?.allDay ?? init.allDay);
  const [start, setStart] = useState(() => {
    if (event) return event.allDay ? utcDateStr(event.startAt) : toLocalInput(event.startAt);
    return init.allDay ? localDateStr(init.start) : dtInput(init.start);
  });
  const [end, setEnd] = useState(() => {
    if (event) return event.allDay ? addDaysStr(utcDateStr(event.endAt), -1) : toLocalInput(event.endAt);
    if (init.allDay) return localDateStr(new Date(init.end.getTime() - 1));
    return dtInput(init.end);
  });
  const [location, setLocation] = useState(event?.location ?? '');
  const [description, setDescription] = useState(event?.description ?? '');
  const [color, setColor] = useState(event?.color ?? 'accent');
  const [reminder, setReminder] = useState<number | null>(event?.reminderMinutes ?? null);
  const [participants, setParticipants] = useState<string[]>(event ? event.participants.map((p) => p.id) : user ? [user.id] : []);
  const [externals, setExternals] = useState<ContactValue[]>(event?.externalContacts.map((c) => ({ ...c })) ?? initialExternals ?? []);
  const originalRule = event?.recurrence ?? null;
  const [repeat, setRepeat] = useState<RepeatMode>(() => (event ? modeOf(originalRule, event.startAt) : 'none'));
  const [freq, setFreq] = useState<Freq>(originalRule?.freq ?? 'weekly');
  const [interval, setIntervalN] = useState(String(originalRule?.interval ?? 1));
  const [weekdays, setWeekdays] = useState<number[] | null>(originalRule?.byWeekday?.length ? originalRule.byWeekday : null);
  const [endMode, setEndMode] = useState<EndMode>(originalRule?.until ? 'until' : originalRule?.count ? 'count' : 'never');
  const [endDate, setEndDate] = useState(originalRule?.until ?? '');
  const [endCount, setEndCount] = useState(String(originalRule?.count ?? 10));
  const [askScope, setAskScope] = useState(false);
  const [conflicts, setConflicts] = useState<Conflicts>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function toggleAllDay(on: boolean) {
    setAllDay(on);
    if (on) {
      setStart(start.slice(0, 10));
      setEnd(end.slice(0, 10));
    } else {
      setStart(`${start.slice(0, 10)}T09:00`);
      setEnd(`${end.slice(0, 10)}T10:00`);
    }
  }

  // al mover el inicio, el fin conserva la duración
  function changeStart(v: string) {
    if (v && start && end) {
      const a = allDay ? new Date(`${start}T00:00`) : new Date(start);
      const b = allDay ? new Date(`${end}T00:00`) : new Date(end);
      const next = allDay ? new Date(`${v}T00:00`) : new Date(v);
      if (!isNaN(a.getTime()) && !isNaN(b.getTime()) && !isNaN(next.getTime()) && b >= a) {
        const moved = new Date(next.getTime() + (b.getTime() - a.getTime()));
        setEnd(allDay ? localDateStr(moved) : dtInput(moved));
      }
    }
    setStart(v);
  }

  const range = useMemo(() => {
    if (!start || !end) return null;
    const s = allDay ? new Date(`${start}T00:00`) : new Date(start);
    const e = allDay ? new Date(`${addDaysStr(end, 1)}T00:00`) : new Date(end);
    if (isNaN(s.getTime()) || isNaN(e.getTime())) return null;
    return { s, e, invalid: allDay ? end < start : e < s };
  }, [start, end, allDay]);

  // aviso de "ocupado": consulta los choques de los participantes con este horario
  const participantKey = [...participants].sort().join(',');
  useEffect(() => {
    if (!range || range.invalid || participants.length === 0) { setConflicts({}); return; }
    const q = new URLSearchParams({ userIds: participantKey, startAt: range.s.toISOString(), endAt: range.e.toISOString() });
    if (event) q.set('excludeId', event.id);
    let cancelled = false;
    const t = setTimeout(() => {
      api<Conflicts>(`/events/conflicts?${q}`).then((c) => !cancelled && setConflicts(c)).catch(() => undefined);
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [participantKey, range?.s.getTime(), range?.e.getTime(), range?.invalid, event?.id]);

  const startDay = start.slice(0, 10);
  const startWd = startParts(startDay).weekday;
  const selectedWd = weekdays ?? [startWd];

  const rule = useMemo<RecurrenceRule | null>(() => {
    if (repeat === 'none') return null;
    if (repeat === 'daily' || repeat === 'monthly') return { freq: repeat, interval: 1 };
    if (repeat === 'weekly') return { freq: 'weekly', interval: 1, byWeekday: [startWd] };
    const r: RecurrenceRule = { freq, interval: Math.min(52, Math.max(1, Math.floor(Number(interval)) || 1)) };
    if (freq === 'weekly') r.byWeekday = [...selectedWd].sort();
    if (endMode === 'until' && endDate) r.until = endDate;
    if (endMode === 'count') r.count = Math.min(500, Math.max(1, Math.floor(Number(endCount)) || 1));
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repeat, freq, interval, weekdays, endMode, endDate, endCount, startWd]);

  const summary = rule ? describeRecurrence(rule, startDay) : '';
  const ruleSig = (r: RecurrenceRule | null, st: string | Date) => (r ? normalizeRule(r, st) : 'none');
  const ruleChanged = ruleSig(rule, startDay) !== ruleSig(originalRule, event?.startAt ?? startDay);

  function toggleWeekday(d: number) {
    const next = selectedWd.includes(d) ? selectedWd.filter((x) => x !== d) : [...selectedWd, d];
    if (next.length > 0) setWeekdays(next);
  }

  const busyList = users.filter((u) => conflicts[u.id]?.length);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!range) return setError('Completa las fechas del evento.');
    if (range.invalid) return setError('El fin no puede ser anterior al inicio.');
    if (repeat === 'custom' && endMode === 'until' && !endDate) return setError('Elige la fecha en que termina la repetición.');
    if (repeat === 'custom' && endMode === 'until' && endDate < startDay) return setError('La repetición no puede terminar antes del inicio.');
    if (editing && event?.seriesId) { setError(''); setAskScope(true); return; }
    void save();
  }

  async function save(scope?: SeriesScope) {
    if (!range) return;
    setBusy(true);
    setError('');
    const body = {
      title,
      description,
      location,
      allDay,
      color,
      reminderMinutes: reminder,
      startAt: allDay ? `${start}T00:00:00.000Z` : fromLocalInput(start),
      endAt: allDay ? `${addDaysStr(end, 1)}T00:00:00.000Z` : fromLocalInput(end),
      participantIds: participants,
      ...(marketing ? {} : { externalContacts: externals.map((c) => (c.id ? { id: c.id } : { name: c.name, email: c.email ?? '' })) }),
      ...(event?.seriesId ? (scope && scope !== 'this' ? { recurrence: rule } : {}) : rule ? { recurrence: rule } : {}),
    };
    try {
      const path = editing ? `/events/${event!.id}${scope ? `?scope=${scope}` : ''}` : '/events';
      const saved = await api<CalendarEvent>(path, { method: editing ? 'PATCH' : 'POST', body });
      onSaved(saved);
    } catch (err) {
      setAskScope(false);
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const dateType = allDay ? 'date' : 'datetime-local';

  return (
    <>
      <Dialog variant="form" labelledBy={headingId} onClose={onClose}>
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-100 px-5 py-3 sm:px-6">
          <h2 id={headingId} className="text-base font-semibold tracking-tight">{editing ? 'Editar evento' : 'Nuevo evento'}</h2>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="btn-ghost btn-icon btn-sm -mr-2"><X {...icon} /></button>
        </div>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
            <Field label="Título">
              {(p) => <input {...p} autoFocus required maxLength={300} className="w-full" placeholder="Por ejemplo, Reunión de seguimiento" value={title} onChange={(e) => setTitle(e.target.value)} />}
            </Field>

            <div className="space-y-3">
              <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-zinc-700">
                <input type="checkbox" className="h-3.5 w-3.5 accent-indigo-600" checked={allDay} onChange={(e) => toggleAllDay(e.target.checked)} />
                Todo el día
              </label>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Inicio">
                  {(p) => <input {...p} type={dateType} required className="w-full" value={start} onChange={(e) => changeStart(e.target.value)} />}
                </Field>
                <Field label="Fin" error={range?.invalid ? 'El fin no puede ser anterior al inicio.' : undefined}>
                  {(p) => <input {...p} type={dateType} required min={start || undefined} className="w-full" value={end} onChange={(e) => setEnd(e.target.value)} />}
                </Field>
              </div>
            </div>

            <div className="space-y-3">
              <Field label="Repetir">
                {(p) => (
                  <select {...p} className="w-full" value={repeat} onChange={(e) => setRepeat(e.target.value as RepeatMode)}>
                    <option value="none">No se repite</option>
                    <option value="daily">Cada día</option>
                    <option value="weekly">Cada semana el {weekdayName(startWd)}</option>
                    <option value="monthly">Cada mes el día {startParts(startDay).day}</option>
                    <option value="custom">Personalizado…</option>
                  </select>
                )}
              </Field>
              {repeat === 'custom' && (
                <div className="space-y-4 rounded-lg border border-zinc-200 bg-stone-50/60 p-3.5">
                  <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-700">
                    <label htmlFor={`${headingId}-interval`}>Cada</label>
                    <input id={`${headingId}-interval`} type="number" min={1} max={52} inputMode="numeric" className="w-16 tabular-nums" value={interval} onChange={(e) => setIntervalN(e.target.value)} />
                    <select aria-label="Unidad" value={freq} onChange={(e) => setFreq(e.target.value as Freq)}>
                      {(Object.keys(FREQ_LABELS) as Freq[]).map((f) => <option key={f} value={f}>{FREQ_LABELS[f][Number(interval) === 1 ? 0 : 1]}</option>)}
                    </select>
                  </div>
                  {freq === 'weekly' && (
                    <div>
                      <span id={`${headingId}-wd`} className="mb-1.5 block text-xs text-zinc-600">Se repite el</span>
                      <div role="group" aria-labelledby={`${headingId}-wd`} className="flex gap-1.5">
                        {WEEKDAY_ORDER.map((d) => (
                          <button
                            key={d}
                            type="button"
                            aria-pressed={selectedWd.includes(d)}
                            aria-label={weekdayName(d)}
                            title={weekdayName(d)}
                            onClick={() => toggleWeekday(d)}
                            className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-medium transition-colors ${selectedWd.includes(d) ? 'bg-accent text-white' : 'bg-white text-zinc-600 ring-1 ring-inset ring-zinc-300 hover:bg-zinc-100'}`}
                          >
                            {WEEKDAY_CHIPS[d]}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="space-y-2 text-sm text-zinc-700">
                    <span className="block text-xs text-zinc-600">Termina</span>
                    <label className="flex items-center gap-2"><input type="radio" name={`${headingId}-end`} className="h-3.5 w-3.5 accent-indigo-600" checked={endMode === 'never'} onChange={() => setEndMode('never')} /> Nunca</label>
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-2"><input type="radio" name={`${headingId}-end`} className="h-3.5 w-3.5 accent-indigo-600" checked={endMode === 'until'} onChange={() => setEndMode('until')} /> El</label>
                      <input type="date" aria-label="Fecha de término" min={startDay} disabled={endMode !== 'until'} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-2"><input type="radio" name={`${headingId}-end`} className="h-3.5 w-3.5 accent-indigo-600" checked={endMode === 'count'} onChange={() => setEndMode('count')} /> Después de</label>
                      <input type="number" min={1} max={500} inputMode="numeric" aria-label="Número de veces" className="w-20 tabular-nums" disabled={endMode !== 'count'} value={endCount} onChange={(e) => setEndCount(e.target.value)} />
                      <span>veces</span>
                    </div>
                  </div>
                </div>
              )}
              {summary && <p className="flex items-center gap-1.5 text-xs text-zinc-600"><Repeat size={13} strokeWidth={1.5} aria-hidden className="shrink-0" /> {summary}</p>}
            </div>

            <Field label="Participantes">
              {(p) => <AssigneePicker id={p.id} users={users} value={participants} onCommit={setParticipants} placeholder="Sin participantes" />}
            </Field>
            {busyList.length > 0 && (
              <div role="status" className="-mt-2 space-y-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {busyList.map((u) => (
                  <p key={u.id} className="flex items-start gap-1.5">
                    <Clock {...icon} size={14} className="mt-px shrink-0" />
                    <span><strong className="font-medium">{u.name}</strong> ya tiene {conflicts[u.id].map((c) => `«${c.title}» (${eventClock({ ...c, allDay: false })})`).join(', ')}</span>
                  </p>
                ))}
              </div>
            )}

            {!marketing && (
              <Field label="Personas externas" hint="Solo para seguimiento; no recibe correos.">
                {(p) => <ContactPicker id={p.id} value={externals} onChange={setExternals} />}
              </Field>
            )}

            <Field label="Lugar">
              {(p) => <input {...p} maxLength={300} className="w-full" placeholder="Sala, enlace o dirección" value={location} onChange={(e) => setLocation(e.target.value)} />}
            </Field>
            <Field label="Descripción">
              {(p) => <textarea {...p} rows={3} className="w-full resize-none" value={description} onChange={(e) => setDescription(e.target.value)} />}
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Recordatorio" hint="Por correo, solo a los participantes del equipo.">
                {(p) => (
                  <select {...p} className="w-full" value={reminder ?? ''} onChange={(e) => setReminder(e.target.value ? Number(e.target.value) : null)}>
                    {REMINDERS.map((r) => <option key={r.label} value={r.value ?? ''}>{r.label}</option>)}
                  </select>
                )}
              </Field>
              <div>
                <span id={`${headingId}-color`} className="mb-1 block text-xs text-zinc-600">Color</span>
                <div role="radiogroup" aria-labelledby={`${headingId}-color`} className="flex h-9 items-center gap-2">
                  {EVENT_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      role="radio"
                      aria-checked={color === c.id}
                      aria-label={c.label}
                      title={c.label}
                      onClick={() => setColor(c.id)}
                      className={`ev-c-${c.id} flex h-7 w-7 items-center justify-center rounded-full border transition-shadow ${color === c.id ? 'border-zinc-900 shadow-[0_0_0_2px_#fff_inset]' : 'border-transparent hover:border-zinc-300'}`}
                      style={{ background: 'var(--ev-dot)' }}
                    >
                      {color === c.id && <Check size={14} strokeWidth={2} aria-hidden className="text-white" />}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="shrink-0 border-t border-zinc-100 bg-white px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
            {error && <p role="alert" className="mb-2 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn" onClick={onClose}>Cancelar</button>
              <button className="btn-accent" disabled={busy || !title.trim()}>{busy ? 'Guardando…' : editing ? 'Guardar cambios' : 'Crear evento'}</button>
            </div>
          </div>
        </form>
      </Dialog>
      {askScope && (
        <SeriesScopeDialog action="save" allowThis={!ruleChanged} busy={busy} onConfirm={(sc) => void save(sc)} onCancel={() => setAskScope(false)} />
      )}
    </>
  );
}
