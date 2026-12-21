import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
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

  @Get()
  listWorkspace() {
    return this.modulesService.listWorkspace();
  }

  @Get(':id')
  getDetail(@Param('id') id: string) {
    return this.modulesService.getDetail(id);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post()
  create(
    @CurrentUser() user: RequestUser,
    @Body({ schema: moduleSchema }) body: ModuleDto,
  ) {
    return this.modulesService.create(user.id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: moduleSchema }) body: ModuleDto,
  ) {
    return this.modulesService.update(user.id, id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Patch(':id/quick-fields')
  updateQuickFields(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: moduleQuickFieldsSchema }) body: ModuleQuickFieldsDto,
  ) {
    return this.modulesService.updateQuickFields(user.id, id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Patch(':id/technical')
  updateTechnical(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: moduleTechnicalSchema }) body: ModuleTechnicalDto,
  ) {
    return this.modulesService.updateTechnical(user.id, id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Patch(':id/functionalities')
  updateFunctionalities(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: functionalitiesListSchema }) body: FunctionalitiesListDto,
  ) {
    return this.modulesService.updateFunctionalities(user.id, id, body);
  }

  @Roles('ADMIN')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.modulesService.remove(user.id, id);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post(':id/submodules')
  createSubmodule(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: submoduleSchema }) body: SubmoduleDto,
  ) {
    return this.modulesService.createSubmodule(user.id, id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Patch(':id/submodules/:submoduleId')
  updateSubmodule(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('submoduleId') submoduleId: string,
    @Body({ schema: submoduleSchema }) body: SubmoduleDto,
  ) {
    return this.modulesService.updateSubmodule(user.id, id, submoduleId, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Delete(':id/submodules/:submoduleId')
  removeSubmodule(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('submoduleId') submoduleId: string,
  ) {
    return this.modulesService.removeSubmodule(user.id, id, submoduleId);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post(':id/requirements')
  createScopedRequirement(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: moduleRequirementSchema }) body: ModuleRequirementDto,
  ) {
    return this.modulesService.createScopedRequirement(user.id, id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post(':id/tasks')
  createScopedTask(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: moduleTaskSchema }) body: ModuleTaskDto,
  ) {
    return this.modulesService.createScopedTask(user.id, id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post(':id/decisions')
  createScopedDecision(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: moduleDecisionSchema }) body: ModuleDecisionDto,
  ) {
    return this.modulesService.createScopedDecision(user.id, id, body);
  }
}
