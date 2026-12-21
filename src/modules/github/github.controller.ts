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
  getOAuthUrl(@CurrentUser() user: RequestUser) {
    return this.githubService.createOAuthAuthorizeUrl(user.id);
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

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Delete('repos/:id')
  remove(@Param('id') id: string) {
    return this.githubService.remove(id);
  }
}
