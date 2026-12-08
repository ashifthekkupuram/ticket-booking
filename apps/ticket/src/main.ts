import { NestFactory } from '@nestjs/core';
import { TicketModule } from './ticket.module.js';
import { ValidationPipe } from '@nestjs/common';
import { AllExceptionsFilter } from '@app/http';

async function bootstrap() {
  const app = await NestFactory.create(TicketModule);
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  app.enableShutdownHooks();
  await app.listen(process.env.TICKET_PORT ?? 3005);
}
await bootstrap();
