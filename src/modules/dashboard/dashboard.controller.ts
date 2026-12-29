import { Controller, Get } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import { DashboardService } from './dashboard.service.js';

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @RequirePermission('workspace:read')
  @Get()
  getOverview() {
    return this.dashboardService.getOverview();
  }

  @RequirePermission('settings:manage')
  @Get('activity')
  getActivityLogs() {
    return this.dashboardService.getActivityLogs();
  }
}
