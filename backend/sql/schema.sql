-- NairaExpense Complete PostgreSQL Schema (Supabase / AWS RDS / PostgreSQL 14+)
-- Includes users, encrypted Mono bank accounts, bank + cash transactions,
-- custom merchant learning rules, and monthly category budgets.

-- 1. Users Table
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL, -- Argon2id hash
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Connected Nigerian Bank Accounts (Mono)
CREATE TABLE IF NOT EXISTS connected_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bank_name VARCHAR(100) NOT NULL,
  account_mask VARCHAR(20), -- e.g., "****1234"
  mono_account_id_enc TEXT NOT NULL, -- AES-256-GCM encrypted Mono ID (iv:authTag:ciphertext)
  mono_account_hash VARCHAR(64) UNIQUE NOT NULL, -- SHA-256 hash for fast webhook lookup
  balance_kobo BIGINT DEFAULT 0, -- Store Naira in Kobo (integers avoid float bugs)
  last_synced_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Transactions Table (Bank + Manual Cash Expenses)
CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID REFERENCES connected_accounts(id) ON DELETE CASCADE, -- NULL for manual cash entries
  mono_tx_id VARCHAR(100) UNIQUE, -- NULL for manual cash entries; prevents duplicate bank inserts
  amount_kobo BIGINT NOT NULL, -- Stored in Kobo (e.g., NGN 5,000 = 500000)
  tx_type VARCHAR(10) CHECK (tx_type IN ('debit', 'credit')) NOT NULL,
  raw_narration TEXT NOT NULL,
  clean_merchant VARCHAR(150),
  category VARCHAR(50) DEFAULT 'Uncategorized',
  payment_source VARCHAR(20) DEFAULT 'bank' CHECK (payment_source IN ('bank', 'cash')),
  is_internal_transfer BOOLEAN DEFAULT FALSE,
  tx_date TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Custom Merchant Rules (Learns from user's manual category overrides)
CREATE TABLE IF NOT EXISTS merchant_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  keyword VARCHAR(100) NOT NULL, -- e.g., "CHICKEN REPUBLIC"
  category VARCHAR(50) NOT NULL,
  UNIQUE(user_id, keyword)
);

-- 5. Monthly Category Budgets
CREATE TABLE IF NOT EXISTS category_budgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category VARCHAR(50) NOT NULL,
  monthly_limit_kobo BIGINT NOT NULL CHECK (monthly_limit_kobo > 0),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, category)
);

CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, tx_date DESC);
CREATE INDEX IF NOT EXISTS idx_tx_self_transfer ON transactions(user_id, amount_kobo, tx_date);
CREATE INDEX IF NOT EXISTS idx_accounts_user ON connected_accounts(user_id);
