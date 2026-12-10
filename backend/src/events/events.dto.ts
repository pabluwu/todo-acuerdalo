import { Type } from 'class-transformer';
import {
  ArrayUnique, IsArray, IsBoolean, IsDateString, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID,
  Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';

export const EVENT_COLORS = ['accent', 'emerald', 'amber', 'rose', 'sky', 'zinc'];
export const REMINDER_OPTIONS = [5, 15, 30, 60, 1440];

export class ContactInputDto {
  @IsOptional() @IsUUID()
  id?: string;

  @IsOptional() @IsString() @MinLength(1) @MaxLength(200)
  name?: string;

  @IsOptional() @IsEmail() @MaxLength(320)
  email?: string;
}

export class RecurrenceDto {
  @IsIn(['daily', 'weekly', 'monthly'])
  freq!: 'daily' | 'weekly' | 'monthly';

  @IsInt() @Min(1) @Max(52)
  interval!: number;

  /** 0 = domingo … 6 = sábado; solo semanal (por defecto, el día del inicio). */
  @IsOptional() @IsArray() @ArrayUnique() @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true })
  byWeekday?: number[];

  /** Último día de la repetición (fecha local, inclusive). Excluyente con `count`. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'until debe tener formato YYYY-MM-DD' })
  until?: string;

  @IsOptional() @IsInt() @Min(1) @Max(500)
  count?: number;
}

export const EVENT_SCOPES = ['this', 'following', 'all'] as const;
export type EventScope = (typeof EVENT_SCOPES)[number];

export class ScopeQueryDto {
  @IsOptional() @IsIn(EVENT_SCOPES)
  scope?: EventScope;
}

export class CreateEventDto {
  @IsString() @MinLength(1) @MaxLength(300)
  title!: string;

  @IsOptional() @IsString() @MaxLength(10000)
  description?: string;

  @IsOptional() @IsString() @MaxLength(300)
  location?: string;

  @IsDateString()
  startAt!: string;

  @IsDateString()
  endAt!: string;

  @IsOptional() @IsBoolean()
  allDay?: boolean;

  @IsOptional() @IsIn(EVENT_COLORS)
  color?: string;

  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @IsIn(REMINDER_OPTIONS)
  reminderMinutes?: number | null;

  @IsOptional() @IsArray() @IsUUID('all', { each: true })
  participantIds?: string[];

  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ContactInputDto)
  externalContacts?: ContactInputDto[];

  @IsOptional() @ValidateNested() @Type(() => RecurrenceDto)
  recurrence?: RecurrenceDto;
}

export class UpdateEventDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(300)
  title?: string;

  @IsOptional() @IsString() @MaxLength(10000)
  description?: string;

  @IsOptional() @IsString() @MaxLength(300)
  location?: string;

  @IsOptional() @IsDateString()
  startAt?: string;

  @IsOptional() @IsDateString()
  endAt?: string;

  @IsOptional() @IsBoolean()
  allDay?: boolean;

  @IsOptional() @IsIn(EVENT_COLORS)
  color?: string;

  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @IsIn(REMINDER_OPTIONS)
  reminderMinutes?: number | null;

  @IsOptional() @IsArray() @IsUUID('all', { each: true })
  participantIds?: string[];

  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ContactInputDto)
  externalContacts?: ContactInputDto[];

  /** Solo con scope following/all: nueva regla, o null para dejar de repetir. */
  @IsOptional() @ValidateNested() @Type(() => RecurrenceDto)
  recurrence?: RecurrenceDto | null;
}

export class MoveEventDto {
  @IsDateString()
  startAt!: string;

  @IsDateString()
  endAt!: string;

  @IsBoolean()
  allDay!: boolean;
}

export class EventQueryDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;

  @IsOptional() @IsString()
  userIds?: string;

  @IsOptional() @IsString()
  contactIds?: string;

  @IsOptional() @IsString()
  mine?: string;
}

export class ConflictQueryDto {
  @IsString()
  userIds!: string;

  @IsDateString()
  startAt!: string;

  @IsDateString()
  endAt!: string;

  @IsOptional() @IsUUID()
  excludeId?: string;
}
