import { Reflector } from '@nestjs/core';
import { CommentsController } from '../comments/comments.controller';
import { TaskTypesController } from '../task-types/task-types.controller';
import { TasksController } from '../tasks/tasks.controller';
import { ALLOW_MARKETING_KEY, ROLES_KEY } from './decorators';

const reflector = new Reflector();
const allowed = (cls: any, handler: string) =>
  reflector.getAllAndOverride<boolean>(ALLOW_MARKETING_KEY, [cls.prototype[handler], cls]) === true;
const roles = (cls: any, handler: string) =>
  reflector.getAllAndOverride<string[]>(ROLES_KEY, [cls.prototype[handler], cls]);
const handlers = (cls: any) =>
  Object.getOwnPropertyNames(cls.prototype).filter((n) => n !== 'constructor' && typeof cls.prototype[n] === 'function');

describe('rutas abiertas a marketing', () => {
  it.each([TasksController, CommentsController])('todas las rutas de %p llevan @AllowMarketing', (cls) => {
    expect(handlers(cls).length).toBeGreaterThan(0);
    for (const h of handlers(cls)) expect(allowed(cls, h)).toBe(true);
  });

  it('task-types: el GET es accesible y POST/PATCH siguen cerrados a admin', () => {
    expect(allowed(TaskTypesController, 'list')).toBe(true);
    for (const h of ['create', 'update']) {
      expect(allowed(TaskTypesController, h)).toBe(false);
      expect(roles(TaskTypesController, h)).toEqual(['admin']);
    }
  });
});
