import { useCallback, useEffect, useMemo, useState } from 'react';
import Connect from '@mono.co/connect.js';
import { CATEGORIES } from './constants/categories';
import { API_URL, apiFetch } from './utils/apiClient';
import { formatNairaFromKobo } from './utils/formatters';
import { clearSession, getSession, saveSession } from './utils/tokenStorage';
import { useBiometricLock } from './hooks/useBiometricLock';
import CashExpenseModal from './components/CashExpenseModal';
import BudgetPanel from './components/BudgetPanel';
import LinkedAccountsSection from './components/LinkedAccountsSection';

const INITIAL_MONO_PUBLIC_KEY = import.meta.env.VITE_MONO_PUBLIC_KEY || '';

export default function App() {
  const [monoPublicKey, setMonoPublicKey] = useState(INITIAL_MONO_PUBLIC_KEY);
  const [sessionReady, setSessionReady] = useState(false);
  const [token, setToken] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [authMode, setAuthMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [accounts, setAccounts] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [summary, setSummary] = useState([]);
  const [budgets, setBudgets] = useState([]);
  const [statusMsg, setStatusMsg] = useState('');
  const [isCashModalOpen, setIsCashModalOpen] = useState(false);

  // Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState('ALL');

  const handleLogout = useCallback(async () => {
    await clearSession();
    setToken('');
    setUserEmail('');
    setAccounts([]);
    setTransactions([]);
    setSummary([]);
    setBudgets([]);
  }, []);

  useEffect(() => {
    getSession().then((session) => {
      if (session.accessToken) {
        setToken(session.accessToken);
        setUserEmail(session.email || '');
      }
      setSessionReady(true);
    });
  }, []);

  const { isLocked, unlockApp } = useBiometricLock(Boolean(token));

  const refreshAllData = useCallback(async () => {
    const authOpts = { onAuthExpired: handleLogout };
    const [accRes, txRes, budgetRes] = await Promise.all([
      apiFetch('/api/mono/accounts', {}, authOpts),
      apiFetch('/api/transactions', {}, authOpts),
      apiFetch('/api/budgets/status', {}, authOpts),
    ]);

    if (accRes.ok) {
      const accData = await accRes.json();
      setAccounts(accData.accounts || []);
    }
    if (txRes.ok) {
      const txData = await txRes.json();
      setTransactions(txData.transactions || []);
      setSummary(txData.monthlyByCategory || []);
    }
    if (budgetRes.ok) {
      const budgetData = await budgetRes.json();
      setBudgets(budgetData.budgets || []);
    }
  }, [handleLogout]);

  useEffect(() => {
    if (!monoPublicKey) {
      fetch(`${API_URL}/api/config`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.monoPublicKey) setMonoPublicKey(data.monoPublicKey);
        })
        .catch(() => {});
    }
  }, [monoPublicKey]);

  useEffect(() => {
    if (token) {
      refreshAllData();
    }
  }, [token, refreshAllData]);

  async function handleAuthSubmit(e) {
    e.preventDefault();
    setStatusMsg('');

    const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
    const res = await fetch(`${API_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatusMsg(data.error || 'Authentication failed');
      return;
    }

    const signedInEmail = data.user?.email || email.trim().toLowerCase();
    await saveSession({
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      email: signedInEmail,
    });
    setUserEmail(signedInEmail);
    setToken(data.accessToken);
  }

  function handleConnectBank() {
    const ConnectCtor =
      typeof Connect === 'function' ? Connect : Connect?.default || window.Connect;
    if (typeof ConnectCtor !== 'function') {
      setStatusMsg('Mono Connect SDK could not be initialized');
      return;
    }
    if (!monoPublicKey) {
      setStatusMsg('Configure VITE_MONO_PUBLIC_KEY or MONO_PUBLIC_KEY first');
      return;
    }

    const monoInstance = new ConnectCtor({
      key: monoPublicKey,
      scope: 'auth',
      ...(userEmail
        ? {
            data: {
              customer: {
                name: userEmail.split('@')[0],
                email: userEmail,
              },
            },
          }
        : {}),
      onSuccess: async ({ code }) => {
        setStatusMsg('Linking Nigerian bank account...');
        const res = await apiFetch(
          '/api/mono/exchange-token',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code }),
          },
          { onAuthExpired: handleLogout }
        );
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          setStatusMsg(`Connected ${data.bank} (${data.mask})`);
          refreshAllData();
        } else {
          setStatusMsg(data.error || 'Failed to link bank account');
        }
      },
      onClose: () => setStatusMsg('Bank linking cancelled'),
    });

    monoInstance.setup();
    monoInstance.open();
  }

  async function handleCategoryChange(txId, newCategory) {
    const res = await apiFetch(
      `/api/transactions/${txId}/category`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: newCategory, saveRule: true }),
      },
      { onAuthExpired: handleLogout }
    );

    if (res.ok) {
      setTransactions((prev) =>
        prev.map((tx) => (tx.id === txId ? { ...tx, category: newCategory } : tx))
      );
      refreshAllData();
    }
  }

  const filteredTransactions = useMemo(() => {
    return transactions.filter((tx) => {
      const matchesCategory =
        selectedCategoryFilter === 'ALL' || tx.category === selectedCategoryFilter;
      const txSource = tx.payment_source || (tx.account_mask ? 'bank' : 'cash');
      const matchesSource = sourceFilter === 'ALL' || txSource === sourceFilter;
      const haystack = `${tx.clean_merchant || ''} ${tx.raw_narration || ''} ${tx.bank_name || ''}`.toLowerCase();
      const matchesSearch =
        !searchQuery.trim() || haystack.includes(searchQuery.trim().toLowerCase());
      return matchesCategory && matchesSource && matchesSearch;
    });
  }, [transactions, selectedCategoryFilter, sourceFilter, searchQuery]);

  if (!sessionReady) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-400 flex items-center justify-center p-4 text-sm">
        Loading NairaExpense...
      </div>
    );
  }

  if (!token) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-4">
        <form
          onSubmit={handleAuthSubmit}
          className="w-full max-w-sm bg-slate-900 border border-slate-800 p-6 rounded-2xl space-y-4"
        >
          <h1 className="text-xl font-bold">
            NairaExpense {authMode === 'register' ? 'Create Account' : 'Sign In'}
          </h1>
          {statusMsg && <p className="text-sm text-amber-400">{statusMsg}</p>}
          <input
            type="email"
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full p-3 rounded-xl bg-slate-800 border border-slate-700"
            required
          />
          <input
            type="password"
            placeholder="Password (8+ characters)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full p-3 rounded-xl bg-slate-800 border border-slate-700"
            required
          />
          <button
            type="submit"
            className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold"
          >
            {authMode === 'register' ? 'Register' : 'Sign In'}
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthMode((m) => (m === 'login' ? 'register' : 'login'));
              setStatusMsg('');
            }}
            className="w-full text-xs text-slate-400 hover:text-white"
          >
            {authMode === 'register'
              ? 'Already have an account? Sign in'
              : 'Need an account? Register'}
          </button>
        </form>
      </div>
    );
  }

  if (isLocked) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6 space-y-4">
        <h2 className="text-xl font-bold">NairaExpense Locked</h2>
        <p className="text-sm text-slate-400 text-center">
          Authenticate with your fingerprint or device PIN to view your expenses.
        </p>
        <button
          onClick={unlockApp}
          className="px-6 py-3 rounded-xl bg-emerald-500 text-slate-950 font-semibold"
        >
          Unlock App
        </button>
      </div>
    );
  }

  const totalSpendKobo = summary.reduce((acc, item) => acc + Number(item.total_kobo), 0);

  return (
    <div className="min-h-screen bg-slate-950 text-white p-4 pb-24 max-w-2xl mx-auto space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-slate-400">This Month&apos;s Spend (Excl. Self-Transfers)</p>
          <h1 className="text-2xl font-bold text-emerald-400">
            {formatNairaFromKobo(totalSpendKobo)}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsCashModalOpen(true)}
            className="px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sm font-medium"
          >
            + Cash
          </button>
          <button
            type="button"
            onClick={handleConnectBank}
            className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm"
          >
            + Link Bank
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="px-3 py-2.5 rounded-xl text-xs text-slate-400 hover:text-rose-400"
          >
            Logout
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="text-xs bg-slate-900 border border-slate-800 p-3 rounded-xl text-emerald-300">
          {statusMsg}
        </div>
      )}

      {/* Linked Bank Accounts + Manual Refresh Sync */}
      <LinkedAccountsSection
        accounts={accounts}
        onAuthExpired={handleLogout}
        onSynced={refreshAllData}
        onStatus={setStatusMsg}
      />

      {/* Monthly Category Breakdown */}
      {summary.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {summary.map((item) => (
            <div key={item.category} className="bg-slate-900 p-3 rounded-xl border border-slate-800">
              <p className="text-xs text-slate-400 truncate">{item.category}</p>
              <p className="text-base font-semibold mt-1">
                {formatNairaFromKobo(item.total_kobo)}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Budgets, 80% Alerts & CSV Export */}
      <BudgetPanel
        budgets={budgets}
        transactions={filteredTransactions}
        categories={CATEGORIES}
        onAuthExpired={handleLogout}
        onRefresh={refreshAllData}
      />

      {/* Filter & Search Controls */}
      <div className="space-y-2">
        <input
          type="text"
          placeholder="Search merchant, narration, or bank..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full p-2.5 rounded-xl bg-slate-800 border border-slate-700 text-sm"
        />
        <div className="flex gap-2">
          <select
            value={selectedCategoryFilter}
            onChange={(e) => setSelectedCategoryFilter(e.target.value)}
            className="flex-1 p-2.5 rounded-xl bg-slate-800 border border-slate-700 text-sm"
          >
            <option value="ALL">All Categories</option>
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
            <option value="Internal Transfer">Internal Transfer</option>
          </select>
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="p-2.5 rounded-xl bg-slate-800 border border-slate-700 text-sm"
          >
            <option value="ALL">Bank &amp; Cash</option>
            <option value="bank">Bank Only</option>
            <option value="cash">Cash Only</option>
          </select>
        </div>
      </div>

      {/* Transaction Feed */}
      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-slate-300">
          Transactions ({filteredTransactions.length})
        </h2>
        {filteredTransactions.length === 0 ? (
          <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 text-center text-sm text-slate-400">
            No matching transactions found.
          </div>
        ) : (
          filteredTransactions.map((tx) => (
            <div
              key={tx.id}
              className="bg-slate-900 p-3.5 rounded-xl border border-slate-800 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="font-medium truncate">{tx.clean_merchant || tx.raw_narration}</p>
                <p className="text-xs text-slate-400 truncate">
                  {tx.bank_name} {tx.account_mask || ''} •{' '}
                  {new Date(tx.tx_date).toLocaleDateString('en-NG')}
                </p>
              </div>
              <div className="flex flex-col items-end gap-1 shrink-0">
                <span
                  className={`font-semibold text-sm ${
                    tx.tx_type === 'debit' ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {tx.tx_type === 'debit' ? '-' : '+'}
                  {formatNairaFromKobo(tx.amount_kobo)}
                </span>
                {tx.is_internal_transfer ? (
                  <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                    Internal Transfer
                  </span>
                ) : (
                  <select
                    value={tx.category}
                    onChange={(e) => handleCategoryChange(tx.id, e.target.value)}
                    className="text-xs bg-slate-800 border border-slate-700 rounded px-2 py-1"
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <CashExpenseModal
        isOpen={isCashModalOpen}
        onClose={() => setIsCashModalOpen(false)}
        onSaved={refreshAllData}
        onAuthExpired={handleLogout}
        categories={CATEGORIES}
      />
    </div>
  );
}
