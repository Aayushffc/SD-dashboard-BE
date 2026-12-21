import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { type AzureConnectDto, azureConnectSchema } from './dto/azure-devops.dto.js';
import { AzureDevopsService } from './azure-devops.service.js';

@Controller('azure-devops')
export class AzureDevopsController {
  constructor(private readonly azureService: AzureDevopsService) {}

  @Get()
  listWorkspace() {
    return this.azureService.listWorkspace();
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post('connect')
  @HttpCode(200)
  connectAndSync(@Body({ schema: azureConnectSchema }) body: AzureConnectDto) {
    return this.azureService.connectAndSync(body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Delete('connections/:id')
  removeConnection(@Param('id') id: string) {
    return this.azureService.removeConnection(id);
  }
}
