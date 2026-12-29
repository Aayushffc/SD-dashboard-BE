import { Module } from '@nestjs/common';
import { AzureDevopsModule } from '../azure-devops/azure-devops.module.js';
import { GithubModule } from '../github/github.module.js';
import { SchedulerModule } from '../scheduler/scheduler.module.js';
import { QaController } from './qa.controller.js';
import { QaService } from './qa.service.js';

@Module({
  imports: [GithubModule, AzureDevopsModule, SchedulerModule],
  controllers: [QaController],
  providers: [QaService],
  exports: [QaService],
})
export class QaModule {}
