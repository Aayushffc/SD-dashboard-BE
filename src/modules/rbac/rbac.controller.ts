import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import { type CreateRoleDto, createRoleSchema } from './dto/create-role.dto.js';
import {
  type SetRolePermissionsDto,
  setRolePermissionsSchema,
} from './dto/set-role-permissions.dto.js';
import {
  type SetUserRolesDto,
  setUserRolesSchema,
} from './dto/set-user-roles.dto.js';
import { type UpdateRoleDto, updateRoleSchema } from './dto/update-role.dto.js';
import { RbacService } from './rbac.service.js';

@Controller()
export class RbacController {
  constructor(private readonly rbacService: RbacService) {}

  @RequirePermission('workspace:read')
  @Get('permissions')
  findPermissions() {
    return this.rbacService.findPermissions();
  }

  @RequirePermission('settings:manage')
  @Get('roles')
  findRoles() {
    return this.rbacService.findRoles();
  }

  @RequirePermission('settings:manage')
  @Get('roles/:id')
  findRole(@Param('id') id: string) {
    return this.rbacService.findRole(id);
  }

  @RequirePermission('settings:manage')
  @Post('roles')
  createRole(@Body({ schema: createRoleSchema }) body: CreateRoleDto) {
    return this.rbacService.createRole(body);
  }

  @RequirePermission('settings:manage')
  @Patch('roles/:id')
  updateRole(
    @Param('id') id: string,
    @Body({ schema: updateRoleSchema }) body: UpdateRoleDto,
  ) {
    return this.rbacService.updateRole(id, body);
  }

  @RequirePermission('settings:manage')
  @Delete('roles/:id')
  deleteRole(@Param('id') id: string) {
    return this.rbacService.deleteRole(id);
  }

  @RequirePermission('settings:manage')
  @Get('roles/:id/permissions')
  findRolePermissions(@Param('id') id: string) {
    return this.rbacService.findRolePermissions(id);
  }

  @RequirePermission('settings:manage')
  @Put('roles/:id/permissions')
  setRolePermissions(
    @Param('id') id: string,
    @Body({ schema: setRolePermissionsSchema }) body: SetRolePermissionsDto,
  ) {
    return this.rbacService.setRolePermissions(id, body);
  }

  @RequirePermission('settings:manage')
  @Get('users/:id/roles')
  findUserRoles(@Param('id') id: string) {
    return this.rbacService.findUserRoles(id);
  }

  @RequirePermission('settings:manage')
  @Put('users/:id/roles')
  setUserRoles(
    @Param('id') id: string,
    @Body({ schema: setUserRolesSchema }) body: SetUserRolesDto,
  ) {
    return this.rbacService.setUserRoles(id, body);
  }
}