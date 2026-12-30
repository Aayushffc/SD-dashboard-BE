import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeliveryChannelType,
  DeliveryStatus,
  Prisma,
  ScheduleFrequency,
  ScheduleStatus,
} from '@prisma/client';
import nodemailer from 'nodemailer';
import { PrismaService } from '../../database/prisma.service.js';
import type {
  CreateAutomationRuleDto,
  CreateDestinationDto,
  CreateScheduleDto,
  CreateTemplateDto,
  TriggerAutomationEventDto,
  TriggerDeliveryDto,
  UpdateAutomationRuleDto,
  UpdateDestinationDto,
  UpdateScheduleDto,
  UpdateTemplateDto,
} from './dto/scheduler.dto.js';

function slugify(value: string): string {
  const base = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return base || `tpl-${Date.now()}`;
}

export function renderTemplateString(
  template: string,
  variables?: Record<string, string> | null,
): string {
  if (!variables) return template;
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, key: string) => {
    const val = variables[key];
    return val !== undefined && val !== '' ? val : `{{${key}}}`;
  });
}

function getTimezoneParts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    weekday: 'short',
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour === '24' ? '0' : map.hour),
    minute: Number(map.minute),
    weekday: weekdayMap[map.weekday] ?? date.getUTCDay(),
  };
}

function zonedDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const approxUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0));
  try {
    const tzParts = getTimezoneParts(approxUtc, timeZone);
    const asIfUtc = Date.UTC(
      tzParts.year,
      tzParts.month - 1,
      tzParts.day,
      tzParts.hour,
      tzParts.minute,
      0,
      0,
    );
    const offsetMs = asIfUtc - approxUtc.getTime();
    return new Date(approxUtc.getTime() - offsetMs);
  } catch {
    return approxUtc;
  }
}

export function computeNextRunAt(params: {
  frequency: ScheduleFrequency;
  fromDate: Date;
  timezone: string;
  timeOfDay?: string | null;
  weekdays?: number[];
  dayOfMonth?: number | null;
  intervalDays?: number | null;
  endDate?: Date | null;
}): Date | null {
  const {
    frequency,
    fromDate,
    timezone,
    timeOfDay,
    weekdays = [],
    dayOfMonth,
    intervalDays,
    endDate,
  } = params;

  if (frequency === 'ONCE') {
    return null;
  }

  let baseParts: ReturnType<typeof getTimezoneParts>;
  try {
    baseParts = getTimezoneParts(fromDate, timezone);
  } catch {
    baseParts = getTimezoneParts(fromDate, 'UTC');
  }

  let targetHour = baseParts.hour;
  let targetMinute = baseParts.minute;
  if (timeOfDay && /^\d{2}:\d{2}$/.test(timeOfDay)) {
    const [h, m] = timeOfDay.split(':').map(Number);
    targetHour = h;
    targetMinute = m;
  }

  let candidate: Date | null = null;

  if (frequency === 'DAILY') {
    const nextDay = new Date(Date.UTC(baseParts.year, baseParts.month - 1, baseParts.day + 1));
    candidate = zonedDateTimeToUtc(
      nextDay.getUTCFullYear(),
      nextDay.getUTCMonth() + 1,
      nextDay.getUTCDate(),
      targetHour,
      targetMinute,
      timezone,
    );
  } else if (frequency === 'WEEKDAYS') {
    for (let offset = 1; offset <= 7; offset += 1) {
      const nextDay = new Date(
        Date.UTC(baseParts.year, baseParts.month - 1, baseParts.day + offset),
      );
      const dow = nextDay.getUTCDay();
      if (dow >= 1 && dow <= 5) {
        candidate = zonedDateTimeToUtc(
          nextDay.getUTCFullYear(),
          nextDay.getUTCMonth() + 1,
          nextDay.getUTCDate(),
          targetHour,
          targetMinute,
          timezone,
        );
        break;
      }
    }
  } else if (frequency === 'WEEKLY') {
    const allowedDays = weekdays.length > 0 ? weekdays : [baseParts.weekday];
    for (let offset = 1; offset <= 14; offset += 1) {
      const nextDay = new Date(
        Date.UTC(baseParts.year, baseParts.month - 1, baseParts.day + offset),
      );
      if (allowedDays.includes(nextDay.getUTCDay())) {
        candidate = zonedDateTimeToUtc(
          nextDay.getUTCFullYear(),
          nextDay.getUTCMonth() + 1,
          nextDay.getUTCDate(),
          targetHour,
          targetMinute,
          timezone,
        );
        break;
      }
    }
  } else if (frequency === 'MONTHLY') {
    const desiredDom = dayOfMonth ?? baseParts.day;
    const nextMonthYear =
      baseParts.month === 12 ? baseParts.year + 1 : baseParts.year;
    const nextMonth = baseParts.month === 12 ? 1 : baseParts.month + 1;
    const maxDaysInMonth = new Date(Date.UTC(nextMonthYear, nextMonth, 0)).getUTCDate();
    const clampedDom = Math.min(desiredDom, maxDaysInMonth);
    candidate = zonedDateTimeToUtc(
      nextMonthYear,
      nextMonth,
      clampedDom,
      targetHour,
      targetMinute,
      timezone,
    );
  } else if (frequency === 'CUSTOM') {
    const days = intervalDays && intervalDays > 0 ? intervalDays : 2;
    const nextDay = new Date(Date.UTC(baseParts.year, baseParts.month - 1, baseParts.day + days));
    candidate = zonedDateTimeToUtc(
      nextDay.getUTCFullYear(),
      nextDay.getUTCMonth() + 1,
      nextDay.getUTCDate(),
      targetHour,
      targetMinute,
      timezone,
    );
  }

  if (candidate && endDate && candidate.getTime() > endDate.getTime()) {
    return null;
  }

  return candidate;
}

@Injectable()
export class SchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SchedulerService.name);
  private intervalHandle: NodeJS.Timeout | null = null;
  private isTicking = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    const nodeEnv = this.config.get<string>('nodeEnv');
    if (nodeEnv === 'test') {
      return;
    }
    this.intervalHandle = setInterval(() => {
      void this.tick();
    }, 30_000);
    this.logger.log('Scheduler background ticker initialized (30s interval)');
  }

  onModuleDestroy() {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  async getProviderStatus() {
    const smtpHost = this.config.get<string>('integrations.smtpHost') ?? '';
    const smtpUser = this.config.get<string>('integrations.smtpUser') ?? '';
    const smtpPass = this.config.get<string>('integrations.smtpPass') ?? '';
    const smtpFrom = this.config.get<string>('integrations.smtpFrom') ?? 'engops@internal.local';
    const resendApiKey = this.config.get<string>('integrations.resendApiKey') ?? '';
    const resendFrom = this.config.get<string>('integrations.resendFrom') ?? '';
    const teamsWebhookUrl = this.config.get<string>('integrations.teamsWebhookUrl') ?? '';

    const smtpConfigured = Boolean(smtpHost && smtpUser && smtpPass);
    const resendConfigured = Boolean(resendApiKey);

    const setting = await this.prisma.workspaceSetting.findUnique({
      where: { id: 'default' },
      select: {
        activeEmailProvider: true,
        smtpEnabled: true,
        resendEnabled: true,
      },
    });

    const smtpEnabled = Boolean(setting?.smtpEnabled) && smtpConfigured;
    const resendEnabled = Boolean(setting?.resendEnabled) && resendConfigured;
    const activeEmailProvider =
      setting?.activeEmailProvider === 'RESEND' && resendEnabled
        ? 'RESEND'
        : setting?.activeEmailProvider === 'SMTP' && smtpEnabled
          ? 'SMTP'
          : 'NONE';

    return {
      smtpConfigured,
      smtpHost: smtpHost || null,
      smtpFrom,
      resendConfigured,
      resendFrom: resendFrom || null,
      smtpEnabled,
      resendEnabled,
      activeEmailProvider,
      emailReady: activeEmailProvider !== 'NONE',
      teamsWebhookConfigured: Boolean(teamsWebhookUrl),
    };
  }

  async getWorkspaceOverview() {
    const [schedules, templates, destinations, executions, projects, automationRules] =
      await Promise.all([
        this.prisma.deliverySchedule.findMany({
          orderBy: [{ status: 'asc' }, { nextRunAt: 'asc' }, { createdAt: 'desc' }],
          include: {
            project: { select: { id: true, code: true, name: true } },
            template: { select: { id: true, name: true, contentType: true } },
            createdBy: { select: { id: true, name: true, email: true } },
            destinations: {
              include: {
                destination: {
                  select: { id: true, name: true, channelType: true, isActive: true },
                },
              },
            },
            _count: { select: { executions: true } },
          },
        }),
        this.prisma.contentTemplate.findMany({
          orderBy: [{ isSystem: 'desc' }, { updatedAt: 'desc' }],
          include: {
            project: { select: { id: true, code: true, name: true } },
            createdBy: { select: { id: true, name: true } },
          },
        }),
        this.prisma.deliveryDestination.findMany({
          orderBy: [{ isDefault: 'desc' }, { channelType: 'asc' }, { name: 'asc' }],
          include: {
            project: { select: { id: true, code: true, name: true } },
          },
        }),
        this.prisma.deliveryExecution.findMany({
          orderBy: { createdAt: 'desc' },
          take: 60,
          include: {
            project: { select: { id: true, code: true, name: true } },
            schedule: { select: { id: true, title: true, frequency: true } },
            triggeredBy: { select: { id: true, name: true } },
            approvedBy: { select: { id: true, name: true } },
            attempts: {
              orderBy: [{ createdAt: 'asc' }],
            },
          },
        }),
        this.prisma.project.findMany({
          orderBy: { name: 'asc' },
          select: {
            id: true,
            code: true,
            name: true,
            repositories: {
              orderBy: { fullName: 'asc' },
              select: {
                id: true,
                fullName: true,
                defaultBranch: true,
                branches: {
                  orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
                  select: { name: true, isDefault: true },
                },
              },
            },
            azureConnection: {
              select: { id: true, organization: true, azureProject: true },
            },
          },
        }),
        this.prisma.automationRule.findMany({
          orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
          include: {
            project: { select: { id: true, code: true, name: true } },
            template: { select: { id: true, name: true, contentType: true } },
            destinations: {
              include: {
                destination: {
                  select: { id: true, name: true, channelType: true, isActive: true },
                },
              },
            },
          },
        }),
      ]);

    const activeSchedules = schedules.filter((s) => s.status === 'ACTIVE').length;
    const pausedSchedules = schedules.filter((s) => s.status === 'PAUSED').length;
    const sentDeliveries = executions.filter((e) => e.status === 'SENT').length;
    const failedDeliveries = executions.filter(
      (e) => e.status === 'FAILED' || e.status === 'PARTIALLY_FAILED',
    ).length;
    const awaitingApproval = executions.filter(
      (e) => e.status === 'AWAITING_APPROVAL',
    ).length;
    const activeRules = automationRules.filter((r) => r.isActive).length;

    return {
      stats: {
        totalSchedules: schedules.length,
        activeSchedules,
        pausedSchedules,
        totalTemplates: templates.length,
        totalDestinations: destinations.length,
        sentDeliveries,
        failedDeliveries,
        awaitingApproval,
        totalRules: automationRules.length,
        activeRules,
      },
      providerStatus: await this.getProviderStatus(),
      schedules,
      templates,
      destinations,
      executions,
      projects,
      automationRules,
    };
  }

  // ============================================================================
  // Templates CRUD
  // ============================================================================

  async listTemplates() {
    return this.prisma.contentTemplate.findMany({
      orderBy: [{ isSystem: 'desc' }, { updatedAt: 'desc' }],
      include: {
        project: { select: { id: true, code: true, name: true } },
        createdBy: { select: { id: true, name: true } },
      },
    });
  }

  async createTemplate(dto: CreateTemplateDto, userId: string) {
    let slug = slugify(dto.name);
    const existing = await this.prisma.contentTemplate.findUnique({ where: { slug } });
    if (existing) {
      slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
    }
    return this.prisma.contentTemplate.create({
      data: {
        name: dto.name,
        slug,
        description: dto.description ?? null,
        contentType: dto.contentType,
        subjectTemplate: dto.subjectTemplate,
        bodyTemplate: dto.bodyTemplate,
        variables: dto.variables ?? [],
        projectId: dto.projectId || null,
        createdById: userId,
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        createdBy: { select: { id: true, name: true } },
      },
    });
  }

  async updateTemplate(id: string, dto: UpdateTemplateDto) {
    const existing = await this.prisma.contentTemplate.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Template not found');

    return this.prisma.contentTemplate.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.contentType !== undefined ? { contentType: dto.contentType } : {}),
        ...(dto.subjectTemplate !== undefined ? { subjectTemplate: dto.subjectTemplate } : {}),
        ...(dto.bodyTemplate !== undefined ? { bodyTemplate: dto.bodyTemplate } : {}),
        ...(dto.variables !== undefined ? { variables: dto.variables } : {}),
        ...(dto.projectId !== undefined ? { projectId: dto.projectId || null } : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        createdBy: { select: { id: true, name: true } },
      },
    });
  }

  async deleteTemplate(id: string) {
    const existing = await this.prisma.contentTemplate.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Template not found');
    await this.prisma.contentTemplate.delete({ where: { id } });
    return { deleted: true, id };
  }

  // ============================================================================
  // Destinations CRUD
  // ============================================================================

  async listDestinations() {
    return this.prisma.deliveryDestination.findMany({
      orderBy: [{ isDefault: 'desc' }, { channelType: 'asc' }, { name: 'asc' }],
      include: {
        project: { select: { id: true, code: true, name: true } },
      },
    });
  }

  async createDestination(dto: CreateDestinationDto, userId: string) {
    if (dto.channelType === 'EMAIL' && (!dto.emailRecipients || dto.emailRecipients.length === 0)) {
      throw new BadRequestException('Email destination requires at least one recipient email');
    }

    return this.prisma.deliveryDestination.create({
      data: {
        name: dto.name,
        description: dto.description ?? null,
        channelType: dto.channelType,
        isDefault: dto.isDefault ?? false,
        isActive: dto.isActive ?? true,
        emailRecipients: dto.emailRecipients ?? [],
        ccRecipients: dto.ccRecipients ?? [],
        bccRecipients: dto.bccRecipients ?? [],
        teamsWebhookUrl: dto.teamsWebhookUrl || null,
        teamsTeamId: dto.teamsTeamId || null,
        teamsTeamName: dto.teamsTeamName || null,
        teamsChannelId: dto.teamsChannelId || null,
        teamsChannelName: dto.teamsChannelName || null,
        projectId: dto.projectId || null,
        createdById: userId,
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
      },
    });
  }

  async updateDestination(id: string, dto: UpdateDestinationDto) {
    const existing = await this.prisma.deliveryDestination.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Destination not found');

    return this.prisma.deliveryDestination.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.channelType !== undefined ? { channelType: dto.channelType } : {}),
        ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.emailRecipients !== undefined ? { emailRecipients: dto.emailRecipients } : {}),
        ...(dto.ccRecipients !== undefined ? { ccRecipients: dto.ccRecipients } : {}),
        ...(dto.bccRecipients !== undefined ? { bccRecipients: dto.bccRecipients } : {}),
        ...(dto.teamsWebhookUrl !== undefined
          ? { teamsWebhookUrl: dto.teamsWebhookUrl || null }
          : {}),
        ...(dto.teamsTeamId !== undefined ? { teamsTeamId: dto.teamsTeamId || null } : {}),
        ...(dto.teamsTeamName !== undefined ? { teamsTeamName: dto.teamsTeamName || null } : {}),
        ...(dto.teamsChannelId !== undefined
          ? { teamsChannelId: dto.teamsChannelId || null }
          : {}),
        ...(dto.teamsChannelName !== undefined
          ? { teamsChannelName: dto.teamsChannelName || null }
          : {}),
        ...(dto.projectId !== undefined ? { projectId: dto.projectId || null } : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
      },
    });
  }

  async deleteDestination(id: string) {
    const existing = await this.prisma.deliveryDestination.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Destination not found');
    await this.prisma.deliveryDestination.delete({ where: { id } });
    return { deleted: true, id };
  }

  // ============================================================================
  // Schedules CRUD + Lifecycle Actions
  // ============================================================================

  async createSchedule(dto: CreateScheduleDto, userId: string) {
    const runAtDate = new Date(dto.runAt);
    if (Number.isNaN(runAtDate.getTime())) {
      throw new BadRequestException('Invalid runAt date');
    }

    const destinations = await this.prisma.deliveryDestination.findMany({
      where: { id: { in: dto.destinationIds } },
    });
    if (destinations.length !== dto.destinationIds.length) {
      throw new BadRequestException('One or more selected destinations do not exist');
    }

    const endDate = dto.endDate ? new Date(dto.endDate) : null;
    const initialStatus: ScheduleStatus = dto.sendNow
      ? dto.frequency === 'ONCE'
        ? 'COMPLETED'
        : dto.status
      : dto.status;

    const nextRunAt =
      initialStatus === 'ACTIVE'
        ? dto.sendNow
          ? computeNextRunAt({
              frequency: dto.frequency,
              fromDate: new Date(),
              timezone: dto.timezone,
              timeOfDay: dto.timeOfDay,
              weekdays: dto.weekdays,
              dayOfMonth: dto.dayOfMonth,
              intervalDays: dto.intervalDays,
              endDate,
            })
          : runAtDate
        : null;

    const schedule = await this.prisma.deliverySchedule.create({
      data: {
        title: dto.title,
        contentType: dto.contentType,
        subject: dto.subject,
        body: dto.body,
        templateId: dto.templateId || null,
        templateVariables: (dto.templateVariables ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        projectId: dto.projectId || null,
        createdById: userId,
        frequency: dto.frequency,
        status: initialStatus,
        timezone: dto.timezone,
        runAt: runAtDate,
        nextRunAt,
        timeOfDay: dto.timeOfDay ?? null,
        weekdays: dto.weekdays ?? [],
        dayOfMonth: dto.dayOfMonth ?? null,
        intervalDays: dto.intervalDays ?? null,
        rrule: dto.rrule ?? null,
        endDate,
        maxOccurrences: dto.maxOccurrences ?? null,
        requireApproval: dto.requireApproval ?? false,
        destinations: {
          create: dto.destinationIds.map((destinationId) => ({ destinationId })),
        },
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        template: { select: { id: true, name: true, contentType: true } },
        createdBy: { select: { id: true, name: true, email: true } },
        destinations: {
          include: {
            destination: {
              select: { id: true, name: true, channelType: true, isActive: true },
            },
          },
        },
        _count: { select: { executions: true } },
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: 'DELIVERY_SCHEDULED',
        entityType: 'DeliverySchedule',
        entityId: schedule.id,
        entityTitle: schedule.title,
        summary: `Scheduled ${schedule.contentType} (${schedule.frequency}) to ${destinations.length} destination(s).`,
        actorId: userId,
      },
    });

    if (dto.sendNow) {
      await this.executeScheduleById(schedule.id, userId, 'MANUAL');
    }

    return schedule;
  }

  async updateSchedule(id: string, dto: UpdateScheduleDto) {
    const existing = await this.prisma.deliverySchedule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Schedule not found');

    const runAtDate = dto.runAt ? new Date(dto.runAt) : existing.runAt;
    const endDate =
      dto.endDate !== undefined
        ? dto.endDate
          ? new Date(dto.endDate)
          : null
        : existing.endDate;
    const nextStatus = dto.status ?? existing.status;
    const nextFrequency = dto.frequency ?? existing.frequency;
    const nextTimezone = dto.timezone ?? existing.timezone;

    const nextRunAt =
      nextStatus === 'ACTIVE'
        ? dto.runAt
          ? runAtDate
          : existing.nextRunAt ??
            computeNextRunAt({
              frequency: nextFrequency,
              fromDate: new Date(),
              timezone: nextTimezone,
              timeOfDay: dto.timeOfDay ?? existing.timeOfDay,
              weekdays: dto.weekdays ?? existing.weekdays,
              dayOfMonth: dto.dayOfMonth ?? existing.dayOfMonth,
              intervalDays: dto.intervalDays ?? existing.intervalDays,
              endDate,
            }) ??
            runAtDate
        : null;

    if (dto.destinationIds) {
      await this.prisma.deliveryScheduleDestination.deleteMany({
        where: { scheduleId: id },
      });
      await this.prisma.deliveryScheduleDestination.createMany({
        data: dto.destinationIds.map((destinationId) => ({ scheduleId: id, destinationId })),
      });
    }

    return this.prisma.deliverySchedule.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.contentType !== undefined ? { contentType: dto.contentType } : {}),
        ...(dto.subject !== undefined ? { subject: dto.subject } : {}),
        ...(dto.body !== undefined ? { body: dto.body } : {}),
        ...(dto.templateId !== undefined ? { templateId: dto.templateId || null } : {}),
        ...(dto.templateVariables !== undefined
          ? {
              templateVariables: (dto.templateVariables ??
                Prisma.JsonNull) as Prisma.InputJsonValue,
            }
          : {}),
        ...(dto.projectId !== undefined ? { projectId: dto.projectId || null } : {}),
        frequency: nextFrequency,
        status: nextStatus,
        timezone: nextTimezone,
        runAt: runAtDate,
        nextRunAt,
        ...(dto.timeOfDay !== undefined ? { timeOfDay: dto.timeOfDay } : {}),
        ...(dto.weekdays !== undefined ? { weekdays: dto.weekdays } : {}),
        ...(dto.dayOfMonth !== undefined ? { dayOfMonth: dto.dayOfMonth } : {}),
        ...(dto.intervalDays !== undefined ? { intervalDays: dto.intervalDays } : {}),
        ...(dto.rrule !== undefined ? { rrule: dto.rrule } : {}),
        endDate,
        ...(dto.maxOccurrences !== undefined ? { maxOccurrences: dto.maxOccurrences } : {}),
        ...(dto.requireApproval !== undefined ? { requireApproval: dto.requireApproval } : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        template: { select: { id: true, name: true, contentType: true } },
        createdBy: { select: { id: true, name: true, email: true } },
        destinations: {
          include: {
            destination: {
              select: { id: true, name: true, channelType: true, isActive: true },
            },
          },
        },
        _count: { select: { executions: true } },
      },
    });
  }

  async pauseSchedule(id: string) {
    const existing = await this.prisma.deliverySchedule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Schedule not found');
    return this.prisma.deliverySchedule.update({
      where: { id },
      data: { status: 'PAUSED' },
    });
  }

  async resumeSchedule(id: string) {
    const existing = await this.prisma.deliverySchedule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Schedule not found');
    const now = new Date();
    const nextRunAt =
      existing.nextRunAt && existing.nextRunAt.getTime() > now.getTime()
        ? existing.nextRunAt
        : existing.frequency === 'ONCE'
          ? existing.runAt.getTime() > now.getTime()
            ? existing.runAt
            : now
          : computeNextRunAt({
              frequency: existing.frequency,
              fromDate: now,
              timezone: existing.timezone,
              timeOfDay: existing.timeOfDay,
              weekdays: existing.weekdays,
              dayOfMonth: existing.dayOfMonth,
              intervalDays: existing.intervalDays,
              endDate: existing.endDate,
            });
    return this.prisma.deliverySchedule.update({
      where: { id },
      data: { status: 'ACTIVE', nextRunAt },
    });
  }

  async skipNextOccurrence(id: string) {
    const existing = await this.prisma.deliverySchedule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Schedule not found');
    if (existing.frequency === 'ONCE') {
      throw new BadRequestException('Cannot skip next occurrence on a one-time schedule');
    }
    const base = existing.nextRunAt ?? new Date();
    const nextRunAt = computeNextRunAt({
      frequency: existing.frequency,
      fromDate: base,
      timezone: existing.timezone,
      timeOfDay: existing.timeOfDay,
      weekdays: existing.weekdays,
      dayOfMonth: existing.dayOfMonth,
      intervalDays: existing.intervalDays,
      endDate: existing.endDate,
    });
    return this.prisma.deliverySchedule.update({
      where: { id },
      data: { nextRunAt, skipNextRun: false },
    });
  }

  async duplicateSchedule(id: string, userId: string) {
    const existing = await this.prisma.deliverySchedule.findUnique({
      where: { id },
      include: { destinations: true },
    });
    if (!existing) throw new NotFoundException('Schedule not found');

    return this.prisma.deliverySchedule.create({
      data: {
        title: `${existing.title} (Copy)`,
        contentType: existing.contentType,
        subject: existing.subject,
        body: existing.body,
        templateId: existing.templateId,
        templateVariables: (existing.templateVariables ??
          Prisma.JsonNull) as Prisma.InputJsonValue,
        projectId: existing.projectId,
        createdById: userId,
        frequency: existing.frequency,
        status: 'DRAFT',
        timezone: existing.timezone,
        runAt: existing.runAt,
        nextRunAt: null,
        timeOfDay: existing.timeOfDay,
        weekdays: existing.weekdays,
        dayOfMonth: existing.dayOfMonth,
        intervalDays: existing.intervalDays,
        rrule: existing.rrule,
        endDate: existing.endDate,
        maxOccurrences: existing.maxOccurrences,
        requireApproval: existing.requireApproval,
        destinations: {
          create: existing.destinations.map((d) => ({ destinationId: d.destinationId })),
        },
      },
    });
  }

  async deleteSchedule(id: string) {
    const existing = await this.prisma.deliverySchedule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Schedule not found');
    await this.prisma.deliverySchedule.delete({ where: { id } });
    return { deleted: true, id };
  }

  // ============================================================================
  // Event-Triggered Automation Rules
  // ============================================================================

  async createAutomationRule(dto: CreateAutomationRuleDto, userId: string) {
    const destinations = await this.prisma.deliveryDestination.findMany({
      where: { id: { in: dto.destinationIds } },
    });
    if (destinations.length !== dto.destinationIds.length) {
      throw new BadRequestException('One or more selected destinations do not exist');
    }

    return this.prisma.automationRule.create({
      data: {
        name: dto.name,
        description: dto.description ?? null,
        eventType: dto.eventType,
        isActive: dto.isActive ?? true,
        conditions: (dto.conditions ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        contentType: dto.contentType,
        subjectTemplate: dto.subjectTemplate,
        bodyTemplate: dto.bodyTemplate,
        templateId: dto.templateId || null,
        projectId: dto.projectId || null,
        requireApproval: dto.requireApproval ?? false,
        createdById: userId,
        destinations: {
          create: dto.destinationIds.map((destinationId) => ({ destinationId })),
        },
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        template: { select: { id: true, name: true, contentType: true } },
        destinations: {
          include: {
            destination: {
              select: { id: true, name: true, channelType: true, isActive: true },
            },
          },
        },
      },
    });
  }

  async updateAutomationRule(id: string, dto: UpdateAutomationRuleDto) {
    const existing = await this.prisma.automationRule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Automation rule not found');

    if (dto.destinationIds) {
      await this.prisma.automationRuleDestination.deleteMany({ where: { ruleId: id } });
      await this.prisma.automationRuleDestination.createMany({
        data: dto.destinationIds.map((destinationId) => ({ ruleId: id, destinationId })),
      });
    }

    return this.prisma.automationRule.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.eventType !== undefined ? { eventType: dto.eventType } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.conditions !== undefined
          ? { conditions: (dto.conditions ?? Prisma.JsonNull) as Prisma.InputJsonValue }
          : {}),
        ...(dto.contentType !== undefined ? { contentType: dto.contentType } : {}),
        ...(dto.subjectTemplate !== undefined ? { subjectTemplate: dto.subjectTemplate } : {}),
        ...(dto.bodyTemplate !== undefined ? { bodyTemplate: dto.bodyTemplate } : {}),
        ...(dto.templateId !== undefined ? { templateId: dto.templateId || null } : {}),
        ...(dto.projectId !== undefined ? { projectId: dto.projectId || null } : {}),
        ...(dto.requireApproval !== undefined ? { requireApproval: dto.requireApproval } : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        template: { select: { id: true, name: true, contentType: true } },
        destinations: {
          include: {
            destination: {
              select: { id: true, name: true, channelType: true, isActive: true },
            },
          },
        },
      },
    });
  }

  async deleteAutomationRule(id: string) {
    const existing = await this.prisma.automationRule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Automation rule not found');
    await this.prisma.automationRule.delete({ where: { id } });
    return { deleted: true, id };
  }

  async triggerAutomationEvent(dto: TriggerAutomationEventDto, userId?: string) {
    const rules = await this.prisma.automationRule.findMany({
      where: {
        eventType: dto.eventType,
        isActive: true,
        ...(dto.projectId
          ? { OR: [{ projectId: dto.projectId }, { projectId: null }] }
          : {}),
      },
      include: {
        destinations: { include: { destination: true } },
      },
    });

    const triggeredExecutions = [];
    for (const rule of rules) {
      const cond = (rule.conditions as Record<string, unknown> | null) ?? {};
      if (
        typeof cond.repositoryId === 'string' &&
        cond.repositoryId.trim() &&
        dto.context.repositoryId !== cond.repositoryId.trim()
      ) {
        continue;
      }
      if (
        typeof cond.azureConnectionId === 'string' &&
        cond.azureConnectionId.trim() &&
        dto.context.azureConnectionId !== cond.azureConnectionId.trim()
      ) {
        continue;
      }
      if (
        typeof cond.branch === 'string' &&
        cond.branch.trim() &&
        dto.context.branch?.toLowerCase() !== cond.branch.trim().toLowerCase()
      ) {
        continue;
      }
      if (
        typeof cond.environment === 'string' &&
        cond.environment.trim() &&
        dto.context.environment?.toLowerCase() !== cond.environment.trim().toLowerCase()
      ) {
        continue;
      }
      if (
        typeof cond.severity === 'string' &&
        cond.severity.trim() &&
        dto.context.severity?.toLowerCase() !== cond.severity.trim().toLowerCase()
      ) {
        continue;
      }
      if (
        cond.onlyOnFailure === true &&
        dto.context.status &&
        ['passed', 'succeeded', 'success'].includes(dto.context.status.toLowerCase())
      ) {
        continue;
      }

      const activeDestinations = rule.destinations
        .map((d) => d.destination)
        .filter((d) => d.isActive);
      if (activeDestinations.length === 0) continue;

      const renderedSubject = renderTemplateString(rule.subjectTemplate, dto.context);
      const renderedBody = renderTemplateString(rule.bodyTemplate, dto.context);

      await this.prisma.automationRule.update({
        where: { id: rule.id },
        data: {
          lastTriggeredAt: new Date(),
          triggerCount: { increment: 1 },
        },
      });

      const execution = await this.prisma.deliveryExecution.create({
        data: {
          automationRuleId: rule.id,
          projectId: dto.projectId || rule.projectId,
          triggeredById: userId ?? rule.createdById,
          title: `[Event: ${dto.eventType}] ${rule.name}`,
          contentType: rule.contentType,
          subject: renderedSubject,
          renderedBody,
          status: rule.requireApproval ? 'AWAITING_APPROVAL' : 'QUEUED',
          triggerMode: 'EVENT',
          scheduledFor: new Date(),
          totalDestinations: activeDestinations.length,
          attempts: {
            create: activeDestinations.map((dest) => ({
              destinationId: dest.id,
              destinationName: dest.name,
              channelType: dest.channelType,
              status: rule.requireApproval ? 'AWAITING_APPROVAL' : 'QUEUED',
            })),
          },
        },
        include: { attempts: true },
      });

      if (rule.requireApproval) {
        triggeredExecutions.push(execution);
      } else {
        triggeredExecutions.push(await this.processExecution(execution.id));
      }
    }

    return {
      eventType: dto.eventType,
      matchedRules: triggeredExecutions.length,
      executions: triggeredExecutions,
    };
  }

  // ============================================================================
  // Delivery Execution & Background Worker
  // ============================================================================

  async triggerAdHocDelivery(dto: TriggerDeliveryDto, userId: string) {
    const destinations = await this.prisma.deliveryDestination.findMany({
      where: { id: { in: dto.destinationIds }, isActive: true },
    });
    if (destinations.length === 0) {
      throw new BadRequestException('Select at least one active destination');
    }

    const vars = dto.templateVariables ?? null;
    const renderedSubject = renderTemplateString(dto.subject, vars);
    const renderedBody = renderTemplateString(dto.body, vars);

    const execution = await this.prisma.deliveryExecution.create({
      data: {
        title: dto.title,
        contentType: dto.contentType,
        subject: renderedSubject,
        renderedBody,
        status: dto.requireApproval ? 'AWAITING_APPROVAL' : 'QUEUED',
        triggerMode: 'MANUAL',
        scheduledFor: new Date(),
        projectId: dto.projectId || null,
        triggeredById: userId,
        totalDestinations: destinations.length,
        attempts: {
          create: destinations.map((dest) => ({
            destinationId: dest.id,
            destinationName: dest.name,
            channelType: dest.channelType,
            status: dto.requireApproval ? 'AWAITING_APPROVAL' : 'QUEUED',
          })),
        },
      },
      include: { attempts: true },
    });

    if (!dto.requireApproval) {
      return this.processExecution(execution.id);
    }

    return execution;
  }

  async runScheduleNow(scheduleId: string, userId: string) {
    return this.executeScheduleById(scheduleId, userId, 'MANUAL');
  }

  async approveExecution(executionId: string, userId: string) {
    const execution = await this.prisma.deliveryExecution.findUnique({
      where: { id: executionId },
    });
    if (!execution) throw new NotFoundException('Delivery execution not found');
    if (execution.status !== 'AWAITING_APPROVAL') {
      throw new BadRequestException('Execution is not awaiting approval');
    }

    await this.prisma.deliveryExecution.update({
      where: { id: executionId },
      data: {
        status: 'QUEUED',
        approvedById: userId,
        approvedAt: new Date(),
      },
    });
    await this.prisma.deliveryAttempt.updateMany({
      where: { executionId, status: 'AWAITING_APPROVAL' },
      data: { status: 'QUEUED' },
    });

    return this.processExecution(executionId);
  }

  async retryExecution(executionId: string) {
    const execution = await this.prisma.deliveryExecution.findUnique({
      where: { id: executionId },
      include: { attempts: true },
    });
    if (!execution) throw new NotFoundException('Delivery execution not found');

    const retryable = execution.attempts.filter(
      (a) => a.status === 'FAILED' || a.status === 'RETRY_SCHEDULED',
    );
    if (retryable.length === 0) {
      throw new BadRequestException('No failed attempts to retry');
    }

    await this.prisma.deliveryAttempt.updateMany({
      where: { id: { in: retryable.map((a) => a.id) } },
      data: {
        status: 'QUEUED',
        nextRetryAt: null,
      },
    });

    return this.processExecution(executionId);
  }

  async cancelExecution(executionId: string) {
    const execution = await this.prisma.deliveryExecution.findUnique({
      where: { id: executionId },
    });
    if (!execution) throw new NotFoundException('Delivery execution not found');
    if (execution.status === 'SENT') {
      throw new BadRequestException('Cannot cancel an already sent delivery');
    }

    await this.prisma.deliveryAttempt.updateMany({
      where: {
        executionId,
        status: { in: ['QUEUED', 'AWAITING_APPROVAL', 'RETRY_SCHEDULED'] },
      },
      data: { status: 'CANCELLED' },
    });

    return this.prisma.deliveryExecution.update({
      where: { id: executionId },
      data: { status: 'CANCELLED', completedAt: new Date() },
      include: { attempts: true },
    });
  }

  async tick() {
    if (this.isTicking) return;
    this.isTicking = true;
    try {
      const now = new Date();
      const dueSchedules = await this.prisma.deliverySchedule.findMany({
        where: {
          status: 'ACTIVE',
          nextRunAt: { lte: now },
        },
        take: 10,
      });

      for (const schedule of dueSchedules) {
        try {
          await this.executeScheduleById(schedule.id, schedule.createdById ?? undefined, 'SCHEDULED');
        } catch (err) {
          this.logger.error(
            `Failed executing scheduled delivery ${schedule.id}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      const retryAttempts = await this.prisma.deliveryAttempt.findMany({
        where: {
          status: 'RETRY_SCHEDULED',
          nextRetryAt: { lte: now },
        },
        select: { executionId: true },
        distinct: ['executionId'],
        take: 10,
      });

      for (const item of retryAttempts) {
        try {
          await this.retryExecution(item.executionId);
        } catch (err) {
          this.logger.error(
            `Failed retrying execution ${item.executionId}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    } finally {
      this.isTicking = false;
    }
  }

  private async executeScheduleById(
    scheduleId: string,
    userId: string | undefined,
    triggerMode: 'SCHEDULED' | 'MANUAL',
  ) {
    const schedule = await this.prisma.deliverySchedule.findUnique({
      where: { id: scheduleId },
      include: {
        destinations: {
          include: { destination: true },
        },
      },
    });
    if (!schedule) throw new NotFoundException('Schedule not found');

    const now = new Date();

    if (triggerMode === 'SCHEDULED' && schedule.skipNextRun) {
      const nextRunAt = computeNextRunAt({
        frequency: schedule.frequency,
        fromDate: schedule.nextRunAt ?? now,
        timezone: schedule.timezone,
        timeOfDay: schedule.timeOfDay,
        weekdays: schedule.weekdays,
        dayOfMonth: schedule.dayOfMonth,
        intervalDays: schedule.intervalDays,
        endDate: schedule.endDate,
      });
      await this.prisma.deliverySchedule.update({
        where: { id: schedule.id },
        data: {
          skipNextRun: false,
          nextRunAt,
          status: nextRunAt ? schedule.status : 'COMPLETED',
        },
      });
      return null;
    }

    const activeDestinations = schedule.destinations
      .map((d) => d.destination)
      .filter((d) => d.isActive);

    const vars = (schedule.templateVariables as Record<string, string> | null) ?? null;
    const renderedSubject = renderTemplateString(schedule.subject, vars);
    const renderedBody = renderTemplateString(schedule.body, vars);

    const nextOccurrenceCount = schedule.occurrenceCount + 1;
    const reachedMax =
      schedule.maxOccurrences !== null && nextOccurrenceCount >= schedule.maxOccurrences;

    const computedNext =
      schedule.frequency === 'ONCE' || reachedMax
        ? null
        : computeNextRunAt({
            frequency: schedule.frequency,
            fromDate: triggerMode === 'SCHEDULED' ? schedule.nextRunAt ?? now : now,
            timezone: schedule.timezone,
            timeOfDay: schedule.timeOfDay,
            weekdays: schedule.weekdays,
            dayOfMonth: schedule.dayOfMonth,
            intervalDays: schedule.intervalDays,
            endDate: schedule.endDate,
          });

    const nextScheduleStatus: ScheduleStatus =
      triggerMode === 'SCHEDULED'
        ? computedNext === null
          ? 'COMPLETED'
          : schedule.status
        : schedule.status;

    await this.prisma.deliverySchedule.update({
      where: { id: schedule.id },
      data: {
        lastRunAt: now,
        occurrenceCount: nextOccurrenceCount,
        ...(triggerMode === 'SCHEDULED'
          ? { nextRunAt: computedNext, status: nextScheduleStatus }
          : {}),
      },
    });

    const requiresApproval = schedule.requireApproval && triggerMode === 'SCHEDULED';

    const execution = await this.prisma.deliveryExecution.create({
      data: {
        scheduleId: schedule.id,
        projectId: schedule.projectId,
        triggeredById: userId ?? schedule.createdById,
        title: schedule.title,
        contentType: schedule.contentType,
        subject: renderedSubject,
        renderedBody,
        status: requiresApproval ? 'AWAITING_APPROVAL' : 'QUEUED',
        triggerMode,
        scheduledFor: schedule.nextRunAt ?? now,
        totalDestinations: activeDestinations.length,
        attempts: {
          create: activeDestinations.map((dest) => ({
            destinationId: dest.id,
            destinationName: dest.name,
            channelType: dest.channelType,
            status: requiresApproval ? 'AWAITING_APPROVAL' : 'QUEUED',
          })),
        },
      },
      include: { attempts: true },
    });

    if (!requiresApproval) {
      return this.processExecution(execution.id);
    }
    return execution;
  }

  private async processExecution(executionId: string) {
    const execution = await this.prisma.deliveryExecution.findUnique({
      where: { id: executionId },
      include: {
        project: { select: { name: true, code: true } },
        attempts: {
          include: { destination: true },
        },
      },
    });
    if (!execution) throw new NotFoundException('Delivery execution not found');

    await this.prisma.deliveryExecution.update({
      where: { id: executionId },
      data: { status: 'PROCESSING', startedAt: execution.startedAt ?? new Date() },
    });

    for (const attempt of execution.attempts) {
      if (attempt.status !== 'QUEUED' && attempt.status !== 'RETRY_SCHEDULED') {
        continue;
      }
      const nextAttemptNumber =
        attempt.status === 'RETRY_SCHEDULED' ? attempt.attemptNumber + 1 : attempt.attemptNumber;

      const result = await this.deliverToChannel({
        channelType: attempt.channelType,
        destination: attempt.destination,
        title: execution.title,
        subject: execution.subject,
        body: execution.renderedBody,
        contentType: execution.contentType,
        projectName: execution.project?.name ?? 'General',
      });

      if (result.ok) {
        await this.prisma.deliveryAttempt.update({
          where: { id: attempt.id },
          data: {
            status: 'SENT',
            attemptNumber: nextAttemptNumber,
            providerResponse: result.message,
            errorMessage: null,
            nextRetryAt: null,
            deliveredAt: new Date(),
          },
        });
      } else {
        const shouldRetry = nextAttemptNumber < 3;
        const backoffMinutes = nextAttemptNumber === 1 ? 2 : 10;
        await this.prisma.deliveryAttempt.update({
          where: { id: attempt.id },
          data: {
            status: shouldRetry ? 'RETRY_SCHEDULED' : 'FAILED',
            attemptNumber: nextAttemptNumber,
            errorMessage: result.error,
            providerResponse: null,
            nextRetryAt: shouldRetry
              ? new Date(Date.now() + backoffMinutes * 60_000)
              : null,
          },
        });
      }
    }

    const updatedAttempts = await this.prisma.deliveryAttempt.findMany({
      where: { executionId },
    });

    const sentCount = updatedAttempts.filter((a) => a.status === 'SENT').length;
    const failedCount = updatedAttempts.filter(
      (a) => a.status === 'FAILED' || a.status === 'RETRY_SCHEDULED',
    ).length;

    let finalStatus: DeliveryStatus = 'SENT';
    if (updatedAttempts.length === 0) {
      finalStatus = 'SENT';
    } else if (sentCount === updatedAttempts.length) {
      finalStatus = 'SENT';
    } else if (sentCount > 0 && failedCount > 0) {
      finalStatus = 'PARTIALLY_FAILED';
    } else if (updatedAttempts.some((a) => a.status === 'RETRY_SCHEDULED')) {
      finalStatus = 'RETRY_SCHEDULED';
    } else if (failedCount > 0) {
      finalStatus = 'FAILED';
    }

    const errors = updatedAttempts
      .map((a) => (a.errorMessage ? `${a.destinationName}: ${a.errorMessage}` : null))
      .filter(Boolean)
      .join(' | ');

    const completed = await this.prisma.deliveryExecution.update({
      where: { id: executionId },
      data: {
        status: finalStatus,
        sentCount,
        failedCount,
        errorSummary: errors || null,
        completedAt: new Date(),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        schedule: { select: { id: true, title: true, frequency: true } },
        attempts: true,
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: finalStatus === 'FAILED' ? 'DELIVERY_FAILED' : 'DELIVERY_SENT',
        entityType: 'DeliveryExecution',
        entityId: completed.id,
        entityTitle: completed.title,
        summary: `Delivery ${finalStatus}: ${sentCount}/${updatedAttempts.length} destination(s) succeeded.`,
        actorId: execution.triggeredById ?? undefined,
      },
    });

    return completed;
  }

  private async deliverToChannel(params: {
    channelType: DeliveryChannelType;
    destination: {
      name: string;
      emailRecipients: string[];
      ccRecipients: string[];
      bccRecipients: string[];
      teamsWebhookUrl: string | null;
      teamsTeamId: string | null;
      teamsChannelId: string | null;
    } | null;
    title: string;
    subject: string;
    body: string;
    contentType: string;
    projectName: string;
  }): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
    if (params.channelType === 'DASHBOARD') {
      return {
        ok: true,
        message: 'Recorded in Internal Dashboard Communication Log',
      };
    }

    if (params.channelType === 'EMAIL') {
      const to = params.destination?.emailRecipients ?? [];
      if (to.length === 0) {
        return { ok: false, error: 'No email recipients configured on destination' };
      }

      const providerStatus = await this.getProviderStatus();
      const cc = params.destination?.ccRecipients?.length
        ? params.destination.ccRecipients
        : undefined;
      const bcc = params.destination?.bccRecipients?.length
        ? params.destination.bccRecipients
        : undefined;
      const escapedBody = params.body
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      const htmlBody = `<div style="font-family:Inter,Arial,sans-serif;line-height:1.55;color:#111827"><p style="font-size:12px;color:#6b7280;margin-bottom:8px;">Project: <strong>${params.projectName}</strong> &middot; ${params.contentType}</p><pre style="white-space:pre-wrap;font-family:inherit;margin:0">${escapedBody}</pre></div>`;

      if (providerStatus.activeEmailProvider === 'RESEND') {
        const resendApiKey = this.config.get<string>('integrations.resendApiKey') ?? '';
        const resendFrom =
          providerStatus.resendFrom ||
          providerStatus.smtpFrom ||
          'EngOps Hub <onboarding@resend.dev>';

        try {
          const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${resendApiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: resendFrom,
              to,
              ...(cc ? { cc } : {}),
              ...(bcc ? { bcc } : {}),
              subject: params.subject,
              text: params.body,
              html: htmlBody,
            }),
          });

          const rawText = await res.text();
          if (!res.ok) {
            let errDetail = rawText.slice(0, 180);
            try {
              const errJson = JSON.parse(rawText) as { message?: string; error?: string };
              errDetail = errJson.message || errJson.error || errDetail;
            } catch {
              // ignore non-JSON body
            }
            return {
              ok: false,
              error: `Resend HTTP ${res.status}${errDetail ? `: ${errDetail}` : ''}`,
            };
          }

          let resendId = 'sent';
          try {
            const parsed = JSON.parse(rawText) as { id?: string };
            if (parsed.id) resendId = parsed.id;
          } catch {
            // ignore
          }
          return {
            ok: true,
            message: `Resend sent (${resendId}) to ${to.length} recipient(s)`,
          };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Resend delivery failed',
          };
        }
      }

      if (providerStatus.activeEmailProvider === 'SMTP') {
        const smtpHost = this.config.get<string>('integrations.smtpHost') ?? '';
        const smtpPort = this.config.get<number>('integrations.smtpPort') ?? 587;
        const smtpUser = this.config.get<string>('integrations.smtpUser') ?? '';
        const smtpPass = this.config.get<string>('integrations.smtpPass') ?? '';
        const smtpFrom = providerStatus.smtpFrom || 'engops@internal.local';

        try {
          const transporter = nodemailer.createTransport({
            host: smtpHost,
            port: smtpPort,
            secure: smtpPort === 465,
            auth: { user: smtpUser, pass: smtpPass },
          });
          const info = await transporter.sendMail({
            from: smtpFrom,
            to: to.join(', '),
            cc: cc?.join(', '),
            bcc: bcc?.join(', '),
            subject: params.subject,
            text: params.body,
            html: htmlBody,
          });
          return {
            ok: true,
            message: `SMTP sent (${info.messageId}) to ${to.length} recipient(s)`,
          };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'SMTP delivery failed',
          };
        }
      }

      if (!providerStatus.smtpConfigured && !providerStatus.resendConfigured) {
        return {
          ok: false,
          error:
            'No email provider credentials configured (set RESEND_API_KEY or SMTP credentials on the server).',
        };
      }

      return {
        ok: false,
        error:
          'Email delivery is disabled. Enable SMTP or Resend in Workspace Settings.',
      };
    }

    if (params.channelType === 'MICROSOFT_TEAMS') {
      const webhookUrl =
        params.destination?.teamsWebhookUrl ||
        this.config.get<string>('integrations.teamsWebhookUrl') ||
        '';

      if (!webhookUrl) {
        return {
          ok: true,
          message:
            'Simulated Teams delivery (add a Teams Workflows Webhook URL for live dispatch)',
        };
      }

      try {
        const bodyElements = this.formatMarkdownForAdaptiveCard(params.body);
        const typeLabel = params.contentType
          .replace(/_/g, ' ')
          .toLowerCase()
          .replace(/\b\w/g, (c) => c.toUpperCase());

        const payload = {
          type: 'message',
          attachments: [
            {
              contentType: 'application/vnd.microsoft.card.adaptive',
              contentUrl: null,
              content: {
                $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
                type: 'AdaptiveCard',
                version: '1.4',
                msteams: { width: 'Full' },
                body: [
                  {
                    type: 'Container',
                    style: 'emphasis',
                    bleed: true,
                    items: [
                      {
                        type: 'TextBlock',
                        text: `${params.projectName.toUpperCase()} · ${typeLabel.toUpperCase()}`,
                        size: 'Small',
                        weight: 'Bolder',
                        color: 'Accent',
                        wrap: true,
                      },
                      {
                        type: 'TextBlock',
                        text: params.subject,
                        size: 'Large',
                        weight: 'Bolder',
                        spacing: 'Small',
                        wrap: true,
                      },
                      {
                        type: 'FactSet',
                        spacing: 'Small',
                        facts: [
                          { title: 'Project', value: params.projectName },
                          { title: 'Category', value: typeLabel },
                          {
                            title: 'Sent',
                            value: new Intl.DateTimeFormat('en-US', {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            }).format(new Date()),
                          },
                        ],
                      },
                    ],
                  },
                  ...bodyElements,
                ],
              },
            },
          ],
        };

        const res = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          return {
            ok: false,
            error: `Teams webhook HTTP ${res.status}${text ? `: ${text.slice(0, 140)}` : ''}`,
          };
        }
        return {
          ok: true,
          message: `Delivered to Microsoft Teams channel (${params.destination?.name ?? 'Workflows Webhook'})`,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Teams webhook request failed',
        };
      }
    }

    return { ok: false, error: `Unsupported channel type: ${String(params.channelType)}` };
  }

  private formatMarkdownForAdaptiveCard(rawBody: string): Array<Record<string, unknown>> {
    const lines = rawBody.replace(/\r\n/g, '\n').split('\n');
    const elements: Array<Record<string, unknown>> = [];
    let buffer: string[] = [];
    let pendingSeparator = false;

    const flushBuffer = () => {
      const text = buffer.join('\n').trim();
      buffer = [];
      if (!text) return;
      elements.push({
        type: 'TextBlock',
        text: text.slice(0, 3500),
        wrap: true,
        spacing: 'Small',
        ...(pendingSeparator ? { separator: true } : {}),
      });
      pendingSeparator = false;
    };

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        if (buffer.length > 0) flushBuffer();
        continue;
      }
      if (/^---+$/.test(trimmed)) {
        flushBuffer();
        pendingSeparator = true;
        continue;
      }
      const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
      if (headingMatch) {
        flushBuffer();
        const level = headingMatch[1].length;
        const headingText = headingMatch[2].replace(/\*\*/g, '').trim();
        elements.push({
          type: 'TextBlock',
          text: headingText,
          weight: 'Bolder',
          size: level === 1 ? 'Medium' : 'Default',
          spacing: elements.length > 0 ? 'Medium' : 'Small',
          separator: elements.length > 0 || pendingSeparator,
          wrap: true,
        });
        pendingSeparator = false;
        continue;
      }
      buffer.push(line);
    }

    flushBuffer();

    if (elements.length === 0) {
      return [
        {
          type: 'TextBlock',
          text: rawBody.slice(0, 3500) || 'No content provided.',
          wrap: true,
        },
      ];
    }

    return elements.slice(0, 24);
  }
}
