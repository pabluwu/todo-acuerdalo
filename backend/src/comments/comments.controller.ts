import {
  Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res, UploadedFiles, UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { AllowMarketing, AuthUser, CurrentUser } from '../common/decorators';
import { sendFile } from '../common/send-file';
import { CommentsService } from './comments.service';

/** Marketing accede, pero el servicio comprueba que la tarea sea suya (creada o asignada). */
@AllowMarketing()
@Controller()
export class CommentsController {
  constructor(private comments: CommentsService) {}

  @Get('tasks/:taskId/comments')
  list(@Param('taskId', ParseUUIDPipe) taskId: string, @CurrentUser() user: AuthUser) {
    return this.comments.list(taskId, user);
  }

  @Post('tasks/:taskId/comments')
  @UseInterceptors(FilesInterceptor('files', 10))
  create(
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body('body') body: string,
    @Body('mentionIds') mentionIds: string | string[] | undefined,
    @UploadedFiles() files: Express.Multer.File[] = [],
    @CurrentUser() user: AuthUser,
  ) {
    return this.comments.create(taskId, body ?? '', files ?? [], user, mentionIds);
  }

  @Get('attachments/:id')
  async download(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('download') download: string | undefined,
    @Res() res: Response,
    @CurrentUser() user: AuthUser,
  ) {
    const { attachment, stream } = await this.comments.getAttachment(id, user);
    sendFile(res, attachment, stream, download);
  }
}
