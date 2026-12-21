import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);

  const nodeEnv = configService.get<string>('nodeEnv') ?? 'development';
  const frontendUrl = configService.get<string>('frontendUrl');
  const configuredOrigins = configService.get<string[]>('corsOrigin') ?? [
    'http://localhost:3000',
  ];
  const allowedOrigins = Array.from(
    new Set([
      ...configuredOrigins,
      ...(frontendUrl ? [frontendUrl] : []),
      ...(nodeEnv !== 'production'
        ? ['http://localhost:3000', 'http://127.0.0.1:3000']
        : []),
    ]),
  );

  app.enableShutdownHooks();
  app.setGlobalPrefix('api');
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-internal-secret'],
  });

  const port = configService.get<number>('port') ?? 4000;
  await app.listen(port, '0.0.0.0');
}

await bootstrap();
