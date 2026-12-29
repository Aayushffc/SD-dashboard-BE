import { z } from 'zod';

export const deliveryContentTypeEnum = z.enum([
  'MOM',
  'DAILY_UPDATE',
  'WEEKLY_REPORT',
  'RELEASE_NOTES',
  'QA_REPORT',
  'SECURITY_REPORT',
  'ANNOUNCEMENT',
  'REMINDER',
  'DEPLOYMENT_NOTIFICATION',
  'INCIDENT_NOTIFICATION',
  'CUSTOM',
]);

export const deliveryChannelTypeEnum = z.enum([
  'EMAIL',
  'MICROSOFT_TEAMS',
  'DASHBOARD',
]);

export const scheduleFrequencyEnum = z.enum([
  'ONCE',
  'DAILY',
  'WEEKDAYS',
  'WEEKLY',
  'MONTHLY',
  'CUSTOM',
]);

export const scheduleStatusEnum = z.enum([
  'DRAFT',
  'ACTIVE',
  'PAUSED',
  'COMPLETED',
  'CANCELLED',
]);

export const createTemplateSchema = z.object({
  name: z.string().trim().min(2, 'Template name is required').max(120),
  description: z.string().trim().max(500).optional().nullable(),
  contentType: deliveryContentTypeEnum.default('CUSTOM'),
  subjectTemplate: z.string().trim().min(2, 'Subject template is required').max(300),
  bodyTemplate: z.string().trim().min(2, 'Body template is required'),
  variables: z.array(z.string().trim().min(1)).default([]),
  projectId: z.string().trim().optional().nullable(),
});

export const updateTemplateSchema = createTemplateSchema.partial();

export const createDestinationSchema = z.object({
  name: z.string().trim().min(2, 'Destination name is required').max(120),
  description: z.string().trim().max(400).optional().nullable(),
  channelType: deliveryChannelTypeEnum,
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
  emailRecipients: z.array(z.string().trim().email('Invalid email address')).default([]),
  ccRecipients: z.array(z.string().trim().email('Invalid CC email address')).default([]),
  bccRecipients: z.array(z.string().trim().email('Invalid BCC email address')).default([]),
  teamsWebhookUrl: z.string().trim().url('Invalid Teams webhook URL').optional().nullable().or(z.literal('')),
  teamsTeamId: z.string().trim().optional().nullable(),
  teamsTeamName: z.string().trim().optional().nullable(),
  teamsChannelId: z.string().trim().optional().nullable(),
  teamsChannelName: z.string().trim().optional().nullable(),
  projectId: z.string().trim().optional().nullable(),
});

export const updateDestinationSchema = createDestinationSchema.partial();

export const createScheduleSchema = z.object({
  title: z.string().trim().min(2, 'Schedule title is required').max(160),
  contentType: deliveryContentTypeEnum.default('CUSTOM'),
  subject: z.string().trim().min(2, 'Subject is required').max(300),
  body: z.string().trim().min(2, 'Message body is required'),
  templateId: z.string().trim().optional().nullable(),
  templateVariables: z.record(z.string(), z.string()).optional().nullable(),
  projectId: z.string().trim().optional().nullable(),
  destinationIds: z.array(z.string().trim().min(1)).min(1, 'Select at least one destination'),
  frequency: scheduleFrequencyEnum.default('ONCE'),
  status: scheduleStatusEnum.default('ACTIVE'),
  timezone: z.string().trim().min(2).default('Asia/Kolkata'),
  runAt: z.string().datetime({ message: 'runAt must be an ISO-8601 datetime string' }),
  timeOfDay: z.string().trim().regex(/^\d{2}:\d{2}$/, 'timeOfDay must be HH:MM').optional().nullable(),
  weekdays: z.array(z.number().int().min(0).max(6)).default([]),
  dayOfMonth: z.number().int().min(1).max(31).optional().nullable(),
  intervalDays: z.number().int().min(1).max(365).optional().nullable(),
  rrule: z.string().trim().max(300).optional().nullable(),
  endDate: z.string().datetime().optional().nullable(),
  maxOccurrences: z.number().int().min(1).max(1000).optional().nullable(),
  requireApproval: z.boolean().default(false),
  sendNow: z.boolean().default(false),
});

export const updateScheduleSchema = createScheduleSchema.partial();

export const triggerDeliverySchema = z.object({
  title: z.string().trim().min(2).max(160),
  contentType: deliveryContentTypeEnum.default('CUSTOM'),
  subject: z.string().trim().min(2).max(300),
  body: z.string().trim().min(2),
  templateId: z.string().trim().optional().nullable(),
  templateVariables: z.record(z.string(), z.string()).optional().nullable(),
  projectId: z.string().trim().optional().nullable(),
  destinationIds: z.array(z.string().trim().min(1)).min(1, 'Select at least one destination'),
  requireApproval: z.boolean().default(false),
});

export const automationEventTypeEnum = z.enum([
  'PR_MERGED',
  'RELEASE_CREATED',
  'DEPLOYMENT_SUCCEEDED',
  'DEPLOYMENT_FAILED',
  'TICKET_READY_FOR_QA',
  'QA_COMPLETED',
  'SECURITY_SCAN_COMPLETED',
  'REQUIREMENT_APPROVED',
  'TASK_OVERDUE',
  'INCIDENT_CREATED',
]);

export const ruleConditionsSchema = z
  .object({
    repositoryId: z.string().trim().optional(),
    azureConnectionId: z.string().trim().optional(),
    branch: z.string().trim().optional(),
    environment: z.string().trim().optional(),
    severity: z.string().trim().optional(),
    onlyOnFailure: z.boolean().optional(),
  })
  .optional()
  .nullable();

export const createAutomationRuleSchema = z.object({
  name: z.string().trim().min(2, 'Rule name is required').max(140),
  description: z.string().trim().max(400).optional().nullable(),
  eventType: automationEventTypeEnum,
  isActive: z.boolean().default(true),
  conditions: ruleConditionsSchema,
  contentType: deliveryContentTypeEnum.default('CUSTOM'),
  subjectTemplate: z.string().trim().min(2, 'Subject template is required').max(300),
  bodyTemplate: z.string().trim().min(2, 'Body template is required'),
  templateId: z.string().trim().optional().nullable(),
  projectId: z.string().trim().optional().nullable(),
  destinationIds: z.array(z.string().trim().min(1)).min(1, 'Select at least one destination'),
  requireApproval: z.boolean().default(false),
});

export const updateAutomationRuleSchema = createAutomationRuleSchema.partial();

export const triggerAutomationEventSchema = z.object({
  eventType: automationEventTypeEnum,
  projectId: z.string().trim().optional().nullable(),
  context: z.record(z.string(), z.string()).default({}),
});

export type CreateTemplateDto = z.infer<typeof createTemplateSchema>;
export type UpdateTemplateDto = z.infer<typeof updateTemplateSchema>;
export type CreateDestinationDto = z.infer<typeof createDestinationSchema>;
export type UpdateDestinationDto = z.infer<typeof updateDestinationSchema>;
export type CreateScheduleDto = z.infer<typeof createScheduleSchema>;
export type UpdateScheduleDto = z.infer<typeof updateScheduleSchema>;
export type TriggerDeliveryDto = z.infer<typeof triggerDeliverySchema>;
export type CreateAutomationRuleDto = z.infer<typeof createAutomationRuleSchema>;
export type UpdateAutomationRuleDto = z.infer<typeof updateAutomationRuleSchema>;
export type TriggerAutomationEventDto = z.infer<typeof triggerAutomationEventSchema>;
