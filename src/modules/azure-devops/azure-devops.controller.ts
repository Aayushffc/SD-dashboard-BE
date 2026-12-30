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
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import {
  type AzureConnectDto,
  azureConnectSchema,
  type AzureDiscoverDto,
  azureDiscoverSchema,
} from './dto/azure-devops.dto.js';
import { AzureDevopsService } from './azure-devops.service.js';

@Controller('azure-devops')
export class AzureDevopsController {
  constructor(private readonly azureService: AzureDevopsService) {}

  @RequirePermission('workspace:read')
  @Get()
  listWorkspace(@CurrentUser() user: RequestUser) {
    return this.azureService.listWorkspace(user.id);
  }

  @RequirePermission('workspace:read')
  @Get('oauth/status')
  getOAuthSummary(@CurrentUser() user: RequestUser) {
    return this.azureService.getOAuthSummary(user.id);
  }

  @RequirePermission('workspace:read')
  @Get('oauth/url')
  getOAuthUrl(
    @CurrentUser() user: RequestUser,
    @Query('returnTo') returnTo?: string,
  ) {
    return this.azureService.createOAuthAuthorizeUrl(user.id, returnTo);
  }

  @Public()
  @Get('oauth/callback')
  async oauthCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') errorParam: string | undefined,
    @Query('error_description') errorDescription: string | undefined,
    @Res() res: Response,
  ) {
    const redirectUrl = await this.azureService.handleOAuthCallback(
      code,
      state,
      errorParam,
      errorDescription,
    );
    res.redirect(redirectUrl);
  }

  @RequirePermission('integration:write')
  @Delete('accounts/:id')
  removeConnectedAccount(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
  ) {
    return this.azureService.removeConnectedAccount(user.id, id);
  }

  @RequirePermission('integration:write')
  @Post('discover')
  @HttpCode(200)
  discoverProjects(
    @CurrentUser() user: RequestUser,
    @Body({ schema: azureDiscoverSchema }) body: AzureDiscoverDto,
  ) {
    return this.azureService.discoverProjects(user.id, body);
  }

  @RequirePermission('integration:write')
  @Post('connect')
  @HttpCode(200)
  connectAndSync(
    @CurrentUser() user: RequestUser,
    @Body({ schema: azureConnectSchema }) body: AzureConnectDto,
  ) {
    return this.azureService.connectAndSync(user.id, body);
  }

  @RequirePermission('workspace:read')
  @Get('connections/:projectId/sync-status')
  getSyncStatus(@Param('projectId') projectId: string) {
    return this.azureService.getSyncStatus(projectId);
  }

  @RequirePermission('workspace:read')
  @Get('work-items/:id')
  getWorkItemDetail(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
  ) {
    return this.azureService.getWorkItemDetail(user.id, id);
  }

  @RequirePermission('integration:write')
  @Delete('connections/:id')
  removeConnection(@Param('id') id: string) {
    return this.azureService.removeConnection(id);
  }
}
