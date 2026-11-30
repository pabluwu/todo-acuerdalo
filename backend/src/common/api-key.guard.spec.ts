import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ApiKeyGuard } from './api-key.guard';

const ctx = (headers: Record<string, any>): any => ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) });
const guard = (key: string | undefined) => new ApiKeyGuard({ get: () => key } as any);

describe('ApiKeyGuard', () => {
  it('permite la clave correcta', () => {
    expect(guard('s3cret').canActivate(ctx({ 'x-api-key': 's3cret' }))).toBe(true);
  });

  it('401 sin header o con una clave incorrecta (de igual o distinto largo)', () => {
    expect(() => guard('s3cret').canActivate(ctx({}))).toThrow(UnauthorizedException);
    expect(() => guard('s3cret').canActivate(ctx({ 'x-api-key': '' }))).toThrow(UnauthorizedException);
    expect(() => guard('s3cret').canActivate(ctx({ 'x-api-key': 'wrong!' }))).toThrow(UnauthorizedException);
    expect(() => guard('s3cret').canActivate(ctx({ 'x-api-key': 's3cret-mas-larga' }))).toThrow(UnauthorizedException);
  });

  it('503 si PUBLIC_API_KEY no está configurada, aunque llegue un header', () => {
    expect(() => guard(undefined).canActivate(ctx({ 'x-api-key': 'algo' }))).toThrow(ServiceUnavailableException);
    expect(() => guard('').canActivate(ctx({ 'x-api-key': '' }))).toThrow(ServiceUnavailableException);
  });
});
