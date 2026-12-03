export interface ResolvedDbConnectionConfig {
  host: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  ssl: false | { rejectUnauthorized: boolean };
  schema: string;
  isUnixSocket: boolean;
  isRailwayPublicProxy: boolean;
  isRailwayInternal: boolean;
}

const SCHEMA_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function resolveActiveSchema(env: NodeJS.ProcessEnv = process.env): string {
  const raw = (env.SQL_SCHEMA || 'public').trim();
  if (!SCHEMA_NAME_PATTERN.test(raw)) {
    throw new Error(`Invalid SQL_SCHEMA identifier: "${raw}"`);
  }
  return raw;
}

function parsePortValue(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    return undefined;
  }
  return parsed;
}

export function splitHostAndPort(rawHost: string): {
  host: string;
  embeddedPort?: number;
  isUnixSocket: boolean;
} {
  const trimmed = rawHost.trim();
  if (!trimmed) {
    return { host: '', isUnixSocket: false };
  }

  if (trimmed.startsWith('/')) {
    return { host: trimmed, isUnixSocket: true };
  }

  // Bracketed IPv6 host e.g. [::1]:5432
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx !== -1) {
      const host = trimmed.slice(1, closeIdx);
      const rest = trimmed.slice(closeIdx + 1);
      if (rest.startsWith(':')) {
        const embeddedPort = parsePortValue(rest.slice(1));
        if (embeddedPort !== undefined) {
          return { host, embeddedPort, isUnixSocket: false };
        }
      }
      return { host, isUnixSocket: false };
    }
  }

  // Regular hostname:port (only when there is a single colon)
  const firstColon = trimmed.indexOf(':');
  const lastColon = trimmed.lastIndexOf(':');
  if (firstColon !== -1 && firstColon === lastColon) {
    const maybePort = parsePortValue(trimmed.slice(firstColon + 1));
    if (maybePort !== undefined) {
      return {
        host: trimmed.slice(0, firstColon),
        embeddedPort: maybePort,
        isUnixSocket: false,
      };
    }
  }

  return { host: trimmed, isUnixSocket: false };
}

export function isLocalHostName(host: string): boolean {
  const lower = host.trim().toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1';
}

export function isRailwayInternalHost(host: string): boolean {
  const lower = host.trim().toLowerCase();
  return lower.endsWith('.railway.internal');
}

export function isRailwayPublicProxyHost(host: string): boolean {
  const lower = host.trim().toLowerCase();
  return lower.endsWith('.rlwy.net') || lower.endsWith('.proxy.rlwy.net');
}

export function resolveSslConfig(params: {
  host: string;
  isUnixSocket: boolean;
  sqlSslEnv?: string;
  nodeEnv?: string;
}): false | { rejectUnauthorized: boolean } {
  if (params.isUnixSocket) {
    return false;
  }

  const explicit = (params.sqlSslEnv || '').trim().toLowerCase();
  if (explicit) {
    if (['false', '0', 'disable', 'disabled', 'no', 'off'].includes(explicit)) {
      return false;
    }
    if (['verify-full', 'verify-ca', 'strict'].includes(explicit)) {
      return { rejectUnauthorized: true };
    }
    if (['true', '1', 'require', 'required', 'yes', 'on', 'prefer'].includes(explicit)) {
      return { rejectUnauthorized: false };
    }
  }

  if (!params.host || isLocalHostName(params.host) || isRailwayInternalHost(params.host)) {
    return false;
  }

  if (isRailwayPublicProxyHost(params.host)) {
    return { rejectUnauthorized: false };
  }

  if (params.nodeEnv === 'production') {
    return { rejectUnauthorized: false };
  }

  return false;
}

export function resolveDbConnectionConfig(
  options: { env?: NodeJS.ProcessEnv; admin?: boolean } = {}
): ResolvedDbConnectionConfig {
  const env = options.env ?? process.env;
  const rawHost = (env.SQL_HOST || '').trim();
  const { host, embeddedPort, isUnixSocket } = splitHostAndPort(rawHost);

  const explicitPort =
    parsePortValue(env.SQL_PORT) ?? parsePortValue(env.PGPORT);
  const port = isUnixSocket ? undefined : (explicitPort ?? embeddedPort ?? 5432);

  const user = options.admin
    ? (env.SQL_ADMIN_USER || env.SQL_USER || '').trim() || undefined
    : (env.SQL_USER || '').trim() || undefined;

  const password = options.admin
    ? env.SQL_ADMIN_PASSWORD || env.SQL_PASSWORD || undefined
    : env.SQL_PASSWORD || undefined;

  const database = (env.SQL_DB_NAME || '').trim() || undefined;
  const schema = resolveActiveSchema(env);
  const ssl = resolveSslConfig({
    host,
    isUnixSocket,
    sqlSslEnv: env.SQL_SSL,
    nodeEnv: env.NODE_ENV,
  });

  return {
    host,
    ...(port !== undefined ? { port } : {}),
    user,
    password,
    database,
    ssl,
    schema,
    isUnixSocket,
    isRailwayPublicProxy: !isUnixSocket && isRailwayPublicProxyHost(host),
    isRailwayInternal: !isUnixSocket && isRailwayInternalHost(host),
  };
}
