import { Controller, Get } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import { PlatformModulesService } from './platform-modules.service.js';

@Controller('requirements')
export class RequirementsController {
  constructor(private readonly modulesService: PlatformModulesService) {}

  @RequirePermission('workspace:read')
  @Get()
  listRequirements() {
    return this.modulesService.listRequirements();
  }
}
