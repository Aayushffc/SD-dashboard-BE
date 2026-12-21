import { Module } from '@nestjs/common';
import { PlatformModulesController } from './platform-modules.controller.js';
import { PlatformModulesService } from './platform-modules.service.js';

@Module({
  controllers: [PlatformModulesController],
  providers: [PlatformModulesService],
})
export class PlatformModulesModule {}
