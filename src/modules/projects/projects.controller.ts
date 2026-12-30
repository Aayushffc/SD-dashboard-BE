import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import { type ProjectDto, projectSchema } from './dto/project.dto.js';
import { ProjectsService } from './projects.service.js';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @RequirePermission('workspace:read')
  @Get()
  listWorkspace() {
    return this.projectsService.listWorkspace();
  }

  @RequirePermission('workspace:read')
  @Get(':id')
  getProject(@Param('id') id: string) {
    return this.projectsService.getProjectById(id);
  }

  @RequirePermission('module:write')
  @Post()
  create(
    @CurrentUser() user: RequestUser,
    @Body({ schema: projectSchema }) body: ProjectDto,
  ) {
    return this.projectsService.create(user.id, body);
  }

  @RequirePermission('module:write')
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body({ schema: projectSchema }) body: ProjectDto,
  ) {
    return this.projectsService.update(id, body);
  }

  @RequirePermission('module:write')
  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    return this.projectsService.remove(id, user?.id);
  }
}
