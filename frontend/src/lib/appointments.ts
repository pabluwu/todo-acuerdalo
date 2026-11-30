import { CalendarCheck, CircleCheck, CircleX, type LucideIcon } from 'lucide-react';
import { api } from './api';

export type AppointmentStatus = 'solicitada' | 'aceptada' | 'cancelada';
export type AppointmentOrigin = 'external' | 'internal';

export interface Appointment {
  id: string;
  eventId: string | null;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  description: string;
  startAt: string;
  endAt: string;
  status: AppointmentStatus;
  origin: AppointmentOrigin;
  statusChangedAt: string | null;
  statusChangedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export const APPOINTMENT_STATUSES: AppointmentStatus[] = ['solicitada', 'aceptada', 'cancelada'];

export const APPOINTMENT_STATUS_META: Record<AppointmentStatus, { label: string; tone: string; icon: LucideIcon }> = {
  solicitada: { label: 'Solicitada', tone: 'border-amber-200 bg-amber-50 text-amber-800', icon: CalendarCheck },
  aceptada: { label: 'Aceptada', tone: 'border-emerald-200 bg-emerald-50 text-emerald-800', icon: CircleCheck },
  cancelada: { label: 'Cancelada', tone: 'border-zinc-200 bg-zinc-50 text-zinc-600', icon: CircleX },
};

const TZ = 'America/Santiago';
export const appointmentDate = (iso: string) =>
  new Date(iso).toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });
export const appointmentTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ });

export function listAppointments(status?: AppointmentStatus) {
  return api<Appointment[]>(`/appointments${status ? `?status=${status}` : ''}`);
}

export function setAppointmentStatus(id: string, status: 'aceptada' | 'cancelada') {
  return api<Appointment>(`/appointments/${id}/status`, { method: 'PATCH', body: { status } });
}
