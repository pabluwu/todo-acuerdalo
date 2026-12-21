import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Not } from 'typeorm';
import { AppointmentsService } from './appointments.service';

const NOW = new Date('2026-10-12T11:00:00Z'); // lunes 08:00 en Santiago: el bloque de prueba queda a 25 h
const SLOT = '2026-10-13T12:00:00.000Z'; // martes 09:00 Santiago (UTC-3)
const actor: any = { id: 'adm', email: 'adm@t.com', name: 'Admin', role: 'admin' };
const user = (id: string) => ({ id, name: `User ${id}`, email: `${id}@t.com`, isActive: true });

function makeAppointment(over: any = {}) {
  return {
    id: 'ap1', eventId: 'e1', clientName: 'Cliente', clientEmail: 'c@x.com', clientPhone: '+56911112222', description: 'Caso',
    startAt: new Date(SLOT), endAt: new Date('2026-10-13T13:00:00Z'), status: 'solicitada', origin: 'external',
    statusChangedAt: null, statusChangedById: null, createdAt: new Date(), updatedAt: new Date(), ...over,
  };
}

function qb(rows: any[]) {
  const b: any = { leftJoinAndSelect: () => b, where: () => b, andWhere: () => b, orderBy: () => b, getMany: async () => rows };
  return b;
}

function setup(opts: { appointment?: any; events?: any[]; taken?: any[]; saveError?: any } = {}) {
  const appointment = opts.appointment ?? makeAppointment();
  const appointments: any = {
    findOne: jest.fn(async () => appointment),
    save: jest.fn(async (x) => x),
    createQueryBuilder: jest.fn(() => qb(opts.taken ?? [])),
  };
  const events: any = { createQueryBuilder: jest.fn(() => qb(opts.events ?? [])) };
  const users: any = { find: jest.fn(async () => [user('a'), user('b')]) };
  const manager: any = {
    create: jest.fn((_e, x) => ({ ...x })),
    save: jest.fn(async (entity: any, x: any) => {
      if (opts.saveError && entity.name === 'Appointment') throw opts.saveError;
      return { ...x, id: entity.name === 'Appointment' ? 'ap-new' : 'e-new' };
    }),
  };
  const dataSource: any = { transaction: jest.fn(async (cb: any) => cb(manager)) };
  const eventsService: any = {
    remove: jest.fn(async () => ({ ok: true })),
    getOrFail: jest.fn(async () => ({
      id: 'e-new', title: 'Cita: Ana', description: '', location: '', startAt: new Date(SLOT), endAt: new Date('2026-10-13T13:00:00Z'),
      allDay: false, participants: [user('a'), user('b')], createdBy: null,
    })),
  };
  const contacts: any = { resolve: jest.fn(async () => [{ id: 'ct1', name: 'Ana', email: 'ana@x.com' }]) };
  const audit: any = { log: jest.fn() };
  const emitter: any = { emit: jest.fn() };
  const config: any = { get: jest.fn(() => undefined) };
  const svc = new AppointmentsService(appointments, events, users, dataSource, eventsService, contacts, audit, emitter, config);
  return { svc, users, appointments, appointment, eventsService, audit, emitter, manager, contacts, dataSource };
}

const dto = (startAt = SLOT) => ({ name: 'Ana', email: 'ana@x.com', phone: '+56 9 1111 2222', description: 'Divorcio', startAt });
const emitted = (m: jest.Mock) => m.mock.calls.map((c: any[]) => c[0]);

describe('AppointmentsService.createPublic', () => {
  it('crea evento y cita externa, con todos los usuarios activos, y emite los avisos', async () => {
    const { svc, manager, emitter, audit, contacts } = setup();
    const res = await svc.createPublic(dto(), NOW);
    expect(res).toEqual({ id: 'ap-new', status: 'solicitada', startAt: SLOT, endAt: '2026-10-13T13:00:00.000Z' });
    expect(contacts.resolve).toHaveBeenCalledWith([{ name: 'Ana', email: 'ana@x.com' }], null);
    const [, eventData] = manager.save.mock.calls[0];
    expect(eventData).toMatchObject({ title: 'Cita: Ana', createdById: null, allDay: false });
    expect(eventData.participants.map((p: any) => p.id)).toEqual(['a', 'b']);
    expect(eventData.description).toContain('+56 9 1111 2222');
    expect(eventData.description).toContain('Divorcio');
    const [, apData] = manager.save.mock.calls[1];
    expect(apData).toMatchObject({ origin: 'external', status: 'solicitada', eventId: 'e-new' });
    expect(audit.log).toHaveBeenCalledWith(null, 'appointment.create', 'appointment', 'ap-new', null, expect.anything());
    expect(emitted(emitter.emit)).toEqual(['event.invited', 'appointment.requested']);
  });

  it('excluye a Marketing de los participantes y de la disponibilidad', async () => {
    const { svc, users } = setup();
    await svc.createPublic(dto(), NOW);
    expect(users.find).toHaveBeenCalledWith({ where: { isActive: true, isBot: false, role: Not('marketing') } });
  });

  it('409 si el bloque ya lo ocupa otra cita activa', async () => {
    const { svc, dataSource } = setup({ taken: [{ startAt: new Date(SLOT), endAt: new Date('2026-10-13T13:00:00Z') }] });
    await expect(svc.createPublic(dto(), NOW)).rejects.toBeInstanceOf(ConflictException);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('409 si la cita antigua de 30 min (09:30-10:00) ocupa parte del bloque', async () => {
    const { svc, dataSource } = setup({ taken: [{ startAt: new Date('2026-10-13T12:30:00Z'), endAt: new Date('2026-10-13T13:00:00Z') }] });
    await expect(svc.createPublic(dto(), NOW)).rejects.toBeInstanceOf(ConflictException);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('409 por falta de anticipación (bloque válido a menos de 24 h), sin abrir la transacción', async () => {
    const { svc, dataSource, contacts } = setup();
    const tooSoon = new Date('2026-10-12T12:00:01Z'); // el bloque queda a 23 h 59 min 59 s
    await expect(svc.createPublic(dto(), tooSoon)).rejects.toMatchObject({
      status: 409,
      message: 'Las citas se agendan con al menos 24 horas de anticipación',
    });
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(contacts.resolve).not.toHaveBeenCalled();
  });

  it('acepta un bloque que empieza exactamente 24 h después', async () => {
    const { svc } = setup();
    await expect(svc.createPublic(dto(), new Date('2026-10-12T12:00:00Z'))).resolves.toMatchObject({ id: 'ap-new' });
  });

  it('409 si todos los usuarios tienen un evento en ese bloque', async () => {
    const busy = { startAt: new Date('2026-10-13T11:00:00Z'), endAt: new Date('2026-10-13T13:00:00Z'), allDay: false, participants: [user('a'), user('b')] };
    const { svc } = setup({ events: [busy] });
    await expect(svc.createPublic(dto(), NOW)).rejects.toBeInstanceOf(ConflictException);
  });

  it('409 si el índice único rechaza la carrera, sin emitir nada', async () => {
    const { svc, emitter } = setup({ saveError: { code: '23505' } });
    await expect(svc.createPublic(dto(), NOW)).rejects.toBeInstanceOf(ConflictException);
    expect(emitter.emit).not.toHaveBeenCalled();
  });

  it('400 para horarios que no son un bloque: hoy, fin de semana, desalineado o fuera de la ventana', async () => {
    const { svc } = setup();
    for (const startAt of [
      '2026-10-12T19:00:00.000Z', // hoy 16:00
      '2026-10-17T12:00:00.000Z', // sábado
      '2026-10-13T12:10:00.000Z', // desalineado
      '2026-10-13T08:00:00.000Z', // antes de las 09:00 locales
      '2026-12-15T12:00:00.000Z', // fuera de la ventana
    ]) {
      await expect(svc.createPublic(dto(startAt), NOW)).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});

describe('AppointmentsService.setStatus', () => {
  it('solicitada -> aceptada: guarda el estado, audita y emite appointment.accepted', async () => {
    const { svc, appointment, audit, emitter, eventsService } = setup();
    const res = await svc.setStatus('ap1', 'aceptada', actor);
    expect(res.status).toBe('aceptada');
    expect(appointment.statusChangedById).toBe('adm');
    expect(eventsService.remove).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(actor, 'appointment.accept', 'appointment', 'ap1', expect.anything(), expect.anything());
    expect(emitter.emit).toHaveBeenCalledWith('appointment.accepted', expect.objectContaining({ appointment: expect.objectContaining({ eventId: 'e1' }) }));
  });

  it('cancelar elimina el evento, libera la cita y conserva el eventId en el aviso para el CANCEL del cliente', async () => {
    for (const from of ['solicitada', 'aceptada']) {
      const { svc, appointment, eventsService, emitter } = setup({ appointment: makeAppointment({ status: from }) });
      const res = await svc.setStatus('ap1', 'cancelada', actor);
      expect(eventsService.remove).toHaveBeenCalledWith('e1', actor, { skipPermission: true });
      expect(res.status).toBe('cancelada');
      expect(appointment.eventId).toBeNull();
      const [name, payload] = emitter.emit.mock.calls[0];
      expect(name).toBe('appointment.cancelled');
      expect(payload.appointment.eventId).toBe('e1');
    }
  });

  it('si el evento ya no existe igual cancela', async () => {
    const { svc, eventsService } = setup();
    eventsService.remove.mockRejectedValueOnce(new NotFoundException());
    await expect(svc.setStatus('ap1', 'cancelada', actor)).resolves.toMatchObject({ status: 'cancelada' });
  });

  it('transiciones inválidas: desde cancelada y aceptada -> aceptada', async () => {
    const a = setup({ appointment: makeAppointment({ status: 'cancelada' }) });
    await expect(a.svc.setStatus('ap1', 'aceptada', actor)).rejects.toBeInstanceOf(BadRequestException);
    await expect(a.svc.setStatus('ap1', 'cancelada', actor)).rejects.toBeInstanceOf(BadRequestException);
    const b = setup({ appointment: makeAppointment({ status: 'aceptada' }) });
    await expect(b.svc.setStatus('ap1', 'aceptada', actor)).rejects.toBeInstanceOf(BadRequestException);
    expect(b.appointments.save).not.toHaveBeenCalled();
    expect(b.emitter.emit).not.toHaveBeenCalled();
  });

  it('404 si la cita no existe', async () => {
    const { svc, appointments } = setup();
    appointments.findOne.mockResolvedValueOnce(null);
    await expect(svc.setStatus('x', 'aceptada', actor)).rejects.toBeInstanceOf(NotFoundException);
  });
});
