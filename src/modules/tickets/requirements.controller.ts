import { Controller, Get } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import { TicketsService } from './tickets.service.js';

@Controller('requirements')
export class RequirementsController {
  constructor(private readonly ticketsService: TicketsService) {}

  @RequirePermission('workspace:read')
  @Get()
  listRequirements() {
    return this.ticketsService.listRequirements();
  }
}
