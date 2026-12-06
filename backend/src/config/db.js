import fs from 'node:fs';
import pg from 'pg';

const { Pool } = pg;

function readSearchParam(connectionString, name) {
  if (!connectionString) return null;
  try {
    return new URL(connectionString).searchParams.get(name);
  } catch {
    return null;
  }
}

function stripSslParams(connectionString) {
  if (!connectionString) return connectionString;
  try {
    const url = new URL(connectionString);
    if (url.searchParams.has('sslmode') || url.searchParams.has('ssl')) {
      url.searchParams.delete('sslmode');
      url.searchParams.delete('ssl');
      return url.toString();
    }
  } catch {
    // Non-URL libpq strings are returned as-is
  }
  return connectionString;
}

/**
 * Resolves normalized connectionString and TLS options for pg.Pool so query parameters
 * like ?sslmode=require do not override custom CA certificates in pg-connection-string.
 * @param {string | undefined} connectionString
 */
export function resolvePoolOptions(connectionString = process.env.DATABASE_URL) {
  let ca = process.env.PG_SSL_CA;
  if (!ca && process.env.PG_SSL_CA_PATH) {
    ca = fs.readFileSync(process.env.PG_SSL_CA_PATH, 'utf8');
  }

  const sslMode = readSearchParam(connectionString, 'sslmode')?.toLowerCase();
  if (sslMode === 'disable') {
    return { connectionString: stripSslParams(connectionString), ssl: false };
  }

  if (ca) {
    return {
      connectionString: stripSslParams(connectionString),
      ssl: { rejectUnauthorized: true, ca },
    };
  }

  if (sslMode === 'no-verify' || process.env.PG_SSL_REJECT_UNAUTHORIZED === 'false') {
    return {
      connectionString: stripSslParams(connectionString),
      ssl: { rejectUnauthorized: false },
    };
  }

  const isProd = process.env.NODE_ENV === 'production';
  const isSupabaseRemote = /supabase\.(co|com)/i.test(connectionString || '');

  if (isProd) {
    return {
      connectionString: stripSslParams(connectionString),
      ssl: { rejectUnauthorized: true },
    };
  }

  if (isSupabaseRemote) {
    return {
      connectionString: stripSslParams(connectionString),
      ssl: { rejectUnauthorized: false },
    };
  }

  return { connectionString, ssl: false };
}

/**
 * Creates a PostgreSQL connection pool configured for Supabase, AWS RDS, or local Postgres.
 * @param {string | undefined} connectionString
 * @returns {pg.Pool}
 */
export function createPool(connectionString = process.env.DATABASE_URL) {
  const { connectionString: normalizedUrl, ssl } = resolvePoolOptions(connectionString);

  const pgPool = new Pool({
    connectionString: normalizedUrl,
    ssl,
    max: 10,
    idleTimeoutMillis: 30000,
  });

  pgPool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error:', err);
  });

  return pgPool;
}

export const pool = createPool();
