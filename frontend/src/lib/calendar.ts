import type { CalendarEvent, RecurrenceRule } from './types';

/**
 * Colores de evento y de persona. Las clases `ev-c-*` viven en globals.css
 * y definen --ev-bg, --ev-bd, --ev-fg y --ev-dot.
 */
export const EVENT_COLORS = [
  { id: 'accent', label: 'Índigo' },
  { id: 'emerald', label: 'Verde' },
  { id: 'amber', label: 'Ámbar' },
  { id: 'rose', label: 'Rosa' },
  { id: 'sky', label: 'Celeste' },
  { id: 'zinc', label: 'Gris' },
] as const;

/** Colores para distinguir agendas cuando hay varias personas seleccionadas. */
export const PERSON_COLORS = ['accent', 'emerald', 'amber', 'rose', 'sky', 'violet', 'orange', 'teal'] as const;

export const REMINDERS: { value: number | null; label: string }[] = [
  { value: null, label: 'Sin recordatorio' },
  { value: 5, label: '5 minutos antes' },
  { value: 15, label: '15 minutos antes' },
  { value: 30, label: '30 minutos antes' },
  { value: 60, label: '1 hora antes' },
  { value: 1440, label: '1 día antes' },
];

export type CalView = 'month' | 'week' | 'day';

export const pad = (n: number) => String(n).padStart(2, '0');

/** yyyy-mm-dd en hora local */
export function localDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseLocalDate(s: string | null | undefined): Date | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return isNaN(date.getTime()) ? null : date;
}

/** Los eventos de día completo se guardan como medianoche UTC con fin exclusivo. */
export function utcDayIso(localDay: Date): string {
  return new Date(Date.UTC(localDay.getFullYear(), localDay.getMonth(), localDay.getDate())).toISOString();
}
export const utcDateStr = (iso: string) => iso.slice(0, 10);

export function addDaysStr(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export const timeStr = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

const longDay = (d: Date, tz?: 'UTC') =>
  d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', ...(tz ? { timeZone: tz } : {}) });

/** Texto legible del horario de un evento, en la hora local del navegador. */
export function eventWhen(e: Pick<CalendarEvent, 'startAt' | 'endAt' | 'allDay'>): string {
  const s = new Date(e.startAt);
  const en = new Date(e.endAt);
  if (e.allDay) {
    const last = new Date(Math.max(s.getTime(), en.getTime() - 1));
    const a = longDay(s, 'UTC');
    const b = longDay(last, 'UTC');
    return a === b ? `${a} · todo el día` : `${a} – ${b}`;
  }
  const sameDay = localDateStr(s) === localDateStr(en);
  return sameDay
    ? `${longDay(s)} · ${timeStr(s)} – ${timeStr(en)}`
    : `${longDay(s)} ${timeStr(s)} – ${longDay(en)} ${timeStr(en)}`;
}

/** Hora corta para listas: "10:00 – 11:00" o "Todo el día". */
export function eventClock(e: Pick<CalendarEvent, 'startAt' | 'endAt' | 'allDay'>): string {
  if (e.allDay) return 'Todo el día';
  return `${timeStr(new Date(e.startAt))} – ${timeStr(new Date(e.endAt))}`;
}

/** ¿El evento toca el día local `day` (yyyy-mm-dd)? */
export function eventOnDay(e: Pick<CalendarEvent, 'startAt' | 'endAt' | 'allDay'>, day: string): boolean {
  if (e.allDay) return utcDateStr(e.startAt) <= day && day < utcDateStr(e.endAt);
  const start = parseLocalDate(day)!;
  const next = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  const s = new Date(e.startAt).getTime();
  const en = new Date(e.endAt).getTime();
  return s < next.getTime() && (en > start.getTime() || (s === en && s >= start.getTime()));
}

export function reminderLabel(min: number | null): string {
  return REMINDERS.find((r) => r.value === min)?.label ?? 'Sin recordatorio';
}

export function isEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

const CAL_TZ = 'America/Santiago';
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
/** Orden de los chips: lunes primero. */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const WEEKDAY_CHIPS = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];
export const weekdayName = (i: number) => WEEKDAYS[i];

/** Día de la semana (0 = domingo) y día del mes de un inicio, que puede ser "yyyy-mm-dd" (fecha local ya elegida) o un instante. */
export function startParts(start: string | Date): { weekday: number; day: number } {
  if (typeof start === 'string' && /^\d{4}-\d{2}-\d{2}/.test(start) && start.length === 10) {
    const [y, m, d] = start.split('-').map(Number);
    return { weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay(), day: d };
  }
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: CAL_TZ, weekday: 'short', day: 'numeric' }).formatToParts(new Date(start));
  const wd = parts.find((p) => p.type === 'weekday')!.value;
  return { weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wd), day: Number(parts.find((p) => p.type === 'day')!.value) };
}

function listEs(items: string[]): string {
  return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

/** Regla de repetición en español: "Todos los lunes hasta el 30 de marzo", "Cada 2 semanas el lunes y miércoles", "Cada mes el día 9, 10 veces". */
export function describeRecurrence(rule: RecurrenceRule, start: string | Date): string {
  const { weekday, day } = startParts(start);
  const n = rule.interval;
  let text: string;
  if (rule.freq === 'daily') {
    text = n === 1 ? 'Todos los días' : `Cada ${n} días`;
  } else if (rule.freq === 'weekly') {
    const days = [...(rule.byWeekday?.length ? rule.byWeekday : [weekday])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    text = n === 1 ? `Todos los ${listEs(days.map((d) => (d === 0 || d === 6 ? `${weekdayName(d)}s` : weekdayName(d))))}` : `Cada ${n} semanas el ${listEs(days.map(weekdayName))}`;
  } else {
    text = n === 1 ? `Cada mes el día ${day}` : `Cada ${n} meses el día ${day}`;
  }
  if (rule.until) {
    const d = parseLocalDate(rule.until);
    if (d) {
      const withYear = d.getFullYear() !== new Date().getFullYear();
      text += ` hasta el ${d.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) })}`;
    }
  } else if (rule.count) {
    text += `, ${rule.count} ${rule.count === 1 ? 'vez' : 'veces'}`;
  }
  return text;
}
