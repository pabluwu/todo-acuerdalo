import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { computeRecipients, detectChanges, newlyAssigned, snapshotTask, TaskSnapshot } from './task-changes';
import { TasksService } from './tasks.service';

const u = (id: string, isActive = true) => ({ id, name: `User ${id}`, email: `${id}@t.com`, isActive });

const base: TaskSnapshot = {
  title: 'T', description: 'd', status: 'not_started', priority: 'medium', typeId: 't1', typeName: 'Interna',
  dueDate: null, assigneeIds: ['a'], assigneeNames: ['User a'],
};

describe('detectChanges', () => {
  it('no detecta nada si no hay diferencias', () => {
    expect(detectChanges(base, { ...base })).toEqual([]);
  });

  it('detecta cada campo cambiado con etiquetas legibles', () => {
    const after: TaskSnapshot = {
      ...base, title: 'Nuevo', description: 'otra', status: 'in_progress', priority: 'high',
      typeId: 't2', typeName: 'Clientes', dueDate: '2026-01-01T10:00:00.000Z', assigneeIds: ['a', 'b'], assigneeNames: ['User a', 'User b'],
    };
    const fields = detectChanges(base, after).map((c) => c.field);
    expect(fields).toEqual(['title', 'description', 'status', 'priority', 'type', 'dueDate', 'assignees']);
    const status = detectChanges(base, after).find((c) => c.field === 'status')!;
    expect(status.from).toBe('Sin iniciar');
    expect(status.to).toBe('En proceso');
  });

  it('detecta nuevos asignados', () => {
    const added = newlyAssigned(base, [u('a'), u('b')] as any);
    expect(added.map((x) => x.id)).toEqual(['b']);
  });
});

describe('computeRecipients', () => {
  it('une asignados y admins sin duplicados, incluido el autor', () => {
    const r = computeRecipients([u('a'), u('b')], [u('b'), u('admin')]);
    expect(r.map((x) => x.id).sort()).toEqual(['a', 'admin', 'b']);
  });

  it('excluye usuarios inactivos y los excluidos explícitamente', () => {
    const r = computeRecipients([u('a', false), u('b')], [u('admin')], ['admin']);
    expect(r.map((x) => x.id)).toEqual(['b']);
  });

  it('notifica al admin aunque sea quien hizo el cambio', () => {
    expect(computeRecipients([], [u('admin')]).map((x) => x.id)).toEqual(['admin']);
  });
});

describe('TasksService.update', () => {
  function setup() {
    const task: any = {
      id: 't', title: 'T', description: 'd', status: 'not_started', priority: 'medium', typeId: 't1',
      type: { id: 't1', name: 'Interna', isActive: true }, dueDate: new Date('2026-01-01T00:00:00Z'),
      assignees: [u('a')], dueSoonNotifiedAt: new Date(), overdueNotifiedAt: new Date(), createdBy: null,
    };
    const tasks: any = { findOne: jest.fn(async () => task), save: jest.fn(async (x) => x), createQueryBuilder: jest.fn() };
    const users: any = { find: jest.fn(async () => [u('a'), u('b')]) };
    const audit: any = { log: jest.fn() };
    const events: any = { emit: jest.fn() };
    const svc = new TasksService(tasks, users, {} as any, {} as any, {} as any, audit, events, { delete: async () => undefined } as any);
    return { svc, task, events, audit };
  }
  const actor: any = { id: 'a', email: 'a@t.com', name: 'User a', role: 'user' };

  it('emite task.changed solo con los campos modificados y reinicia flags al cambiar dueDate', async () => {
    const { svc, events, task, audit } = setup();
    await svc.update('t', { priority: 'high', dueDate: '2026-02-02T00:00:00Z' }, actor);
    expect(task.dueSoonNotifiedAt).toBeNull();
    expect(task.overdueNotifiedAt).toBeNull();
    const call = events.emit.mock.calls.find((c: any[]) => c[0] === 'task.changed');
    expect(call[1].changes.map((c: any) => c.field)).toEqual(['priority', 'dueDate']);
    expect(audit.log).toHaveBeenCalledWith(actor, 'task.update', 'task', 't', expect.anything(), expect.anything());
  });

  it('emite task.assigned solo para los recién asignados', async () => {
    const { svc, events } = setup();
    await svc.update('t', { assigneeIds: ['a', 'b'] }, actor);
    const call = events.emit.mock.calls.find((c: any[]) => c[0] === 'task.assigned');
    expect(call[1].newAssignees.map((x: any) => x.id)).toEqual(['b']);
    const changed = events.emit.mock.calls.find((c: any[]) => c[0] === 'task.changed');
    expect(changed[1].excludeUserIds).toEqual(['b']);
  });

  it('no emite nada si no hay cambios', async () => {
    const { svc, events } = setup();
    await svc.update('t', { title: 'T' }, actor);
    expect(events.emit).not.toHaveBeenCalled();
  });
});

describe('snapshotTask', () => {
  it('ordena los asignados por id', () => {
    const s = snapshotTask({ title: 'x', description: '', status: 'completed', priority: 'low', typeId: 't', type: { id: 't', name: 'N' }, dueDate: null, assignees: [u('b'), u('a')] } as any);
    expect(s.assigneeIds).toEqual(['a', 'b']);
  });
});

describe('TasksService: marketing solo ve sus tareas', () => {
  const mk: any = { id: 'm', email: 'm@t.com', name: 'Mkt', role: 'marketing' };
  const admin: any = { id: 'adm', email: 'adm@t.com', name: 'Admin', role: 'admin' };
  const normal: any = { id: 'x', email: 'x@t.com', name: 'X', role: 'user' };

  function setup(overrides: Record<string, any> = {}) {
    const task: any = {
      id: 't', title: 'T', description: 'd', status: 'not_started', priority: 'medium', typeId: 't1',
      type: { id: 't1', name: 'Interna', isActive: true }, dueDate: null, clientId: 'c1', client: { id: 'c1', name: 'Cliente' },
      assignees: [u('a')], createdById: 'otro', createdBy: { id: 'otro', name: 'Otro' },
      dueSoonNotifiedAt: null, overdueNotifiedAt: null, ...overrides,
    };
    const qb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(), leftJoin: jest.fn().mockReturnThis(), addSelect: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(), orderBy: jest.fn().mockReturnThis(), addOrderBy: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(),
      getMany: jest.fn(async () => [task]), getCount: jest.fn(async () => 1), getRawOne: jest.fn(async () => ({ next: 0 })),
    };
    const tasks: any = {
      findOne: jest.fn(async () => task), find: jest.fn(async () => [task]), save: jest.fn(async (x) => x),
      create: jest.fn((x) => ({ ...x, id: 'nueva' })), update: jest.fn(), delete: jest.fn(),
      createQueryBuilder: jest.fn(() => qb),
    };
    const users: any = { find: jest.fn(async () => [u('a'), u('m')]) };
    const types: any = { findOne: jest.fn(async () => ({ id: 't1', name: 'Interna', isActive: true })) };
    const clients: any = { findOne: jest.fn(async () => ({ id: 'c1', name: 'Cliente' })) };
    const comments: any = { find: jest.fn(async () => []) };
    const audit: any = { log: jest.fn() };
    const events: any = { emit: jest.fn() };
    const storage: any = { delete: jest.fn() };
    const svc = new TasksService(tasks, users, types, clients, comments, audit, events, storage);
    return { svc, task, tasks, qb, users, clients, audit, events, storage };
  }

  const expectNoSideEffects = (s: ReturnType<typeof setup>) => {
    expect(s.tasks.save).not.toHaveBeenCalled();
    expect(s.tasks.update).not.toHaveBeenCalled();
    expect(s.tasks.delete).not.toHaveBeenCalled();
    expect(s.storage.delete).not.toHaveBeenCalled();
    expect(s.audit.log).not.toHaveBeenCalled();
    expect(s.events.emit).not.toHaveBeenCalled();
  };

  it('get/update/move/remove de tarea ajena: 404 sin escrituras, auditoría ni eventos', async () => {
    const calls: Array<(s: ReturnType<typeof setup>) => Promise<unknown>> = [
      (s) => s.svc.get('t', mk),
      (s) => s.svc.update('t', { title: 'Nuevo', assigneeIds: ['a'] }, mk),
      (s) => s.svc.move('t', { status: 'completed', position: 0 }, mk),
      (s) => s.svc.remove('t', mk),
    ];
    for (const call of calls) {
      const s = setup();
      await expect(call(s)).rejects.toThrow(new NotFoundException('Tarea no encontrada'));
      expectNoSideEffects(s);
    }
  });

  it('marketing accede como creador y como asignado', async () => {
    const creada = setup({ createdById: 'm', createdBy: { id: 'm', name: 'Mkt' } });
    await expect(creada.svc.get('t', mk)).resolves.toMatchObject({ id: 't' });
    const asignada = setup({ assignees: [{ ...u('m') }] });
    await expect(asignada.svc.get('t', mk)).resolves.toMatchObject({ id: 't' });
    await expect(asignada.svc.move('t', { status: 'in_progress', position: 0 }, mk)).resolves.toBeDefined();
  });

  it('marketing asignado no puede eliminar una tarea que no creó (403) y el creador sí', async () => {
    const asignada = setup({ assignees: [u('m')] });
    await expect(asignada.svc.remove('t', mk)).rejects.toThrow(ForbiddenException);
    expect(asignada.tasks.delete).not.toHaveBeenCalled();
    const creada = setup({ createdById: 'm' });
    await expect(creada.svc.remove('t', mk)).resolves.toEqual({ ok: true });
    expect(creada.tasks.delete).toHaveBeenCalledWith('t');
  });

  it('quitarse como asignado de una tarea ajena se guarda y responde bien', async () => {
    const s = setup({ assignees: [u('m'), u('a')] });
    s.users.find.mockResolvedValue([u('a')]);
    s.tasks.findOne.mockImplementation(async () => s.task);
    const res: any = await s.svc.update('t', { assigneeIds: ['a'] }, mk);
    expect(s.tasks.save).toHaveBeenCalled();
    expect(res.assignees.map((x: any) => x.id)).toEqual(['a']);
  });

  it('el cliente se oculta en la respuesta pero no en la auditoría ni en los eventos', async () => {
    const s = setup({ assignees: [u('m')] });
    const res: any = await s.svc.update('t', { title: 'Otro título' }, mk);
    expect(res.client).toBeNull();
    const log = s.audit.log.mock.calls[0];
    expect(log[4].client).toEqual({ id: 'c1', name: 'Cliente' });
    expect(log[5].client).toEqual({ id: 'c1', name: 'Cliente' });
    expect(((await s.svc.get('t', mk)) as any).client).toBeNull();
  });

  it('update de marketing ignora clientId y conserva el cliente existente', async () => {
    const s = setup({ assignees: [u('m')] });
    await s.svc.update('t', { clientId: null as any }, mk);
    expect(s.task.clientId).toBe('c1');
    await s.svc.update('t', { clientId: 'otro-cliente' }, mk);
    expect(s.task.clientId).toBe('c1');
    expect(s.clients.findOne).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'otro-cliente' } }));
  });

  it('user y admin siguen cambiando el cliente y lo ven en la respuesta', async () => {
    for (const actor of [normal, admin]) {
      const s = setup();
      s.clients.findOne.mockImplementation(async (o: any) => ({ id: o.where.id, name: 'Cliente' }));
      const res: any = await s.svc.update('t', { clientId: 'c2' }, actor);
      expect(s.task.clientId).toBe('c2');
      expect(res.client).toEqual({ id: 'c2', name: 'Cliente' });
      expect(((await s.svc.get('t', actor)) as any).client).not.toBeNull();
    }
  });

  it('create de marketing ignora clientId y la respuesta no lleva cliente', async () => {
    const s = setup({ id: 'nueva', createdById: 'm' });
    const res: any = await s.svc.create({ title: 'N', typeId: 't1', clientId: 'c1' } as any, mk);
    expect(s.tasks.create).toHaveBeenCalledWith(expect.objectContaining({ clientId: null }));
    expect(res.client).toBeNull();
  });

  it('create de un usuario normal conserva el cliente', async () => {
    const s = setup({ id: 'nueva' });
    await s.svc.create({ title: 'N', typeId: 't1', clientId: 'c1' } as any, normal);
    expect(s.tasks.create).toHaveBeenCalledWith(expect.objectContaining({ clientId: 'c1' }));
  });

  it('list y rangeSummary de marketing acotan con un OR entre paréntesis e ignoran clientId', async () => {
    const s = setup();
    const res: any[] = await s.svc.list({ clientId: 'c1', assigneeId: 'a', priority: 'high', typeId: 't1' } as any, mk);
    const wheres = s.qb.andWhere.mock.calls.map((c: any[]) => c[0] as string);
    const scope = wheres.find((w: string) => w.includes('created_by'))!;
    expect(scope.startsWith('(') && scope.endsWith(')')).toBe(true);
    expect(s.qb.andWhere).toHaveBeenCalledWith(scope, { mkMe: 'm' });
    expect(wheres.some((w: string) => w.includes(':cid'))).toBe(false);
    // los parámetros existentes siguen presentes
    expect(wheres.some((w: string) => w.includes(':aid'))).toBe(true);
    expect(res[0].client).toBeNull();

    s.qb.andWhere.mockClear();
    await s.svc.rangeSummary({ clientId: 'c1', from: '2026-01-01' } as any, mk);
    const rw = s.qb.andWhere.mock.calls.map((c: any[]) => c[0] as string);
    expect(rw.some((w: string) => w.includes('created_by'))).toBe(true);
    expect(rw.some((w: string) => w.includes(':cid'))).toBe(false);
  });

  it('list y rangeSummary de user/admin no añaden el acotado y conservan el cliente', async () => {
    for (const actor of [normal, admin]) {
      const s = setup();
      const res: any[] = await s.svc.list({ clientId: 'c1' } as any, actor);
      const wheres = s.qb.andWhere.mock.calls.map((c: any[]) => c[0] as string);
      expect(wheres.some((w: string) => w.includes('created_by'))).toBe(false);
      expect(wheres.some((w: string) => w.includes(':cid'))).toBe(true);
      expect(res[0].client).toEqual({ id: 'c1', name: 'Cliente' });
      await s.svc.rangeSummary({ clientId: 'c1' } as any, actor);
      expect(s.qb.andWhere.mock.calls.map((c: any[]) => c[0] as string).some((w: string) => w.includes('created_by'))).toBe(false);
    }
  });

  it('user y admin acceden a tareas ajenas sin cambios', async () => {
    for (const actor of [normal, admin]) {
      const s = setup();
      await expect(s.svc.get('t', actor)).resolves.toMatchObject({ id: 't' });
      await expect(s.svc.update('t', { title: 'Z' }, actor)).resolves.toBeDefined();
      await expect(s.svc.move('t', { status: 'in_progress', position: 0 }, actor)).resolves.toBeDefined();
    }
  });
});
