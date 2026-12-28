import { Test, TestingModule } from '@nestjs/testing';
import { SchedulerController } from './scheduler.controller.js';
import { SchedulerService } from './scheduler.service.js';

describe('SchedulerController', () => {
  let controller: SchedulerController;

  const mockSchedulerService = {
    getWorkspaceOverview: vi.fn(),
    listTemplates: vi.fn(),
    createTemplate: vi.fn(),
    updateTemplate: vi.fn(),
    deleteTemplate: vi.fn(),
    listDestinations: vi.fn(),
    createDestination: vi.fn(),
    updateDestination: vi.fn(),
    deleteDestination: vi.fn(),
    createSchedule: vi.fn(),
    updateSchedule: vi.fn(),
    pauseSchedule: vi.fn(),
    resumeSchedule: vi.fn(),
    skipNextOccurrence: vi.fn(),
    duplicateSchedule: vi.fn(),
    runScheduleNow: vi.fn(),
    deleteSchedule: vi.fn(),
    triggerAdHocDelivery: vi.fn(),
    approveExecution: vi.fn(),
    retryExecution: vi.fn(),
    cancelExecution: vi.fn(),
    createAutomationRule: vi.fn(),
    updateAutomationRule: vi.fn(),
    deleteAutomationRule: vi.fn(),
    triggerAutomationEvent: vi.fn(),
  };

  const user = { id: 'u1' } as never;

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [SchedulerController],
      providers: [{ provide: SchedulerService, useValue: mockSchedulerService }],
    }).compile();

    controller = module.get<SchedulerController>(SchedulerController);
  });

  it('delegates overview, templates, and destinations endpoints', async () => {
    mockSchedulerService.getWorkspaceOverview.mockResolvedValue({ schedules: [] });
    mockSchedulerService.listTemplates.mockResolvedValue([]);
    mockSchedulerService.createTemplate.mockResolvedValue({ id: 't1' });
    mockSchedulerService.updateTemplate.mockResolvedValue({ id: 't1' });
    mockSchedulerService.deleteTemplate.mockResolvedValue({ deleted: true });
    mockSchedulerService.listDestinations.mockResolvedValue([]);
    mockSchedulerService.createDestination.mockResolvedValue({ id: 'd1' });
    mockSchedulerService.updateDestination.mockResolvedValue({ id: 'd1' });
    mockSchedulerService.deleteDestination.mockResolvedValue({ deleted: true });

    await controller.getWorkspace();
    await controller.listTemplates();
    await controller.createTemplate({ name: 'Weekly' } as never, user);
    await controller.updateTemplate('t1', { name: 'Weekly 2' } as never);
    await controller.deleteTemplate('t1');
    await controller.listDestinations();
    await controller.createDestination({ name: 'Eng Teams' } as never, user);
    await controller.updateDestination('d1', { name: 'Eng Teams 2' } as never);
    await controller.deleteDestination('d1');

    expect(mockSchedulerService.createTemplate).toHaveBeenCalledWith({ name: 'Weekly' }, 'u1');
    expect(mockSchedulerService.createDestination).toHaveBeenCalledWith(
      { name: 'Eng Teams' },
      'u1',
    );
  });

  it('delegates schedule, delivery execution, and automation rule actions', async () => {
    mockSchedulerService.createSchedule.mockResolvedValue({ id: 's1' });
    mockSchedulerService.updateSchedule.mockResolvedValue({ id: 's1' });
    mockSchedulerService.pauseSchedule.mockResolvedValue({ status: 'PAUSED' });
    mockSchedulerService.resumeSchedule.mockResolvedValue({ status: 'ACTIVE' });
    mockSchedulerService.skipNextOccurrence.mockResolvedValue({ skipped: true });
    mockSchedulerService.duplicateSchedule.mockResolvedValue({ id: 's2' });
    mockSchedulerService.runScheduleNow.mockResolvedValue({ id: 'exec1' });
    mockSchedulerService.deleteSchedule.mockResolvedValue({ deleted: true });
    mockSchedulerService.triggerAdHocDelivery.mockResolvedValue({ id: 'exec2' });
    mockSchedulerService.approveExecution.mockResolvedValue({ status: 'DELIVERED' });
    mockSchedulerService.retryExecution.mockResolvedValue({ status: 'DELIVERED' });
    mockSchedulerService.cancelExecution.mockResolvedValue({ status: 'CANCELLED' });
    mockSchedulerService.createAutomationRule.mockResolvedValue({ id: 'rule1' });
    mockSchedulerService.updateAutomationRule.mockResolvedValue({ id: 'rule1' });
    mockSchedulerService.deleteAutomationRule.mockResolvedValue({ deleted: true });
    mockSchedulerService.triggerAutomationEvent.mockResolvedValue({ triggered: 1 });

    await controller.createSchedule({ title: 'Standup' } as never, user);
    await controller.updateSchedule('s1', { title: 'Standup v2' } as never);
    await controller.pauseSchedule('s1');
    await controller.resumeSchedule('s1');
    await controller.skipNext('s1');
    await controller.duplicateSchedule('s1', user);
    await controller.runScheduleNow('s1', user);
    await controller.deleteSchedule('s1');
    await controller.triggerAdHoc({ subject: 'Update' } as never, user);
    await controller.approveDelivery('exec2', user);
    await controller.retryDelivery('exec2');
    await controller.cancelDelivery('exec2');
    await controller.createAutomationRule({ name: 'PR Merged' } as never, user);
    await controller.updateAutomationRule('rule1', { isActive: false } as never);
    await controller.deleteAutomationRule('rule1');
    await controller.triggerAutomationEvent({ eventType: 'PR_MERGED' } as never, user);

    expect(mockSchedulerService.runScheduleNow).toHaveBeenCalledWith('s1', 'u1');
    expect(mockSchedulerService.approveExecution).toHaveBeenCalledWith('exec2', 'u1');
    expect(mockSchedulerService.triggerAutomationEvent).toHaveBeenCalledWith(
      { eventType: 'PR_MERGED' },
      'u1',
    );
  });
});
