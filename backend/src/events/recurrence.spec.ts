import { buildRrule, describeRule, expandRule, MAX_OCCURRENCES, normalizeRule, RecurrenceRule } from './recurrence';

const TZ = 'America/Santiago';
const D = (s: string) => new Date(s);
const iso = (xs: { startAt: Date }[]) => xs.map((x) => x.startAt.toISOString());
// lunes 5 de octubre de 2026, 10:00–11:00 hora de Santiago (UTC-3 en octubre)
const monday = { startAt: D('2026-10-05T13:00:00Z'), endAt: D('2026-10-05T14:00:00Z') };
const opts = (limit: string, extra: object = {}) => ({ tz: TZ, allDay: false, limit: D(limit), ...extra });

describe('expandRule', () => {
  it('diaria cada N días', () => {
    const out = expandRule({ freq: 'daily', interval: 2 }, monday, opts('2026-10-12T00:00:00Z'));
    expect(iso(out)).toEqual(['2026-10-05T13:00:00.000Z', '2026-10-07T13:00:00.000Z', '2026-10-09T13:00:00.000Z', '2026-10-11T13:00:00.000Z']);
    expect(out[1].endAt.toISOString()).toBe('2026-10-07T14:00:00.000Z');
  });

  it('semanal en varios días de la semana', () => {
    const out = expandRule({ freq: 'weekly', interval: 1, byWeekday: [1, 3] }, monday, opts('2026-10-20T00:00:00Z'));
    expect(iso(out)).toEqual([
      '2026-10-05T13:00:00.000Z', '2026-10-07T13:00:00.000Z', '2026-10-12T13:00:00.000Z', '2026-10-14T13:00:00.000Z', '2026-10-19T13:00:00.000Z',
    ]);
  });

  it('semanal cada 2 semanas', () => {
    const out = expandRule({ freq: 'weekly', interval: 2, byWeekday: [1] }, monday, opts('2026-11-10T00:00:00Z'));
    expect(iso(out)).toEqual(['2026-10-05T13:00:00.000Z', '2026-10-19T13:00:00.000Z', '2026-11-02T13:00:00.000Z']);
  });

  it('semanal sin días usa el día del inicio y las semanas empiezan en lunes', () => {
    // domingo 11 de octubre: con WKST=MO el domingo cierra su semana y la siguiente repetición es el domingo 25 (cada 2 semanas)
    const sunday = { startAt: D('2026-10-11T13:00:00Z'), endAt: D('2026-10-11T14:00:00Z') };
    const out = expandRule({ freq: 'weekly', interval: 2 }, sunday, opts('2026-11-02T00:00:00Z'));
    expect(iso(out)).toEqual(['2026-10-11T13:00:00.000Z', '2026-10-25T13:00:00.000Z']);
  });

  it('termina por fecha (until inclusive) y por cantidad (count)', () => {
    const byUntil = expandRule({ freq: 'weekly', interval: 1, byWeekday: [1], until: '2026-10-19' }, monday, opts('2027-12-31T00:00:00Z'));
    expect(iso(byUntil)).toHaveLength(3);
    expect(iso(byUntil)[2]).toBe('2026-10-19T13:00:00.000Z');
    const byCount = expandRule({ freq: 'daily', interval: 1, count: 5 }, monday, opts('2027-12-31T00:00:00Z'));
    expect(byCount).toHaveLength(5);
  });

  it('mensual el día 31 salta los meses que no lo tienen', () => {
    const jan31 = { startAt: D('2026-01-31T13:00:00Z'), endAt: D('2026-01-31T14:00:00Z') };
    const out = expandRule({ freq: 'monthly', interval: 1 }, jan31, opts('2026-08-01T00:00:00Z'));
    expect(out.map((o) => o.startAt.toISOString().slice(0, 10))).toEqual(['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31']);
  });

  it('mensual cada 2 meses cruza el cambio de año', () => {
    const nov = { startAt: D('2026-11-15T13:00:00Z'), endAt: D('2026-11-15T14:00:00Z') };
    const out = expandRule({ freq: 'monthly', interval: 2 }, nov, opts('2027-04-01T00:00:00Z'));
    expect(out.map((o) => o.startAt.toISOString().slice(0, 10))).toEqual(['2026-11-15', '2027-01-15', '2027-03-15']);
  });

  it('mantiene las 10:00 locales al cruzar el cambio de horario', () => {
    // el horario de verano de Chile termina el domingo 4 de abril de 2027: UTC-3 -> UTC-4
    const out = expandRule({ freq: 'weekly', interval: 1, byWeekday: [1] }, { startAt: D('2027-03-22T13:00:00Z'), endAt: D('2027-03-22T14:00:00Z') }, opts('2027-04-13T00:00:00Z'));
    expect(iso(out)).toEqual([
      '2027-03-22T13:00:00.000Z', '2027-03-29T13:00:00.000Z', '2027-04-05T14:00:00.000Z', '2027-04-12T14:00:00.000Z',
    ]);
    expect(out[2].endAt.toISOString()).toBe('2027-04-05T15:00:00.000Z');
  });

  it('día completo avanza por días de calendario en UTC con fin exclusivo', () => {
    const first = { startAt: D('2026-10-05T00:00:00Z'), endAt: D('2026-10-06T00:00:00Z') };
    const out = expandRule({ freq: 'daily', interval: 7 }, first, { tz: TZ, allDay: true, limit: D('2026-10-25T00:00:00Z') });
    expect(iso(out)).toEqual(['2026-10-05T00:00:00.000Z', '2026-10-12T00:00:00.000Z', '2026-10-19T00:00:00.000Z']);
    expect(out[1].endAt.toISOString()).toBe('2026-10-13T00:00:00.000Z');
  });

  it('tope de 500 reuniones por generación', () => {
    const out = expandRule({ freq: 'daily', interval: 1 }, monday, opts('2035-01-01T00:00:00Z'));
    expect(out).toHaveLength(MAX_OCCURRENCES);
  });

  it('las ocurrencias saltadas y las anteriores a `after` igual cuentan para count', () => {
    const rule: RecurrenceRule = { freq: 'weekly', interval: 1, byWeekday: [1], count: 4 };
    const skip = new Set([Date.UTC(2026, 9, 12)]);
    const out = expandRule(rule, monday, opts('2027-12-31T00:00:00Z', { skipDays: skip, after: D('2026-10-05T13:00:00Z') }));
    expect(iso(out)).toEqual(['2026-10-19T13:00:00.000Z', '2026-10-26T13:00:00.000Z']);
  });

  it('no genera nada si la primera reunión ya pasa el límite', () => {
    expect(expandRule({ freq: 'daily', interval: 1 }, monday, opts('2026-10-01T00:00:00Z'))).toEqual([]);
  });
});

describe('normalizeRule', () => {
  it('semanal sin días usa el día local del inicio; ordena y quita repetidos', () => {
    expect(normalizeRule({ freq: 'weekly', interval: 1 }, monday.startAt, TZ, false).byWeekday).toEqual([1]);
    expect(normalizeRule({ freq: 'weekly', interval: 1, byWeekday: [5, 1, 5] }, monday.startAt, TZ, false).byWeekday).toEqual([1, 5]);
  });

  it('descarta byWeekday fuera de la frecuencia semanal', () => {
    expect(normalizeRule({ freq: 'daily', interval: 1, byWeekday: [1] }, monday.startAt, TZ, false).byWeekday).toBeNull();
  });

  it('rechaza until y count juntos, intervalos fuera de rango y fines anteriores al inicio', () => {
    expect(() => normalizeRule({ freq: 'daily', interval: 1, until: '2026-12-01', count: 3 }, monday.startAt, TZ, false)).toThrow();
    expect(() => normalizeRule({ freq: 'daily', interval: 53 }, monday.startAt, TZ, false)).toThrow();
    expect(() => normalizeRule({ freq: 'daily', interval: 1, until: '2026-10-04' }, monday.startAt, TZ, false)).toThrow();
    expect(() => normalizeRule({ freq: 'daily', interval: 1, count: 501 }, monday.startAt, TZ, false)).toThrow();
  });
});

describe('buildRrule', () => {
  it('semanal con intervalo, días y fin por fecha (UNTIL al final del día local, en UTC)', () => {
    const r = buildRrule({ freq: 'weekly', interval: 2, byWeekday: [3, 1], until: '2026-12-31' }, monday.startAt, TZ, false);
    // fin del 31 de dic. en Santiago (UTC-3) = 1 de enero 02:59:59Z
    expect(r).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270101T025959Z');
  });

  it('diaria, mensual y COUNT', () => {
    expect(buildRrule({ freq: 'daily', interval: 1 }, monday.startAt, TZ, false)).toBe('FREQ=DAILY');
    expect(buildRrule({ freq: 'monthly', interval: 3, count: 6 }, monday.startAt, TZ, false)).toBe('FREQ=MONTHLY;INTERVAL=3;COUNT=6');
  });

  it('semanal sin días usa el día del inicio; día completo usa UNTIL como fecha', () => {
    expect(buildRrule({ freq: 'weekly', interval: 1 }, monday.startAt, TZ, false)).toBe('FREQ=WEEKLY;BYDAY=MO');
    expect(buildRrule({ freq: 'daily', interval: 1, until: '2026-10-31' }, D('2026-10-05T00:00:00Z'), TZ, true)).toBe('FREQ=DAILY;UNTIL=20261031');
  });
});

describe('describeRule', () => {
  it('describe en español', () => {
    expect(describeRule({ freq: 'weekly', interval: 1, byWeekday: [1] }, monday.startAt, TZ, false)).toBe('Todos los lunes');
    expect(describeRule({ freq: 'weekly', interval: 2, byWeekday: [1, 3, 5] }, monday.startAt, TZ, false)).toBe('Cada 2 semanas los lunes, miércoles y viernes');
    expect(describeRule({ freq: 'daily', interval: 1, count: 10 }, monday.startAt, TZ, false)).toBe('Todos los días, 10 veces');
    expect(describeRule({ freq: 'monthly', interval: 1, until: '2027-03-30' }, monday.startAt, TZ, false)).toBe('Todos los meses el día 5, hasta el 30 de marzo de 2027');
  });
});
