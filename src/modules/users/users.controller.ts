import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import { type CreateUserDto, createUserSchema } from './dto/create-user.dto.js';
import { type QueryUsersDto, queryUsersSchema } from './dto/query-users.dto.js';
import { type UpdateUserDto, updateUserSchema } from './dto/update-user.dto.js';
import { UsersService } from './users.service.js';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @RequirePermission('workspace:read')
  @Get()
  findAll(@Query({ schema: queryUsersSchema }) query: QueryUsersDto) {
    return this.usersService.findAll(query);
  }

  @RequirePermission('workspace:read')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.usersService.findOne(id);
  }

  @RequirePermission('team:manage')
  @Post()
  create(@Body({ schema: createUserSchema }) body: CreateUserDto) {
    return this.usersService.create(body);
  }

  @RequirePermission('team:manage')
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body({ schema: updateUserSchema }) body: UpdateUserDto,
  ) {
    return this.usersService.update(id, body);
  }
}