import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import {
  createAutomationRuleSchema,
  createDestinationSchema,
  createScheduleSchema,
  createTemplateSchema,
  triggerAutomationEventSchema,
  triggerDeliverySchema,
  updateAutomationRuleSchema,
  updateDestinationSchema,
  updateScheduleSchema,
  updateTemplateSchema,
  type CreateAutomationRuleDto,
  type CreateDestinationDto,
  type CreateScheduleDto,
  type CreateTemplateDto,
  type TriggerAutomationEventDto,
  type TriggerDeliveryDto,
  type UpdateAutomationRuleDto,
  type UpdateDestinationDto,
  type UpdateScheduleDto,
  type UpdateTemplateDto,
} from './dto/scheduler.dto.js';
import { SchedulerService } from './scheduler.service.js';

@Controller('scheduler')
export class SchedulerController {
  constructor(private readonly scheduler: SchedulerService) {}

  @RequirePermission('workspace:read')
  @Get()
  getWorkspace() {
    return this.scheduler.getWorkspaceOverview();
  }

  // Templates
  @RequirePermission('workspace:read')
  @Get('templates')
  listTemplates() {
    return this.scheduler.listTemplates();
  }

  @Post('templates')
  @RequirePermission('scheduler:write')
  createTemplate(
    @Body({ schema: createTemplateSchema }) body: CreateTemplateDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.scheduler.createTemplate(body, user.id);
  }

  @Patch('templates/:id')
  @RequirePermission('scheduler:write')
  updateTemplate(
    @Param('id') id: string,
    @Body({ schema: updateTemplateSchema }) body: UpdateTemplateDto,
  ) {
    return this.scheduler.updateTemplate(id, body);
  }

  @Delete('templates/:id')
  @RequirePermission('scheduler:approve')
  deleteTemplate(@Param('id') id: string) {
    return this.scheduler.deleteTemplate(id);
  }

  // Destinations
  @RequirePermission('workspace:read')
  @Get('destinations')
  listDestinations() {
    return this.scheduler.listDestinations();
  }

  @Post('destinations')
  @RequirePermission('scheduler:write')
  createDestination(
    @Body({ schema: createDestinationSchema }) body: CreateDestinationDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.scheduler.createDestination(body, user.id);
  }

  @Patch('destinations/:id')
  @RequirePermission('scheduler:write')
  updateDestination(
    @Param('id') id: string,
    @Body({ schema: updateDestinationSchema }) body: UpdateDestinationDto,
  ) {
    return this.scheduler.updateDestination(id, body);
  }

  @Delete('destinations/:id')
  @RequirePermission('scheduler:approve')
  deleteDestination(@Param('id') id: string) {
    return this.scheduler.deleteDestination(id);
  }

  // Schedules
  @Post('schedules')
  @RequirePermission('scheduler:write')
  createSchedule(
    @Body({ schema: createScheduleSchema }) body: CreateScheduleDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.scheduler.createSchedule(body, user.id);
  }

  @Patch('schedules/:id')
  @RequirePermission('scheduler:write')
  updateSchedule(
    @Param('id') id: string,
    @Body({ schema: updateScheduleSchema }) body: UpdateScheduleDto,
  ) {
    return this.scheduler.updateSchedule(id, body);
  }

  @Post('schedules/:id/pause')
  @RequirePermission('scheduler:write')
  pauseSchedule(@Param('id') id: string) {
    return this.scheduler.pauseSchedule(id);
  }

  @Post('schedules/:id/resume')
  @RequirePermission('scheduler:write')
  resumeSchedule(@Param('id') id: string) {
    return this.scheduler.resumeSchedule(id);
  }

  @Post('schedules/:id/skip-next')
  @RequirePermission('scheduler:write')
  skipNext(@Param('id') id: string) {
    return this.scheduler.skipNextOccurrence(id);
  }

  @Post('schedules/:id/duplicate')
  @RequirePermission('scheduler:write')
  duplicateSchedule(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.scheduler.duplicateSchedule(id, user.id);
  }

  @Post('schedules/:id/run-now')
  @RequirePermission('scheduler:write')
  runScheduleNow(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.scheduler.runScheduleNow(id, user.id);
  }

  @Delete('schedules/:id')
  @RequirePermission('scheduler:approve')
  deleteSchedule(@Param('id') id: string) {
    return this.scheduler.deleteSchedule(id);
  }

  // Ad-hoc Delivery & Delivery Center Actions
  @Post('deliveries/trigger')
  @RequirePermission('scheduler:write')
  triggerAdHoc(
    @Body({ schema: triggerDeliverySchema }) body: TriggerDeliveryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.scheduler.triggerAdHocDelivery(body, user.id);
  }

  @Post('deliveries/:id/approve')
  @RequirePermission('scheduler:approve')
  approveDelivery(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.scheduler.approveExecution(id, user.id);
  }

  @Post('deliveries/:id/retry')
  @RequirePermission('scheduler:write')
  retryDelivery(@Param('id') id: string) {
    return this.scheduler.retryExecution(id);
  }

  @Post('deliveries/:id/cancel')
  @RequirePermission('scheduler:write')
  cancelDelivery(@Param('id') id: string) {
    return this.scheduler.cancelExecution(id);
  }

  // Event-Triggered Automation Rules
  @Post('rules')
  @RequirePermission('scheduler:write')
  createAutomationRule(
    @Body({ schema: createAutomationRuleSchema }) body: CreateAutomationRuleDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.scheduler.createAutomationRule(body, user.id);
  }

  @Patch('rules/:id')
  @RequirePermission('scheduler:write')
  updateAutomationRule(
    @Param('id') id: string,
    @Body({ schema: updateAutomationRuleSchema }) body: UpdateAutomationRuleDto,
  ) {
    return this.scheduler.updateAutomationRule(id, body);
  }

  @Delete('rules/:id')
  @RequirePermission('scheduler:approve')
  deleteAutomationRule(@Param('id') id: string) {
    return this.scheduler.deleteAutomationRule(id);
  }

  @Post('events/trigger')
  @RequirePermission('scheduler:write')
  triggerAutomationEvent(
    @Body({ schema: triggerAutomationEventSchema }) body: TriggerAutomationEventDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.scheduler.triggerAutomationEvent(body, user.id);
  }
}
