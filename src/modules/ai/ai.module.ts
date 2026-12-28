import { Module } from '@nestjs/common';
import { AzureDevopsModule } from '../azure-devops/azure-devops.module.js';
import { GithubModule } from '../github/github.module.js';
import { AiController } from './ai.controller.js';
import { AiService } from './ai.service.js';

@Module({
  imports: [AzureDevopsModule, GithubModule],
  controllers: [AiController],
  providers: [AiService],
})
export class AiModule {}
