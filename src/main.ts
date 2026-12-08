import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { AppModule } from './app.module';
import { checkDataResidency } from './shared/config/data-residency';
import { loadEnv } from './shared/config/env';
import { requestIdMiddleware } from './shared/presentation/http/request-id.middleware';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const env = loadEnv(); // fail fast on missing/invalid config
  checkDataResidency(env);

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false });
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(requestIdMiddleware);
  app.useBodyParser('json', { limit: '1mb' });
  app.enableCors({
    // Mobile apps send no Origin header; browsers (admin panel) must be listed.
    origin: (origin, cb) => cb(null, !origin || env.CORS_ALLOWED_ORIGINS.includes(origin)),
    credentials: true,
  });
  app.setGlobalPrefix('api/v1', { exclude: ['health'] });
  app.enableShutdownHooks();

  if (env.API_DOCS_ENABLED) setupDocs(app);

  await app.listen(env.PORT);
  logger.log(`API listening on :${env.PORT}${env.API_DOCS_ENABLED ? ' (docs at /docs)' : ''}`);
}

function setupDocs(app: NestExpressApplication) {
  const swagger = new DocumentBuilder()
    .setTitle('Service Marketplace API')
    .setDescription(
      'REST API for the mobile app and admin panel. Errors share one shape: { statusCode, code, message, details?, path, timestamp, requestId }. ' +
        'Realtime chat: Socket.IO namespace /chat (see ChatGateway).',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, cleanupOpenApiDoc(SwaggerModule.createDocument(app, swagger)));
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
