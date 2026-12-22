import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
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

  @Get()
  getWorkspace() {
    return this.scheduler.getWorkspaceOverview();
  }

  // Templates
  @Get('templates')
  listTemplates() {
    return this.scheduler.listTemplates();
  }

  @Post('templates')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  createTemplate(
    @Body({ schema: createTemplateSchema }) body: CreateTemplateDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.scheduler.createTemplate(body, user.id);
  }

  @Patch('templates/:id')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  updateTemplate(
    @Param('id') id: string,
    @Body({ schema: updateTemplateSchema }) body: UpdateTemplateDto,
  ) {
    return this.scheduler.updateTemplate(id, body);
  }

  @Delete('templates/:id')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER)
  deleteTemplate(@Param('id') id: string) {
    return this.scheduler.deleteTemplate(id);
  }

  // Destinations
  @Get('destinations')
  listDestinations() {
    return this.scheduler.listDestinations();
  }

  @Post('destinations')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  createDestination(
    @Body({ schema: createDestinationSchema }) body: CreateDestinationDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.scheduler.createDestination(body, user.id);
  }

  @Patch('destinations/:id')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  updateDestination(
    @Param('id') id: string,
    @Body({ schema: updateDestinationSchema }) body: UpdateDestinationDto,
  ) {
    return this.scheduler.updateDestination(id, body);
  }

  @Delete('destinations/:id')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER)
  deleteDestination(@Param('id') id: string) {
    return this.scheduler.deleteDestination(id);
  }

  // Schedules
  @Post('schedules')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  createSchedule(
    @Body({ schema: createScheduleSchema }) body: CreateScheduleDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.scheduler.createSchedule(body, user.id);
  }

  @Patch('schedules/:id')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  updateSchedule(
    @Param('id') id: string,
    @Body({ schema: updateScheduleSchema }) body: UpdateScheduleDto,
  ) {
    return this.scheduler.updateSchedule(id, body);
  }

  @Post('schedules/:id/pause')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  pauseSchedule(@Param('id') id: string) {
    return this.scheduler.pauseSchedule(id);
  }

  @Post('schedules/:id/resume')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  resumeSchedule(@Param('id') id: string) {
    return this.scheduler.resumeSchedule(id);
  }

  @Post('schedules/:id/skip-next')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  skipNext(@Param('id') id: string) {
    return this.scheduler.skipNextOccurrence(id);
  }

  @Post('schedules/:id/duplicate')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  duplicateSchedule(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.scheduler.duplicateSchedule(id, user.id);
  }

  @Post('schedules/:id/run-now')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  runScheduleNow(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.scheduler.runScheduleNow(id, user.id);
  }

  @Delete('schedules/:id')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER)
  deleteSchedule(@Param('id') id: string) {
    return this.scheduler.deleteSchedule(id);
  }

  // Ad-hoc Delivery & Delivery Center Actions
  @Post('deliveries/trigger')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  triggerAdHoc(
    @Body({ schema: triggerDeliverySchema }) body: TriggerDeliveryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.scheduler.triggerAdHocDelivery(body, user.id);
  }

  @Post('deliveries/:id/approve')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER)
  approveDelivery(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.scheduler.approveExecution(id, user.id);
  }

  @Post('deliveries/:id/retry')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  retryDelivery(@Param('id') id: string) {
    return this.scheduler.retryExecution(id);
  }

  @Post('deliveries/:id/cancel')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  cancelDelivery(@Param('id') id: string) {
    return this.scheduler.cancelExecution(id);
  }

  // Event-Triggered Automation Rules
  @Post('rules')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  createAutomationRule(
    @Body({ schema: createAutomationRuleSchema }) body: CreateAutomationRuleDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.scheduler.createAutomationRule(body, user.id);
  }

  @Patch('rules/:id')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  updateAutomationRule(
    @Param('id') id: string,
    @Body({ schema: updateAutomationRuleSchema }) body: UpdateAutomationRuleDto,
  ) {
    return this.scheduler.updateAutomationRule(id, body);
  }

  @Delete('rules/:id')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER)
  deleteAutomationRule(@Param('id') id: string) {
    return this.scheduler.deleteAutomationRule(id);
  }

  @Post('events/trigger')
  @Roles(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.TEAM_MEMBER)
  triggerAutomationEvent(
    @Body({ schema: triggerAutomationEventSchema }) body: TriggerAutomationEventDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.scheduler.triggerAutomationEvent(body, user.id);
  }
}
