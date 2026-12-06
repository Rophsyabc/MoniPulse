import express from 'express';
import { pool } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';

/**
 * Creates the monthly category budgets router (upsert limit + 80%/100% alert status).
 * @param {{ dbPool?: import('pg').Pool }} [deps]
 */
export function createBudgetsRouter({ dbPool = pool } = {}) {
  const router = express.Router();

  // Set or update a monthly category budget in Naira
  router.put('/', requireAuth, async (req, res) => {
    const { category, monthlyLimitNaira } = req.body ?? {};
    const limitNum = Number(monthlyLimitNaira);

    if (typeof category !== 'string' || !category.trim() || !Number.isFinite(limitNum) || limitNum <= 0) {
      return res.status(400).json({ error: 'Valid category and positive Naira limit are required' });
    }

    const limitKobo = Math.round(limitNum * 100);

    try {
      const result = await dbPool.query(
        `INSERT INTO category_budgets (user_id, category, monthly_limit_kobo)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, category)
         DO UPDATE SET monthly_limit_kobo = EXCLUDED.monthly_limit_kobo, updated_at = NOW()
         RETURNING id, category, monthly_limit_kobo`,
        [req.user.id, category.trim(), limitKobo]
      );

      return res.json({ budget: result.rows[0] });
    } catch (err) {
      console.error('Upsert budget error:', err);
      return res.status(500).json({ error: 'Failed to save budget limit' });
    }
  });

  // Get monthly budget progress & 80% threshold alerts (excluding internal self-transfers)
  router.get('/status', requireAuth, async (req, res) => {
    try {
      const result = await dbPool.query(
        `WITH month_spend AS (
          SELECT category, COALESCE(SUM(amount_kobo), 0)::bigint AS spent_kobo
          FROM transactions
          WHERE user_id = $1
            AND tx_type = 'debit'
            AND is_internal_transfer = FALSE
            AND tx_date >= date_trunc('month', NOW())
          GROUP BY category
        )
        SELECT b.category, b.monthly_limit_kobo,
               COALESCE(m.spent_kobo, 0)::bigint AS spent_kobo
        FROM category_budgets b
        LEFT JOIN month_spend m ON m.category = b.category
        WHERE b.user_id = $1
        ORDER BY b.category ASC`,
        [req.user.id]
      );

      const items = result.rows.map((row) => {
        const limit = Number(row.monthly_limit_kobo);
        const spent = Number(row.spent_kobo);
        const percentUsed = limit > 0 ? Math.round((spent / limit) * 1000) / 10 : 0;

        return {
          category: row.category,
          monthlyLimitKobo: limit,
          spentKobo: spent,
          percentUsed,
          alert80: percentUsed >= 80 && percentUsed < 100,
          exceeded: percentUsed >= 100,
        };
      });

      return res.json({
        budgets: items,
        alerts: items.filter((item) => item.alert80 || item.exceeded),
      });
    } catch (err) {
      console.error('Budget status error:', err);
      return res.status(500).json({ error: 'Failed to fetch budget status' });
    }
  });

  return router;
}

export default createBudgetsRouter();
