import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AllowMarketing, Public, Roles } from './decorators';
import { RolesGuard } from './guards';

class Plain { open() {} adminOnly() {} }
class Marked { open() {} adminOnly() {} }
class Open { open() {} }
Public()(Plain.prototype, 'open', Object.getOwnPropertyDescriptor(Plain.prototype, 'open')!);
Roles('admin')(Plain.prototype, 'adminOnly', Object.getOwnPropertyDescriptor(Plain.prototype, 'adminOnly')!);
AllowMarketing()(Marked);
Roles('admin')(Marked.prototype, 'adminOnly', Object.getOwnPropertyDescriptor(Marked.prototype, 'adminOnly')!);
AllowMarketing()(Open.prototype, 'open', Object.getOwnPropertyDescriptor(Open.prototype, 'open')!);

const guard = new RolesGuard(new Reflector());
const run = (cls: any, handler: string, user?: { role: string }) =>
  guard.canActivate({
    getHandler: () => cls.prototype[handler],
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as any);

describe('RolesGuard', () => {
  it('rutas públicas pasan sin usuario', () => {
    expect(run(Plain, 'open', undefined)).toBe(true);
  });

  it('marketing: 403 sin @AllowMarketing, también en rutas sin @Roles', () => {
    expect(() => run(Plain, 'adminOnly', { role: 'marketing' })).toThrow(ForbiddenException);
  });

  it('marketing pasa donde está permitido (en el método o en la clase)', () => {
    expect(run(Open, 'open', { role: 'marketing' })).toBe(true);
    expect(run(Marked, 'open', { role: 'marketing' })).toBe(true);
  });

  it('@Roles("admin") sigue rechazando a marketing aunque la clase esté permitida', () => {
    expect(() => run(Marked, 'adminOnly', { role: 'marketing' })).toThrow(ForbiddenException);
  });

  it('usuario normal y admin: sin regresión', () => {
    expect(run(Plain, 'open', { role: 'user' })).toBe(true);
    expect(() => run(Plain, 'adminOnly', { role: 'user' })).toThrow(ForbiddenException);
    expect(run(Plain, 'adminOnly', { role: 'admin' })).toBe(true);
    expect(run(Marked, 'adminOnly', { role: 'admin' })).toBe(true);
  });

  it('una ruta sin usuario y sin ser pública con @Roles se rechaza', () => {
    expect(() => run(Plain, 'adminOnly', undefined)).toThrow(ForbiddenException);
  });
});
