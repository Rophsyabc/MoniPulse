# NairaExpense (MoniPulse)

Full-stack Nigerian bank & cash expense tracker built with **React + Vite + Tailwind CSS**, **Capacitor Android**, **Mono Connect JS SDK (v2)**, **Node.js + Express**, **PostgreSQL (AWS RDS)**, and **Gemini 2.5 Flash**.

## Architecture

- **Frontend (`frontend/`)**: React + Vite + Tailwind CSS wrapped with `@capacitor/android` (`androidScheme: "https"`).
  - Mono Connect bank linking (`@mono.co/connect.js` v2)
  - Android biometric lock (`@aparajita/capacitor-biometric-auth` + `@capacitor/app`)
  - Capacitor `Preferences` session storage + automatic JWT refresh
  - Linked bank cards with `"Last synced"` timestamps and manual `"Refresh Sync"` button
  - Manual Naira cash expense logging
  - Monthly category budgets with 80% / 100% alert banners & progress bars
  - Search/category/source filters + CSV statement export (web download & native Android share sheet)
- **Backend (`backend/`)**: Express REST API deployed via Docker on AWS App Runner / ECS Fargate with AWS RDS PostgreSQL.
  - **Auth**: Argon2id (`argon2`) + HS256 Access/Refresh JWTs (`jose`) + Helmet + Rate Limiting
  - **Encryption**: AES-256-GCM (`node:crypto`) for Mono Account IDs + SHA-256 indexed lookups + RDS SSL
  - **Mono Pipeline**: Code exchange (`/api/mono/exchange-token`), manual real-time sync (`x-realtime: true`), timing-safe webhook signature check (`mono-webhook-secret`), deduplication (`mono_tx_id`), 15-minute cross-account self-transfer detection, Nigerian narration cleaner, user `merchant_rules`, and Gemini 2.5 Flash fallback (`@google/genai`)

---

## 1. Database Setup (PostgreSQL / AWS RDS)

Run `backend/sql/schema.sql` against your PostgreSQL database:

```bash
psql "$DATABASE_URL" -f backend/sql/schema.sql
```

## 2. Backend Local Setup

```bash
cd backend
cp .env.example .env
# Generate a 32-byte hex AES-256 encryption key:
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
npm install
npm test
npm run dev
```

## 3. Frontend & Capacitor Android Setup

```bash
cd frontend
cp .env.example .env
npm install
npm run build
npx cap sync android
npx cap open android
```

## 4. AWS Deployment (App Runner + RDS + Secrets Manager)

1. Provision **AWS RDS PostgreSQL** (`eu-west-1` or `af-south-1`) with **Storage Encryption (AWS KMS)** enabled and execute `backend/sql/schema.sql`.
2. Store secrets in **AWS Secrets Manager**: `DATABASE_URL` (with `?sslmode=require`), `ENCRYPTION_KEY`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `MONO_SECRET_KEY`, `MONO_WEBHOOK_SECRET`, `GEMINI_API_KEY`.
3. Deploy `backend/` to **AWS App Runner** using `backend/Dockerfile` on port `4000`, with an IAM instance role allowed to read your secrets.
4. Set your App Runner HTTPS webhook URL (`https://<your-app-runner-domain>/api/mono/webhook`) in the Mono Dashboard.
5. Set `VITE_API_URL` in `frontend/.env` to your App Runner HTTPS URL, then run `npm run build && npx cap sync android`.
