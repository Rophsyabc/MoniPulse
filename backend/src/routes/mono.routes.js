import express from 'express';
import crypto from 'node:crypto';
import { pool } from '../config/db.js';
import { decryptField, encryptField, hashIdentifier } from '../utils/crypto.js';
import { categorizeTransaction } from '../utils/categorizer.js';
import { requireAuth } from '../middleware/auth.js';

const MONO_API_BASE = 'https://api.withmono.com/v2';

function monoHeaders(extra = {}) {
  return {
    Accept: 'application/json',
    'mono-sec-key': process.env.MONO_SECRET_KEY || '',
    ...extra,
  };
}

/**
 * Constant-time comparison of Mono's mono-webhook-secret header against MONO_WEBHOOK_SECRET.
 * @param {string | undefined} signature
 * @param {string | undefined} expected
 * @returns {boolean}
 */
export function verifyWebhookSignature(signature, expected) {
  if (typeof signature !== 'string' || typeof expected !== 'string' || !signature || !expected) {
    return false;
  }
  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * Pulls latest balance and transactions from Mono v2 for a linked account,
 * deduplicates by mono_tx_id, detects 15-minute cross-account self-transfers,
 * and categorizes remaining transactions.
 */
export async function syncMonoAccountTransactions({
  dbPool = pool,
  fetchFn = fetch,
  monoAccountId,
  localAccountId,
  userId,
  realtime = false,
  categorizer = categorizeTransaction,
}) {
  let latestBalanceKobo = null;
  const syncHeaders = realtime ? monoHeaders({ 'x-realtime': 'true' }) : monoHeaders();

  const infoRes = await fetchFn(`${MONO_API_BASE}/accounts/${encodeURIComponent(monoAccountId)}`, {
    headers: syncHeaders,
  });

  if (infoRes.ok) {
    const infoJson = await infoRes.json();
    const balance = infoJson?.data?.account?.balance;
    if (typeof balance === 'number' && Number.isFinite(balance)) {
      latestBalanceKobo = Math.round(balance);
    }
  }

  const txRes = await fetchFn(
    `${MONO_API_BASE}/accounts/${encodeURIComponent(monoAccountId)}/transactions?limit=25`,
    { headers: syncHeaders }
  );

  if (!txRes.ok) {
    throw new Error(`Mono transactions request failed with HTTP ${txRes.status}`);
  }

  const txJson = await txRes.json();
  const transactions = Array.isArray(txJson?.data) ? txJson.data : [];
  const rulesRes = await dbPool.query(
    'SELECT keyword, category FROM merchant_rules WHERE user_id = $1',
    [userId]
  );

  let insertedCount = 0;

  for (const tx of transactions) {
    const monoTxId = tx?.id || tx?._id;
    if (!monoTxId) continue;

    const exists = await dbPool.query('SELECT 1 FROM transactions WHERE mono_tx_id = $1', [
      monoTxId,
    ]);
    if (exists.rows.length > 0) continue;

    const amountKobo = Math.round(Number(tx.amount || 0));
    const txType = tx.type === 'debit' ? 'debit' : 'credit';
    const oppositeType = txType === 'debit' ? 'credit' : 'debit';
    const txDate = tx.date ? new Date(tx.date).toISOString() : new Date().toISOString();

    // Detect self-transfer: opposite tx_type with exact same amount within 15 minutes on another linked account
    const selfTransferCheck = await dbPool.query(
      `SELECT id FROM transactions
       WHERE user_id = $1
         AND account_id IS NOT NULL
         AND account_id != $2
         AND tx_type = $3
         AND amount_kobo = $4
         AND ABS(EXTRACT(EPOCH FROM (tx_date - $5::timestamptz))) <= 900
       LIMIT 1`,
      [userId, localAccountId, oppositeType, amountKobo, txDate]
    );

    const isInternal = selfTransferCheck.rows.length > 0;
    if (isInternal) {
      await dbPool.query(
        `UPDATE transactions
         SET is_internal_transfer = TRUE,
             clean_merchant = 'Self Transfer',
             category = 'Internal Transfer'
         WHERE id = $1`,
        [selfTransferCheck.rows[0].id]
      );
    }

    const { merchant, category } = isInternal
      ? { merchant: 'Self Transfer', category: 'Internal Transfer' }
      : await categorizer(tx.narration || '', rulesRes.rows);

    const insertRes = await dbPool.query(
      `INSERT INTO transactions
       (user_id, account_id, mono_tx_id, amount_kobo, tx_type, raw_narration, clean_merchant, category, payment_source, is_internal_transfer, tx_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'bank', $9, $10)
       ON CONFLICT (mono_tx_id) DO NOTHING
       RETURNING id`,
      [
        userId,
        localAccountId,
        monoTxId,
        amountKobo,
        txType,
        tx.narration || merchant,
        merchant,
        category,
        isInternal,
        txDate,
      ]
    );

    if (insertRes.rows.length > 0) {
      insertedCount += 1;
    }
  }

  await dbPool.query(
    `UPDATE connected_accounts
     SET balance_kobo = COALESCE($1, balance_kobo),
         last_synced_at = NOW()
     WHERE id = $2`,
    [latestBalanceKobo, localAccountId]
  );

  return {
    insertedCount,
    balanceKobo: latestBalanceKobo,
  };
}

/**
 * Processes a Mono `mono.events.account_updated` webhook payload.
 */
export async function processAccountUpdatedWebhook({
  payload,
  dbPool = pool,
  fetchFn = fetch,
  categorizer = categorizeTransaction,
}) {
  const { event, data } = payload ?? {};
  const monoAccountId = data?.account?._id || data?.account?.id;

  if (event !== 'mono.events.account_updated' || !monoAccountId) {
    return { processed: false };
  }

  const hashedId = hashIdentifier(monoAccountId);
  const accResult = await dbPool.query(
    'SELECT id, user_id FROM connected_accounts WHERE mono_account_hash = $1',
    [hashedId]
  );
  if (accResult.rows.length === 0) {
    return { processed: false };
  }

  const { id: localAccountId, user_id: userId } = accResult.rows[0];
  const syncResult = await syncMonoAccountTransactions({
    dbPool,
    fetchFn,
    monoAccountId,
    localAccountId,
    userId,
    realtime: false,
    categorizer,
  });

  return { processed: true, ...syncResult };
}

/**
 * Creates the Mono Connect bank linking, manual sync, and webhook router.
 * @param {{ dbPool?: import('pg').Pool, fetchFn?: typeof fetch, categorizer?: typeof categorizeTransaction }} [deps]
 */
export function createMonoRouter({
  dbPool = pool,
  fetchFn = fetch,
  categorizer = categorizeTransaction,
} = {}) {
  const router = express.Router();

  // List user's connected Nigerian bank accounts (never exposing encrypted Mono IDs)
  router.get('/accounts', requireAuth, async (req, res) => {
    try {
      const result = await dbPool.query(
        `SELECT id, bank_name, account_mask, balance_kobo, last_synced_at, created_at
         FROM connected_accounts
         WHERE user_id = $1
         ORDER BY created_at DESC`,
        [req.user.id]
      );
      return res.json({ accounts: result.rows });
    } catch (err) {
      console.error('Fetch connected accounts error:', err);
      return res.status(500).json({ error: 'Failed to load connected bank accounts' });
    }
  });

  // Exchange temporary Mono Connect code for permanent account ID and store AES-256-GCM encrypted
  router.post('/exchange-token', requireAuth, async (req, res) => {
    const { code } = req.body ?? {};
    if (typeof code !== 'string' || !code.trim()) {
      return res.status(400).json({ error: 'Mono code is required' });
    }

    try {
      const authRes = await fetchFn(`${MONO_API_BASE}/accounts/auth`, {
        method: 'POST',
        headers: monoHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ code: code.trim() }),
      });

      const authData = await authRes.json();
      const monoAccountId = authData?.data?.id || authData?.id;
      if (!authRes.ok || !monoAccountId) {
        return res.status(400).json({ error: authData?.message || 'Failed to verify Mono code' });
      }

      const infoRes = await fetchFn(
        `${MONO_API_BASE}/accounts/${encodeURIComponent(monoAccountId)}`,
        { headers: monoHeaders() }
      );
      const infoData = await infoRes.json();
      const account = infoData?.data?.account;

      const encryptedId = encryptField(monoAccountId);
      const hashedId = hashIdentifier(monoAccountId);
      const bankName = account?.institution?.name || 'Nigerian Bank';
      const accountNum = account?.account_number || account?.accountNumber;
      const mask = accountNum ? `****${String(accountNum).slice(-4)}` : '****';
      const balanceKobo = Math.round(Number(account?.balance || 0));

      const existing = await dbPool.query(
        'SELECT id, user_id FROM connected_accounts WHERE mono_account_hash = $1',
        [hashedId]
      );

      let localAccountId;
      if (existing.rows.length > 0) {
        if (existing.rows[0].user_id !== req.user.id) {
          return res.status(409).json({ error: 'Bank account is already linked to another user' });
        }
        localAccountId = existing.rows[0].id;
        await dbPool.query(
          `UPDATE connected_accounts
           SET balance_kobo = $1, last_synced_at = NOW()
           WHERE id = $2`,
          [balanceKobo, localAccountId]
        );
      } else {
        const inserted = await dbPool.query(
          `INSERT INTO connected_accounts
           (user_id, bank_name, account_mask, mono_account_id_enc, mono_account_hash, balance_kobo)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [req.user.id, bankName, mask, encryptedId, hashedId, balanceKobo]
        );
        localAccountId = inserted.rows[0].id;
      }

      // Trigger initial transaction fetch non-fatally so newly linked cards show history immediately
      try {
        await syncMonoAccountTransactions({
          dbPool,
          fetchFn,
          monoAccountId,
          localAccountId,
          userId: req.user.id,
          realtime: false,
          categorizer,
        });
      } catch (syncErr) {
        console.warn('Initial Mono sync deferred to webhook:', syncErr.message);
      }

      return res.json({
        success: true,
        accountId: localAccountId,
        bank: bankName,
        mask,
        balanceKobo,
      });
    } catch (err) {
      console.error('Mono Exchange Error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Manual real-time sync for an individual linked bank card (handles Nigerian bank sync delays)
  router.post('/accounts/:id/sync', requireAuth, async (req, res) => {
    try {
      const accResult = await dbPool.query(
        `SELECT id, bank_name, account_mask, mono_account_id_enc
         FROM connected_accounts
         WHERE id = $1 AND user_id = $2`,
        [req.params.id, req.user.id]
      );
      if (accResult.rows.length === 0) {
        return res.status(404).json({ error: 'Connected bank account not found' });
      }

      const account = accResult.rows[0];
      const monoAccountId = decryptField(account.mono_account_id_enc);

      const result = await syncMonoAccountTransactions({
        dbPool,
        fetchFn,
        monoAccountId,
        localAccountId: account.id,
        userId: req.user.id,
        realtime: true,
        categorizer,
      });

      return res.json({
        success: true,
        bank: account.bank_name,
        mask: account.account_mask,
        ...result,
      });
    } catch (err) {
      console.error('Manual Mono sync error:', err);
      return res.status(502).json({ error: 'Failed to refresh sync from bank' });
    }
  });

  // Mono webhook receiver with timing-safe signature validation
  router.post('/webhook', (req, res) => {
    const signature = req.headers['mono-webhook-secret'];
    const expected = process.env.MONO_WEBHOOK_SECRET;

    if (!verifyWebhookSignature(signature, expected)) {
      return res.status(401).send('Invalid webhook signature');
    }

    // Acknowledge receipt immediately so Mono does not retry on slow categorizer calls
    res.status(200).send('OK');

    processAccountUpdatedWebhook({
      payload: req.body,
      dbPool,
      fetchFn,
      categorizer,
    }).catch((err) => {
      console.error('Webhook processing error:', err);
    });

    return undefined;
  });

  return router;
}

export default createMonoRouter();
