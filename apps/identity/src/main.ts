import { NestFactory } from '@nestjs/core';
import { IdentityModule } from './identity.module.js';

async function bootstrap() {
  const app = await NestFactory.create(IdentityModule, { bodyParser: false });
  await app.listen(process.env.IDENTITY_PORT ?? 3001);
}
await bootstrap();
