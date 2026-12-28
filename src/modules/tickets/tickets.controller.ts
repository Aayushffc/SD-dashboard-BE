import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import {
  type GenerateTemplateTicketsDto,
  generateTemplateTicketsSchema,
} from './dto/tickets.dto.js';
import { TicketsService } from './tickets.service.js';

@Controller('tickets')
export class TicketsController {
  constructor(private readonly ticketsService: TicketsService) {}

  @RequirePermission('integration:write')
  @Post('generate-template')
  @HttpCode(200)
  generateTemplate(
    @Body({ schema: generateTemplateTicketsSchema }) body: GenerateTemplateTicketsDto,
  ) {
    return this.ticketsService.generateFromTemplate(body);
  }
}
