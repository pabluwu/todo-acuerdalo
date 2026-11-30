import { CanActivate, ExecutionContext, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';

/**
 * Protege la API pública (llamadas servidor a servidor del sitio externo) con el header
 * `X-Api-Key`. Si `PUBLIC_API_KEY` no está configurada la API queda deshabilitada (503).
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private config: ConfigService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const expected = this.config.get<string>('PUBLIC_API_KEY');
    if (!expected) throw new ServiceUnavailableException('API pública deshabilitada');
    const header = ctx.switchToHttp().getRequest().headers['x-api-key'];
    const provided = Array.isArray(header) ? header[0] : header;
    if (typeof provided !== 'string' || provided.length === 0) throw new UnauthorizedException('API key inválida');
    // timingSafeEqual exige buffers del mismo largo
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException('API key inválida');
    return true;
  }
}
