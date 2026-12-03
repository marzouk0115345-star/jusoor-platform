import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';
import {
  resolveActiveSchema,
  resolveDbConnectionConfig,
} from './connectionConfig.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export { resolveActiveSchema };

export const activeSchema = resolveActiveSchema();

export const REQUIRED_FINANCIAL_TABLES = [
  'roles',
  'platform_settings',
  'payments',
  'earnings',
  'wallets',
  'wallet_transactions',
  'wallet_ledger_entries',
  'disputes',
  'notifications',
] as const;

export const createPool = () => {
  if (!global._postgresPool) {
    const conn = resolveDbConnectionConfig({ env: process.env, admin: false });
    global._postgresPool = new Pool({
      host: conn.host,
      ...(conn.port !== undefined ? { port: conn.port } : {}),
      user: conn.user,
      password: conn.password,
      database: conn.database,
      ssl: conn.ssl,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
      ...(conn.schema !== 'public'
        ? { options: `-c search_path=${conn.schema}` }
        : {}),
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err.message);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export async function closePool(): Promise<void> {
  if (global._postgresPool) {
    const target = global._postgresPool;
    global._postgresPool = undefined;
    await target.end();
  }
}

export interface DatabaseHealthStatus {
  ok: boolean;
  database: 'connected' | 'unavailable';
  latencyMs: number;
  schema: string;
  tableCount: number;
  schemaReady: boolean;
  missingCoreTablesCount: number;
  errorCode?: string;
}

export async function checkDatabaseHealth(): Promise<DatabaseHealthStatus> {
  const startedAt = Date.now();
  try {
    await pool.query('SELECT 1');
    const tablesRes = await pool.query<{ tablename: string }>(
      `SELECT tablename
       FROM pg_tables
       WHERE schemaname = $1`,
      [activeSchema]
    );
    const existing = new Set(tablesRes.rows.map((r) => r.tablename));
    const missing = REQUIRED_FINANCIAL_TABLES.filter((t) => !existing.has(t));
    return {
      ok: true,
      database: 'connected',
      latencyMs: Date.now() - startedAt,
      schema: activeSchema,
      tableCount: existing.size,
      schemaReady: missing.length === 0,
      missingCoreTablesCount: missing.length,
    };
  } catch (err) {
    const pgErr = err as { code?: string } | null;
    return {
      ok: false,
      database: 'unavailable',
      latencyMs: Date.now() - startedAt,
      schema: activeSchema,
      tableCount: 0,
      schemaReady: false,
      missingCoreTablesCount: REQUIRED_FINANCIAL_TABLES.length,
      ...(pgErr?.code ? { errorCode: pgErr.code } : {}),
    };
  }
}

export async function verifyDatabaseReadyForEscrow(): Promise<{
  ready: boolean;
  reason?: string;
  missingTables?: string[];
}> {
  try {
    await pool.query('SELECT 1');
    const tablesRes = await pool.query<{ tablename: string }>(
      `SELECT tablename
       FROM pg_tables
       WHERE schemaname = $1`,
      [activeSchema]
    );
    const existing = new Set(tablesRes.rows.map((r) => r.tablename));
    const missing = REQUIRED_FINANCIAL_TABLES.filter((t) => !existing.has(t));
    if (missing.length > 0) {
      return {
        ready: false,
        reason: `missing ${missing.length} required table(s) in schema "${activeSchema}"`,
        missingTables: missing,
      };
    }

    // Verify core settings or roles initialization has occurred so we don't sweep an uninitialized DB
    const rolesRes = await pool.query<{ exists_flag: number }>(
      'SELECT 1 AS exists_flag FROM roles LIMIT 1'
    );
    if (rolesRes.rows.length === 0) {
      return {
        ready: false,
        reason: 'database schema exists but initial seed data (roles) has not been loaded yet',
      };
    }

    return { ready: true };
  } catch (err) {
    const pgErr = err as { code?: string; message?: string } | null;
    return {
      ready: false,
      reason: pgErr?.code || pgErr?.message || 'database connection unavailable',
    };
  }
}

export const db = drizzle(pool, { schema });
export { pool };
