'use client';

import { CalendarCheck, Check, Mail, Phone, RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { icon } from '@/lib/icons';
import {
  APPOINTMENT_STATUS_META, appointmentDate, appointmentTime, listAppointments, setAppointmentStatus,
  type Appointment, type AppointmentStatus,
} from '@/lib/appointments';
import { useToast } from '@/lib/toast';
import { ConfirmDialog } from '../ConfirmDialog';
import { EmptyState } from '../EmptyState';
import { ListSkeleton } from '../Skeletons';

type Filter = AppointmentStatus | 'todas';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'solicitada', label: 'Solicitadas' },
  { id: 'aceptada', label: 'Aceptadas' },
  { id: 'cancelada', label: 'Canceladas' },
  { id: 'todas', label: 'Todas' },
];

function StatusPill({ status }: { status: AppointmentStatus }) {
  const s = APPOINTMENT_STATUS_META[status];
  return (
    <span className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs font-medium ${s.tone}`}>
      <s.icon size={14} strokeWidth={1.75} aria-hidden /> {s.label}
    </span>
  );
}

export function AppointmentsView() {
  const toast = useToast();
  const reqId = useRef(0);
  const [filter, setFilter] = useState<Filter>('solicitada');
  const [items, setItems] = useState<Appointment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<Appointment | null>(null);

  const load = useCallback(() => {
    const id = ++reqId.current;
    setItems(null);
    setError(null);
    listAppointments(filter === 'todas' ? undefined : filter)
      .then((r) => { if (id === reqId.current) setItems(r); })
      .catch((e) => { if (id === reqId.current) setError((e as Error).message || 'No se pudieron cargar las citas'); });
  }, [filter]);

  useEffect(() => { load(); }, [load]);

  async function change(a: Appointment, status: 'aceptada' | 'cancelada') {
    setBusyId(a.id);
    try {
      const updated = await setAppointmentStatus(a.id, status);
      setItems((cur) => {
        if (!cur) return cur;
        // fuera del filtro activo, la cita desaparece de la lista
        if (filter !== 'todas' && updated.status !== filter) return cur.filter((x) => x.id !== a.id);
        return cur.map((x) => (x.id === a.id ? updated : x));
      });
      toast(status === 'aceptada' ? 'Cita aceptada; se avisó al cliente' : 'Cita cancelada; se avisó al cliente', 'success');
      setCancelling(null);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">Citas</h1>

      <div role="group" aria-label="Estado" className="seg max-w-xl">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
        ))}
      </div>

      {error ? (
        <EmptyState
          icon={CalendarCheck}
          tone="neutral"
          title="No se pudieron cargar las citas"
          action={<button type="button" className="btn" onClick={load}><RefreshCw {...icon} /> Reintentar</button>}
        >
          {error}
        </EmptyState>
      ) : items === null ? (
        <ListSkeleton />
      ) : items.length === 0 ? (
        <EmptyState icon={CalendarCheck} title={filter === 'todas' ? 'Aún no hay citas' : `No hay citas ${FILTERS.find((f) => f.id === filter)!.label.toLowerCase()}`}>
          Las citas que pidan tus clientes desde el sitio aparecerán aquí.
        </EmptyState>
      ) : (
        <ul className="card-surface divide-y divide-zinc-100 overflow-hidden">
          {items.map((a) => {
            const cancelled = a.status === 'cancelada';
            const busy = busyId === a.id;
            return (
              <li key={a.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start">
                <div className="w-28 shrink-0 tabular-nums">
                  <p className={`text-sm font-medium capitalize ${cancelled ? 'text-zinc-500' : 'text-zinc-900'}`}>{appointmentDate(a.startAt)}</p>
                  <p className="text-xs text-zinc-600">{appointmentTime(a.startAt)} – {appointmentTime(a.endAt)}</p>
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-sm font-medium ${cancelled ? 'text-zinc-500 line-through' : 'text-zinc-900'}`}>{a.clientName}</span>
                    <StatusPill status={a.status} />
                    {a.origin === 'external' && (
                      <span className="inline-flex h-6 items-center rounded-full bg-zinc-100 px-2.5 text-xs font-medium text-zinc-700">Externa</span>
                    )}
                  </div>
                  <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-600">
                    <a href={`mailto:${a.clientEmail}`} className="inline-flex items-center gap-1 hover:text-accent hover:underline"><Mail size={14} strokeWidth={1.5} aria-hidden /> {a.clientEmail}</a>
                    {a.clientPhone && (
                      <a href={`tel:${a.clientPhone}`} className="inline-flex items-center gap-1 hover:text-accent hover:underline"><Phone size={14} strokeWidth={1.5} aria-hidden /> {a.clientPhone}</a>
                    )}
                  </p>
                  {a.description && <p className="whitespace-pre-line break-words text-sm text-zinc-700">{a.description}</p>}
                </div>
                {a.status !== 'cancelada' && (
                  <div className="flex shrink-0 gap-2">
                    {a.status === 'solicitada' && (
                      <button type="button" className="btn-accent btn-sm" disabled={busy} onClick={() => change(a, 'aceptada')}>
                        <Check {...icon} /> {busy ? 'Un momento…' : 'Aceptar'}
                      </button>
                    )}
                    <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setCancelling(a)}>
                      <X {...icon} /> Cancelar
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {cancelling && (
        <ConfirmDialog
          title="¿Cancelar esta cita?"
          tone="danger"
          confirmLabel="Cancelar cita"
          busyLabel="Cancelando…"
          busy={busyId === cancelling.id}
          onConfirm={() => change(cancelling, 'cancelada')}
          onCancel={() => setCancelling(null)}
        >
          Se avisará por correo a {cancelling.clientName} y se quitará el evento del calendario. Esta acción no se puede deshacer.
        </ConfirmDialog>
      )}
    </div>
  );
}
