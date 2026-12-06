# Co-Hosting NairaExpense on Existing AWS EC2 (`eu-north-1`) + New AWS RDS PostgreSQL

This deployment adds **NairaExpense (MoniPulse)** alongside your existing project in `/opt/monipulse` using its own port (`4000`, or any free port), its own `systemd` service (`monipulse-api`), a dedicated AWS RDS PostgreSQL instance, and a dedicated Nginx server block for your new subdomain. Your existing project folder, database, service, and Nginx config remain untouched.

---

## 1. Create AWS RDS PostgreSQL in `eu-north-1` (Stockholm)

1. In the AWS Console (`eu-north-1`), open **RDS** → **Create database** → **PostgreSQL**.
2. Choose **Free tier** (`db.t4g.micro` or `db.t3.micro`).
3. Set:
   - DB instance identifier: `naira-expense-db`
   - Master username: `naira_admin` (plus a strong password)
   - Under **Additional configuration** → Initial database name: `naira_expense`
   - **Connectivity**: Select the **same VPC** as your existing EC2 instance, set **Public access: No**, and create a new security group `monipulse-rds-sg`.
   - **Storage encryption**: Enable encryption (AWS KMS).
4. Once `Available`, edit `monipulse-rds-sg` **Inbound rules** to allow **PostgreSQL (TCP 5432)** from your EC2 instance's **Security Group** only (not `0.0.0.0/0`).

## 2. Point Your Subdomain DNS

In your DNS provider, add an **A record** for your chosen subdomain (e.g., `monipulse.yourdomain.com`) pointing to your EC2 **Elastic IP**.

## 3. Run Non-Destructive Preflight on EC2

Upload or run `deploy/ec2-preflight.sh` on your EC2 instance first to confirm Node.js, Nginx, and a free backend port (e.g., `4000`) without changing anything.

## 4. Deploy Into `/opt/monipulse`

On EC2:

```bash
sudo mkdir -p /opt/monipulse/backend /opt/monipulse/frontend
sudo curl -fsSL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem \
  -o /etc/ssl/certs/rds-global-bundle.pem
```

Copy `backend/` (without `node_modules`) and `frontend/` (or built `frontend/dist`) into `/opt/monipulse/`, then:

```bash
# Backend install & RDS schema migration (runs sql/schema.sql without needing psql)
cd /opt/monipulse/backend
npm ci --omit=dev
npm run db:migrate
```

Ensure `/opt/monipulse/backend/.env` has:
- `NODE_ENV=production`
- `PORT=4000` (or whichever free port `ec2-preflight.sh` confirmed)
- `DATABASE_URL=postgres://naira_admin:<password>@<rds-endpoint>:5432/naira_expense`
- `PG_SSL_CA_PATH=/etc/ssl/certs/rds-global-bundle.pem`
- `CORS_ORIGINS=https://monipulse.yourdomain.com,https://localhost,capacitor://localhost`

Build the frontend with `VITE_API_URL=https://monipulse.yourdomain.com`:

```bash
cd /opt/monipulse/frontend
npm ci
npm run build
```

Enable the isolated `systemd` service (`deploy/monipulse-api.service`) and new Nginx site (`deploy/nginx-monipulse.conf.template`), run `sudo nginx -t && sudo systemctl reload nginx`, and issue TLS via `sudo certbot --nginx -d monipulse.yourdomain.com`.

## 5. Update Mono Webhook

In Mono Dashboard → **Webhooks**, set your live webhook URL to:
`https://monipulse.yourdomain.com/api/mono/webhook`
and update `MONO_WEBHOOK_SECRET` in `/opt/monipulse/backend/.env` if Mono generates a new secret, then restart `monipulse-api`.
