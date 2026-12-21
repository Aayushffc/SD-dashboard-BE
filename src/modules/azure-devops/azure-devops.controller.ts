import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import {
  type AzureConnectDto,
  azureConnectSchema,
  type AzureDiscoverDto,
  azureDiscoverSchema,
  type AzureImportAllDto,
  azureImportAllSchema,
} from './dto/azure-devops.dto.js';
import { AzureDevopsService } from './azure-devops.service.js';

@Controller('azure-devops')
export class AzureDevopsController {
  constructor(private readonly azureService: AzureDevopsService) {}

  @Get()
  listWorkspace() {
    return this.azureService.listWorkspace();
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post('discover')
  @HttpCode(200)
  discoverProjects(@Body({ schema: azureDiscoverSchema }) body: AzureDiscoverDto) {
    return this.azureService.discoverProjects(body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post('import-all')
  @HttpCode(200)
  importAll(
    @CurrentUser() user: RequestUser,
    @Body({ schema: azureImportAllSchema }) body: AzureImportAllDto,
  ) {
    return this.azureService.startImportAllJob(user.id, body);
  }

  @Get('import-jobs/:jobId')
  getImportJob(@Param('jobId') jobId: string) {
    return this.azureService.getImportJobStatus(jobId);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post('connect')
  @HttpCode(200)
  connectAndSync(
    @CurrentUser() user: RequestUser,
    @Body({ schema: azureConnectSchema }) body: AzureConnectDto,
  ) {
    return this.azureService.connectAndSync(user.id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Delete('connections/:id')
  removeConnection(@Param('id') id: string) {
    return this.azureService.removeConnection(id);
  }
}
