import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { Role } from '../entities/user.entity';

export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const ROLES_KEY = 'roles';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

/** Marketing solo accede a las rutas marcadas con esto; el resto de rutas queda cerrado por defecto. */
export const ALLOW_MARKETING_KEY = 'allowMarketing';
export const AllowMarketing = () => SetMetadata(ALLOW_MARKETING_KEY, true);

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  ip?: string;
}

export const CurrentUser = createParamDecorator((_d: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});
