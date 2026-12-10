import { buildIcs, escapeText, foldLine, parseAddress } from './ics';

const base = {
  uid: 'e1@todo.acuerdalo.cl',
  title: 'Reunión, con cliente; revisión',
  description: 'Línea 1\nLínea 2',
  location: 'Oficina',
  startAt: '2026-10-20T13:00:00.000Z',
  endAt: '2026-10-20T14:30:00.000Z',
  allDay: false,
  organizer: { name: 'Acuérdalo', email: 'contacto@acuerdalo.cl' },
  attendees: [{ name: 'Elena Ruiz', email: 'elena@acuerdalo.cl' }],
};
const now = new Date('2026-10-16T12:00:00Z');

describe('buildIcs', () => {
  it('genera una invitación REQUEST válida con CRLF', () => {
    const ics = buildIcs(base, 'REQUEST', now);
    expect(ics).toContain('METHOD:REQUEST\r\n');
    expect(ics).toContain('UID:e1@todo.acuerdalo.cl');
    expect(ics).toContain('DTSTART:20261020T130000Z');
    expect(ics).toContain('DTEND:20261020T143000Z');
    expect(ics).toContain('SUMMARY:Reunión\\, con cliente\\; revisión');
    expect(ics).toContain('DESCRIPTION:Línea 1\\nLínea 2');
    expect(ics).toContain('ATTENDEE;CN="Elena Ruiz"');
    expect(ics).toContain('STATUS:CONFIRMED');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/\n/);
  });

  it('usa fechas sin hora para eventos de día completo', () => {
    const ics = buildIcs({ ...base, allDay: true, startAt: '2026-10-20T00:00:00Z', endAt: '2026-10-21T00:00:00Z' }, 'REQUEST', now);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261020');
    expect(ics).toContain('DTEND;VALUE=DATE:20261021');
  });

  it('marca la cancelación', () => {
    const ics = buildIcs(base, 'CANCEL', now);
    expect(ics).toContain('METHOD:CANCEL');
    expect(ics).toContain('STATUS:CANCELLED');
  });

  it('solo lista los asistentes que recibe (nunca externos)', () => {
    const ics = buildIcs(base, 'REQUEST', now);
    expect(ics.match(/ATTENDEE/g)).toHaveLength(1);
  });
});

describe('buildIcs con series', () => {
  const series = { ...base, uid: 'series-s1@todo.acuerdalo.cl', timeZone: 'America/Santiago' };

  it('serie: RRULE y EXDATE con la hora local de la zona', () => {
    const ics = buildIcs(
      { ...series, rrule: 'FREQ=WEEKLY;BYDAY=TU', exdates: ['2026-10-27T13:00:00.000Z'] },
      'REQUEST',
      now,
    );
    expect(ics).toContain('UID:series-s1@todo.acuerdalo.cl');
    expect(ics).toContain('DTSTART;TZID=America/Santiago:20261020T100000');
    expect(ics).toContain('DTEND;TZID=America/Santiago:20261020T113000');
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=TU');
    expect(ics).toContain('EXDATE;TZID=America/Santiago:20261027T100000');
    expect(ics).not.toContain('RECURRENCE-ID');
  });

  it('una ocurrencia: RECURRENCE-ID con el inicio original, sin RRULE', () => {
    const ics = buildIcs({ ...series, recurrenceId: '2026-10-20T13:00:00.000Z', startAt: '2026-10-20T15:00:00.000Z', endAt: '2026-10-20T16:00:00.000Z' }, 'REQUEST', now);
    expect(ics).toContain('RECURRENCE-ID;TZID=America/Santiago:20261020T100000');
    expect(ics).toContain('DTSTART;TZID=America/Santiago:20261020T120000');
    expect(ics.slice(ics.indexOf('BEGIN:VEVENT'))).not.toContain('RRULE');
  });

  it('cancelar una ocurrencia', () => {
    const ics = buildIcs({ ...series, recurrenceId: '2026-10-20T13:00:00.000Z' }, 'CANCEL', now);
    expect(ics).toContain('METHOD:CANCEL');
    expect(ics).toContain('RECURRENCE-ID;TZID=America/Santiago:20261020T100000');
    expect(ics).toContain('STATUS:CANCELLED');
  });

  it('día completo: fechas sin hora en RRULE UNTIL, EXDATE y RECURRENCE-ID', () => {
    const allDay = { ...series, allDay: true, startAt: '2026-10-20T00:00:00Z', endAt: '2026-10-21T00:00:00Z' };
    const s = buildIcs({ ...allDay, rrule: 'FREQ=DAILY;UNTIL=20261031', exdates: ['2026-10-22T00:00:00Z', '2026-10-23T00:00:00Z'] }, 'REQUEST', now);
    expect(s).toContain('DTSTART;VALUE=DATE:20261020');
    expect(s).toContain('EXDATE;VALUE=DATE:20261022,20261023');
    expect(buildIcs({ ...allDay, recurrenceId: '2026-10-22T00:00:00Z' }, 'REQUEST', now)).toContain('RECURRENCE-ID;VALUE=DATE:20261022');
  });

  it('incluye el VTIMEZONE cuando usa TZID y no lo emite sin TZID (zona desconocida o sin serie)', () => {
    const ics = buildIcs({ ...series, rrule: 'FREQ=DAILY' }, 'REQUEST', now);
    expect(ics).toContain('BEGIN:VTIMEZONE\r\nTZID:America/Santiago');
    expect(ics).toContain('RRULE:FREQ=YEARLY;BYMONTH=4;BYDAY=1SU');
    expect(ics).toContain('RRULE:FREQ=YEARLY;BYMONTH=9;BYDAY=1SU');
    expect(ics.indexOf('END:VTIMEZONE')).toBeLessThan(ics.indexOf('BEGIN:VEVENT'));
    const unknown = buildIcs({ ...series, timeZone: 'Mars/Olympus', rrule: 'FREQ=DAILY', exdates: ['2026-10-22T13:00:00Z'] }, 'REQUEST', now);
    expect(unknown).not.toContain('TZID');
    expect(unknown).toContain('DTSTART:20261020T130000Z');
    expect(unknown).toContain('EXDATE:20261022T130000Z');
    expect(buildIcs(base, 'REQUEST', now)).not.toContain('VTIMEZONE');
  });

  it('sin rrule ni recurrenceId se mantiene el formato UTC de siempre', () => {
    expect(buildIcs({ ...base, timeZone: 'America/Santiago' }, 'REQUEST', now)).toContain('DTSTART:20261020T130000Z');
  });
});

describe('helpers', () => {
  it('escapa texto', () => expect(escapeText('a\\b;c,d\ne')).toBe('a\\\\b\\;c\\,d\\ne'));

  it('pliega líneas largas sin superar 75 octetos', () => {
    const folded = foldLine('DESCRIPTION:' + 'á'.repeat(100));
    for (const l of folded.split('\r\n')) expect(Buffer.byteLength(l, 'utf8')).toBeLessThanOrEqual(75);
    expect(folded.split('\r\n').slice(1).every((l) => l.startsWith(' '))).toBe(true);
  });

  it('extrae el remitente', () => {
    expect(parseAddress('"Acuérdalo" <contacto@acuerdalo.cl>', 'x@y')).toEqual({ name: 'Acuérdalo', email: 'contacto@acuerdalo.cl' });
    expect(parseAddress('', 'fallback@acuerdalo.cl')).toEqual({ name: 'Acuérdalo', email: 'fallback@acuerdalo.cl' });
  });
});
