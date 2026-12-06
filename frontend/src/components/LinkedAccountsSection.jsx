import { useState } from 'react';
import { apiFetch } from '../utils/apiClient';
import { formatNairaFromKobo, formatRelativeSync } from '../utils/formatters';

export default function LinkedAccountsSection({
  accounts,
  onAuthExpired,
  onSynced,
  onStatus,
}) {
  const [syncingId, setSyncingId] = useState(null);

  if (accounts.length === 0) {
    return null;
  }

  async function handleRefreshSync(accountId) {
    setSyncingId(accountId);
    onStatus('Refreshing bank data via Mono...');
    try {
      const res = await apiFetch(
        `/api/mono/accounts/${accountId}/sync`,
        { method: 'POST' },
        { onAuthExpired }
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        onStatus(
          `Synced ${data.bank} (${data.mask}) — ${data.insertedCount ?? 0} new transaction(s)`
        );
        onSynced();
      } else {
        onStatus(data.error || 'Bank sync failed — Nigerian bank API may be temporarily slow');
      }
    } catch {
      onStatus('Network error during manual bank sync');
    } finally {
      setSyncingId(null);
    }
  }

  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold text-slate-300">Linked Nigerian Banks</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {accounts.map((acc) => (
          <div
            key={acc.id}
            className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 flex items-center justify-between gap-3"
          >
            <div className="min-w-0">
              <p className="font-semibold text-sm truncate">
                {acc.bank_name}{' '}
                <span className="text-slate-400 font-normal">{acc.account_mask}</span>
              </p>
              <p className="text-base font-bold text-emerald-400 mt-0.5">
                {formatNairaFromKobo(acc.balance_kobo)}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Last synced: {formatRelativeSync(acc.last_synced_at)}
              </p>
            </div>
            <button
              type="button"
              disabled={syncingId === acc.id}
              onClick={() => handleRefreshSync(acc.id)}
              className="shrink-0 text-xs px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-200 font-medium"
            >
              {syncingId === acc.id ? 'Syncing...' : 'Refresh Sync'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
