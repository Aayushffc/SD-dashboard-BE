import { Test, TestingModule } from '@nestjs/testing';
import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

describe('SettingsController', () => {
  let controller: SettingsController;

  const mockSettingsService = {
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
    updateEmailProvider: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [SettingsController],
      providers: [{ provide: SettingsService, useValue: mockSettingsService }],
    }).compile();

    controller = module.get<SettingsController>(SettingsController);
  });

  it('gets workspace settings', async () => {
    const settings = { workspace: { id: 'default', workspaceName: 'EngOps' }, users: [] };
    mockSettingsService.getSettings.mockResolvedValue(settings);

    await expect(controller.getSettings()).resolves.toEqual(settings);
  });

  it('updates workspace settings', async () => {
    const dto = { workspaceName: 'EngOps Hub' } as never;
    const updated = { id: 'default', workspaceName: 'EngOps Hub' };
    mockSettingsService.updateSettings.mockResolvedValue(updated);

    const result = await controller.updateSettings(dto);

    expect(mockSettingsService.updateSettings).toHaveBeenCalledWith(dto);
    expect(result).toEqual(updated);
  });

  it('delegates email provider configuration updates to SettingsService', async () => {
    const dto = { activeEmailProvider: 'RESEND' as const, resendEnabled: true };
    const expected = { workspace: { activeEmailProvider: 'RESEND', resendEnabled: true } };
    mockSettingsService.updateEmailProvider.mockResolvedValue(expected);

    const result = await controller.updateEmailProvider(dto);

    expect(mockSettingsService.updateEmailProvider).toHaveBeenCalledWith(dto);
    expect(result).toEqual(expected);
  });
});
