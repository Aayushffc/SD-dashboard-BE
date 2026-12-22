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
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import {
  addManualChangeSchema,
  approvalDecisionSchema,
  collectChangesSchema,
  createReleaseSchema,
  createReleaseTemplateSchema,
  generateNotesSchema,
  publishReleaseSchema,
  repoAutomationSchema,
  rewriteNoteSchema,
  simulatePushReleaseSchema,
  updateChangeSchema,
  updateNoteSchema,
  updateReleaseSchema,
  updateReleaseTemplateSchema,
  type AddManualChangeDto,
  type ApprovalDecisionDto,
  type CollectChangesDto,
  type CreateReleaseDto,
  type CreateReleaseTemplateDto,
  type GenerateNotesDto,
  type PublishReleaseDto,
  type RepoAutomationDto,
  type RewriteNoteDto,
  type SimulatePushReleaseDto,
  type UpdateChangeDto,
  type UpdateNoteDto,
  type UpdateReleaseDto,
  type UpdateReleaseTemplateDto,
} from './dto/releases.dto.js';
import { ReleasesService } from './releases.service.js';

@Controller('releases')
export class ReleasesController {
  constructor(private readonly releasesService: ReleasesService) {}

  @Get()
  getWorkspace(
    @Query('projectId') projectId?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    return this.releasesService.getWorkspace({ projectId, status, search });
  }

  @Get('changelog')
  searchChangelog(
    @Query('q') query?: string,
    @Query('projectId') projectId?: string,
    @Query('environment') environment?: string,
  ) {
    return this.releasesService.searchChangelog({ query, projectId, environment });
  }

  @Post('templates')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  createTemplate(
    @Body({ schema: createReleaseTemplateSchema }) body: CreateReleaseTemplateDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.createTemplate(body, user.id);
  }

  @Patch('templates/:templateId')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  updateTemplate(
    @Param('templateId') templateId: string,
    @Body({ schema: updateReleaseTemplateSchema }) body: UpdateReleaseTemplateDto,
  ) {
    return this.releasesService.updateTemplate(templateId, body);
  }

  @Delete('templates/:templateId')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER)
  deleteTemplate(@Param('templateId') templateId: string) {
    return this.releasesService.deleteTemplate(templateId);
  }

  @Patch('repositories/:repoId/automation')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  updateRepoAutomation(
    @Param('repoId') repoId: string,
    @Body({ schema: repoAutomationSchema }) body: RepoAutomationDto,
  ) {
    return this.releasesService.updateRepositoryAutomation(repoId, body);
  }

  @Post('auto-push/simulate')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  simulatePushAutoRelease(
    @Body({ schema: simulatePushReleaseSchema }) body: SimulatePushReleaseDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.simulatePushAutoRelease(body, user.id);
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

  @Get(':id')
  getRelease(@Param('id') id: string) {
    return this.releasesService.getReleaseById(id);
  }

  @Post()
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  createRelease(
    @Body({ schema: createReleaseSchema }) body: CreateReleaseDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.createRelease(body, user.id);
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  updateRelease(
    @Param('id') id: string,
    @Body({ schema: updateReleaseSchema }) body: UpdateReleaseDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.updateRelease(id, body, user.id);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER)
  deleteRelease(@Param('id') id: string) {
    return this.releasesService.deleteRelease(id);
  }

  @Post(':id/collect-changes')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  collectChanges(
    @Param('id') id: string,
    @Body({ schema: collectChangesSchema }) body: CollectChangesDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.collectChanges(id, body, user.id);
  }

  @Post(':id/changes')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  addManualChange(
    @Param('id') id: string,
    @Body({ schema: addManualChangeSchema }) body: AddManualChangeDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.addManualChange(id, body, user.id);
  }

  @Patch(':id/changes/:changeId')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  updateChange(
    @Param('id') id: string,
    @Param('changeId') changeId: string,
    @Body({ schema: updateChangeSchema }) body: UpdateChangeDto,
  ) {
    return this.releasesService.updateChange(id, changeId, body);
  }

  @Delete(':id/changes/:changeId')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  deleteChange(@Param('id') id: string, @Param('changeId') changeId: string) {
    return this.releasesService.deleteChange(id, changeId);
  }

  @Post(':id/generate-notes')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  generateNotes(
    @Param('id') id: string,
    @Body({ schema: generateNotesSchema }) body: GenerateNotesDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.generateNotes(id, body, user.id);
  }

  @Patch(':id/notes/:noteId')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  updateNote(
    @Param('id') id: string,
    @Param('noteId') noteId: string,
    @Body({ schema: updateNoteSchema }) body: UpdateNoteDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.updateNote(id, noteId, body, user.id);
  }

  @Post(':id/notes/:noteId/versions/:versionId/restore')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  restoreVersion(
    @Param('id') id: string,
    @Param('noteId') noteId: string,
    @Param('versionId') versionId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.restoreNoteVersion(id, noteId, versionId, user.id);
  }

  @Post(':id/notes/:noteId/rewrite')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  rewriteNote(
    @Param('id') id: string,
    @Param('noteId') noteId: string,
    @Body({ schema: rewriteNoteSchema }) body: RewriteNoteDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.rewriteNoteWithAi(id, noteId, body, user.id);
  }

  @Post(':id/submit-review')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  submitForReview(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.releasesService.submitForReview(id, user.id);
  }

  @Post(':id/approve')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER)
  decideApproval(
    @Param('id') id: string,
    @Body({ schema: approvalDecisionSchema }) body: ApprovalDecisionDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.decideApproval(id, body, user.id);
  }

  @Post(':id/publish')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER)
  publishRelease(
    @Param('id') id: string,
    @Body({ schema: publishReleaseSchema }) body: PublishReleaseDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.publishRelease(id, body, user.id);
  }

  @Post(':id/publications/:publicationId/retry')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  retryPublication(
    @Param('id') id: string,
    @Param('publicationId') publicationId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.releasesService.retryPublication(id, publicationId, user.id);
  }

  @Get(':id/compare/:targetId')
  compareReleases(@Param('id') id: string, @Param('targetId') targetId: string) {
    return this.releasesService.compareReleases(id, targetId);
  }
}
