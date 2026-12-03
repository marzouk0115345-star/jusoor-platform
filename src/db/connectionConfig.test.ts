import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveActiveSchema,
  resolveDbConnectionConfig,
  resolveSslConfig,
  splitHostAndPort,
} from './connectionConfig.ts';

test('resolves Railway internal private network host without TLS by default on port 5432', () => {
  const cfg = resolveDbConnectionConfig({
    env: {
      NODE_ENV: 'production',
      SQL_HOST: 'postgres.railway.internal',
      SQL_USER: 'app_user',
      SQL_PASSWORD: 'secret-value',
      SQL_DB_NAME: 'railway',
    },
  });

  assert.equal(cfg.host, 'postgres.railway.internal');
  assert.equal(cfg.port, 5432);
  assert.equal(cfg.user, 'app_user');
  assert.equal(cfg.password, 'secret-value');
  assert.equal(cfg.database, 'railway');
  assert.equal(cfg.ssl, false);
  assert.equal(cfg.isRailwayInternal, true);
  assert.equal(cfg.isRailwayPublicProxy, false);
  assert.equal(cfg.isUnixSocket, false);
  assert.equal(cfg.schema, 'public');
});

test('resolves Railway public proxy host with embedded or SQL_PORT custom port and TLS rejectUnauthorized false', () => {
  const cfgFromEmbeddedPort = resolveDbConnectionConfig({
    env: {
      SQL_HOST: 'monorail.proxy.rlwy.net:38492',
      SQL_USER: 'postgres',
      SQL_PASSWORD: 'pw',
      SQL_DB_NAME: 'railway',
    },
  });

  assert.equal(cfgFromEmbeddedPort.host, 'monorail.proxy.rlwy.net');
  assert.equal(cfgFromEmbeddedPort.port, 38492);
  assert.deepEqual(cfgFromEmbeddedPort.ssl, { rejectUnauthorized: false });
  assert.equal(cfgFromEmbeddedPort.isRailwayPublicProxy, true);

  const cfgFromSqlPort = resolveDbConnectionConfig({
    env: {
      SQL_HOST: 'viaduct.proxy.rlwy.net',
      SQL_PORT: '19450',
      PGPORT: '5432',
      SQL_USER: 'postgres',
      SQL_PASSWORD: 'pw',
      SQL_DB_NAME: 'railway',
    },
  });

  assert.equal(cfgFromSqlPort.host, 'viaduct.proxy.rlwy.net');
  assert.equal(cfgFromSqlPort.port, 19450);
  assert.deepEqual(cfgFromSqlPort.ssl, { rejectUnauthorized: false });
});

test('preserves Cloud SQL Unix socket paths without TCP port or SSL', () => {
  const cfg = resolveDbConnectionConfig({
    env: {
      NODE_ENV: 'production',
      SQL_HOST: '/cloudsql/project-id:us-central1:instance',
      SQL_USER: 'jusoor_app',
      SQL_PASSWORD: 'pw',
      SQL_DB_NAME: 'jusoor',
    },
  });

  assert.equal(cfg.host, '/cloudsql/project-id:us-central1:instance');
  assert.equal(cfg.port, undefined);
  assert.equal(cfg.ssl, false);
  assert.equal(cfg.isUnixSocket, true);
});

test('honors SQL_SSL overrides and admin fallback credentials', () => {
  const internalWithExplicitSsl = resolveDbConnectionConfig({
    admin: true,
    env: {
      SQL_HOST: 'postgres.railway.internal',
      SQL_SSL: 'require',
      SQL_USER: 'regular_user',
      SQL_PASSWORD: 'regular_password',
      SQL_DB_NAME: 'railway',
    },
  });

  assert.equal(internalWithExplicitSsl.user, 'regular_user');
  assert.equal(internalWithExplicitSsl.password, 'regular_password');
  assert.deepEqual(internalWithExplicitSsl.ssl, { rejectUnauthorized: false });

  const adminPreferred = resolveDbConnectionConfig({
    admin: true,
    env: {
      SQL_HOST: 'localhost',
      SQL_USER: 'regular_user',
      SQL_PASSWORD: 'regular_password',
      SQL_ADMIN_USER: 'admin_user',
      SQL_ADMIN_PASSWORD: 'admin_password',
      SQL_DB_NAME: 'jusoor',
    },
  });

  assert.equal(adminPreferred.user, 'admin_user');
  assert.equal(adminPreferred.password, 'admin_password');
  assert.equal(adminPreferred.ssl, false);

  assert.deepEqual(
    resolveSslConfig({
      host: 'db.example.com',
      isUnixSocket: false,
      sqlSslEnv: 'verify-full',
      nodeEnv: 'production',
    }),
    { rejectUnauthorized: true }
  );

  assert.equal(
    resolveSslConfig({
      host: 'viaduct.proxy.rlwy.net',
      isUnixSocket: false,
      sqlSslEnv: 'false',
      nodeEnv: 'production',
    }),
    false
  );
});

test('handles IPv6 host:port and validates SQL_SCHEMA safely', () => {
  assert.deepEqual(splitHostAndPort('[::1]:5433'), {
    host: '::1',
    embeddedPort: 5433,
    isUnixSocket: false,
  });

  assert.equal(resolveActiveSchema({ SQL_SCHEMA: 'jusoor_test' }), 'jusoor_test');
  assert.throws(() => resolveActiveSchema({ SQL_SCHEMA: 'public; DROP TABLE users;' }));
});
