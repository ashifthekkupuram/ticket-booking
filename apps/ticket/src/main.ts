import { NestFactory } from '@nestjs/core';
import { TicketModule } from './ticket.module.js';

async function bootstrap() {
  const app = await NestFactory.create(TicketModule);
  app.enableShutdownHooks();
  await app.listen(process.env.TICKET_PORT ?? 3005);
}
await bootstrap();
