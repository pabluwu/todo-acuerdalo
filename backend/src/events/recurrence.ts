import { BadRequestException } from '@nestjs/common';
import { tzOffset, zonedMidnight, zonedTime } from '../scheduler/weekly-summary';

/**
 * Expansión de reglas de repetición. Funciones puras, sin dependencias de fechas:
 * las repeticiones conservan la hora local de la zona (aunque cambie el horario de verano) y los
 * eventos de día completo (medianoche UTC, fin exclusivo) avanzan por días de calendario en UTC.
 */

export type RecurrenceFreq = 'daily' | 'weekly' | 'monthly';

export interface RecurrenceRule {
  freq: RecurrenceFreq;
  interval: number;
  /** 0 = domingo … 6 = sábado; solo semanal. */
  byWeekday?: number[] | null;
  /** Último día (fecha local, inclusive) 'YYYY-MM-DD'. Excluyente con `count`. */
  until?: string | null;
  count?: number | null;
}

export interface Occurrence {
  startAt: Date;
  endAt: Date;
}

/** Lo que viaja a las notificaciones para armar el .ics de una serie o de una ocurrencia suelta. */
export interface SeriesNotice {
  id: string;
  /** 'series': el .ics describe la serie (RRULE); 'occurrence': una sola ocurrencia (RECURRENCE-ID). */
  scope: 'series' | 'occurrence';
  rule: RecurrenceRule;
  anchorStartAt: string;
  anchorEndAt: string;
  exdates: string[];
  recurrenceId?: string;
}

/** Tope de seguridad de ocurrencias por generación. */
export const MAX_OCCURRENCES = 500;
const DAY = 86_400_000;
const MAX_ITERATIONS = 100_000;
const UNTIL_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

interface LocalParts {
  y: number;
  m: number;
  d: number;
  hh: number;
  mm: number;
  /** milisegundos dentro del minuto, para no perder precisión */
  rest: number;
}

function localParts(date: Date, tz: string, allDay: boolean): LocalParts {
  if (allDay) return { y: date.getUTCFullYear(), m: date.getUTCMonth(), d: date.getUTCDate(), hh: 0, mm: 0, rest: 0 };
  const t = date.getTime();
  const local = new Date(t + tzOffset(date, tz));
  return {
    y: local.getUTCFullYear(), m: local.getUTCMonth(), d: local.getUTCDate(),
    hh: local.getUTCHours(), mm: local.getUTCMinutes(), rest: ((t % 60_000) + 60_000) % 60_000,
  };
}

/** Día de calendario local como número (medianoche UTC de esa fecha); sirve para comparar días. */
export function localDayKey(date: Date, tz: string, allDay: boolean): number {
  const p = localParts(date, tz, allDay);
  return Date.UTC(p.y, p.m, p.d);
}

/** 'YYYY-MM-DD' de una clave de día. */
export function dayKeyToDate(key: number): string {
  return new Date(key).toISOString().slice(0, 10);
}

function parseUntil(until: string): number {
  const m = UNTIL_RE.exec(until);
  if (!m) throw new BadRequestException('Fecha de fin de repetición inválida');
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** Valida y deja la regla en su forma canónica (días únicos y ordenados; semanal con día por defecto). */
export function normalizeRule(rule: RecurrenceRule, startAt: Date, tz: string, allDay: boolean): RecurrenceRule {
  if (!['daily', 'weekly', 'monthly'].includes(rule.freq)) throw new BadRequestException('Frecuencia de repetición inválida');
  if (!Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > 52)
    throw new BadRequestException('El intervalo de repetición debe estar entre 1 y 52');
  const hasUntil = rule.until != null;
  const hasCount = rule.count != null;
  if (hasUntil && hasCount) throw new BadRequestException('Indica fecha de fin o número de repeticiones, no ambos');
  if (hasCount && (!Number.isInteger(rule.count) || rule.count! < 1 || rule.count! > MAX_OCCURRENCES))
    throw new BadRequestException(`El número de repeticiones debe estar entre 1 y ${MAX_OCCURRENCES}`);
  if (hasUntil && parseUntil(rule.until!) < localDayKey(startAt, tz, allDay))
    throw new BadRequestException('La repetición no puede terminar antes del inicio');
  let byWeekday: number[] | null = null;
  if (rule.freq === 'weekly') {
    const days = rule.byWeekday?.length ? rule.byWeekday : [new Date(localDayKey(startAt, tz, allDay)).getUTCDay()];
    if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new BadRequestException('Día de la semana inválido');
    byWeekday = [...new Set(days)].sort((a, b) => a - b);
  }
  return { freq: rule.freq, interval: rule.interval, byWeekday, until: rule.until ?? null, count: rule.count ?? null };
}

export interface ExpandOptions {
  tz: string;
  allDay: boolean;
  /** Último instante (inclusive) que se genera. */
  limit: Date;
  /** Solo se devuelven ocurrencias posteriores a este instante (igual cuentan para `count`). */
  after?: Date;
  /** Días locales (ver localDayKey) que no se devuelven: ocurrencias borradas o ya movidas. También cuentan para `count`. */
  skipDays?: Set<number>;
  /** Máximo de ocurrencias devueltas (por defecto 500). */
  max?: number;
}

/**
 * Ocurrencias de la regla a partir de la primera reunión (que es siempre la ocurrencia 0).
 * Semanal usa semanas que empiezan en lunes (WKST=MO). En mensual se saltan los meses sin ese día.
 */
export function expandRule(rule: RecurrenceRule, first: Occurrence, o: ExpandOptions): Occurrence[] {
  const { tz, allDay } = o;
  const max = o.max ?? MAX_OCCURRENCES;
  const p = localParts(first.startAt, tz, allDay);
  const startDay = Date.UTC(p.y, p.m, p.d);
  const duration = first.endAt.getTime() - first.startAt.getTime();
  const untilKey = rule.until ? parseUntil(rule.until) : Infinity;
  const maxCount = rule.count ?? Infinity;
  const out: Occurrence[] = [];
  let produced = 0;

  /** Devuelve false cuando hay que dejar de generar. */
  const emit = (dayKey: number, isFirst: boolean): boolean => {
    if (dayKey > untilKey || produced >= maxCount) return false;
    const dk = new Date(dayKey);
    const start = isFirst
      ? first.startAt
      : allDay
        ? dk
        : new Date(zonedTime(dk.getUTCFullYear(), dk.getUTCMonth(), dk.getUTCDate(), p.hh, p.mm, tz).getTime() + p.rest);
    if (start.getTime() > o.limit.getTime()) return false;
    produced++;
    if (o.after && start.getTime() <= o.after.getTime()) return true;
    if (o.skipDays?.has(dayKey)) return true;
    out.push({ startAt: start, endAt: new Date(start.getTime() + duration) });
    return out.length < max;
  };

  if (!emit(startDay, true)) return out;
  let iterations = 0;
  const step = rule.interval;

  if (rule.freq === 'daily') {
    for (let i = 1; iterations++ < MAX_ITERATIONS; i++) if (!emit(startDay + i * step * DAY, false)) break;
  } else if (rule.freq === 'weekly') {
    const startWd = new Date(startDay).getUTCDay();
    const days = [...(rule.byWeekday?.length ? rule.byWeekday : [startWd])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    const weekStart = startDay - ((startWd + 6) % 7) * DAY;
    outer: for (let w = 0; iterations++ < MAX_ITERATIONS; w++) {
      for (const wd of days) {
        const day = weekStart + (w * step * 7 + ((wd + 6) % 7)) * DAY;
        if (day <= startDay) continue;
        if (!emit(day, false)) break outer;
      }
    }
  } else {
    for (let k = 1; iterations++ < MAX_ITERATIONS; k++) {
      const idx = p.m + k * step;
      const y = p.y + Math.floor(idx / 12);
      const m = ((idx % 12) + 12) % 12;
      if (Date.UTC(y, m, 1) > o.limit.getTime() + 2 * DAY) break;
      const day = Date.UTC(y, m, p.d);
      if (new Date(day).getUTCMonth() !== m) continue; // el mes no tiene ese día: se salta
      if (!emit(day, false)) break;
    }
  }
  return out;
}

const RRULE_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function icsDate(key: number): string {
  return dayKeyToDate(key).replace(/-/g, '');
}

/** Texto RRULE del .ics. UNTIL es la fecha (día completo) o el fin del día local en UTC (con hora). */
export function buildRrule(rule: RecurrenceRule, startAt: Date, tz: string, allDay: boolean): string {
  const parts = [`FREQ=${rule.freq.toUpperCase()}`];
  if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.freq === 'weekly') {
    const days = rule.byWeekday?.length ? rule.byWeekday : [new Date(localDayKey(startAt, tz, allDay)).getUTCDay()];
    parts.push(`BYDAY=${[...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => RRULE_DAYS[d]).join(',')}`);
  }
  if (rule.until) {
    const key = parseUntil(rule.until);
    if (allDay) parts.push(`UNTIL=${icsDate(key)}`);
    else {
      const next = new Date(key + DAY);
      const endOfDay = new Date(zonedMidnight(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate(), tz).getTime() - 1000);
      parts.push(`UNTIL=${endOfDay.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`);
    }
  }
  if (rule.count) parts.push(`COUNT=${rule.count}`);
  return parts.join(';');
}

const WEEKDAY_PLURAL = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];

function formatDay(key: number): string {
  return new Date(key).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

/** Descripción en español de la regla, p. ej. "Todos los lunes, hasta el 30 de marzo de 2027". */
export function describeRule(rule: RecurrenceRule, startAt: Date, tz: string, allDay: boolean): string {
  const n = rule.interval;
  const p = localParts(startAt, tz, allDay);
  let text: string;
  if (rule.freq === 'daily') {
    text = n === 1 ? 'Todos los días' : `Cada ${n} días`;
  } else if (rule.freq === 'weekly') {
    const days = (rule.byWeekday?.length ? rule.byWeekday : [new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay()])
      .slice()
      .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
      .map((d) => WEEKDAY_PLURAL[d]);
    text = n === 1 ? `Todos los ${joinList(days)}` : `Cada ${n} semanas los ${joinList(days)}`;
  } else {
    text = n === 1 ? `Todos los meses el día ${p.d}` : `Cada ${n} meses el día ${p.d}`;
  }
  if (rule.until) text += `, hasta el ${formatDay(parseUntil(rule.until))}`;
  else if (rule.count) text += `, ${rule.count} ${rule.count === 1 ? 'vez' : 'veces'}`;
  return text;
}

/** Fecha y hora local de la zona como `YYYYMMDDTHHMMSS` (para DTSTART;TZID=…). */
export function localStamp(date: Date, tz: string): string {
  const local = new Date(date.getTime() + tzOffset(date, tz));
  return local.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, '');
}

export function sameRule(a: RecurrenceRule, b: RecurrenceRule): boolean {
  const norm = (r: RecurrenceRule) =>
    JSON.stringify([r.freq, r.interval, r.freq === 'weekly' ? [...(r.byWeekday ?? [])].sort() : null, r.until ?? null, r.count ?? null]);
  return norm(a) === norm(b);
}

/** Instante con la hora local de `timeSource` en el día local `dayKey` (día completo: medianoche UTC de ese día). */
export function withLocalDay(dayKey: number, timeSource: Date, tz: string, allDay: boolean): Date {
  if (allDay) return new Date(dayKey);
  const p = localParts(timeSource, tz, false);
  const d = new Date(dayKey);
  return new Date(zonedTime(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), p.hh, p.mm, tz).getTime() + p.rest);
}

/** Mueve los días de la semana de una regla semanal (cuando se arrastra toda la serie a otro día). */
export function shiftWeekdays(rule: RecurrenceRule, deltaDays: number): RecurrenceRule {
  if (rule.freq !== 'weekly' || !rule.byWeekday?.length || deltaDays === 0) return rule;
  const days = rule.byWeekday.map((d) => (((d + deltaDays) % 7) + 7) % 7);
  return { ...rule, byWeekday: [...new Set(days)].sort((a, b) => a - b) };
}

export const DAY_MS = DAY;
