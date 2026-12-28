import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import {
  type MilestoneDto,
  milestoneSchema,
  type MilestoneStatusPatchDto,
  milestoneStatusPatchSchema,
  type ReleaseDto,
  releaseSchema,
} from './dto/roadmap.dto.js';
import { RoadmapService } from './roadmap.service.js';

@Controller('roadmap')
export class RoadmapController {
  constructor(private readonly roadmapService: RoadmapService) {}

  @RequirePermission('workspace:read')
  @Get()
  listWorkspace() {
    return this.roadmapService.listWorkspace();
  }

  @RequirePermission('roadmap:write')
  @Post('releases')
  createRelease(
    @CurrentUser() user: RequestUser,
    @Body({ schema: releaseSchema }) body: ReleaseDto,
  ) {
    return this.roadmapService.createRelease(user.id, body);
  }

  @RequirePermission('roadmap:write')
  @Patch('releases/:id')
  updateRelease(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: releaseSchema }) body: ReleaseDto,
  ) {
    return this.roadmapService.updateRelease(user.id, id, body);
  }

  @RequirePermission('roadmap:write')
  @Delete('releases/:id')
  removeRelease(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.roadmapService.removeRelease(user.id, id);
  }

  @RequirePermission('roadmap:write')
  @Post('milestones')
  createMilestone(
    @CurrentUser() user: RequestUser,
    @Body({ schema: milestoneSchema }) body: MilestoneDto,
  ) {
    return this.roadmapService.createMilestone(user.id, body);
  }

  @RequirePermission('roadmap:write')
  @Patch('milestones/:id')
  updateMilestone(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: milestoneSchema }) body: MilestoneDto,
  ) {
    return this.roadmapService.updateMilestone(user.id, id, body);
  }

  @RequirePermission('roadmap:write')
  @Patch('milestones/:id/status')
  updateMilestoneStatus(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: milestoneStatusPatchSchema }) body: MilestoneStatusPatchDto,
  ) {
    return this.roadmapService.updateMilestoneStatus(user.id, id, body);
  }

  @RequirePermission('roadmap:write')
  @Delete('milestones/:id')
  removeMilestone(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.roadmapService.removeMilestone(user.id, id);
  }
}
