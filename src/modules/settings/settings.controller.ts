import { Body, Controller, Get, Patch } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import {
  type EmailProviderDto,
  emailProviderSchema,
  type SettingsDto,
  settingsSchema,
} from './dto/settings.dto.js';
import { SettingsService } from './settings.service.js';

@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @RequirePermission('workspace:read')
  @Get()
  getSettings() {
    return this.settingsService.getSettings();
  }

  @RequirePermission('settings:manage')
  @Patch()
  updateSettings(@Body({ schema: settingsSchema }) body: SettingsDto) {
    return this.settingsService.updateSettings(body);
  }

  @RequirePermission('settings:manage')
  @Patch('email-provider')
  updateEmailProvider(
    @Body({ schema: emailProviderSchema }) body: EmailProviderDto,
  ) {
    return this.settingsService.updateEmailProvider(body);
  }
}
