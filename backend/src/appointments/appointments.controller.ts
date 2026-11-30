import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { AuthUser, CurrentUser } from '../common/decorators';
import { AppointmentQueryDto, SetAppointmentStatusDto } from './appointments.dto';
import { AppointmentsService } from './appointments.service';

@Controller('appointments')
export class AppointmentsController {
  constructor(private appointments: AppointmentsService) {}

  @Get()
  list(@Query() q: AppointmentQueryDto) {
    return this.appointments.list(q);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.appointments.get(id);
  }

  @Patch(':id/status')
  setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetAppointmentStatusDto, @CurrentUser() user: AuthUser) {
    return this.appointments.setStatus(id, dto.status, user);
  }
}
