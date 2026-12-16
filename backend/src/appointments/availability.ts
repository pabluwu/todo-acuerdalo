import { rangeOverlaps } from '../events/event-changes';
import { tzOffset, zonedMidnight, zonedTime } from '../scheduler/weekly-summary';

export interface AppointmentConfig {
  timeZone: string;
  /** Minutos desde la medianoche local en que empieza y termina la jornada. */
  dayStartMin: number;
  dayEndMin: number;
  slotMinutes: number;
  /** Días hacia adelante (desde mañana) que se ofrecen. */
  windowDays: number;
  /** Horas mínimas de anticipación: un bloque que empieza antes de ahora + este valor no se ofrece ni se reserva. */
  minNoticeHours: number;
}

export const DEFAULT_APPOINTMENT_CONFIG: AppointmentConfig = {
  timeZone: 'America/Santiago',
  dayStartMin: 9 * 60,
  dayEndMin: 18 * 60,
  slotMinutes: 60,
  windowDays: 30,
  minNoticeHours: 24,
};

function parseClock(value: string | undefined, fallback: number): number {
  const m = value?.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  const min = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) <= 24 && Number(m[2]) < 60 ? min : fallback;
}

function parsePositive(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Lee la configuración desde las variables de entorno; los valores inválidos caen al predeterminado. */
export function readAppointmentConfig(get: (key: string) => string | undefined): AppointmentConfig {
  const d = DEFAULT_APPOINTMENT_CONFIG;
  const cfg: AppointmentConfig = {
    timeZone: get('APP_TIMEZONE') || d.timeZone,
    dayStartMin: parseClock(get('APPOINTMENT_DAY_START'), d.dayStartMin),
    dayEndMin: parseClock(get('APPOINTMENT_DAY_END'), d.dayEndMin),
    slotMinutes: parsePositive(get('APPOINTMENT_SLOT_MINUTES'), d.slotMinutes),
    windowDays: parsePositive(get('APPOINTMENT_WINDOW_DAYS'), d.windowDays),
    minNoticeHours: parsePositive(get('APPOINTMENT_MIN_NOTICE_HOURS'), d.minNoticeHours),
  };
  return cfg.dayEndMin > cfg.dayStartMin ? cfg : { ...cfg, dayStartMin: d.dayStartMin, dayEndMin: d.dayEndMin };
}

export interface Slot {
  start: Date;
  end: Date;
}

export interface DaySlots<T = Slot> {
  /** Fecha local YYYY-MM-DD. */
  date: string;
  slots: T[];
}

/** Evento del calendario reducido a lo que importa para la disponibilidad. */
export interface BusyEvent {
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  participantIds: string[];
}

export interface BusyAppointment {
  startAt: Date;
  endAt: Date;
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}

/** Año, mes (0-11) y día locales de un instante en la zona. */
function localYmd(date: Date, timeZone: string) {
  const local = new Date(date.getTime() + tzOffset(date, timeZone));
  return { y: local.getUTCFullYear(), m: local.getUTCMonth(), d: local.getUTCDate() };
}

/** Límites del rango de fechas ofrecido: desde la medianoche de mañana hasta la de hoy + windowDays + 1. */
export function windowBounds(now: Date, cfg: AppointmentConfig): { from: Date; to: Date } {
  const { y, m, d } = localYmd(now, cfg.timeZone);
  return { from: zonedMidnight(y, m, d + 1, cfg.timeZone), to: zonedMidnight(y, m, d + cfg.windowDays + 1, cfg.timeZone) };
}

/** Instante más temprano en que puede empezar un bloque reservable: ahora + minNoticeHours (inclusive). */
export function earliestStart(now: Date, cfg: AppointmentConfig): Date {
  return new Date(now.getTime() + cfg.minNoticeHours * 3_600_000);
}

/**
 * Todos los bloques posibles (sin considerar ocupación ni anticipación mínima): lunes a viernes,
 * desde mañana hasta hoy + windowDays. El día en curso nunca se ofrece. Solo días con al menos un bloque.
 */
export function generateSlots(now: Date, cfg: AppointmentConfig): DaySlots[] {
  const { y, m, d } = localYmd(now, cfg.timeZone);
  const days: DaySlots[] = [];
  for (let i = 1; i <= cfg.windowDays; i++) {
    const day = new Date(Date.UTC(y, m, d + i));
    const weekday = day.getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const slots: Slot[] = [];
    for (let min = cfg.dayStartMin; min + cfg.slotMinutes <= cfg.dayEndMin; min += cfg.slotMinutes) {
      const end = min + cfg.slotMinutes;
      slots.push({
        start: zonedTime(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), Math.floor(min / 60), min % 60, cfg.timeZone),
        end: zonedTime(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), Math.floor(end / 60), end % 60, cfg.timeZone),
      });
    }
    if (slots.length > 0) {
      days.push({ date: `${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}`, slots });
    }
  }
  return days;
}

/**
 * Intervalo que un evento ocupa para sus participantes. Los eventos de todo el día se guardan
 * como medianoche UTC con fin exclusivo y bloquean los días locales completos que cubren.
 */
function busyInterval(e: BusyEvent, timeZone: string): { start: Date; end: Date } {
  if (!e.allDay) return { start: new Date(e.startAt), end: new Date(e.endAt) };
  const s = new Date(e.startAt);
  const en = new Date(e.endAt);
  const last = en.getTime() > s.getTime() ? en : new Date(s.getTime() + 86_400_000);
  return {
    start: zonedMidnight(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate(), timeZone),
    end: zonedMidnight(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate(), timeZone),
  };
}

/**
 * Bloques disponibles: un bloque se ofrece si al menos un usuario activo no tiene un evento
 * que se solape y ninguna cita activa lo ocupa. Se descartan los bloques que empiezan antes de
 * ahora + minNoticeHours (uno que empieza justo en ese instante sí se ofrece). Solo devuelve días con bloques libres.
 */
export function computeAvailability(
  now: Date,
  cfg: AppointmentConfig,
  userIds: string[],
  events: BusyEvent[],
  appointments: BusyAppointment[],
): DaySlots[] {
  const busyByUser = new Map<string, { start: Date; end: Date }[]>(userIds.map((id) => [id, []]));
  for (const e of events) {
    const interval = busyInterval(e, cfg.timeZone);
    for (const id of e.participantIds) busyByUser.get(id)?.push(interval);
  }
  const taken = appointments.map((a) => ({ start: new Date(a.startAt), end: new Date(a.endAt) }));
  const overlaps = (list: { start: Date; end: Date }[], s: Slot) => list.some((b) => rangeOverlaps(b.start, b.end, s.start, s.end));

  const earliest = earliestStart(now, cfg).getTime();
  const result: DaySlots[] = [];
  for (const day of generateSlots(now, cfg)) {
    const slots = day.slots.filter((s) => {
      if (s.start.getTime() < earliest) return false;
      if (overlaps(taken, s)) return false;
      return [...busyByUser.values()].some((busy) => !overlaps(busy, s));
    });
    if (slots.length > 0) result.push({ date: day.date, slots });
  }
  return result;
}
