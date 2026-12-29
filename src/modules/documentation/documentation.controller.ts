import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import { DocumentationService } from './documentation.service.js';
import { type DocDto, docSchema } from './dto/documentation.dto.js';

@Controller('documentation')
export class DocumentationController {
  constructor(private readonly docsService: DocumentationService) {}

  @RequirePermission('workspace:read')
  @Get('projects/:projectId')
  listProject(@Param('projectId') projectId: string) {
    return this.docsService.listProject(projectId);
  }

  @RequirePermission('workspace:read')
  @Get('ai-context')
  getAiContext() {
    return this.docsService.getAiContext();
  }

  @RequirePermission('workspace:read')
  @Get(':id/revisions')
  listRevisions(@Param('id') id: string) {
    return this.docsService.listRevisions(id);
  }

  @RequirePermission('documentation:write')
  @Post(':id/revisions/:revisionId/restore')
  restoreRevision(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('revisionId') revisionId: string,
  ) {
    return this.docsService.restoreRevision(user.id, id, revisionId);
  }

  @RequirePermission('documentation:write')
  @Post()
  create(
    @CurrentUser() user: RequestUser,
    @Body({ schema: docSchema }) body: DocDto,
  ) {
    return this.docsService.create(user.id, body);
  }

  @RequirePermission('documentation:write')
  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: docSchema }) body: DocDto,
  ) {
    return this.docsService.update(user.id, id, body);
  }

  @RequirePermission('documentation:write')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.docsService.remove(id);
  }
}
