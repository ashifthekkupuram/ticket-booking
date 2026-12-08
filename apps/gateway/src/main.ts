import { NestFactory } from '@nestjs/core';
import { GatewayModule } from './gateway.module.js';
import { gatewayMiddleware } from './gateway.middleware.js';
import { AllExceptionsFilter } from '@app/http';

async function bootstrap() {
  const app = await NestFactory.create(GatewayModule, { bodyParser: false });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.use(gatewayMiddleware);
  await app.listen(process.env.GATEWAY_PORT ?? 3000);
}
await bootstrap();
