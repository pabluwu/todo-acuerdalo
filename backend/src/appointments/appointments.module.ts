import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { ApiKeyGuard } from '../common/api-key.guard';
import { ContactsModule } from '../contacts/contacts.module';
import { EventsModule } from '../events/events.module';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';
import { PublicAppointmentsController } from './public-appointments.controller';

@Module({
  // el límite solo se aplica donde se usa ThrottlerGuard (el controller público), no es un guard global
  imports: [ContactsModule, EventsModule, ThrottlerModule.forRoot([{ ttl: 60_000, limit: 20 }])],
  controllers: [AppointmentsController, PublicAppointmentsController],
  providers: [AppointmentsService, ApiKeyGuard],
})
export class AppointmentsModule {}
