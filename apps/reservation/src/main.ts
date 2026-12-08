import { NestFactory } from '@nestjs/core';
import { ReservationModule } from './reservation.module.js';
import { ValidationPipe } from '@nestjs/common';
import { AllExceptionsFilter } from '@app/http';

async function bootstrap() {
  const app = await NestFactory.create(ReservationModule);
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  app.enableShutdownHooks();
  await app.listen(process.env.RESERVATION_PORT ?? 3003);
}
await bootstrap();
