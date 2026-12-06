import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolvePoolOptions } from '../src/config/db.js';

describe('PostgreSQL SSL & connection string resolution', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('uses strict CA verification and strips ?sslmode=require so pg does not clobber ca', () => {
    process.env.NODE_ENV = 'production';
    process.env.PG_SSL_CA = '---TEST-CA---';
    delete process.env.PG_SSL_CA_PATH;

    const opts = resolvePoolOptions(
      'postgresql://postgres.ref:secret@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=require'
    );

    assert.equal(
      opts.connectionString,
      'postgresql://postgres.ref:secret@aws-0-eu-west-1.pooler.supabase.com:5432/postgres'
    );
    assert.deepEqual(opts.ssl, { rejectUnauthorized: true, ca: '---TEST-CA---' });
  });

  it('enables TLS automatically for Supabase URLs during local development', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.PG_SSL_CA;
    delete process.env.PG_SSL_CA_PATH;

    const opts = resolvePoolOptions(
      'postgresql://postgres.ref:secret@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=require'
    );

    assert.equal(opts.connectionString.includes('sslmode'), false);
    assert.deepEqual(opts.ssl, { rejectUnauthorized: false });
  });

  it('keeps SSL disabled for local localhost Postgres in development', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.PG_SSL_CA;
    delete process.env.PG_SSL_CA_PATH;

    const opts = resolvePoolOptions('postgres://postgres:postgres@localhost:5432/naira_expense');
    assert.equal(opts.ssl, false);
  });
});
