import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import {
  type FunctionalitiesListDto,
  functionalitiesListSchema,
  type ModuleDecisionDto,
  moduleDecisionSchema,
  type ModuleDto,
  type ModuleQuickFieldsDto,
  moduleQuickFieldsSchema,
  type ModuleRequirementDto,
  moduleRequirementSchema,
  moduleSchema,
  type ModuleTaskDto,
  moduleTaskSchema,
  type ModuleTechnicalDto,
  moduleTechnicalSchema,
  type SubmoduleDto,
  submoduleSchema,
} from './dto/module.dto.js';
import { PlatformModulesService } from './platform-modules.service.js';

@Controller('modules')
export class PlatformModulesController {
  constructor(private readonly modulesService: PlatformModulesService) {}

  @RequirePermission('workspace:read')
  @Get()
  listWorkspace() {
    return this.modulesService.listWorkspace();
  }

  @RequirePermission('workspace:read')
  @Get(':id')
  getDetail(@Param('id') id: string) {
    return this.modulesService.getDetail(id);
  }

  @RequirePermission('module:write')
  @Post()
  create(
    @CurrentUser() user: RequestUser,
    @Body({ schema: moduleSchema }) body: ModuleDto,
  ) {
    return this.modulesService.create(user.id, body);
  }

  @RequirePermission('module:write')
  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: moduleSchema }) body: ModuleDto,
  ) {
    return this.modulesService.update(user.id, id, body);
  }

  @RequirePermission('module:write')
  @Patch(':id/quick-fields')
  updateQuickFields(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: moduleQuickFieldsSchema }) body: ModuleQuickFieldsDto,
  ) {
    return this.modulesService.updateQuickFields(user.id, id, body);
  }

  @RequirePermission('module:write')
  @Patch(':id/technical')
  updateTechnical(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: moduleTechnicalSchema }) body: ModuleTechnicalDto,
  ) {
    return this.modulesService.updateTechnical(user.id, id, body);
  }

  @RequirePermission('module:write')
  @Patch(':id/functionalities')
  updateFunctionalities(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: functionalitiesListSchema }) body: FunctionalitiesListDto,
  ) {
    return this.modulesService.updateFunctionalities(user.id, id, body);
  }

  @RequirePermission('module:delete')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.modulesService.remove(user.id, id);
  }

  @RequirePermission('module:write')
  @Post(':id/submodules')
  createSubmodule(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: submoduleSchema }) body: SubmoduleDto,
  ) {
    return this.modulesService.createSubmodule(user.id, id, body);
  }

  @RequirePermission('module:write')
  @Patch(':id/submodules/:submoduleId')
  updateSubmodule(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('submoduleId') submoduleId: string,
    @Body({ schema: submoduleSchema }) body: SubmoduleDto,
  ) {
    return this.modulesService.updateSubmodule(user.id, id, submoduleId, body);
  }

  @RequirePermission('module:delete')
  @Delete(':id/submodules/:submoduleId')
  removeSubmodule(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('submoduleId') submoduleId: string,
  ) {
    return this.modulesService.removeSubmodule(user.id, id, submoduleId);
  }

  @RequirePermission('requirement:write')
  @Post(':id/requirements')
  createScopedRequirement(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: moduleRequirementSchema }) body: ModuleRequirementDto,
  ) {
    return this.modulesService.createScopedRequirement(user.id, id, body);
  }

  @RequirePermission('task:write')
  @Post(':id/tasks')
  createScopedTask(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: moduleTaskSchema }) body: ModuleTaskDto,
  ) {
    return this.modulesService.createScopedTask(user.id, id, body);
  }

  @RequirePermission('decision:write')
  @Post(':id/decisions')
  createScopedDecision(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: moduleDecisionSchema }) body: ModuleDecisionDto,
  ) {
    return this.modulesService.createScopedDecision(user.id, id, body);
  }
}
