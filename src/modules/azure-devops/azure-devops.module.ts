import { Module } from '@nestjs/common';
import { AzureDevopsController } from './azure-devops.controller.js';
import { AzureDevopsService } from './azure-devops.service.js';

@Module({
  controllers: [AzureDevopsController],
  providers: [AzureDevopsService],
})
export class AzureDevopsModule {}
