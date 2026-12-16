import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AllowMarketing, AuthUser, CurrentUser } from '../common/decorators';
import { CreateTaskDto, MoveTaskDto, TaskQueryDto, UpdateTaskDto } from './tasks.dto';
import { TasksService } from './tasks.service';

/** Marketing accede, pero el servicio lo acota a las tareas que creó o donde está asignado. */
@AllowMarketing()
@Controller('tasks')
export class TasksController {
  constructor(private tasks: TasksService) {}

  @Get()
  list(@Query() q: TaskQueryDto, @CurrentUser() user: AuthUser) {
    return this.tasks.list(q, user);
  }

  @Get('range-summary')
  rangeSummary(@Query() q: TaskQueryDto, @CurrentUser() user: AuthUser) {
    return this.tasks.rangeSummary(q, user);
  }

  @Post()
  create(@Body() dto: CreateTaskDto, @CurrentUser() user: AuthUser) {
    return this.tasks.create(dto, user);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.tasks.get(id, user);
  }

  @Patch(':id/move')
  move(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MoveTaskDto, @CurrentUser() user: AuthUser) {
    return this.tasks.move(id, dto, user);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTaskDto, @CurrentUser() user: AuthUser) {
    return this.tasks.update(id, dto, user);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.tasks.remove(id, user);
  }
}
