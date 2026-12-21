import { Body, Controller, Get, Patch } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { type SettingsDto, settingsSchema } from './dto/settings.dto.js';
import { SettingsService } from './settings.service.js';

@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  getSettings() {
    return this.settingsService.getSettings();
  }

  @Roles('ADMIN')
  @Patch()
  updateSettings(@Body({ schema: settingsSchema }) body: SettingsDto) {
    return this.settingsService.updateSettings(body);
  }
}
