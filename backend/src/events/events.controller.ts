import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AllowMarketing, AuthUser, CurrentUser } from '../common/decorators';
import { ConflictQueryDto, CreateEventDto, EventQueryDto, MoveEventDto, ScopeQueryDto, UpdateEventDto } from './events.dto';
import { EventsService } from './events.service';

@Controller('events')
export class EventsController {
  constructor(private events: EventsService) {}

  @AllowMarketing()
  @Get()
  list(@Query() q: EventQueryDto, @CurrentUser() user: AuthUser) {
    return this.events.list(q, user);
  }

  // debe ir antes de ':id'
  @AllowMarketing()
  @Get('conflicts')
  conflicts(@Query() q: ConflictQueryDto, @CurrentUser() user: AuthUser) {
    return this.events.conflicts(q, user);
  }

  // debe ir antes de ':id'
  @Get('client/:clientId')
  forClient(@Param('clientId', ParseUUIDPipe) clientId: string) {
    return this.events.listForClient(clientId);
  }

  @AllowMarketing()
  @Post()
  create(@Body() dto: CreateEventDto, @CurrentUser() user: AuthUser) {
    return this.events.create(dto, user);
  }

  @AllowMarketing()
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.events.get(id, user);
  }

  @AllowMarketing()
  @Patch(':id/time')
  move(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MoveEventDto, @CurrentUser() user: AuthUser) {
    return this.events.move(id, dto, user);
  }

  @AllowMarketing()
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEventDto,
    @Query() q: ScopeQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.events.update(id, dto, user, q.scope ?? 'this');
  }

  @AllowMarketing()
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @Query() q: ScopeQueryDto, @CurrentUser() user: AuthUser) {
    return this.events.remove(id, user, { scope: q.scope ?? 'this' });
  }
}
