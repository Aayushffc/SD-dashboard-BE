import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { SchedulerModule } from '../scheduler/scheduler.module.js';
import { AzureDevopsController } from './azure-devops.controller.js';
import { AzureDevopsService } from './azure-devops.service.js';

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
  controllers: [AzureDevopsController],
  providers: [AzureDevopsService],
  exports: [AzureDevopsService],
})
export class AzureDevopsModule {}
