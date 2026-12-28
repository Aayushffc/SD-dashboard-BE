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
import { Roles } from '../../common/decorators/roles.decorator.js';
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

  @Get('permissions')
  findPermissions() {
    return this.rbacService.findPermissions();
  }

  @Roles('ADMIN')
  @Get('roles')
  findRoles() {
    return this.rbacService.findRoles();
  }

  @Roles('ADMIN')
  @Get('roles/:id')
  findRole(@Param('id') id: string) {
    return this.rbacService.findRole(id);
  }

  @Roles('ADMIN')
  @Post('roles')
  createRole(@Body({ schema: createRoleSchema }) body: CreateRoleDto) {
    return this.rbacService.createRole(body);
  }

  @Roles('ADMIN')
  @Patch('roles/:id')
  updateRole(
    @Param('id') id: string,
    @Body({ schema: updateRoleSchema }) body: UpdateRoleDto,
  ) {
    return this.rbacService.updateRole(id, body);
  }

  @Roles('ADMIN')
  @Delete('roles/:id')
  deleteRole(@Param('id') id: string) {
    return this.rbacService.deleteRole(id);
  }

  @Roles('ADMIN')
  @Get('roles/:id/permissions')
  findRolePermissions(@Param('id') id: string) {
    return this.rbacService.findRolePermissions(id);
  }

  @Roles('ADMIN')
  @Put('roles/:id/permissions')
  setRolePermissions(
    @Param('id') id: string,
    @Body({ schema: setRolePermissionsSchema }) body: SetRolePermissionsDto,
  ) {
    return this.rbacService.setRolePermissions(id, body);
  }

  @Roles('ADMIN')
  @Get('users/:id/roles')
  findUserRoles(@Param('id') id: string) {
    return this.rbacService.findUserRoles(id);
  }

  @Roles('ADMIN')
  @Put('users/:id/roles')
  setUserRoles(
    @Param('id') id: string,
    @Body({ schema: setUserRolesSchema }) body: SetUserRolesDto,
  ) {
    return this.rbacService.setUserRoles(id, body);
  }
}