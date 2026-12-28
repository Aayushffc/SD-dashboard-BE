import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { HttpExceptionFilter } from './common/filters/http-exception.filter.js';
import { PermissionsGuard } from './common/guards/permissions.guard.js';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor.js';
import configuration from './config/configuration.js';
import { validateEnv } from './config/env.validation.js';
import { DatabaseModule } from './database/database.module.js';
import { AiModule } from './modules/ai/ai.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard.js';
import { AzureDevopsModule } from './modules/azure-devops/azure-devops.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { DocumentationModule } from './modules/documentation/documentation.module.js';
import { GithubModule } from './modules/github/github.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { PlatformModulesModule } from './modules/platform-modules/platform-modules.module.js';
import { ProjectsModule } from './modules/projects/projects.module.js';
import { QaModule } from './modules/qa/qa.module.js';
import { RbacModule } from './modules/rbac/rbac.module.js';
import { ReleasesModule } from './modules/releases/releases.module.js';
import { RoadmapModule } from './modules/roadmap/roadmap.module.js';
import { SchedulerModule } from './modules/scheduler/scheduler.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { TicketsModule } from './modules/tickets/tickets.module.js';
import { UsersModule } from './modules/users/users.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validate: validateEnv,
    }),
    DatabaseModule,
    AuthModule,
    AiModule,
    HealthModule,
    UsersModule,
    DashboardModule,
    ProjectsModule,
    GithubModule,
    AzureDevopsModule,
    PlatformModulesModule,
    QaModule,
    RbacModule,
    RoadmapModule,
    ReleasesModule,
    SchedulerModule,
    DocumentationModule,
    SettingsModule,
    TicketsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_PIPE, useClass: StandardSchemaValidationPipe },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
  ],
})
export class AppModule {}
