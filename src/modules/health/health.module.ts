import { Module } from '@nestjs/common';
import { DocsController } from './docs.controller.js';
import { HealthController } from './health.controller.js';

@Module({
  controllers: [HealthController, DocsController],
})
export class HealthModule {}
