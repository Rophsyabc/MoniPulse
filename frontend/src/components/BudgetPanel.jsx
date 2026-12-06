import { useState } from 'react';
import { apiFetch } from '../utils/apiClient';
import { exportTransactionsCsv } from '../utils/exportCsv';
import { formatNairaFromKobo } from '../utils/formatters';

export default function BudgetPanel({
  budgets,
  transactions,
  categories,
  onAuthExpired,
  onRefresh,
}) {
  const [selectedCategory, setSelectedCategory] = useState(categories[0]);
  const [limitNaira, setLimitNaira] = useState('');
  const [saving, setSaving] = useState(false);

  const alerts = budgets.filter((b) => b.alert80 || b.exceeded);

  async function handleSaveBudget(e) {
    e.preventDefault();
    if (!limitNaira) return;
    setSaving(true);
    try {
      const res = await apiFetch(
        '/api/budgets',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            category: selectedCategory,
            monthlyLimitNaira: limitNaira,
          }),
        },
        { onAuthExpired }
      );
      if (res.ok) {
        setLimitNaira('');
        onRefresh();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {alerts.length > 0 && (
        <div className="bg-amber-950/60 border border-amber-500/50 rounded-2xl p-4 space-y-1.5">
          <p className="text-sm font-semibold text-amber-300">Budget Threshold Alerts</p>
          {alerts.map((a) => (
            <p key={a.category} className="text-xs text-amber-100">
              <strong>{a.category}:</strong> {a.percentUsed}% used ({formatNairaFromKobo(a.spentKobo)}{' '}
              of {formatNairaFromKobo(a.monthlyLimitKobo)})
              {a.exceeded ? ' — Limit exceeded!' : ' — Reached 80% warning mark.'}
            </p>
          ))}
        </div>
      )}

      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-200">Monthly Budgets &amp; Export</h2>
          <button
            type="button"
            onClick={() => exportTransactionsCsv(transactions)}
            className="text-xs px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-slate-700"
          >
            Export CSV
          </button>
        </div>

        <form onSubmit={handleSaveBudget} className="flex flex-col sm:flex-row gap-2">
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="p-2.5 rounded-xl bg-slate-800 border border-slate-700 text-sm"
          >
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          <input
            type="number"
            step="1"
            min="1"
            placeholder="Monthly limit (₦)"
            value={limitNaira}
            onChange={(e) => setLimitNaira(e.target.value)}
            className="flex-1 p-2.5 rounded-xl bg-slate-800 border border-slate-700 text-sm"
            required
          />
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-semibold text-sm"
          >
            {saving ? 'Saving...' : 'Set Limit'}
          </button>
        </form>

        {budgets.length > 0 && (
          <div className="space-y-2.5 pt-1">
            {budgets.map((b) => {
              const widthPct = Math.min(100, b.percentUsed);
              const barColor = b.exceeded
                ? 'bg-rose-500'
                : b.alert80
                ? 'bg-amber-400'
                : 'bg-emerald-500';
              return (
                <div key={b.category} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-300">{b.category}</span>
                    <span className="text-slate-400">
                      {formatNairaFromKobo(b.spentKobo)} / {formatNairaFromKobo(b.monthlyLimitKobo)} (
                      {b.percentUsed}%)
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div className={`h-full ${barColor}`} style={{ width: `${widthPct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
