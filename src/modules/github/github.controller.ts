import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import {
  type ConnectRepoDto,
  connectRepoSchema,
  type DispatchWorkflowDto,
  dispatchWorkflowSchema,
  type ImportDocsDto,
  importDocsSchema,
  type SavePatDto,
  savePatSchema,
  type SyncRepoDto,
  syncRepoSchema,
} from './dto/github.dto.js';
import { GithubService } from './github.service.js';

@Controller('github')
export class GithubController {
  constructor(private readonly githubService: GithubService) {}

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

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Delete('oauth')
  disconnectOAuth(@CurrentUser() user: RequestUser) {
    return this.githubService.disconnectOAuth(user.id);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Delete('accounts/:id')
  removeConnectedAccount(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
  ) {
    return this.githubService.removeConnectedAccount(user.id, id);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post('pat')
  @HttpCode(200)
  savePat(
    @CurrentUser() user: RequestUser,
    @Body({ schema: savePatSchema }) body: SavePatDto,
  ) {
    return this.githubService.savePatToken(user.id, body.token);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Delete('pat')
  clearPat(@CurrentUser() user: RequestUser) {
    return this.githubService.clearPatToken(user.id);
  }

  @Get('available-repos')
  listAvailableRepos(@CurrentUser() user: RequestUser) {
    return this.githubService.listAccessibleRepos(user.id);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post('repos/connect')
  @HttpCode(200)
  connectAndSync(
    @CurrentUser() user: RequestUser,
    @Body({ schema: connectRepoSchema }) body: ConnectRepoDto,
  ) {
    return this.githubService.connectAndSync(user.id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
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

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post('repos/:id/import-docs')
  @HttpCode(200)
  importDocs(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: importDocsSchema }) body: ImportDocsDto,
  ) {
    return this.githubService.importRepoDocs(user.id, id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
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

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post('repos/:id/runs/:runId/rerun')
  @HttpCode(200)
  rerunWorkflowRun(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('runId') runId: string,
  ) {
    return this.githubService.rerunWorkflowRun(user.id, id, runId, false);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post('repos/:id/runs/:runId/rerun-failed')
  @HttpCode(200)
  rerunFailedJobs(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('runId') runId: string,
  ) {
    return this.githubService.rerunWorkflowRun(user.id, id, runId, true);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Delete('repos/:id')
  remove(@Param('id') id: string) {
    return this.githubService.remove(id);
  }
}
