import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import {
  type GenerateTemplateTicketsDto,
  generateTemplateTicketsSchema,
  type UpdateTicketTemplateDto,
  updateTicketTemplateSchema,
} from './dto/tickets.dto.js';
import { TicketsService } from './tickets.service.js';

@Controller('tickets')
export class TicketsController {
  constructor(private readonly ticketsService: TicketsService) {}

  @RequirePermission('integration:write')
  @Get('templates')
  listTemplates() {
    return this.ticketsService.listTemplates();
  }

  @RequirePermission('integration:write')
  @Put('templates/:requirementType')
  updateTemplate(
    @Param('requirementType') requirementType: string,
    @Body({ schema: updateTicketTemplateSchema }) body: UpdateTicketTemplateDto,
  ) {
    return this.ticketsService.updateTemplate(requirementType, body);
  }

  @RequirePermission('integration:write')
  @Delete('templates/:requirementType')
  resetTemplate(@Param('requirementType') requirementType: string) {
    return this.ticketsService.resetTemplate(requirementType);
  }

  @RequirePermission('integration:write')
  @Post('generate-template')
  @HttpCode(200)
  generateTemplate(
    @Body({ schema: generateTemplateTicketsSchema }) body: GenerateTemplateTicketsDto,
  ) {
    return this.ticketsService.generateFromTemplate(body);
  }
}
