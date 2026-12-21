import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);

  app.setGlobalPrefix('api');
  app.enableCors({
    origin: configService.get<string[]>('corsOrigin') ?? ['http://localhost:3000'],
    credentials: true,
  });

  const port = configService.get<number>('port') ?? 4000;
  await app.listen(port);
}

await bootstrap();
