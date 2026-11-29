# FraudGate — Complete Testing Flow Guide

This guide covers the complete end-to-end flow to verify FraudGate: automated tests, Docker Compose deployment, health checks, API ingestion, console workflows, and synthetic attack simulation.

---

## 1. Prerequisites

- **Node.js** >= 20 and **npm**
- **Docker** and **Docker Compose** (Docker Desktop running)

---

## 2. Automated Verification (No Docker Required)

Run the full local CI, coverage, and synthetic-traffic benchmark:

```bash
# 1. Lint, TypeScript strict check, and Unit + Integration tests (uses mongodb-memory-server)
npm run ci

# 2. Risk engine coverage report (target >= 80%)
npm run test:coverage

# 3. Synthetic-traffic attack simulator & latency benchmark
npm run simulate

# 4. Build the fraudgate-js SDK (ESM + CJS)
cd sdk && npm run build && cd ..

# 5. Production Next.js standalone build
npm run build
```

---

## 3. Docker Compose Full-Stack Startup

1. **Create `.env` from `.env.example`** (replace placeholder secrets with random 32+ char strings):
   ```bash
   cp .env.example .env
   ```
2. **Start MongoDB, Next.js App, and Worker**:
   ```bash
   docker compose up --build -d
   ```
3. **Verify container status**:
   ```bash
   docker compose ps
   ```
   All three services (`mongo`, `app`, `worker`) should be `Up` / `healthy`.
4. **Verify `/api/health`**:
   ```bash
   curl http://localhost:3000/api/health
   ```
   Expected response (`200 OK`):
   ```json
   {
     "status": "ok",
     "mongo": "ok",
     "worker": "ok",
     "workerLastBeatAt": "...",
     "latencyMs": 12
   }
   ```
5. **Optional — Seed demo data**:
   ```bash
   docker compose exec app npx tsx scripts/seed.ts
   ```

---

## 4. End-to-End Application Flow (UI + API)

### Step A: Account & Organization Setup
1. Open `http://localhost:3000` and click **Get started** (`/signup`).
2. Sign up with an email and a strong password (>= 10 chars, not in `data/common-passwords.txt`).
   - *Tip*: Use the email configured in `PLATFORM_ADMIN_EMAIL` (default `admin@fraudgate.local`) to unlock the **Platform Admin** console.
3. On the first-login prompt, create an organization (e.g., `Acme SaaS`).

### Step B: API Key Creation (`fg_test_...`)
1. Go to **API Keys** (`/app/api-keys`).
2. Create a **Test** key (e.g., `Local Test Key`) and copy the `fg_test_...` secret shown once.

### Step C: Risk-Scoring API (`POST /api/v1/events`)
1. **Clean signup (`allow`)**:
   ```bash
   curl -X POST http://localhost:3000/api/v1/events \
     -H "Authorization: Bearer fg_test_YOUR_KEY" \
     -H "Content-Type: application/json" \
     -H "Idempotency-Key: test-idem-1" \
     -d '{"type":"signup","externalUserId":"user_1","email":"alice@gmail.com","ip":"192.0.2.10","deviceId":"dev_1"}'
   ```
   - Verify `200 OK`, `X-Request-Id` header, `decision: "allow"`.
2. **Idempotency check**:
   - Re-send the exact same request with `Idempotency-Key: test-idem-1` -> returns the same event `id`.
   - Re-send with a different `externalUserId` and the same `Idempotency-Key: test-idem-1` -> returns `409 idempotency_conflict`.
3. **Sensitive field rejection (`422`)**:
   ```bash
   curl -X POST http://localhost:3000/api/v1/events \
     -H "Authorization: Bearer fg_test_YOUR_KEY" \
     -H "Content-Type: application/json" \
     -d '{"type":"signup","externalUserId":"user_2","email":"bob@gmail.com","ip":"192.0.2.10","password":"secret"}'
   ```
   - Verify `422 sensitive_field_rejected`.
4. **High-risk / Disposable + Tor + Common Password (`block`)**:
   ```bash
   curl -X POST http://localhost:3000/api/v1/events \
     -H "Authorization: Bearer fg_test_YOUR_KEY" \
     -H "Content-Type: application/json" \
     -d '{"type":"signup","externalUserId":"bot_1","email":"x9k2m8q1z4w7@tempmail.org","ip":"185.220.100.240","signals":{"passwordCommon":true}}'
   ```
   - Verify `decision: "block"` and reasons `SIG-EMAIL-DISPOSABLE`, `SIG-IP-DATACENTER`, `SIG-PW-COMMON`, `SIG-EMAIL-RANDOM`.

### Step D: Console Workflows
1. **Overview (`/app`)**: Check KPIs, stacked decision chart, score distribution, and top reasons. Toggle **Test / Live** in the top bar.
2. **Playground (`/app/playground`)**: Test all 5 presets (`Normal Signup`, `Disposable Email`, `Bot Burst`, `Card Testing`, `Impossible Travel`).
3. **Events (`/app/events`)**: Filter by type/decision, search `externalUserId`, export CSV, and click an event to view its detail page & related timeline.
4. **Review Queue (`/app/review`)**: Approve (`A`) or Reject (`R`) a `review` event, add a note, and optionally add the IP/user to the Allow or Deny list.
5. **Allow & Deny Lists (`/app/lists`)**: Add an IP or domain to the Deny list and re-submit an event from that IP -> verify `score: 100`, `decision: "block"`, `DENYLIST_MATCH`.
6. **Custom Rules (`/app/rules`)**: Create a rule (e.g., `payment.amount > 500 -> force_review`), run **Dry-Run (Last 100 Events)**, and save.
7. **Webhooks (`/app/webhooks`)**: Add an HTTPS webhook endpoint (or Slack webhook URL), click **Test Send**, and verify delivery logs.
8. **API Key Revocation**: Go to **API Keys**, click **Revoke** on your test key, and re-run a `curl` request -> verify immediate `401 unauthorized`.
9. **Settings (`/app/settings`)**: Adjust `reviewThreshold` / `blockThreshold`, configure `blockedCountries`, generate a teammate invite link, or enable TOTP 2FA.
10. **Demo Store (`/demo`) & Docs (`/docs`)**: Test the interactive storefront and verify the API reference.

---

## 5. Playwright E2E Smoke Tests

With the app running on `http://localhost:3000`:

```bash
npx playwright install chromium
npm run test:e2e
```

---

## 6. Teardown

```bash
docker compose down -v
```
