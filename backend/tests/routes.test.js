import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { decryptField, hashIdentifier } from '../src/utils/crypto.js';
import { processAccountUpdatedWebhook } from '../src/routes/mono.routes.js';

function createMockDb() {
  const users = [];
  const accounts = [];
  const transactions = [];
  const rules = [];
  const budgets = [];
  let seq = 1;
  const nextId = (prefix) => `${prefix}-${seq++}`;

  return {
    users,
    accounts,
    transactions,
    rules,
    budgets,
    async query(sql, params = []) {
      const text = sql.replace(/\s+/g, ' ').trim();

      if (text.startsWith('SELECT id FROM users WHERE email = $1')) {
        return { rows: users.filter((u) => u.email === params[0]).map((u) => ({ id: u.id })) };
      }
      if (text.startsWith('INSERT INTO users')) {
        const user = { id: nextId('user'), email: params[0], password_hash: params[1] };
        users.push(user);
        return { rows: [{ id: user.id, email: user.email }] };
      }
      if (text.startsWith('SELECT id, email, password_hash FROM users WHERE email = $1')) {
        return { rows: users.filter((u) => u.email === params[0]) };
      }
      if (text.startsWith('SELECT id, email FROM users WHERE id = $1')) {
        return {
          rows: users
            .filter((u) => u.id === params[0])
            .map((u) => ({ id: u.id, email: u.email })),
        };
      }
      if (text.startsWith('SELECT id, bank_name, account_mask, balance_kobo, last_synced_at')) {
        return {
          rows: accounts.filter((a) => a.user_id === params[0]),
        };
      }
      if (text.startsWith('SELECT id, user_id FROM connected_accounts WHERE mono_account_hash = $1')) {
        return {
          rows: accounts
            .filter((a) => a.mono_account_hash === params[0])
            .map((a) => ({ id: a.id, user_id: a.user_id })),
        };
      }
      if (text.startsWith('SELECT id, bank_name, account_mask, mono_account_id_enc FROM connected_accounts')) {
        return {
          rows: accounts.filter((a) => a.id === params[0] && a.user_id === params[1]),
        };
      }
      if (text.startsWith('INSERT INTO connected_accounts')) {
        const acc = {
          id: nextId('acc'),
          user_id: params[0],
          bank_name: params[1],
          account_mask: params[2],
          mono_account_id_enc: params[3],
          mono_account_hash: params[4],
          balance_kobo: params[5],
          last_synced_at: new Date().toISOString(),
        };
        accounts.push(acc);
        return { rows: [{ id: acc.id }] };
      }
      if (text.startsWith('UPDATE connected_accounts')) {
        const targetId = params[params.length - 1];
        const acc = accounts.find((a) => a.id === targetId);
        if (acc && params.length === 2 && params[0] !== null) {
          acc.balance_kobo = params[0];
          acc.last_synced_at = new Date().toISOString();
        }
        return { rows: [] };
      }
      if (text.startsWith('SELECT keyword, category FROM merchant_rules WHERE user_id = $1')) {
        return { rows: rules.filter((r) => r.user_id === params[0]) };
      }
      if (text.startsWith('SELECT 1 FROM transactions WHERE mono_tx_id = $1')) {
        return { rows: transactions.some((t) => t.mono_tx_id === params[0]) ? [{ '?column?': 1 }] : [] };
      }
      if (text.includes('AND account_id != $2 AND tx_type = $3 AND amount_kobo = $4')) {
        const [userId, accountId, oppType, amountKobo, txDate] = params;
        const targetTime = new Date(txDate).getTime();
        const match = transactions.find(
          (t) =>
            t.user_id === userId &&
            t.account_id &&
            t.account_id !== accountId &&
            t.tx_type === oppType &&
            Number(t.amount_kobo) === Number(amountKobo) &&
            Math.abs(new Date(t.tx_date).getTime() - targetTime) <= 900 * 1000
        );
        return { rows: match ? [{ id: match.id }] : [] };
      }
      if (text.startsWith('UPDATE transactions SET is_internal_transfer = TRUE')) {
        const tx = transactions.find((t) => t.id === params[0]);
        if (tx) {
          tx.is_internal_transfer = true;
          tx.clean_merchant = 'Self Transfer';
          tx.category = 'Internal Transfer';
        }
        return { rows: [] };
      }
      if (text.startsWith('INSERT INTO transactions') && text.includes('ON CONFLICT (mono_tx_id)')) {
        if (transactions.some((t) => t.mono_tx_id === params[2])) {
          return { rows: [] };
        }
        const tx = {
          id: nextId('tx'),
          user_id: params[0],
          account_id: params[1],
          mono_tx_id: params[2],
          amount_kobo: params[3],
          tx_type: params[4],
          raw_narration: params[5],
          clean_merchant: params[6],
          category: params[7],
          payment_source: 'bank',
          is_internal_transfer: params[8],
          tx_date: params[9],
        };
        transactions.push(tx);
        return { rows: [{ id: tx.id }] };
      }
      if (text.startsWith('INSERT INTO transactions') && text.includes("'cash'")) {
        const tx = {
          id: nextId('tx'),
          user_id: params[0],
          account_id: null,
          mono_tx_id: null,
          amount_kobo: params[1],
          tx_type: 'debit',
          raw_narration: params[2],
          clean_merchant: params[2],
          category: params[3],
          payment_source: 'cash',
          is_internal_transfer: false,
          tx_date: params[4],
        };
        transactions.push(tx);
        return { rows: [tx] };
      }
      if (text.startsWith('SELECT t.id, t.amount_kobo')) {
        const rows = transactions
          .filter((t) => t.user_id === params[0])
          .map((t) => {
            const acc = accounts.find((a) => a.id === t.account_id);
            return {
              ...t,
              bank_name: acc ? acc.bank_name : 'Cash Wallet',
              account_mask: acc ? acc.account_mask : null,
            };
          });
        return { rows };
      }
      if (text.includes('GROUP BY category ORDER BY total_kobo DESC')) {
        const totals = new Map();
        for (const t of transactions) {
          if (t.user_id === params[0] && t.tx_type === 'debit' && !t.is_internal_transfer) {
            totals.set(t.category, (totals.get(t.category) || 0) + Number(t.amount_kobo));
          }
        }
        return {
          rows: [...totals.entries()].map(([category, total_kobo]) => ({ category, total_kobo })),
        };
      }
      if (text.startsWith('UPDATE transactions SET category = $1')) {
        const tx = transactions.find((t) => t.id === params[1] && t.user_id === params[2]);
        if (!tx) return { rows: [] };
        tx.category = params[0];
        return {
          rows: [{ id: tx.id, clean_merchant: tx.clean_merchant, category: tx.category }],
        };
      }
      if (text.startsWith('INSERT INTO merchant_rules')) {
        const existing = rules.find((r) => r.user_id === params[0] && r.keyword === params[1]);
        if (existing) {
          existing.category = params[2];
        } else {
          rules.push({ user_id: params[0], keyword: params[1], category: params[2] });
        }
        return { rows: [] };
      }
      if (text.startsWith('INSERT INTO category_budgets')) {
        const existing = budgets.find((b) => b.user_id === params[0] && b.category === params[1]);
        if (existing) {
          existing.monthly_limit_kobo = params[2];
          return { rows: [existing] };
        }
        const budget = {
          id: nextId('bgt'),
          user_id: params[0],
          category: params[1],
          monthly_limit_kobo: params[2],
        };
        budgets.push(budget);
        return { rows: [budget] };
      }
      if (text.startsWith('WITH month_spend AS')) {
        const spendByCat = new Map();
        for (const t of transactions) {
          if (t.user_id === params[0] && t.tx_type === 'debit' && !t.is_internal_transfer) {
            spendByCat.set(t.category, (spendByCat.get(t.category) || 0) + Number(t.amount_kobo));
          }
        }
        return {
          rows: budgets
            .filter((b) => b.user_id === params[0])
            .map((b) => ({
              category: b.category,
              monthly_limit_kobo: b.monthly_limit_kobo,
              spent_kobo: spendByCat.get(b.category) || 0,
            })),
        };
      }

      throw new Error(`Unhandled mock SQL query: ${text}`);
    },
  };
}

describe('Backend API integration routes', () => {
  let server;
  let baseUrl;
  let mockDb;
  let mockFetchImpl;

  before(async () => {
    process.env.ENCRYPTION_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-key-minimum-32-chars';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-key-minimum-32-chars';
    process.env.MONO_SECRET_KEY = 'test_sk_mono';
    process.env.MONO_WEBHOOK_SECRET = 'mono-secret-hook-value';

    mockDb = createMockDb();
    mockFetchImpl = async (url) => {
      if (url.endsWith('/v2/accounts/auth')) {
        return { ok: true, status: 200, json: async () => ({ data: { id: 'mono_acc_gtb_1' } }) };
      }
      if (url.includes('/v2/accounts/mono_acc_gtb_1/transactions')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: 'tx_mono_1',
                amount: 450000,
                type: 'debit',
                narration: 'POS/CHICKEN REPUBLIC VI',
                date: '2026-12-05T10:00:00.000Z',
              },
            ],
          }),
        };
      }
      if (url.includes('/v2/accounts/mono_acc_gtb_1')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              account: {
                institution: { name: 'GTBank' },
                account_number: '0123456789',
                balance: 2500000,
              },
            },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const app = createApp({
      dbPool: mockDb,
      fetchFn: (...args) => mockFetchImpl(...args),
    });

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('registers, logs in, refreshes tokens, and rejects invalid credentials', async () => {
    const root = await fetch(`${baseUrl}/`);
    assert.equal(root.status, 200);
    const rootJson = await root.json();
    assert.equal(rootJson.status, 'ok');

    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);

    process.env.VITE_MONO_PUBLIC_KEY = 'test_pk_runtime_123';
    const cfgRes = await fetch(`${baseUrl}/api/config`);
    assert.equal(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    assert.equal(cfgJson.monoPublicKey, 'test_pk_runtime_123');

    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'Ada@Example.com', password: 'StrongPassword123' }),
    });
    assert.equal(regRes.status, 201);
    const regData = await regRes.json();
    assert.equal(regData.user.email, 'ada@example.com');
    assert.ok(regData.accessToken);
    assert.ok(regData.refreshToken);

    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ada@example.com', password: 'WrongPassword' }),
    });
    assert.equal(badLogin.status, 401);

    const refreshRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: regData.refreshToken }),
    });
    assert.equal(refreshRes.status, 200);
    const refreshed = await refreshRes.json();
    assert.ok(refreshed.accessToken);
  });

  it('links Mono account with encrypted token, logs cash, tracks budgets, and detects self-transfers', async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ada@example.com', password: 'StrongPassword123' }),
    });
    const { accessToken, user } = await loginRes.json();
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    };

    // Exchange Mono code
    const linkRes = await fetch(`${baseUrl}/api/mono/exchange-token`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ code: 'code_sandbox_123' }),
    });
    assert.equal(linkRes.status, 200);
    const linkData = await linkRes.json();
    assert.equal(linkData.bank, 'GTBank');
    assert.equal(linkData.mask, '****6789');

    // Verify Mono Account ID is stored AES-256-GCM encrypted, never plain text
    const storedAcc = mockDb.accounts[0];
    assert.notEqual(storedAcc.mono_account_id_enc, 'mono_acc_gtb_1');
    assert.equal(decryptField(storedAcc.mono_account_id_enc), 'mono_acc_gtb_1');
    assert.equal(storedAcc.mono_account_hash, hashIdentifier('mono_acc_gtb_1'));

    // Log manual cash expense (NGN 4,000 -> 400,000 kobo)
    const cashRes = await fetch(`${baseUrl}/api/transactions/cash`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        amountNaira: 4000,
        merchant: 'Amala Joint',
        category: 'Food & Dining',
      }),
    });
    assert.equal(cashRes.status, 201);

    // Total Food & Dining spend is 4500 + 4000 = 8500 Naira (850,000 kobo).
    // Set monthly budget of 10,000 Naira -> 85% used -> alert80 === true!
    const budgetPut = await fetch(`${baseUrl}/api/budgets`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ category: 'Food & Dining', monthlyLimitNaira: 10000 }),
    });
    assert.equal(budgetPut.status, 200);

    const budgetStatus = await fetch(`${baseUrl}/api/budgets/status`, { headers: authHeaders });
    const budgetJson = await budgetStatus.json();
    assert.equal(budgetJson.budgets[0].percentUsed, 85);
    assert.equal(budgetJson.budgets[0].alert80, true);
    assert.equal(budgetJson.alerts.length, 1);

    // Webhook signature verification: invalid rejected, valid accepted
    const badHook = await fetch(`${baseUrl}/api/mono/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'mono-webhook-secret': 'wrong' },
      body: JSON.stringify({ event: 'mono.events.account_updated' }),
    });
    assert.equal(badHook.status, 401);

    const okHook = await fetch(`${baseUrl}/api/mono/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'mono-webhook-secret': 'mono-secret-hook-value',
      },
      body: JSON.stringify({ event: 'ping' }),
    });
    assert.equal(okHook.status, 200);

    // Second linked bank account receives a matching 450,000 kobo credit 5 minutes later -> self-transfer!
    mockDb.accounts.push({
      id: 'acc-kuda-2',
      user_id: user.id,
      bank_name: 'Kuda Bank',
      account_mask: '****9999',
      mono_account_id_enc: storedAcc.mono_account_id_enc,
      mono_account_hash: hashIdentifier('mono_acc_kuda_2'),
      balance_kobo: 500000,
    });

    const hookFetch = async (url) => {
      if (url.includes('transactions')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: 'tx_kuda_self_1',
                amount: 450000,
                type: 'credit',
                narration: 'NIP/SELF TRANSFER FROM GTB',
                date: '2026-12-05T10:05:00.000Z',
              },
            ],
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ data: { account: { balance: 950000 } } }) };
    };

    const hookResult = await processAccountUpdatedWebhook({
      payload: {
        event: 'mono.events.account_updated',
        data: { account: { _id: 'mono_acc_kuda_2' } },
      },
      dbPool: mockDb,
      fetchFn: hookFetch,
    });

    assert.equal(hookResult.processed, true);
    assert.equal(hookResult.insertedCount, 1);

    const selfTx = mockDb.transactions.find((t) => t.mono_tx_id === 'tx_kuda_self_1');
    assert.equal(selfTx.is_internal_transfer, true);
    assert.equal(selfTx.category, 'Internal Transfer');
  });

  it('serves built frontend SPA on / when staticDir contains index.html and 404 JSON on unknown /api routes', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'monipulse-static-'));
    fs.writeFileSync(path.join(tmpDir, 'index.html'), '<!doctype html><title>NairaExpense</title>');

    const spaApp = createApp({ dbPool: mockDb, staticDir: tmpDir });
    const spaServer = http.createServer(spaApp);
    await new Promise((resolve) => spaServer.listen(0, '127.0.0.1', resolve));

    try {
      const { port } = spaServer.address();
      const spaBase = `http://127.0.0.1:${port}`;

      const homeRes = await fetch(`${spaBase}/`);
      assert.equal(homeRes.status, 200);
      const html = await homeRes.text();
      assert.ok(html.includes('NairaExpense'));

      const missingApi = await fetch(`${spaBase}/api/does-not-exist`);
      assert.equal(missingApi.status, 404);
      const missingJson = await missingApi.json();
      assert.equal(missingJson.error, 'API route not found');
    } finally {
      await new Promise((resolve) => spaServer.close(resolve));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
