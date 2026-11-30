import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: [
    './apps/ticket/src/db/schema.ts',
    './libs/outbox/src/outbox.schema.ts',
    './libs/inbox/src/inbox.schema.ts',
  ],
  out: './apps/ticket/drizzle',
  dbCredentials: { url: process.env.TICKET_DATABASE_URL! },
});
