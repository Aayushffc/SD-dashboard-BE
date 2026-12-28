import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermission } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import {
  type GenerateMomDto,
  generateMomSchema,
  type GenerateTicketsDto,
  generateTicketsSchema,
  type LinkAiContextDto,
  linkAiContextSchema,
} from './dto/ai.dto.js';
import { AiService } from './ai.service.js';

@Controller('ai')
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Get('workspace')
  getWorkspace() {
    return this.aiService.getWorkspace();
  }

  @RequirePermission('integration:write')
  @Post('link-context')
  @HttpCode(200)
  linkContext(@Body({ schema: linkAiContextSchema }) body: LinkAiContextDto) {
    return this.aiService.linkProjectContext(body);
  }

  @RequirePermission('integration:write')
  @Post('extract-files')
  @HttpCode(200)
  @UseInterceptors(
    FilesInterceptor('files', 8, {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  extractFiles(@UploadedFiles() files: Express.Multer.File[]) {
    return this.aiService.extractUploadedFiles(files);
  }

  @RequirePermission('integration:write')
  @Post('generate-tickets')
  @HttpCode(200)
  generateTickets(
    @CurrentUser() user: RequestUser,
    @Body({ schema: generateTicketsSchema }) body: GenerateTicketsDto,
  ) {
    return this.aiService.generateTickets(user.id, body);
  }

  @RequirePermission('integration:write')
  @Post('generate-mom')
  @HttpCode(200)
  generateMom(@Body({ schema: generateMomSchema }) body: GenerateMomDto) {
    return this.aiService.generateMomFromTranscript(body);
  }
}
