import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import { DocumentationService } from './documentation.service.js';
import { type DocDto, docSchema } from './dto/documentation.dto.js';

@Controller('documentation')
export class DocumentationController {
  constructor(private readonly docsService: DocumentationService) {}

  @Get()
  listWorkspace() {
    return this.docsService.listWorkspace();
  }

  @Get('ai-context')
  getAiContext() {
    return this.docsService.getAiContext();
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Post()
  create(
    @CurrentUser() user: RequestUser,
    @Body({ schema: docSchema }) body: DocDto,
  ) {
    return this.docsService.create(user.id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body({ schema: docSchema }) body: DocDto,
  ) {
    return this.docsService.update(user.id, id, body);
  }

  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.docsService.remove(id);
  }
}
