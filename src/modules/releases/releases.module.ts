import { Module } from '@nestjs/common';
import { GithubModule } from '../github/github.module.js';
import { SchedulerModule } from '../scheduler/scheduler.module.js';
import { ReleasesController } from './releases.controller.js';
import { ReleasesService } from './releases.service.js';

@Module({
  imports: [GithubModule, SchedulerModule],
  controllers: [ReleasesController],
  providers: [ReleasesService],
  exports: [ReleasesService],
})
export class ReleasesModule {}
