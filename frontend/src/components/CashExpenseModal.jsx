import { useState } from 'react';
import { apiFetch } from '../utils/apiClient';

export default function CashExpenseModal({
  isOpen,
  onClose,
  onSaved,
  onAuthExpired,
  categories,
}) {
  const [amountNaira, setAmountNaira] = useState('');
  const [merchant, setMerchant] = useState('');
  const [category, setCategory] = useState(categories[0]);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!isOpen) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    setErrorMsg('');

    try {
      const res = await apiFetch(
        '/api/transactions/cash',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ amountNaira, merchant, category }),
        },
        { onAuthExpired }
      );

      if (res.ok) {
        setAmountNaira('');
        setMerchant('');
        onSaved();
        onClose();
      } else {
        const data = await res.json().catch(() => ({}));
        setErrorMsg(data.error || 'Failed to save cash expense');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/75 flex items-end sm:items-center justify-center p-4 z-50">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
      >
        <div className="flex justify-between items-center">
          <h3 className="font-bold text-lg">Log Cash Expense</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white text-sm"
          >
            Close
          </button>
        </div>

        {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}

        <div>
          <label className="text-xs text-slate-400">Amount (₦)</label>
          <input
            type="number"
            step="0.01"
            min="1"
            placeholder="e.g. 2500"
            value={amountNaira}
            onChange={(e) => setAmountNaira(e.target.value)}
            className="w-full mt-1 p-3 rounded-xl bg-slate-800 border border-slate-700"
            required
          />
        </div>

        <div>
          <label className="text-xs text-slate-400">What did you spend on?</label>
          <input
            type="text"
            placeholder="e.g. Amala joint, Bike fare, Fuel"
            value={merchant}
            onChange={(e) => setMerchant(e.target.value)}
            className="w-full mt-1 p-3 rounded-xl bg-slate-800 border border-slate-700"
            required
          />
        </div>

        <div>
          <label className="text-xs text-slate-400">Category</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full mt-1 p-3 rounded-xl bg-slate-800 border border-slate-700"
          >
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-semibold"
        >
          {saving ? 'Saving...' : 'Save Cash Expense'}
        </button>
      </form>
    </div>
  );
}
