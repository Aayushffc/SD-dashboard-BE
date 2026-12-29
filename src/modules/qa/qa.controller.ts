import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import {
  type AiGenerateQaPlanDto,
  aiGenerateQaPlanSchema,
  type CreateIssueFromResultDto,
  createIssueFromResultSchema,
  type QaSignOffDto,
  qaSignOffSchema,
  type TriggerCiTestRunDto,
  triggerCiTestRunSchema,
  type UpdateTestProfileDto,
  updateTestProfileSchema,
} from './dto/qa.dto.js';
import { QaService } from './qa.service.js';

@Controller('qa')
export class QaController {
  constructor(private readonly qaService: QaService) {}

  @RequirePermission('workspace:read')
  @Get()
  getWorkspace(@Query('projectId') projectId?: string) {
    return this.qaService.getWorkspace({
      projectId: projectId || undefined,
    });
  }

  @RequirePermission('workspace:read')
  @Get('discovered-tests')
  listDiscoveredTests(
    @Query('projectId') projectId?: string,
    @Query('repositoryId') repositoryId?: string,
    @Query('branch') branch?: string,
    @Query('category') category?: string,
    @Query('framework') framework?: string,
    @Query('search') search?: string,
  ) {
    return this.qaService.listDiscoveredTests({
      projectId: projectId || undefined,
      repositoryId: repositoryId || undefined,
      branch: branch || undefined,
      category: category || undefined,
      framework: framework || undefined,
      search: search || undefined,
    });
  }

  @RequirePermission('qa:write')
  @Patch('profiles/:repositoryId')
  updateTestProfile(
    @Param('repositoryId') repositoryId: string,
    @Body({ schema: updateTestProfileSchema }) body: UpdateTestProfileDto,
  ) {
    return this.qaService.updateTestProfile(repositoryId, body);
  }

  @RequirePermission('qa:write')
  @Post('ai-plan')
  @HttpCode(200)
  generateAiTestPlan(
    @Body({ schema: aiGenerateQaPlanSchema }) body: AiGenerateQaPlanDto,
  ) {
    return this.qaService.generateAiTestPlan(body);
  }

  @RequirePermission('qa:write')
  @Post('runs/ci')
  triggerCiTestRun(
    @CurrentUser() user: RequestUser,
    @Body({ schema: triggerCiTestRunSchema }) body: TriggerCiTestRunDto,
  ) {
    return this.qaService.triggerCiTestRun(user.id, body);
  }

  @RequirePermission('qa:write')
  @Post('runs/:id/sync')
  @HttpCode(200)
  syncCiTestRun(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
  ) {
    return this.qaService.syncCiTestRun(user.id, id);
  }

  @RequirePermission('qa:write')
  @Post('repositories/:repositoryId/ci-runs/sync')
  @HttpCode(200)
  syncRepoCiRuns(
    @CurrentUser() user: RequestUser,
    @Param('repositoryId') repositoryId: string,
  ) {
    return this.qaService.syncRepoCiRuns(user.id, repositoryId);
  }

  @RequirePermission('qa:write')
  @Post('repositories/:repositoryId/detect-tests')
  @HttpCode(200)
  detectRepositoryTests(
    @CurrentUser() user: RequestUser,
    @Param('repositoryId') repositoryId: string,
  ) {
    return this.qaService.detectRepositoryTests(user.id, repositoryId);
  }

  @RequirePermission('workspace:read')
  @Get('repositories/:repositoryId/ci-runs/:githubRunId/results')
  getGithubRunResults(
    @CurrentUser() user: RequestUser,
    @Param('repositoryId') repositoryId: string,
    @Param('githubRunId') githubRunId: string,
  ) {
    return this.qaService.getGithubWorkflowRunResults(
      user.id,
      repositoryId,
      githubRunId,
    );
  }

  @RequirePermission('qa:write')
  @Post('repositories/:repositoryId/ci-runs/:githubRunId/ingest')
  @HttpCode(200)
  ingestGithubRunResults(
    @CurrentUser() user: RequestUser,
    @Param('repositoryId') repositoryId: string,
    @Param('githubRunId') githubRunId: string,
  ) {
    return this.qaService.ingestGithubWorkflowRun(
      user.id,
      repositoryId,
      githubRunId,
    );
  }

  @RequirePermission('qa:write')
  @Post('results/:resultId/create-issue')
  @HttpCode(200)
  createIssueFromResult(
    @CurrentUser() user: RequestUser,
    @Param('resultId') resultId: string,
    @Body({ schema: createIssueFromResultSchema }) body: CreateIssueFromResultDto,
  ) {
    return this.qaService.createTrackerIssueFromResult(
      user.id,
      resultId,
      body,
    );
  }

  @RequirePermission('qa:approve')
  @Patch('releases/:releaseId/sign-off')
  updateReleaseQaSignOff(
    @Param('releaseId') releaseId: string,
    @Body({ schema: qaSignOffSchema }) body: QaSignOffDto,
  ) {
    return this.qaService.updateReleaseQaSignOff(releaseId, body);
  }
}
