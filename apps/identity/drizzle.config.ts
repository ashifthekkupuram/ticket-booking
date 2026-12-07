import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: ['./apps/identity/src/db/schema.ts'],
  out: './apps/identity/drizzle',
  dbCredentials: { url: process.env.IDENTITY_DATABASE_URL! },
});
