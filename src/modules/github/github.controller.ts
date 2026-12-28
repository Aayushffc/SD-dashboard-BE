import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import {
  type ConnectRepoDto,
  connectRepoSchema,
  type DispatchWorkflowDto,
  dispatchWorkflowSchema,
  type ImportDocsDto,
  importDocsSchema,
  type IndexRepoDto,
  indexRepoSchema,
  type SavePatDto,
  savePatSchema,
  type SyncRepoDto,
  syncRepoSchema,
} from './dto/github.dto.js';
import { GithubService } from './github.service.js';
import { RepoIntelligenceService } from './repo-intelligence.service.js';

@Controller('github')
export class GithubController {
  constructor(
    private readonly githubService: GithubService,
    private readonly repoIntelligence: RepoIntelligenceService,
  ) {}

  @Get()
  listWorkspace(@CurrentUser() user: RequestUser) {
    return this.githubService.listWorkspace(user.id);
  }

  @Get('oauth/url')
  getOAuthUrl(
    @CurrentUser() user: RequestUser,
    @Query('returnTo') returnTo?: string,
  ) {
    return this.githubService.createOAuthAuthorizeUrl(user.id, returnTo);
  }

  @Public()
  @Get('oauth/callback')
  async oauthCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') errorParam: string | undefined,
    @Res() res: Response,
  ) {
    const redirectUrl = await this.githubService.handleOAuthCallback(
      code,
      state,
      errorParam,
    );
    res.redirect(redirectUrl);
  }

  @RequirePermission('integration:write')
  @Delete('oauth')
  disconnectOAuth(@CurrentUser() user: RequestUser) {
    return this.githubService.disconnectOAuth(user.id);
  }

  @RequirePermission('integration:write')
  @Delete('accounts/:id')
  removeConnectedAccount(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
  ) {
    return this.githubService.removeConnectedAccount(user.id, id);
  }

  @RequirePermission('integration:write')
  @Post('pat')
  @HttpCode(200)
  savePat(
    @CurrentUser() user: RequestUser,
    @Body({ schema: savePatSchema }) body: SavePatDto,
  ) {
    return this.githubService.savePatToken(user.id, body.token);
  }

  @RequirePermission('integration:write')
  @Delete('pat')
  clearPat(@CurrentUser() user: RequestUser) {
    return this.githubService.clearPatToken(user.id);
  }

  @Get('available-repos')
  listAvailableRepos(@CurrentUser() user: RequestUser) {
    return this.githubService.listAccessibleRepos(user.id);
  }

  @RequirePermission('integration:write')
  @Post('repos/connect')
  @HttpCode(200)
  connectAndSync(
    @CurrentUser() user: RequestUser,
    @Body({ schema: connectRepoSchema }) body: ConnectRepoDto,
  ) {
    return this.githubService.connectAndSync(user.id, body);
  }

  @RequirePermission('integration:write')
  @Post('repos/:id/sync')
  @HttpCode(200)
  resync(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: syncRepoSchema }) body: SyncRepoDto,
  ) {
    return this.githubService.resync(user.id, id, body.token);
  }

  @Get('repos/:id/details')
  getRepoDetails(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.githubService.getRepoDetails(user.id, id);
  }

  @Get('repos/:id/file')
  getRepoFile(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Query('path') filePath: string,
  ) {
    return this.githubService.getRepoFileContent(user.id, id, filePath ?? '');
  }

  @RequirePermission('integration:write')
  @Post('repos/:id/import-docs')
  @HttpCode(200)
  importDocs(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: importDocsSchema }) body: ImportDocsDto,
  ) {
    return this.githubService.importRepoDocs(user.id, id, body);
  }

  @RequirePermission('integration:write')
  @Post('repos/:id/workflows/:workflowId/dispatch')
  @HttpCode(200)
  dispatchWorkflow(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('workflowId') workflowId: string,
    @Body({ schema: dispatchWorkflowSchema }) body: DispatchWorkflowDto,
  ) {
    return this.githubService.dispatchWorkflow(user.id, id, workflowId, body);
  }

  @RequirePermission('integration:write')
  @Post('repos/:id/runs/:runId/rerun')
  @HttpCode(200)
  rerunWorkflowRun(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('runId') runId: string,
  ) {
    return this.githubService.rerunWorkflowRun(user.id, id, runId, false);
  }

  @RequirePermission('integration:write')
  @Post('repos/:id/runs/:runId/rerun-failed')
  @HttpCode(200)
  rerunFailedJobs(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('runId') runId: string,
  ) {
    return this.githubService.rerunWorkflowRun(user.id, id, runId, true);
  }

  @RequirePermission('integration:write')
  @Delete('repos/:id')
  remove(@Param('id') id: string) {
    return this.githubService.remove(id);
  }

  @RequirePermission('integration:write')
  @Post('repos/:id/index')
  @HttpCode(200)
  indexRepository(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: indexRepoSchema }) body: IndexRepoDto,
  ) {
    return this.repoIntelligence.indexRepository({
      repositoryId: id,
      userId: user.id,
      mode: body.mode,
    });
  }

  @Get('repos/:id/intelligence')
  getRepositoryIntelligence(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
  ) {
    return this.repoIntelligence.getRepositoryIntelligence(user.id, id);
  }

  @Get('projects/:projectId/search')
  searchProjectContext(
    @Param('projectId') projectId: string,
    @Query('q') query: string,
    @Query('repoIds') repoIds?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit ? Number(limit) : undefined;
    return this.repoIntelligence.searchProjectContext({
      projectId,
      query: query ?? '',
      repositoryIds: repoIds
        ? repoIds
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined,
      limit: parsedLimit && Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    });
  }

  @Public()
  @Post('webhooks')
  @HttpCode(200)
  handleIntelligenceWebhook(
    @Headers('x-github-event') event: string,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Body() payload: Record<string, unknown>,
  ) {
    return this.githubService.handleGitHubIntelligenceWebhook({
      event: event || 'push',
      signatureHeader: signature,
      payload,
    });
  }
}
