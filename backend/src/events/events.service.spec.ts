import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CalendarEvent } from '../entities/event.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { SchedulerService } from '../scheduler/scheduler.service';
import { EventsService } from './events.service';

const u = (id: string, isActive = true) => ({ id, name: `User ${id}`, email: `${id}@t.com`, isActive });
const EXTERNAL = { id: 'x1', name: 'Cliente Externo', email: 'cliente.externo@fuera.com' };

const creator: any = { id: 'c', email: 'c@t.com', name: 'Creadora', role: 'user' };
const admin: any = { id: 'adm', email: 'adm@t.com', name: 'Admin', role: 'admin' };
const other: any = { id: 'o', email: 'o@t.com', name: 'Otro', role: 'user' };

function makeEvent(over: any = {}) {
  return {
    id: 'e1', title: 'Reunión', description: '', location: 'Sala', color: 'accent', reminderMinutes: null, reminderSentAt: null,
    startAt: new Date('2026-10-15T13:00:00Z'), endAt: new Date('2026-10-15T14:00:00Z'), allDay: false,
    createdById: 'c', createdBy: u('c'), participants: [u('a')], externalContacts: [EXTERNAL],
    createdAt: new Date(), updatedAt: new Date(), ...over,
  };
}

function setup(event: any = makeEvent()) {
  const events: any = {
    findOne: jest.fn(async () => event),
    save: jest.fn(async (x) => ({ ...x, id: x.id ?? 'e1' })),
    create: jest.fn((x) => ({ ...x })),
    delete: jest.fn(),
    createQueryBuilder: jest.fn(),
  };
  const users: any = { find: jest.fn(async (opts: any) => [u('a'), u('b')].filter((x) => opts.where.id._value.includes(x.id))) };
  const contacts: any = { resolve: jest.fn(async () => [EXTERNAL]) };
  const audit: any = { log: jest.fn() };
  const emitter: any = { emit: jest.fn() };
  const svc = new EventsService(events, users, {} as any, contacts, audit, emitter, {} as any, { get: (_k: string, d: any) => d } as any);
  return { svc, events, audit, emitter, event, contacts };
}

describe('EventsService permisos', () => {
  it('un usuario ajeno recibe 403 al editar, mover y eliminar', async () => {
    const { svc, events } = setup();
    await expect(svc.update('e1', { title: 'x' }, other)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.move('e1', { startAt: '2026-10-15T15:00:00Z', endAt: '2026-10-15T16:00:00Z', allDay: false }, other)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.remove('e1', other)).rejects.toBeInstanceOf(ForbiddenException);
    expect(events.save).not.toHaveBeenCalled();
    expect(events.delete).not.toHaveBeenCalled();
  });

  it('el creador y un admin sí pueden', async () => {
    const a = setup();
    await expect(a.svc.update('e1', { title: 'Nuevo' }, creator)).resolves.toBeDefined();
    const b = setup();
    await expect(b.svc.remove('e1', admin)).resolves.toEqual({ ok: true });
  });
});

describe('EventsService auditoría y avisos', () => {
  it('mover registra event.move, reinicia el recordatorio y emite event.changed', async () => {
    const { svc, audit, emitter, event } = setup(makeEvent({ reminderMinutes: 15, reminderSentAt: new Date() }));
    await svc.move('e1', { startAt: '2026-10-15T15:00:00Z', endAt: '2026-10-15T16:00:00Z', allDay: false }, creator);
    expect(event.reminderSentAt).toBeNull();
    expect(audit.log).toHaveBeenCalledWith(creator, 'event.move', 'event', 'e1', expect.anything(), expect.anything());
    expect(emitter.emit.mock.calls.map((c: any[]) => c[0])).toEqual(['event.changed']);
  });

  it('eliminar registra event.delete y emite event.cancelled', async () => {
    const { svc, audit, emitter } = setup();
    await svc.remove('e1', creator);
    expect(audit.log).toHaveBeenCalledWith(creator, 'event.delete', 'event', 'e1', expect.anything(), null);
    expect(emitter.emit.mock.calls[0][0]).toBe('event.cancelled');
  });

  it('rechaza un fin anterior al inicio', async () => {
    const { svc } = setup();
    await expect(svc.update('e1', { startAt: '2026-10-15T15:00:00Z', endAt: '2026-10-15T14:00:00Z' }, creator)).rejects.toThrow(/fin/);
  });

  it('no emite nada si solo cambia la descripción', async () => {
    const { svc, emitter, audit } = setup();
    await svc.update('e1', { description: 'nueva' }, creator);
    expect(emitter.emit).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalled();
  });
});

describe('EventsService.list', () => {
  it('filtra por solapamiento de rango y por participante o creador', async () => {
    const qb: any = {};
    for (const m of ['leftJoinAndSelect', 'where', 'andWhere', 'orderBy', 'addOrderBy']) qb[m] = jest.fn(() => qb);
    qb.getMany = jest.fn(async () => []);
    const { svc, events } = setup();
    events.createQueryBuilder.mockReturnValue(qb);
    const id = '11111111-1111-4111-8111-111111111111';
    await svc.list({ from: '2026-10-12T00:00:00Z', to: '2026-10-19T00:00:00Z', userIds: id }, creator);
    expect(qb.where.mock.calls[0][0]).toContain('e.start_at < :to');
    expect(qb.where.mock.calls[0][0]).toContain('e.end_at > :from');
    const filter = qb.andWhere.mock.calls[0];
    expect(filter[0]).toContain('event_participants');
    expect(filter[0]).toContain('e.created_by IN');
    expect(filter[1]).toEqual({ uids: [id] });
  });

  it('mine=true usa al usuario actual', async () => {
    const qb: any = {};
    for (const m of ['leftJoinAndSelect', 'where', 'andWhere', 'orderBy', 'addOrderBy']) qb[m] = jest.fn(() => qb);
    qb.getMany = jest.fn(async () => []);
    const { svc, events } = setup();
    events.createQueryBuilder.mockReturnValue(qb);
    await svc.list({ from: '2026-10-12T00:00:00Z', to: '2026-10-19T00:00:00Z', mine: 'true' }, creator);
    expect(qb.andWhere.mock.calls[0][1]).toEqual({ uids: ['c'] });
  });

  it('rechaza identificadores que no son UUID', async () => {
    const { svc } = setup();
    await expect(svc.list({ from: '2026-10-12T00:00:00Z', to: '2026-10-19T00:00:00Z', userIds: "x') OR 1=1 --" }, creator)).rejects.toThrow();
  });
});

describe('EventsService con rol marketing', () => {
  const mk: any = { id: 'm', email: 'm@t.com', name: 'Marketing', role: 'marketing' };
  const range = { from: '2026-10-12T00:00:00Z', to: '2026-10-19T00:00:00Z' };
  const id = '11111111-1111-4111-8111-111111111111';
  const listQb = () => {
    const qb: any = {};
    for (const m of ['leftJoinAndSelect', 'where', 'andWhere', 'orderBy', 'addOrderBy']) qb[m] = jest.fn(() => qb);
    qb.getMany = jest.fn(async () => [makeEvent({ participants: [u('m')] })]);
    return qb;
  };

  it('list fuerza su propio id, ignora userIds, mine y contactIds, y no devuelve contactos externos', async () => {
    const qb = listQb();
    const { svc, events } = setup();
    events.createQueryBuilder.mockReturnValue(qb);
    const res = await svc.list({ ...range, userIds: id, contactIds: id }, mk);
    expect(qb.andWhere).toHaveBeenCalledTimes(1);
    expect(qb.andWhere.mock.calls[0][1]).toEqual({ uids: ['m'] });
    expect(res[0].externalContacts).toEqual([]);
  });

  it('get: 404 con el mismo mensaje en eventos ajenos; propios o invitados sí, sin contactos externos', async () => {
    const own = setup(makeEvent({ createdById: 'm', participants: [] }));
    await expect(own.svc.get('e1', mk)).resolves.toMatchObject({ id: 'e1', externalContacts: [] });
    const invited = setup(makeEvent({ participants: [u('m')] }));
    await expect(invited.svc.get('e1', mk)).resolves.toMatchObject({ externalContacts: [] });
    const foreign = setup();
    await expect(foreign.svc.get('e1', mk)).rejects.toBeInstanceOf(NotFoundException);
    await expect(foreign.svc.get('e1', mk)).rejects.toThrow('Evento no encontrado');
    await expect(foreign.svc.get('e1', creator)).resolves.toMatchObject({ externalContacts: [expect.objectContaining({ id: 'x1' })] });
  });

  it('conflicts: los eventos en los que no participa salen como «Ocupado»', async () => {
    const mine = makeEvent({ id: 'e-mine', title: 'Mío', createdById: 'm', participants: [u(id)] });
    const foreign = makeEvent({ id: 'e-foreign', title: 'Secreto', createdById: 'c', participants: [u(id)] });
    const qb: any = {};
    for (const m of ['leftJoinAndSelect', 'where', 'andWhere']) qb[m] = jest.fn(() => qb);
    qb.getMany = jest.fn(async () => [mine, foreign]);
    const { svc, events } = setup();
    events.createQueryBuilder.mockReturnValue(qb);
    const q = { startAt: '2026-10-15T13:00:00Z', endAt: '2026-10-15T14:00:00Z', userIds: 'a' } as any;
    const forMk = await svc.conflicts({ ...q, userIds: id }, mk);
    expect(Object.values(forMk).flat().map((c) => c.title)).toEqual(['Mío', 'Ocupado']);
    const forUser = await svc.conflicts({ ...q, userIds: id }, creator);
    expect(Object.values(forUser).flat().map((c) => c.title)).toEqual(['Mío', 'Secreto']);
  });

  it('crear ignora externalContacts y editar conserva los existentes', async () => {
    const created = setup(makeEvent({ createdById: 'm', participants: [] }));
    const res = await created.svc.create({ title: 'Mi evento', startAt: '2026-10-15T13:00:00Z', endAt: '2026-10-15T14:00:00Z', externalContacts: [{ name: 'Intruso' }] } as any, mk);
    expect(created.contacts.resolve).toHaveBeenCalledWith([], mk);
    expect(res.externalContacts).toEqual([]);

    const edit = setup(makeEvent({ createdById: 'm' }));
    const upd = await edit.svc.update('e1', { title: 'Nuevo', externalContacts: [] } as any, mk);
    expect(edit.contacts.resolve).not.toHaveBeenCalled();
    expect(edit.event.externalContacts).toEqual([EXTERNAL]);
    expect(upd.externalContacts).toEqual([]);
  });
});

describe('Los contactos externos NUNCA reciben correo', () => {
  function mailSetup() {
    const sent: { to: string; subject: string; html: string; cc?: string[] }[] = [];
    const mail: any = { send: jest.fn(async (to: string, subject: string, html: string, _invite?: unknown, cc?: string[]) => { sent.push({ to, subject, html, cc }); return true; }) };
    const notifications = new NotificationsService(mail, { get: (_k: string, d: any) => d } as any, { findOne: jest.fn(async () => ({ copyEmails: [] })) } as any, { sendToUsers: jest.fn(async () => undefined) } as any);
    return { sent, notifications };
  }

  /** Reenvía a NotificationsService exactamente lo que EventsService emite. */
  function wire(emitter: any, notifications: NotificationsService) {
    const handlers: Record<string, (p: any) => Promise<void>> = {
      'event.invited': (p) => notifications.onEventInvited(p),
      'event.changed': (p) => notifications.onEventChanged(p),
      'event.cancelled': (p) => notifications.onEventCancelled(p),
      'event.reminder': (p) => notifications.onEventReminder(p),
    };
    const pending: Promise<void>[] = [];
    emitter.emit.mockImplementation((name: string, payload: any) => {
      // la carga útil no puede contener a los externos
      expect(JSON.stringify(payload)).not.toContain(EXTERNAL.email);
      expect(JSON.stringify(payload)).not.toContain('externalContacts');
      pending.push(handlers[name](payload));
    });
    return () => Promise.all(pending);
  }

  it('invitar, cambiar, cancelar y recordar solo escribe a usuarios internos', async () => {
    const { sent, notifications } = mailSetup();
    const ctx = setup(makeEvent({ participants: [u('a'), u('b')], reminderMinutes: 15 }));
    const flush = wire(ctx.emitter, notifications);

    await ctx.svc.create({ title: 'Con cliente', startAt: '2026-10-15T13:00:00Z', endAt: '2026-10-15T14:00:00Z', participantIds: ['a', 'b'], externalContacts: [{ name: EXTERNAL.name, email: EXTERNAL.email }] }, creator);
    await ctx.svc.update('e1', { participantIds: ['a', 'b'], location: 'Zoom' }, creator);
    await ctx.svc.move('e1', { startAt: '2026-10-15T15:00:00Z', endAt: '2026-10-15T16:00:00Z', allDay: false }, creator);
    await ctx.svc.remove('e1', creator);

    // recordatorio desde el planificador
    const qb: any = {};
    for (const m of ['leftJoinAndSelect', 'where', 'andWhere', 'update', 'set']) qb[m] = jest.fn(() => qb);
    qb.getMany = jest.fn(async () => [makeEvent({ participants: [u('a'), u('b')], reminderMinutes: 15 })]);
    qb.execute = jest.fn(async () => ({ affected: 1 }));
    const repo: any = { createQueryBuilder: jest.fn(() => qb) };
    const sched = new SchedulerService({} as any, {} as any, repo, ctx.emitter, ctx.audit, {} as any, { get: (_k: string, d: any) => d } as any, {} as any);
    await sched.runEventReminders(new Date('2026-10-15T12:50:00Z'));
    await flush();

    expect(sent.length).toBeGreaterThan(0);
    for (const m of sent) {
      expect(m.to).not.toBe(EXTERNAL.email);
      expect(m.html).not.toContain(EXTERNAL.email);
      expect(m.html).not.toContain(EXTERNAL.name);
    }
    expect(new Set(sent.map((m) => m.to))).toEqual(new Set(['a@t.com', 'b@t.com', 'c@t.com']));
  });

  it('el recordatorio se envía una sola vez (reclamo atómico)', async () => {
    const qb: any = {};
    for (const m of ['leftJoinAndSelect', 'where', 'andWhere', 'update', 'set']) qb[m] = jest.fn(() => qb);
    qb.getMany = jest.fn(async () => [makeEvent({ reminderMinutes: 5 })]);
    qb.execute = jest.fn().mockResolvedValueOnce({ affected: 1 }).mockResolvedValueOnce({ affected: 0 });
    const repo: any = { createQueryBuilder: jest.fn(() => qb) };
    const emitter: any = { emit: jest.fn() };
    const sched = new SchedulerService({} as any, {} as any, repo, emitter, { log: jest.fn() } as any, {} as any, { get: (_k: string, d: any) => d } as any, {} as any);
    await sched.runEventReminders(new Date('2026-10-15T12:56:00Z'));
    await sched.runEventReminders(new Date('2026-10-15T12:57:00Z'));
    expect(emitter.emit.mock.calls.filter((c: any[]) => c[0] === 'event.reminder')).toHaveLength(1);
  });
});

describe('EventsService series (alcances this / following / all)', () => {
  const ALL_BUT_DATE = ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] as const;
  afterEach(() => jest.useRealTimers());

  /** Repositorios en memoria: lo justo para ejercitar crear/editar/borrar series sin base de datos. */
  function seriesSetup(now = '2026-10-01T12:00:00Z') {
    jest.useFakeTimers({ now: new Date(now), doNotFake: [...ALL_BUT_DATE] });
    const store: any[] = [];
    const seriesStore: any[] = [];
    let n = 0;
    const events: any = {
      findOne: jest.fn(async ({ where }: any) => store.find((r) => r.id === where.id) ?? null),
      find: jest.fn(async ({ where }: any) =>
        store.filter((r) => r.seriesId === where.seriesId).sort((a, b) => a.startAt.getTime() - b.startAt.getTime())),
      save: jest.fn(async (x: any) => {
        for (const r of Array.isArray(x) ? x : [x]) {
          r.id ??= `ev${++n}`;
          if (!store.includes(r)) store.push(r);
        }
        return x;
      }),
      create: jest.fn((x: any) => ({ createdAt: new Date(), updatedAt: new Date(), ...x })),
      delete: jest.fn(async (ids: string | string[]) => {
        for (const id of ([] as string[]).concat(ids)) {
          const i = store.findIndex((r) => r.id === id);
          if (i >= 0) store.splice(i, 1);
        }
      }),
    };
    const series: any = {
      find: jest.fn(async () => [...seriesStore]),
      create: jest.fn((x: any) => ({ ...x })),
      save: jest.fn(async (x: any) => {
        x.id ??= `s${seriesStore.length + 1}`;
        if (!seriesStore.includes(x)) seriesStore.push(x);
        return x;
      }),
      delete: jest.fn(async (id: string) => {
        const i = seriesStore.findIndex((r) => r.id === id);
        if (i >= 0) seriesStore.splice(i, 1);
      }),
    };
    events.manager = { transaction: (fn: any) => fn({ getRepository: (e: unknown) => (e === CalendarEvent ? events : series) }) };
    const users: any = { find: jest.fn(async (opts: any) => [u('a'), u('b')].filter((x) => opts.where.id._value.includes(x.id))) };
    const contacts: any = { resolve: jest.fn(async () => []) };
    const audit: any = { log: jest.fn() };
    const emitter: any = { emit: jest.fn() };
    const svc = new EventsService(events, users, {} as any, contacts, audit, emitter, series, { get: (_k: string, d: any) => d } as any);
    const emitted = (name: string) => emitter.emit.mock.calls.filter((c: any[]) => c[0] === name).map((c: any[]) => c[1]);
    const starts = (sid?: string) => store.filter((r) => !sid || r.seriesId === sid).map((r) => r.startAt.toISOString()).sort();
    return { svc, store, seriesStore, events, series, audit, emitter, emitted, starts };
  }

  // lunes 10:00 hora de Santiago (UTC-3 en octubre), 4 repeticiones: 5, 12, 19 y 26 de octubre
  const weekly = { title: 'Semanal', startAt: '2026-10-05T13:00:00Z', endAt: '2026-10-05T14:00:00Z', participantIds: ['a'], recurrence: { freq: 'weekly' as const, interval: 1, count: 4 } };

  it('crear una serie genera todas las reuniones y envía UN solo correo de invitación', async () => {
    const { svc, store, seriesStore, emitted, audit } = seriesSetup();
    const created = await svc.create(weekly, creator);
    expect(store).toHaveLength(4);
    expect(seriesStore).toHaveLength(1);
    expect(seriesStore[0]).toMatchObject({ freq: 'weekly', byWeekday: [1], count: 4, deletedStarts: [] });
    expect(created).toMatchObject({ seriesId: seriesStore[0].id, isException: false, originalStartAt: '2026-10-05T13:00:00.000Z' });
    expect(created.recurrence).toEqual({ freq: 'weekly', interval: 1, byWeekday: [1], until: null, count: 4 });
    const invited = emitted('event.invited');
    expect(invited).toHaveLength(1);
    expect(invited[0].event.series).toMatchObject({ scope: 'series', exdates: [], rule: { freq: 'weekly' } });
    expect(audit.log).toHaveBeenCalledTimes(1);
  });

  it('rechaza reglas inválidas', async () => {
    const { svc } = seriesSetup();
    await expect(svc.create({ ...weekly, recurrence: { freq: 'daily', interval: 1, count: 3, until: '2026-12-01' } }, creator)).rejects.toThrow(/ambos/);
    await expect(svc.create({ ...weekly, recurrence: { freq: 'daily', interval: 1, until: '2026-10-01' } }, creator)).rejects.toThrow(/antes del inicio/);
  });

  it('this: edita solo esa reunión, la marca como excepción y avisa con el UID de la serie y RECURRENCE-ID', async () => {
    const { svc, store, emitted, emitter } = seriesSetup();
    await svc.create(weekly, creator);
    emitter.emit.mockClear();
    const target = store[1];
    const out = await svc.update(target.id, { title: 'Solo esta', startAt: '2026-10-12T15:00:00Z', endAt: '2026-10-12T16:00:00Z' }, creator, 'this');
    expect(out).toMatchObject({ title: 'Solo esta', isException: true, originalStartAt: '2026-10-12T13:00:00.000Z' });
    expect(store.filter((r) => r.title === 'Solo esta')).toHaveLength(1);
    const changed = emitted('event.changed');
    expect(changed).toHaveLength(1);
    expect(changed[0].event.series).toMatchObject({ scope: 'occurrence', recurrenceId: '2026-10-12T13:00:00.000Z' });
  });

  it('mover (arrastrar) una reunión de la serie solo cambia esa y la marca como excepción', async () => {
    const { svc, store } = seriesSetup();
    await svc.create(weekly, creator);
    await svc.move(store[2].id, { startAt: '2026-10-20T13:00:00Z', endAt: '2026-10-20T14:00:00Z', allDay: false }, creator);
    expect(store.map((r) => r.isException)).toEqual([false, false, true, false]);
  });

  it('this: eliminar una reunión no la regenera y queda como EXDATE', async () => {
    const { svc, store, seriesStore, emitted, emitter, starts } = seriesSetup();
    await svc.create({ ...weekly, recurrence: { freq: 'weekly', interval: 1 } }, creator); // sin fin: 12 meses
    const total = store.length;
    emitter.emit.mockClear();
    const victim = store[2];
    await svc.remove(victim.id, creator);
    expect(store).toHaveLength(total - 1);
    expect(seriesStore[0].deletedStarts.map((d: Date) => d.toISOString())).toEqual(['2026-10-19T13:00:00.000Z']);
    const cancelled = emitted('event.cancelled');
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0].event.series).toMatchObject({ scope: 'occurrence', recurrenceId: '2026-10-19T13:00:00.000Z' });
    // aunque el cron regenere (más adelante), esa fecha no reaparece
    seriesStore[0].generatedUntil = new Date('2026-10-02T00:00:00Z');
    await svc.extendSeries(new Date('2026-12-01T00:00:00Z'));
    expect(starts()).not.toContain('2026-10-19T13:00:00.000Z');
    expect(store.length).toBeGreaterThan(total - 1);
  });

  it('extender series no envía correos y completa 12 meses', async () => {
    const { svc, store, seriesStore, emitter } = seriesSetup();
    await svc.create({ ...weekly, recurrence: { freq: 'weekly', interval: 1 } }, creator);
    const before = store.length;
    emitter.emit.mockClear();
    const res = await svc.extendSeries(new Date('2027-06-01T00:00:00Z'));
    expect(res.series).toBe(1);
    expect(store.length).toBeGreaterThan(before);
    expect(emitter.emit).not.toHaveBeenCalled();
    expect(seriesStore[0].generatedUntil.toISOString()).toBe('2028-06-01T00:00:00.000Z');
  });

  it('all: los campos van a todas las reuniones salvo las excepciones; un solo correo', async () => {
    const { svc, store, emitted, emitter } = seriesSetup();
    await svc.create(weekly, creator);
    await svc.update(store[3].id, { title: 'Especial' }, creator, 'this');
    emitter.emit.mockClear();
    await svc.update(store[0].id, { title: 'Nuevo título', location: 'Zoom' }, creator, 'all');
    expect(store.map((r) => r.title)).toEqual(['Nuevo título', 'Nuevo título', 'Nuevo título', 'Especial']);
    expect(store.map((r) => r.location)).toEqual(['Zoom', 'Zoom', 'Zoom', '']);
    const changed = emitted('event.changed');
    expect(changed).toHaveLength(1);
    expect(changed[0].event.series).toMatchObject({ scope: 'series' });
  });

  it('all con cambio de horario: regenera solo las futuras sin excepción y respeta pasadas y excepciones', async () => {
    const { svc, store, starts } = seriesSetup('2026-10-14T12:00:00Z');
    // creada "antes", con las dos primeras ya pasadas
    await svc.create(weekly, creator);
    await svc.update(store[3].id, { title: 'Especial' }, creator, 'this'); // 26 de oct: excepción
    const clicked = store[2]; // 19 de oct
    await svc.update(clicked.id, { startAt: '2026-10-19T14:00:00Z', endAt: '2026-10-19T15:00:00Z' }, creator, 'all');
    // pasadas intactas (13:00Z), futura regenerada a las 11:00 locales (14:00Z), excepción intacta
    expect(starts()).toEqual([
      '2026-10-05T13:00:00.000Z', '2026-10-12T13:00:00.000Z', '2026-10-19T14:00:00.000Z', '2026-10-26T13:00:00.000Z',
    ]);
    expect(store.find((r) => r.title === 'Especial').isException).toBe(true);
  });

  it('all: las reuniones eliminadas no reaparecen al regenerar', async () => {
    const { svc, store, starts } = seriesSetup();
    await svc.create(weekly, creator);
    await svc.remove(store[1].id, creator); // se borra el 12 de oct
    await svc.update(store[0].id, { startAt: '2026-10-05T14:00:00Z', endAt: '2026-10-05T15:00:00Z' }, creator, 'all');
    expect(starts()).toEqual(['2026-10-05T14:00:00.000Z', '2026-10-19T14:00:00.000Z', '2026-10-26T14:00:00.000Z']);
  });

  it('following: la serie original termina el día anterior y nace una serie nueva con los cambios', async () => {
    const { svc, store, seriesStore, emitted, emitter, audit } = seriesSetup();
    await svc.create(weekly, creator);
    const oldId = seriesStore[0].id;
    const clicked = store[2]; // 19 de oct
    emitter.emit.mockClear();
    audit.log.mockClear();
    const out = await svc.update(clicked.id, { title: 'Desde aquí' }, creator, 'following');
    expect(seriesStore).toHaveLength(2);
    expect(seriesStore[0]).toMatchObject({ id: oldId, until: '2026-10-18', count: null });
    expect(seriesStore[1]).toMatchObject({ freq: 'weekly', count: 2 }); // las 2 repeticiones que faltaban
    expect(out.seriesId).toBe(seriesStore[1].id);
    expect(store.filter((r) => r.seriesId === oldId).map((r) => r.title)).toEqual(['Semanal', 'Semanal']);
    expect(store.filter((r) => r.seriesId === seriesStore[1].id).map((r) => r.title)).toEqual(['Desde aquí', 'Desde aquí']);
    expect(store).toHaveLength(4);
    // un correo por serie: la original (nuevo UNTIL) y la nueva
    const changed = emitted('event.changed');
    expect(changed.map((c: any) => [c.event.series.id, c.event.series.scope])).toEqual([[oldId, 'series'], [seriesStore[1].id, 'series']]);
    expect(changed[0].extraChanges[0].to).toContain('hasta el 18 de octubre');
    expect(audit.log).toHaveBeenCalledTimes(1);
  });

  it('following sobre la primera reunión equivale a editar toda la serie', async () => {
    const { svc, store, seriesStore } = seriesSetup();
    await svc.create(weekly, creator);
    await svc.update(store[0].id, { title: 'Todas' }, creator, 'following');
    expect(seriesStore).toHaveLength(1);
    expect(store.every((r) => r.title === 'Todas')).toBe(true);
  });

  it('following con recurrence null deja la reunión suelta y borra las siguientes', async () => {
    const { svc, store, seriesStore } = seriesSetup();
    await svc.create(weekly, creator);
    const out = await svc.update(store[2].id, { recurrence: null }, creator, 'following');
    expect(out.seriesId).toBeNull();
    expect(out.recurrence).toBeNull();
    expect(store).toHaveLength(3);
    expect(seriesStore[0].until).toBe('2026-10-18');
  });

  it('delete following corta la serie; delete all borra todo y envía una sola cancelación', async () => {
    const a = seriesSetup();
    await a.svc.create(weekly, creator);
    a.emitter.emit.mockClear();
    await a.svc.remove(a.store[2].id, creator, { scope: 'following' });
    expect(a.store).toHaveLength(2);
    expect(a.seriesStore[0].until).toBe('2026-10-18');
    expect(a.emitted('event.cancelled')).toHaveLength(0);
    expect(a.emitted('event.changed')).toHaveLength(1);

    const b = seriesSetup();
    await b.svc.create(weekly, creator);
    b.emitter.emit.mockClear();
    await b.svc.remove(b.store[1].id, creator, { scope: 'all' });
    expect(b.store).toHaveLength(0);
    expect(b.seriesStore).toHaveLength(0);
    const cancelled = b.emitted('event.cancelled');
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0].event.series.scope).toBe('series');
    expect(b.audit.log).toHaveBeenLastCalledWith(creator, 'event.delete_series', 'event_series', 's1', expect.anything(), expect.anything());
  });

  it('un usuario ajeno no puede editar ni borrar una serie; skipPermission sigue funcionando', async () => {
    const { svc, store } = seriesSetup();
    await svc.create(weekly, creator);
    await expect(svc.update(store[0].id, { title: 'x' }, other, 'all')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.remove(store[0].id, other, { scope: 'all' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.remove(store[0].id, other, { skipPermission: true })).resolves.toEqual({ ok: true });
    expect(store).toHaveLength(3);
  });

  it('convertir un evento suelto en serie: ocurrencia 0 + generadas, retira la invitación vieja y envía una invitación de la serie', async () => {
    const { svc, store, seriesStore, emitted, emitter, audit } = seriesSetup();
    // evento suelto ya existente
    const single = await svc.create({ title: 'Suelta', startAt: '2026-10-05T13:00:00Z', endAt: '2026-10-05T14:00:00Z', participantIds: ['a'] }, creator);
    expect(store).toHaveLength(1);
    emitter.emit.mockClear();
    audit.log.mockClear();
    const out = await svc.update(single.id, { title: 'Ahora semanal', recurrence: { freq: 'weekly', interval: 1, count: 3 } }, creator, 'all');
    expect(out).toMatchObject({ id: single.id, title: 'Ahora semanal', seriesId: seriesStore[0].id, isException: false, originalStartAt: '2026-10-05T13:00:00.000Z' });
    expect(store.map((r) => r.startAt.toISOString())).toEqual(['2026-10-05T13:00:00.000Z', '2026-10-12T13:00:00.000Z', '2026-10-19T13:00:00.000Z']);
    expect(store.every((r) => r.title === 'Ahora semanal')).toBe(true);
    expect(audit.log).toHaveBeenCalledTimes(1);
    const cancelled = emitted('event.cancelled');
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]).toMatchObject({ replacedBySeries: true });
    expect(cancelled[0].event.series).toBeUndefined();
    const changed = emitted('event.changed');
    expect(changed).toHaveLength(1);
    expect(changed[0].event.series).toMatchObject({ scope: 'series', id: seriesStore[0].id });
    expect(changed[0].extraChanges[0]).toMatchObject({ field: 'recurrence', from: 'No se repite' });
  });

  it('recurrence null en un evento suelto no hace nada especial', async () => {
    const { svc, seriesStore, emitter } = seriesSetup();
    const single = await svc.create({ title: 'Suelta', startAt: '2026-10-05T13:00:00Z', endAt: '2026-10-05T14:00:00Z', participantIds: ['a'] }, creator);
    emitter.emit.mockClear();
    await svc.update(single.id, { recurrence: null }, creator);
    expect(seriesStore).toHaveLength(0);
    expect(emitter.emit).not.toHaveBeenCalled();
  });

  it('el scope se ignora en eventos sueltos', async () => {
    const { svc, audit, emitter } = setup();
    await svc.update('e1', { title: 'Nuevo' }, creator, 'all');
    expect(audit.log).toHaveBeenCalledWith(creator, 'event.update', 'event', 'e1', expect.anything(), expect.anything());
    expect(emitter.emit.mock.calls[0][0]).toBe('event.changed');
  });
});
