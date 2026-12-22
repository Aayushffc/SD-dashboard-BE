import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import { type ProjectDto, projectSchema } from './dto/project.dto.js';
import { ProjectsService } from './projects.service.js';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Get()
  listWorkspace() {
    return this.projectsService.listWorkspace();
  }

  @Get(':id')
  getProject(@Param('id') id: string) {
    return this.projectsService.getProjectById(id);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post()
  create(
    @CurrentUser() user: RequestUser,
    @Body({ schema: projectSchema }) body: ProjectDto,
  ) {
    return this.projectsService.create(user.id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body({ schema: projectSchema }) body: ProjectDto,
  ) {
    return this.projectsService.update(id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.projectsService.remove(id);
  }
}
