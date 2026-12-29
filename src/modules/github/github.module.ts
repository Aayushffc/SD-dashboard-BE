import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { SchedulerModule } from '../scheduler/scheduler.module.js';
import { GithubController } from './github.controller.js';
import { GithubService } from './github.service.js';
import { RepoIntelligenceService } from './repo-intelligence.service.js';
import { RepoWorkspaceService } from './repo-workspace.service.js';

@Module({
  imports: [
    ConfigModule,
    SchedulerModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('auth.jwtSecret'),
      }),
    }),
  ],
  controllers: [GithubController],
  providers: [
    GithubService,
    RepoIntelligenceService,
    RepoWorkspaceService,
    {
      provide: 'REPO_INTELLIGENCE_SERVICE',
      useExisting: RepoIntelligenceService,
    },
    {
      provide: 'REPO_WORKSPACE_SERVICE',
      useExisting: RepoWorkspaceService,
    },
  ],
  exports: [GithubService, RepoIntelligenceService, RepoWorkspaceService],
})
export class GithubModule {}
