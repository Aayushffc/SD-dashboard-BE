import { Controller, Get, Header, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator.js';
import { buildOpenApiDocument } from './openapi-builder.js';

@Public()
@Controller()
export class DocsController {
  private readonly cachedSpecJson: string;

  constructor(private readonly configService: ConfigService) {
    // Escape closing script tags so inline JSON embeds safely inside HTML
    this.cachedSpecJson = JSON.stringify(buildOpenApiDocument()).replace(
      /<\/script/gi,
      '<\\/script',
    );
  }

  private renderDocsHtml(): string {
    const frontendUrl =
      this.configService.get<string>('frontendUrl') ||
      'https://sd-dashboard-neon.vercel.app';

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Engineering Operations API — Docs</title>
  <style>
    body { margin: 0; }
    .topbar { display: flex; justify-content: space-between; align-items: center; padding: 10px 20px; background: #0f172a; color: #f8fafc; border-bottom: 1px solid #1e293b; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; font-size: 13px; }
    .topbar a { color: #93c5fd; text-decoration: none; font-weight: 500; }
    .topbar a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <div class="topbar">
    <span><strong>SD-dashboard-BE</strong> · API Documentation</span>
    <a href="${frontendUrl}" target="_blank" rel="noreferrer">Open Frontend App ↗</a>
  </div>
  <script id="api-reference" type="application/json">${this.cachedSpecJson}</script>
  <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
</body>
</html>`;
  }

  @Get('docs')
  @Header('Content-Type', 'text/html; charset=utf-8')
  docsRoot(@Res() res: Response) {
    res.send(this.renderDocsHtml());
  }

  @Get('api/docs')
  @Header('Content-Type', 'text/html; charset=utf-8')
  docsPrefixed(@Res() res: Response) {
    res.send(this.renderDocsHtml());
  }
}
