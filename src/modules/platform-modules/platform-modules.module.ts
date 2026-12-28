import { Module } from '@nestjs/common';
import { PlatformModulesController } from './platform-modules.controller.js';
import { PlatformModulesService } from './platform-modules.service.js';
import { RequirementsController } from './requirements.controller.js';

@Module({
  controllers: [PlatformModulesController, RequirementsController],
  providers: [PlatformModulesService],
})
export class PlatformModulesModule {}
