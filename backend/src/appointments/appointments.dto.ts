import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsISO8601, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export const APPOINTMENT_STATUSES = ['solicitada', 'aceptada', 'cancelada'] as const;

/** Cuerpo de la reserva pública. El `origin` nunca se acepta desde aquí. */
export class CreatePublicAppointmentDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120)
  name!: string;

  @Transform(trim) @IsEmail() @MaxLength(320)
  email!: string;

  @Transform(trim) @IsString() @MaxLength(30) @Matches(/^\+?[0-9][0-9 ()\-.]{5,}$/, { message: 'Teléfono inválido' })
  phone!: string;

  @IsString() @MaxLength(2000)
  description!: string;

  @IsISO8601({ strict: true })
  startAt!: string;
}

export class AppointmentQueryDto {
  @IsOptional() @IsIn(APPOINTMENT_STATUSES)
  status?: (typeof APPOINTMENT_STATUSES)[number];

  @IsOptional() @IsISO8601()
  from?: string;

  @IsOptional() @IsISO8601()
  to?: string;
}

export class SetAppointmentStatusDto {
  @IsIn(['aceptada', 'cancelada'])
  status!: 'aceptada' | 'cancelada';
}
