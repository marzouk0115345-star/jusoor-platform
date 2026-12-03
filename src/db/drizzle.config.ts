import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';
import { resolveDbConnectionConfig } from './connectionConfig.ts';

dotenv.config();

const conn = resolveDbConnectionConfig({ env: process.env, admin: true });

if (!conn.host) {
  throw new Error('SQL_HOST must be set in environment variables.');
}
if (!conn.database) {
  throw new Error('SQL_DB_NAME must be set in environment variables.');
}
if (!conn.user) {
  throw new Error('SQL_ADMIN_USER or SQL_USER must be set in environment variables.');
}
if (!conn.password) {
  throw new Error('SQL_ADMIN_PASSWORD or SQL_PASSWORD must be set in environment variables.');
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: [conn.schema],
  dbCredentials: {
    host: conn.host,
    ...(conn.port !== undefined ? { port: conn.port } : {}),
    user: conn.user,
    password: conn.password,
    database: conn.database,
    ssl: conn.ssl,
  },
  verbose: true,
});
