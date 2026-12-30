import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import {
  addManualChangeSchema,
  approvalDecisionSchema,
  collectChangesSchema,
  collectPrsIntoReleaseSchema,
  createReleaseFromPrSchema,
  createReleaseSchema,
  createReleaseTemplateSchema,
  generateNotesSchema,
  publishReleaseSchema,
  repoAutomationSchema,
  updateChangeSchema,
  updateNoteSchema,
  updateReleaseSchema,
  updateReleaseTemplateSchema,
  type AddManualChangeDto,
  type ApprovalDecisionDto,
  type CollectChangesDto,
  type CollectPrsIntoReleaseDto,
  type CreateReleaseDto,
  type CreateReleaseFromPrDto,
  type CreateReleaseTemplateDto,
  type GenerateNotesDto,
  type PublishReleaseDto,
  type RepoAutomationDto,
  type UpdateChangeDto,
  type UpdateNoteDto,
  type UpdateReleaseDto,
  type UpdateReleaseTemplateDto,
} from './dto/releases.dto.js';
import { ReleasesService } from './releases.service.js';

@Controller('releases')
export class ReleasesController {
  constructor(private readonly releasesService: ReleasesService) {}

  @RequirePermission('workspace:read')
  @Get()
  getWorkspace(
    @Query('projectId') projectId?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    return this.releasesService.getWorkspace({ projectId, status, search });
  }

  @RequirePermission('workspace:read')
  @Get('changelog')
  searchChangelog(
    @Query('q') query?: string,
    @Query('projectId') projectId?: string,
    @Query('environment') environment?: string,
  ) {
    return this.releasesService.searchChangelog({ query, projectId, environment });
  }

  @Post('templates')
  @RequirePermission('release:write')
  createTemplate(
    @Body({ schema: createReleaseTemplateSchema }) body: CreateReleaseTemplateDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.createTemplate(body, user.id);
  }

  @Patch('templates/:templateId')
  @RequirePermission('release:write')
  updateTemplate(
    @Param('templateId') templateId: string,
    @Body({ schema: updateReleaseTemplateSchema }) body: UpdateReleaseTemplateDto,
  ) {
    return this.releasesService.updateTemplate(templateId, body);
  }

  @Delete('templates/:templateId')
  @RequirePermission('release:approve')
  deleteTemplate(@Param('templateId') templateId: string) {
    return this.releasesService.deleteTemplate(templateId);
  }

  @RequirePermission('workspace:read')
  @Get('repositories/:repoId/refs')
  getRepositoryRefs(
    @Param('repoId') repoId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.getRepositoryRefs(user.id, repoId);
  }

  @RequirePermission('workspace:read')
  @Get('repositories/:repoId/latest-pr')
  getLatestMergedPr(
    @Param('repoId') repoId: string,
    @CurrentUser() user: RequestUser,
    @Query('branch') branch?: string,
    @Query('prNumber') prNumber?: string,
    @Query('page') page?: string,
  ) {
    const parsedPr = prNumber ? Number(prNumber) : undefined;
    const parsedPage = page ? Number(page) : 1;
    return this.releasesService.getLatestMergedPr(
      user.id,
      repoId,
      branch,
      parsedPr && Number.isFinite(parsedPr) ? parsedPr : undefined,
      Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1,
    );
  }

  @RequirePermission('workspace:read')
  @Get('repositories/:repoId/github-releases')
  getGitHubReleases(
    @Param('repoId') repoId: string,
    @CurrentUser() user: RequestUser,
    @Query('page') page?: string,
  ) {
    const parsedPage = page ? Number(page) : 1;
    return this.releasesService.getGitHubReleases(
      user.id,
      repoId,
      Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1,
    );
  }

  @Post('repositories/:repoId/sync-github')
  @RequirePermission('release:write')
  syncGitHubReleases(
    @Param('repoId') repoId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.syncGitHubReleasesToDashboard(user.id, repoId);
  }

  @Patch('repositories/:repoId/automation')
  @RequirePermission('release:write')
  updateRepoAutomation(
    @Param('repoId') repoId: string,
    @Body({ schema: repoAutomationSchema }) body: RepoAutomationDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.updateRepositoryAutomation(repoId, body, user.id);
  }

  @Post('from-pr')
  @RequirePermission('release:write')
  createFromPr(
    @Body({ schema: createReleaseFromPrSchema }) body: CreateReleaseFromPrDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.createReleaseFromPrOrBranch(body, user.id);
  }

  @Public()
  @Post('webhooks/github')
  handleGitHubWebhook(
    @Headers('x-github-event') event: string,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Body() payload: Record<string, unknown>,
  ) {
    return this.releasesService.handleGitHubWebhook({
      event: event || 'push',
      signatureHeader: signature,
      payload,
    });
  }

  @RequirePermission('workspace:read')
  @Get(':id')
  getRelease(@Param('id') id: string) {
    return this.releasesService.getReleaseById(id);
  }

  @Post()
  @RequirePermission('release:write')
  createRelease(
    @Body({ schema: createReleaseSchema }) body: CreateReleaseDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.createRelease(body, user.id);
  }

  @Patch(':id')
  @RequirePermission('release:write')
  updateRelease(
    @Param('id') id: string,
    @Body({ schema: updateReleaseSchema }) body: UpdateReleaseDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.updateRelease(id, body, user.id);
  }

  @Delete(':id')
  @RequirePermission('release:approve')
  deleteRelease(@Param('id') id: string) {
    return this.releasesService.deleteRelease(id);
  }

  @Post(':id/collect-changes')
  @RequirePermission('release:write')
  collectChanges(
    @Param('id') id: string,
    @Body({ schema: collectChangesSchema }) body: CollectChangesDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.collectChanges(id, body, user.id);
  }

  @Post(':id/collect-prs')
  @RequirePermission('release:write')
  collectPrsIntoRelease(
    @Param('id') id: string,
    @Body({ schema: collectPrsIntoReleaseSchema }) body: CollectPrsIntoReleaseDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.collectPrsIntoRelease(id, body, user.id);
  }

  @Post(':id/changes')
  @RequirePermission('release:write')
  addManualChange(
    @Param('id') id: string,
    @Body({ schema: addManualChangeSchema }) body: AddManualChangeDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.addManualChange(id, body, user.id);
  }

  @Patch(':id/changes/:changeId')
  @RequirePermission('release:write')
  updateChange(
    @Param('id') id: string,
    @Param('changeId') changeId: string,
    @Body({ schema: updateChangeSchema }) body: UpdateChangeDto,
  ) {
    return this.releasesService.updateChange(id, changeId, body);
  }

  @Delete(':id/changes/:changeId')
  @RequirePermission('release:write')
  deleteChange(@Param('id') id: string, @Param('changeId') changeId: string) {
    return this.releasesService.deleteChange(id, changeId);
  }

  @Post(':id/generate-notes')
  @RequirePermission('release:write')
  generateNotes(
    @Param('id') id: string,
    @Body({ schema: generateNotesSchema }) body: GenerateNotesDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.generateNotes(id, body, user.id);
  }

  @Patch(':id/notes/:noteId')
  @RequirePermission('release:write')
  updateNote(
    @Param('id') id: string,
    @Param('noteId') noteId: string,
    @Body({ schema: updateNoteSchema }) body: UpdateNoteDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.updateNote(id, noteId, body, user.id);
  }

  @Post(':id/submit-review')
  @RequirePermission('release:write')
  submitForReview(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.releasesService.submitForReview(id, user.id);
  }

  @Post(':id/approve')
  @RequirePermission('release:approve')
  decideApproval(
    @Param('id') id: string,
    @Body({ schema: approvalDecisionSchema }) body: ApprovalDecisionDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.decideApproval(id, body, user.id);
  }

  @Post(':id/publish')
  @RequirePermission('release:write')
  publishRelease(
    @Param('id') id: string,
    @Body({ schema: publishReleaseSchema }) body: PublishReleaseDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.publishRelease(id, body, user.id);
  }

  @Post(':id/publications/:publicationId/retry')
  @RequirePermission('release:write')
  retryPublication(
    @Param('id') id: string,
    @Param('publicationId') publicationId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.retryPublication(id, publicationId, user.id);
  }
}
