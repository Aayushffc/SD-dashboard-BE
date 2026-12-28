import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { GithubController } from './github.controller.js';
import { GithubService } from './github.service.js';
import { RepoIntelligenceService } from './repo-intelligence.service.js';

@Module({
  imports: [
    ConfigModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('auth.jwtSecret'),
      }),
    }),
  ],
  controllers: [GithubController],
  providers: [GithubService, RepoIntelligenceService],
  exports: [GithubService, RepoIntelligenceService],
})
export class GithubModule {}
