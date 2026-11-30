import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Public } from '../common/decorators';
import { ApiKeyGuard } from '../common/api-key.guard';
import { CreatePublicAppointmentDto } from './appointments.dto';
import { AppointmentsService } from './appointments.service';

/**
 * API pública para el sitio externo de reservas (servidor a servidor, sin CORS).
 * Se salta el JWT con @Public() y se protege con X-Api-Key + límite de peticiones por IP.
 */
@Public()
@UseGuards(ThrottlerGuard, ApiKeyGuard)
@Throttle({ default: { limit: 20, ttl: 60_000 } })
@Controller('public/appointments')
export class PublicAppointmentsController {
  constructor(private appointments: AppointmentsService) {}

  @Get('availability')
  availability() {
    return this.appointments.availability();
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post()
  create(@Body() dto: CreatePublicAppointmentDto) {
    return this.appointments.createPublic(dto);
  }
}
