import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

const connectionString = process.env.IDENTITY_DATABASE_URL;
if (!connectionString) throw new Error('IDENTITY_DATABASE_URL is not set');

export const pool = new Pool({ connectionString });
export const db = drizzle(pool, { schema });
