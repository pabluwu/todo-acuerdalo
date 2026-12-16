import { canSeeTask, involvesUser } from './task-access';

const task = { createdById: 'creador', assignees: [{ id: 'asignado' }] };

describe('involvesUser', () => {
  it('es verdadero para el creador y para un asignado', () => {
    expect(involvesUser(task, 'creador')).toBe(true);
    expect(involvesUser(task, 'asignado')).toBe(true);
  });

  it('es falso para un tercero', () => {
    expect(involvesUser(task, 'otro')).toBe(false);
  });

  it('tolera tareas sin creador ni asignados', () => {
    expect(involvesUser({ createdById: null, assignees: [] }, 'x')).toBe(false);
    expect(involvesUser({ createdById: null }, 'x')).toBe(false);
  });
});

describe('canSeeTask', () => {
  it('admin y user ven toda tarea', () => {
    expect(canSeeTask(task, { id: 'otro', role: 'admin' })).toBe(true);
    expect(canSeeTask(task, { id: 'otro', role: 'user' })).toBe(true);
  });

  it('marketing solo ve las que creó o donde está asignado', () => {
    expect(canSeeTask(task, { id: 'creador', role: 'marketing' })).toBe(true);
    expect(canSeeTask(task, { id: 'asignado', role: 'marketing' })).toBe(true);
    expect(canSeeTask(task, { id: 'otro', role: 'marketing' })).toBe(false);
  });
});
