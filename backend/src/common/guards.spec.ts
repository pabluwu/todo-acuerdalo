import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AllowMarketing, Public, Roles } from './decorators';
import { UnauthorizedException } from '@nestjs/common';
import { hashApiToken, JwtAuthGuard, RolesGuard } from './guards';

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

describe('JwtAuthGuard con tokens de API', () => {
  const TOKEN = 'acu_token-de-prueba';
  const baseUser = { id: 'u1', email: 'bot@x.cl', name: 'Claude', role: 'user', isActive: true };
  const build = (opts: { row?: any; user?: any }) => {
    const update = jest.fn().mockResolvedValue(undefined);
    const apiTokens: any = {
      findOne: jest.fn(async ({ where }: any) => (opts.row && where.tokenHash === hashApiToken(TOKEN) && where.revokedAt ? opts.row : null)),
      update,
    };
    const users: any = { findOne: jest.fn(async () => opts.user ?? null) };
    const jwt: any = { verifyAsync: jest.fn(async (t: string) => { if (t !== 'jwt-ok') throw new Error('x'); return { sub: 'u1' }; }) };
    const guard = new JwtAuthGuard(new Reflector(), jwt, users, apiTokens);
    const req: any = { headers: {}, cookies: {} };
    const run = (headers: Record<string, string>) => {
      req.headers = headers;
      return guard.canActivate({
        getHandler: () => Plain.prototype.adminOnly,
        getClass: () => Plain,
        switchToHttp: () => ({ getRequest: () => req }),
      } as any);
    };
    return { run, req, update };
  };

  it('token válido → req.user igual que con JWT', async () => {
    const { run, req } = build({ row: { id: 't1', userId: 'u1', lastUsedAt: null }, user: baseUser });
    await expect(run({ authorization: `Bearer ${TOKEN}` })).resolves.toBe(true);
    expect(req.user).toMatchObject({ id: 'u1', email: 'bot@x.cl', role: 'user' });
  });

  it('actualiza last_used_at como máximo una vez por minuto', async () => {
    const stale = build({ row: { id: 't1', userId: 'u1', lastUsedAt: new Date(Date.now() - 120_000) }, user: baseUser });
    await stale.run({ authorization: `Bearer ${TOKEN}` });
    expect(stale.update).toHaveBeenCalledTimes(1);
    const fresh = build({ row: { id: 't1', userId: 'u1', lastUsedAt: new Date(Date.now() - 5_000) }, user: baseUser });
    await fresh.run({ authorization: `Bearer ${TOKEN}` });
    expect(fresh.update).not.toHaveBeenCalled();
  });

  it('token desconocido o revocado → 401', async () => {
    const { run } = build({ row: undefined, user: baseUser });
    await expect(run({ authorization: `Bearer ${TOKEN}` })).rejects.toThrow(UnauthorizedException);
  });

  it('usuario inactivo → 401', async () => {
    const { run } = build({ row: { id: 't1', userId: 'u1', lastUsedAt: null }, user: { ...baseUser, isActive: false } });
    await expect(run({ authorization: `Bearer ${TOKEN}` })).rejects.toThrow(UnauthorizedException);
  });

  it('el flujo JWT sigue funcionando', async () => {
    const { run, req } = build({ user: baseUser });
    await expect(run({ authorization: 'Bearer jwt-ok' })).resolves.toBe(true);
    expect(req.user.id).toBe('u1');
    await expect(run({ authorization: 'Bearer jwt-malo' })).rejects.toThrow(UnauthorizedException);
  });
});
