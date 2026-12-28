import { Module } from '@nestjs/common';
import { RequirementsController } from './requirements.controller.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsService } from './tickets.service.js';

@Module({
  controllers: [TicketsController, RequirementsController],
  providers: [TicketsService],
})
export class TicketsModule {}
