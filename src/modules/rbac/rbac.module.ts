import { Module } from '@nestjs/common';
import { PermissionsService } from './permissions.service.js';
import { RbacController } from './rbac.controller.js';
import { RbacService } from './rbac.service.js';

@Module({
  controllers: [RbacController],
  providers: [RbacService, PermissionsService],
  exports: [RbacService, PermissionsService],
})
export class RbacModule {}