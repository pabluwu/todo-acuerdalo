import { computeAvailability, DEFAULT_APPOINTMENT_CONFIG, generateSlots, readAppointmentConfig } from './availability';

const cfg = DEFAULT_APPOINTMENT_CONFIG;
// lunes 2026-10-12 15:00Z = 12:00 en Santiago (UTC-3)
const NOW = new Date('2026-10-12T15:00:00Z');

const slotStarts = (days: { slots: { start: Date }[] }[]) => days.flatMap((d) => d.slots.map((s) => s.start.toISOString()));
const ev = (startAt: string, endAt: string, participantIds: string[], allDay = false) => ({
  startAt: new Date(startAt), endAt: new Date(endAt), allDay, participantIds,
});

describe('generateSlots', () => {
  it('empieza mañana, excluye hoy y los fines de semana', () => {
    const days = generateSlots(NOW, cfg);
    expect(days[0].date).toBe('2026-10-13');
    expect(days.map((d) => d.date)).not.toContain('2026-10-12');
    // viernes 16 -> el siguiente día es el lunes 19
    expect(days.slice(0, 5).map((d) => d.date)).toEqual(['2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-19']);
    for (const d of days) {
      const wd = new Date(`${d.date}T12:00:00Z`).getUTCDay();
      expect([0, 6]).not.toContain(wd);
    }
  });

  it('9 bloques de 1 hora en punto por día, entre 09:00 y 18:00', () => {
    const [day] = generateSlots(NOW, cfg);
    expect(day.slots).toHaveLength(9);
    expect(day.slots[0].start.toISOString()).toBe('2026-10-13T12:00:00.000Z'); // 09:00 Santiago (UTC-3)
    expect(day.slots[0].end.toISOString()).toBe('2026-10-13T13:00:00.000Z'); // 10:00
    expect(day.slots[8].end.toISOString()).toBe('2026-10-13T21:00:00.000Z'); // 18:00
  });

  it('si hoy es sábado, el primer día es el lunes', () => {
    const days = generateSlots(new Date('2026-10-17T15:00:00Z'), cfg);
    expect(days[0].date).toBe('2026-10-19');
  });

  it('respeta la ventana: hasta hoy + 30 días', () => {
    const days = generateSlots(NOW, cfg);
    expect(days[days.length - 1].date <= '2026-11-11').toBe(true);
  });

  it('las 09:00 de Santiago convierten bien a UTC a ambos lados del cambio de horario', () => {
    // invierno (UTC-4): jueves 2026-07-16
    const winter = generateSlots(new Date('2026-07-14T15:00:00Z'), { ...cfg, windowDays: 3 });
    expect(winter.find((d) => d.date === '2026-07-15')!.slots[0].start.toISOString()).toBe('2026-07-15T13:00:00.000Z');
    // verano (UTC-3): enero
    const summer = generateSlots(new Date('2026-01-13T15:00:00Z'), { ...cfg, windowDays: 3 });
    expect(summer.find((d) => d.date === '2026-01-14')!.slots[0].start.toISOString()).toBe('2026-01-14T12:00:00.000Z');
  });

  it('cruza el cambio de horario (septiembre 2026): antes UTC-4, después UTC-3', () => {
    // Chile pasa a verano el 6 de septiembre de 2026 (domingo)
    const days = generateSlots(new Date('2026-09-02T15:00:00Z'), { ...cfg, windowDays: 10 });
    expect(days.find((d) => d.date === '2026-09-04')!.slots[0].start.toISOString()).toBe('2026-09-04T13:00:00.000Z');
    expect(days.find((d) => d.date === '2026-09-07')!.slots[0].start.toISOString()).toBe('2026-09-07T12:00:00.000Z');
  });
});

describe('computeAvailability', () => {
  const users = ['a', 'b'];
  // martes 13, 10:00-11:00 Santiago = 13:00-14:00Z
  const blocked = (ids: string[]) => ev('2026-10-13T13:00:00Z', '2026-10-13T14:00:00Z', ids);

  it('un bloque ocupado por uno de dos usuarios sigue disponible', () => {
    const days = computeAvailability(NOW, cfg, users, [blocked(['a'])], []);
    expect(slotStarts(days)).toContain('2026-10-13T13:00:00.000Z');
  });

  it('un bloque ocupado por ambos usuarios no se ofrece', () => {
    const days = computeAvailability(NOW, cfg, users, [blocked(['a', 'b'])], []);
    expect(slotStarts(days)).not.toContain('2026-10-13T13:00:00.000Z');
    expect(slotStarts(days)).toContain('2026-10-13T12:00:00.000Z'); // termina justo cuando empieza el evento
    expect(slotStarts(days)).toContain('2026-10-13T14:00:00.000Z'); // empieza justo cuando termina
  });

  it('un evento solapado a medias bloquea el bloque', () => {
    const days = computeAvailability(NOW, cfg, ['a'], [ev('2026-10-13T13:15:00Z', '2026-10-13T13:45:00Z', ['a'])], []);
    expect(slotStarts(days)).not.toContain('2026-10-13T13:00:00.000Z');
    expect(slotStarts(days)).toContain('2026-10-13T12:00:00.000Z');
    expect(slotStarts(days)).toContain('2026-10-13T14:00:00.000Z');
  });

  it('un evento de todo el día bloquea el día completo de ese usuario', () => {
    const allDay = ev('2026-10-14T00:00:00Z', '2026-10-15T00:00:00Z', ['a'], true);
    const one = computeAvailability(NOW, cfg, ['a'], [allDay], []);
    expect(one.map((d) => d.date)).not.toContain('2026-10-14');
    expect(one.map((d) => d.date)).toContain('2026-10-13');
    expect(one.map((d) => d.date)).toContain('2026-10-15');
    // con otro usuario libre, el día sigue disponible
    const two = computeAvailability(NOW, cfg, users, [allDay], []);
    expect(two.map((d) => d.date)).toContain('2026-10-14');
  });

  it('un evento de varios días bloquea todos los días que cubre', () => {
    const multi = ev('2026-10-14T00:00:00Z', '2026-10-17T00:00:00Z', ['a'], true); // 14, 15 y 16
    const dates = computeAvailability(NOW, cfg, ['a'], [multi], []).map((d) => d.date);
    expect(dates).toEqual(expect.not.arrayContaining(['2026-10-14', '2026-10-15', '2026-10-16']));
    expect(dates).toContain('2026-10-19');
  });

  it('una cita activa ocupa el bloque', () => {
    const appt = { startAt: new Date('2026-10-13T12:00:00Z'), endAt: new Date('2026-10-13T13:00:00Z') };
    const days = computeAvailability(NOW, cfg, users, [], [appt]);
    expect(slotStarts(days)).not.toContain('2026-10-13T12:00:00.000Z');
    expect(slotStarts(days)).toContain('2026-10-13T13:00:00.000Z');
  });

  it('una cita antigua de 30 min (09:30-10:00) bloquea la hora 09:00-10:00 pero no la siguiente', () => {
    const legacy = { startAt: new Date('2026-10-13T12:30:00Z'), endAt: new Date('2026-10-13T13:00:00Z') };
    const days = computeAvailability(NOW, cfg, users, [], [legacy]);
    expect(slotStarts(days)).not.toContain('2026-10-13T12:00:00.000Z');
    expect(slotStarts(days)).toContain('2026-10-13T13:00:00.000Z');
  });

  it('sin citas activas (la cancelada no se pasa) el bloque queda libre', () => {
    const days = computeAvailability(NOW, cfg, users, [], []);
    expect(slotStarts(days)).toContain('2026-10-13T12:00:00.000Z');
  });

  it('sin usuarios activos no hay disponibilidad; los días sin bloques se omiten', () => {
    expect(computeAvailability(NOW, cfg, [], [], [])).toEqual([]);
    const busyAll = ev('2026-10-13T00:00:00Z', '2026-10-14T00:00:00Z', ['a'], true);
    expect(computeAvailability(NOW, cfg, ['a'], [busyAll], []).map((d) => d.date)).not.toContain('2026-10-13');
  });
});

describe('readAppointmentConfig', () => {
  it('usa los valores por defecto y acepta los de entorno', () => {
    expect(readAppointmentConfig(() => undefined)).toEqual(cfg);
    const env: Record<string, string> = {
      APPOINTMENT_DAY_START: '10:00', APPOINTMENT_DAY_END: '14:30', APPOINTMENT_SLOT_MINUTES: '60', APPOINTMENT_WINDOW_DAYS: '14',
    };
    expect(readAppointmentConfig((k) => env[k])).toMatchObject({ dayStartMin: 600, dayEndMin: 870, slotMinutes: 60, windowDays: 14 });
  });

  it('el bloque nunca baja de 60 minutos: 30 en el entorno queda en 60 y 90 se respeta', () => {
    expect(readAppointmentConfig((k) => ({ APPOINTMENT_SLOT_MINUTES: '30' } as Record<string, string>)[k]).slotMinutes).toBe(60);
    expect(readAppointmentConfig((k) => ({ APPOINTMENT_SLOT_MINUTES: '90' } as Record<string, string>)[k]).slotMinutes).toBe(90);
  });

  it('ignora valores inválidos', () => {
    const env: Record<string, string> = { APPOINTMENT_DAY_START: 'x', APPOINTMENT_SLOT_MINUTES: '-5', APPOINTMENT_WINDOW_DAYS: 'abc' };
    expect(readAppointmentConfig((k) => env[k])).toEqual(cfg);
  });
});
