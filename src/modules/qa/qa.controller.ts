import {
  Body,
  Controller,
  Delete,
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
  type CreateManualRunDto,
  createManualRunSchema,
  type CreateQaDefectDto,
  createQaDefectSchema,
  type CreateQaSuiteDto,
  createQaSuiteSchema,
  type CreateQaTestCaseDto,
  createQaTestCaseSchema,
  type LinkDiscoveredTestDto,
  linkDiscoveredTestSchema,
  type PromoteDiscoveredTestsDto,
  promoteDiscoveredTestsSchema,
  type PushDefectDto,
  pushDefectSchema,
  type QaSignOffDto,
  qaSignOffSchema,
  type TriggerCiTestRunDto,
  triggerCiTestRunSchema,
  type UpdateQaDefectDto,
  updateQaDefectSchema,
  type UpdateQaSuiteDto,
  updateQaSuiteSchema,
  type UpdateQaTestCaseDto,
  updateQaTestCaseSchema,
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
  @Post('discovered-tests/promote')
  promoteDiscoveredTests(
    @CurrentUser() user: RequestUser,
    @Body({ schema: promoteDiscoveredTestsSchema }) body: PromoteDiscoveredTestsDto,
  ) {
    return this.qaService.promoteDiscoveredTests(user.id, body);
  }

  @RequirePermission('qa:write')
  @Post('automation-mappings')
  linkDiscoveredTest(
    @Body({ schema: linkDiscoveredTestSchema }) body: LinkDiscoveredTestDto,
  ) {
    return this.qaService.linkDiscoveredTest(body);
  }

  @RequirePermission('qa:write')
  @Delete('automation-mappings/:id')
  unlinkDiscoveredTest(@Param('id') id: string) {
    return this.qaService.unlinkDiscoveredTest(id);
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
  @Post('suites')
  createSuite(
    @CurrentUser() user: RequestUser,
    @Body({ schema: createQaSuiteSchema }) body: CreateQaSuiteDto,
  ) {
    return this.qaService.createSuite(user.id, body);
  }

  @RequirePermission('qa:write')
  @Patch('suites/:id')
  updateSuite(
    @Param('id') id: string,
    @Body({ schema: updateQaSuiteSchema }) body: UpdateQaSuiteDto,
  ) {
    return this.qaService.updateSuite(id, body);
  }

  @RequirePermission('qa:approve')
  @Delete('suites/:id')
  deleteSuite(@Param('id') id: string) {
    return this.qaService.deleteSuite(id);
  }

  @RequirePermission('qa:write')
  @Post('cases')
  createTestCase(
    @CurrentUser() user: RequestUser,
    @Body({ schema: createQaTestCaseSchema }) body: CreateQaTestCaseDto,
  ) {
    return this.qaService.createTestCase(user.id, body);
  }

  @RequirePermission('qa:write')
  @Patch('cases/:id')
  updateTestCase(
    @Param('id') id: string,
    @Body({ schema: updateQaTestCaseSchema }) body: UpdateQaTestCaseDto,
  ) {
    return this.qaService.updateTestCase(id, body);
  }

  @RequirePermission('qa:approve')
  @Delete('cases/:id')
  deleteTestCase(@Param('id') id: string) {
    return this.qaService.deleteTestCase(id);
  }

  @RequirePermission('qa:write')
  @Post('ai-plan')
  @HttpCode(200)
  generateAiTestPlan(
    @CurrentUser() user: RequestUser,
    @Body({ schema: aiGenerateQaPlanSchema }) body: AiGenerateQaPlanDto,
  ) {
    return this.qaService.generateAiTestPlan(user.id, body);
  }

  @RequirePermission('qa:write')
  @Post('runs/manual')
  recordManualRun(
    @CurrentUser() user: RequestUser,
    @Body({ schema: createManualRunSchema }) body: CreateManualRunDto,
  ) {
    return this.qaService.recordManualRun(user.id, body);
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
  @Post('defects')
  createDefect(
    @CurrentUser() user: RequestUser,
    @Body({ schema: createQaDefectSchema }) body: CreateQaDefectDto,
  ) {
    return this.qaService.createDefect(user.id, body);
  }

  @RequirePermission('qa:write')
  @Patch('defects/:id')
  updateDefect(
    @Param('id') id: string,
    @Body({ schema: updateQaDefectSchema }) body: UpdateQaDefectDto,
  ) {
    return this.qaService.updateDefect(id, body);
  }

  @RequirePermission('qa:write')
  @Post('defects/:id/push')
  @HttpCode(200)
  pushDefectToTracker(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: pushDefectSchema }) body: PushDefectDto,
  ) {
    return this.qaService.pushDefectToTracker(user.id, id, body);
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
