import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module';
import { SchedulerController } from './scheduler.controller';
import { SchedulerService } from './scheduler.service';

@Module({ imports: [EventsModule], controllers: [SchedulerController], providers: [SchedulerService] })
export class SchedulerModule {}
