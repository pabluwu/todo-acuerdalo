import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { Request } from 'express';
import { IsNull, Repository } from 'typeorm';
import { ApiToken } from '../entities/api-token.entity';
import { User } from '../entities/user.entity';
import { ALLOW_MARKETING_KEY, IS_PUBLIC_KEY, ROLES_KEY } from './decorators';

export const AUTH_COOKIE = 'access_token';
export const API_TOKEN_PREFIX = 'acu_';
/** Margen mínimo entre dos actualizaciones de last_used_at de un mismo token. */
const LAST_USED_INTERVAL_MS = 60_000;

export const hashApiToken = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private jwt: JwtService,
    @InjectRepository(User) private users: Repository<User>,
    @InjectRepository(ApiToken) private apiTokens: Repository<ApiToken>,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;
    const req = ctx.switchToHttp().getRequest<Request & { user?: any }>();
    const bearer = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : undefined;
    // los tokens de API solo se aceptan por cabecera Authorization, nunca por cookie
    if (bearer?.startsWith(API_TOKEN_PREFIX)) return this.authenticateApiToken(bearer, req);
    const token = req.cookies?.[AUTH_COOKIE] ?? bearer;
    if (!token) throw new UnauthorizedException('No autenticado');
    let payload: { sub: string };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException('Sesión inválida o expirada');
    }
    const user = await this.users.findOne({ where: { id: payload.sub } });
    if (!user || !user.isActive) throw new UnauthorizedException('Cuenta no disponible');
    req.user = { id: user.id, email: user.email, name: user.name, role: user.role, ip: req.ip };
    return true;
  }

  private async authenticateApiToken(raw: string, req: Request & { user?: any }): Promise<boolean> {
    const row = await this.apiTokens.findOne({ where: { tokenHash: hashApiToken(raw), revokedAt: IsNull() } });
    if (!row) throw new UnauthorizedException('Token de API inválido o revocado');
    const user = await this.users.findOne({ where: { id: row.userId } });
    if (!user || !user.isActive) throw new UnauthorizedException('Cuenta no disponible');
    const now = Date.now();
    if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > LAST_USED_INTERVAL_MS) {
      // sin await: un fallo al registrar el uso no debe tumbar la petición
      void Promise.resolve(this.apiTokens.update({ id: row.id }, { lastUsedAt: new Date(now) })).catch(() => undefined);
    }
    req.user = { id: user.id, email: user.email, name: user.name, role: user.role, ip: req.ip };
    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    const user = ctx.switchToHttp().getRequest().user;
    if (user?.role === 'marketing' && !this.reflector.getAllAndOverride<boolean>(ALLOW_MARKETING_KEY, targets)) {
      throw new ForbiddenException('Tu cuenta no tiene acceso a esta sección');
    }
    const roles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, targets);
    if (!roles || roles.length === 0) return true;
    if (!user || !roles.includes(user.role)) throw new ForbiddenException('Se requiere rol de administrador');
    return true;
  }
}
