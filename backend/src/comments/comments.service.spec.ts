import { NotFoundException } from '@nestjs/common';
import { CommentsService } from './comments.service';

const user = (id: string, role = 'user') => ({ id, name: `User ${id}`, email: `${id}@t.com`, isActive: true, role });
const MK = '11111111-1111-4111-8111-111111111111';
const MC = '22222222-2222-4222-8222-222222222222';
const MA = '33333333-3333-4333-8333-333333333333';
const B = '44444444-4444-4444-8444-444444444444';
const marketing: any = { id: 'm', email: 'm@t.com', name: 'Mkt', role: 'marketing' };
const normal: any = { id: 'u', email: 'u@t.com', name: 'User', role: 'user' };

function setup(task: any, mentionable: any[] = []) {
  const comment = { id: 'c1', taskId: 't', body: 'hola', author: null, attachments: [] };
  const comments: any = {
    find: jest.fn(async () => []),
    findOne: jest.fn(async () => ({ id: 'c1', taskId: 't' })),
    save: jest.fn(async (x) => ({ ...x, id: 'c1' })),
    create: jest.fn((x) => x),
    findOneOrFail: jest.fn(async () => comment),
  };
  const attachments: any = {
    findOne: jest.fn(async () => ({ id: 'a1', commentId: 'c1', storedName: 'tareas/t/a.pdf' })),
    save: jest.fn(),
    create: jest.fn((x) => x),
  };
  const tasks: any = { findOne: jest.fn(async () => task) };
  const users: any = { find: jest.fn(async () => mentionable) };
  const audit: any = { log: jest.fn() };
  const events: any = { emit: jest.fn() };
  const storage: any = { put: jest.fn(), delete: jest.fn(), getStream: jest.fn(async () => 'stream') };
  const svc = new CommentsService(comments, attachments, tasks, users, audit, events, storage);
  return { svc, comments, attachments, tasks, users, audit, events, storage };
}

const ownTask = () => ({ id: 't', title: 'T', createdById: 'm', assignees: [user('a')] });
const foreignTask = () => ({ id: 't', title: 'T', createdById: 'x', assignees: [user('a')] });
const file: any = { originalname: 'a.pdf', mimetype: 'application/pdf', size: 1, buffer: Buffer.from('x') };

describe('CommentsService.list', () => {
  it('marketing: 404 en una tarea ajena, sin leer comentarios', async () => {
    const { svc, comments } = setup(foreignTask());
    await expect(svc.list('t', marketing)).rejects.toThrow(new NotFoundException('Tarea no encontrada'));
    expect(comments.find).not.toHaveBeenCalled();
  });

  it('marketing lista los comentarios de una tarea que creó o donde está asignado', async () => {
    await expect(setup(ownTask()).svc.list('t', marketing)).resolves.toEqual([]);
    const asignada = { id: 't', createdById: 'x', assignees: [user('m', 'marketing')] };
    await expect(setup(asignada).svc.list('t', marketing)).resolves.toEqual([]);
  });

  it('un usuario normal lista los de cualquier tarea', async () => {
    await expect(setup(foreignTask()).svc.list('t', normal)).resolves.toEqual([]);
  });

  it('tarea inexistente: 404', async () => {
    await expect(setup(null).svc.list('t', normal)).rejects.toThrow(NotFoundException);
  });
});

describe('CommentsService.create', () => {
  it('marketing: 404 en tarea ajena antes de subir archivos, guardar, auditar o emitir', async () => {
    const { svc, storage, comments, audit, events } = setup(foreignTask());
    await expect(svc.create('t', 'hola', [file], marketing)).rejects.toThrow(new NotFoundException('Tarea no encontrada'));
    expect(storage.put).not.toHaveBeenCalled();
    expect(comments.save).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('marketing comenta en una tarea propia', async () => {
    const { svc, comments } = setup(ownTask());
    await svc.create('t', 'hola', [], marketing);
    expect(comments.save).toHaveBeenCalled();
  });

  it('descarta menciones a marketing no involucrado, en el evento y en la auditoría', async () => {
    const { svc, events, audit } = setup(ownTask(), [user(MK, 'marketing'), user(B)]);
    await svc.create('t', 'hola', [], normal, [MK, B]);
    const mentioned = events.emit.mock.calls.find((c: any[]) => c[0] === 'task.mentioned');
    expect(mentioned[1].users.map((x: any) => x.id)).toEqual([B]);
    const changed = events.emit.mock.calls.find((c: any[]) => c[0] === 'task.changed');
    expect(changed[1].excludeUserIds).toEqual([B]);
    const log = audit.log.mock.calls.find((c: any[]) => c[1] === 'comment.create');
    expect(log[5].mentions).toEqual([B]);
  });

  it('mantiene la mención a marketing que es creador o asignado', async () => {
    const task = { id: 't', title: 'T', createdById: MC, assignees: [user(MA, 'marketing')] };
    const { svc, events } = setup(task, [user(MC, 'marketing'), user(MA, 'marketing')]);
    await svc.create('t', 'hola', [], normal, [MC, MA]);
    const mentioned = events.emit.mock.calls.find((c: any[]) => c[0] === 'task.mentioned');
    expect(mentioned[1].users.map((x: any) => x.id)).toEqual([MC, MA]);
  });

  it('si solo quedaban marketing ajenos, no emite task.mentioned', async () => {
    const { svc, events } = setup(ownTask(), [user(MK, 'marketing')]);
    await svc.create('t', 'hola', [], normal, [MK]);
    expect(events.emit.mock.calls.some((c: any[]) => c[0] === 'task.mentioned')).toBe(false);
  });
});

describe('CommentsService.getAttachment', () => {
  it('marketing: 404 «Adjunto no encontrado» en tarea ajena, sin abrir el archivo', async () => {
    const { svc, storage } = setup(foreignTask());
    await expect(svc.getAttachment('a1', marketing)).rejects.toThrow(new NotFoundException('Adjunto no encontrado'));
    expect(storage.getStream).not.toHaveBeenCalled();
  });

  it('marketing abre el adjunto de una tarea propia', async () => {
    const { svc, storage } = setup(ownTask());
    const r = await svc.getAttachment('a1', marketing);
    expect(storage.getStream).toHaveBeenCalledWith('tareas/t/a.pdf');
    expect(r.stream).toBe('stream');
  });

  it('un usuario normal abre cualquier adjunto', async () => {
    const { svc, storage } = setup(foreignTask());
    await svc.getAttachment('a1', normal);
    expect(storage.getStream).toHaveBeenCalled();
  });

  it('adjunto inexistente: 404', async () => {
    const s = setup(ownTask());
    s.attachments.findOne.mockResolvedValue(null);
    await expect(s.svc.getAttachment('a1', normal)).rejects.toThrow(new NotFoundException('Adjunto no encontrado'));
  });
});
