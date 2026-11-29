# FraudGate

Self-hostable, multi-tenant fraud and abuse detection API and review console with **zero third-party runtime dependencies**.

## Architecture

```
Customer Backend ──(POST /api/v1/events)──▶ Next.js App (Node.js)
                                               ├── Auth & Rate Limiter (MongoDB TTL)
                                               ├── Offline Providers (data/ + DNS MX)
                                               ├── Pure Risk Engine (21 signals + rules)
                                               └── Signed Webhooks (SSRF-protected)
                                                       │
Console UI (/app) ◀────────────────────────────────────┼──▶ MongoDB 7
                                                       │
Worker (node-cron) ◀───────────────────────────────────┘
  ├── Heartbeat & Webhook Retries (exponential backoff)
  ├── Daily Retention Cleanup
  └── 30-Day IP Reputation Rebuild
```

## Quick Start (Docker Compose)

1. Copy `.env.example` to `.env` and replace the placeholder secrets (`AUTH_SECRET`, `HASH_PEPPER`, `ENCRYPTION_KEY`, `INTERNAL_JOB_SECRET`):
   ```bash
   cp .env.example .env
   ```
2. Start the stack (`app`, `mongo`, `worker`):
   ```bash
   docker compose up --build -d
   ```
3. Verify health:
   ```bash
   curl http://localhost:3000/api/health
   ```
4. Open `http://localhost:3000` in your browser.

## Known Trade-offs (Self-Hosted v1)
- **IP intelligence**: Starts with offline CIDR geo/ASN, cloud ranges, and Tor exit lists; organization-specific IP abuse reputation (`SIG-IP-ABUSE`) improves as real traffic and reviewer feedback accumulate.
- **Password reset & invites**: No external email provider is used; organization owners/admins generate expiring one-time links in Settings to share directly.
- **Plans & billing**: No payment processor is integrated; plans (`free`, `pro`) and quota overrides are assigned by the platform admin (`/app/admin`).

## Development & CI

```bash
npm install
npm run ci          # ESLint + TypeScript strict check + Vitest suite
npm run seed        # Seed demo org, admin user & test API key
npm run simulate    # Run synthetic-traffic attack simulator benchmark
```
