import express from 'express';
import { pool } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { CATEGORIES } from '../utils/categorizer.js';

/**
 * Creates the transactions router (feed, manual cash logging, category overrides).
 * @param {{ dbPool?: import('pg').Pool }} [deps]
 */
export function createTransactionsRouter({ dbPool = pool } = {}) {
  const router = express.Router();

  // Fetch recent bank + cash transactions and current-month debit totals by category
  router.get('/', requireAuth, async (req, res) => {
    const requestedLimit = Number(req.query.limit || 100);
    const safeLimit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 500)
      : 100;

    try {
      const txRes = await dbPool.query(
        `SELECT t.id, t.amount_kobo, t.tx_type, t.raw_narration, t.clean_merchant,
                t.category, t.payment_source, t.is_internal_transfer, t.tx_date,
                COALESCE(a.bank_name, 'Cash Wallet') AS bank_name,
                a.account_mask
         FROM transactions t
         LEFT JOIN connected_accounts a ON a.id = t.account_id
         WHERE t.user_id = $1
         ORDER BY t.tx_date DESC
         LIMIT $2`,
        [req.user.id, safeLimit]
      );

      const summaryRes = await dbPool.query(
        `SELECT category, COALESCE(SUM(amount_kobo), 0)::bigint AS total_kobo
         FROM transactions
         WHERE user_id = $1
           AND tx_type = 'debit'
           AND is_internal_transfer = FALSE
           AND tx_date >= date_trunc('month', NOW())
         GROUP BY category
         ORDER BY total_kobo DESC`,
        [req.user.id]
      );

      return res.json({
        transactions: txRes.rows,
        monthlyByCategory: summaryRes.rows,
      });
    } catch (err) {
      console.error('Fetch transactions error:', err);
      return res.status(500).json({ error: 'Failed to load transactions' });
    }
  });

  // Log a manual Naira cash expense alongside synced bank transactions
  router.post('/cash', requireAuth, async (req, res) => {
    const { amountNaira, merchant, category, txDate } = req.body ?? {};
    const numericAmount = Number(amountNaira);

    if (
      !Number.isFinite(numericAmount) ||
      numericAmount <= 0 ||
      typeof merchant !== 'string' ||
      !merchant.trim()
    ) {
      return res.status(400).json({ error: 'Valid Naira amount and description are required' });
    }

    const parsedDate = txDate ? new Date(txDate) : new Date();
    if (Number.isNaN(parsedDate.getTime())) {
      return res.status(400).json({ error: 'Invalid transaction date' });
    }

    const amountKobo = Math.round(numericAmount * 100);
    const trimmedMerchant = merchant.trim().slice(0, 150);
    const safeCategory = CATEGORIES.includes(category) ? category : 'Food & Dining';

    try {
      const result = await dbPool.query(
        `INSERT INTO transactions
         (user_id, amount_kobo, tx_type, raw_narration, clean_merchant, category, payment_source, tx_date)
         VALUES ($1, $2, 'debit', $3, $3, $4, 'cash', $5)
         RETURNING id, amount_kobo, tx_type, clean_merchant, category, payment_source, tx_date`,
        [req.user.id, amountKobo, trimmedMerchant, safeCategory, parsedDate.toISOString()]
      );

      return res.status(201).json({ transaction: result.rows[0] });
    } catch (err) {
      console.error('Manual cash insert error:', err);
      return res.status(500).json({ error: 'Failed to save cash expense' });
    }
  });

  // Update transaction category and optionally learn a reusable merchant rule
  router.patch('/:id/category', requireAuth, async (req, res) => {
    const { category, saveRule = true } = req.body ?? {};
    if (typeof category !== 'string' || !category.trim()) {
      return res.status(400).json({ error: 'Category is required' });
    }

    const trimmedCategory = category.trim();

    try {
      const updated = await dbPool.query(
        `UPDATE transactions
         SET category = $1
         WHERE id = $2 AND user_id = $3
         RETURNING id, clean_merchant, category`,
        [trimmedCategory, req.params.id, req.user.id]
      );

      if (updated.rows.length === 0) {
        return res.status(404).json({ error: 'Transaction not found' });
      }

      const merchant = updated.rows[0].clean_merchant;
      if (saveRule && merchant && merchant !== 'Self Transfer') {
        await dbPool.query(
          `INSERT INTO merchant_rules (user_id, keyword, category)
           VALUES ($1, $2, $3)
           ON CONFLICT (user_id, keyword)
           DO UPDATE SET category = EXCLUDED.category`,
          [req.user.id, merchant.toUpperCase().slice(0, 100), trimmedCategory]
        );
      }

      return res.json({ transaction: updated.rows[0] });
    } catch (err) {
      console.error('Update category error:', err);
      return res.status(500).json({ error: 'Failed to update category' });
    }
  });

  return router;
}

export default createTransactionsRouter();
