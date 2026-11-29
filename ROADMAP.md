# FraudGate — Complete Implementation Roadmap

Generated from `SRS.md` v1.1 (Self-Hosted, No Third-Party Services).

## Architecture Overview

- **Framework**: Next.js (App Router, TypeScript `strict: true`, standalone output)
- **Database & Cache**: Self-hosted MongoDB + Mongoose (TTL indexes for sessions, rate-limit/quota counters, DNS cache, errors)
- **Authentication**: In-house email/password (Argon2id), server-side MongoDB sessions (`httpOnly`, `sameSite=lax`), CSRF protection, optional TOTP 2FA (`otplib`)
- **Risk Engine**: Pure TypeScript module (`src/lib/risk-engine/`) with injected providers (`IpIntelProvider`, `EmailIntelProvider`, `PasswordCheckProvider`, `CounterStore`) — zero network I/O inside the engine
- **Offline Data (`data/`)**: Disposable email domains, common passwords list, country/ASN ranges, public cloud/datacenter IP ranges, Tor exit nodes — refreshed via `scripts/refresh-data.ts`
- **Worker (`worker/`)**: Separate `node-cron` container for retention cleanup, webhook retries (exponential backoff up to 5 attempts), `ipReputation` rebuild, usage rollover, and worker heartbeat
- **SDK (`sdk/`)**: `fraudgate-js` (ESM + CJS, TypeScript, zero external runtime dependencies)
- **Deployment**: `docker-compose.yml` (`app`, `mongo`, `worker`)

---

## Phase 0 — Foundation
**Goal**: Working Next.js TypeScript strict repository, styling, env validation, MongoDB connection + indexes, Docker Compose, local CI, `/api/health`, and marketing/console layout shells.

- **Setup & Tooling**: Next.js App Router, `tsconfig.json` (`strict: true`), ESLint, Prettier, Tailwind CSS, shadcn/ui primitives, Lucide icons, Vitest, Playwright
- **Environment**: `src/lib/env.ts` with Zod validation (fail-fast on missing required vars) + `.env.example`
- **Database**: `src/lib/db/connection.ts` (single cached Mongoose connection) + `src/lib/db/models/*` with all required compound & TTL indexes
- **Health**: `GET /api/health` checking MongoDB connectivity and worker heartbeat (`counters` / `heartbeats` collection)
- **Shells**: Public marketing layout `(marketing)` and console layout `(console)/app` with sidebar, top bar (org switcher, test/live toggle, user menu), dark/light theme support
- **Docker & CI**: `Dockerfile` (standalone), `worker/Dockerfile`, `docker-compose.yml` (`app`, `mongo`, `worker`), `npm run ci` (lint + typecheck + test)
- **Acceptance**: App builds, `npm run ci` passes, `/api/health` reports MongoDB & worker status, Docker Compose config is valid.

---

## Phase 1 — Core Ingestion (MVP Part 1)
**Goal**: Multi-tenant auth, organizations/roles, API keys, `POST /api/v1/events` with full risk engine (identity, IP, velocity, behavior signals), idempotency, rate limiting, Events list/detail, and Playground.

- **Auth & Accounts (`FR-AUTH-1..4`, `FR-AUTH-6..7`, `FR-ORG-1..4`)**:
  - Signup/login with Argon2id, >=10 chars, common-password check
  - Server-side sessions in MongoDB, CSRF protection on mutations, login throttling via TTL counters
  - Organizations, memberships (`owner`, `admin`, `analyst`, `viewer`), org switcher, invitation links, password reset links
  - Strict `orgId` scoping from session/API key (cross-tenant returns 404)
- **API Keys (`FR-KEY-1..4`)**:
  - `fg_test_` / `fg_live_` + 32 random base62 chars, SHA-256 hash stored, 8-char prefix, immediate revocation + 60s in-process cache invalidation, key rotation helper
- **Offline Providers & Privacy (`NFR-PRIV-1`, Section 8.4)**:
  - Bundled `data/` files: `disposable-domains.txt`, `common-passwords.txt`, `ip-geo-asn.json`, `cloud-ip-ranges.json`, `tor-exit-nodes.txt`
  - `IpIntelProvider`, `EmailIntelProvider`, `PasswordCheckProvider` with 150ms DNS timeout + 24h `dnsCache`
  - Privacy transforms: HMAC-SHA256 (`HASH_PEPPER`) for email, IP, deviceId, cardFingerprint; masked display values (`j***@example.com`, zeroed last IPv4 octet / IPv6 80 bits)
- **Risk Engine (`FR-RISK-1..5`, Section 8)**:
  - Pure evaluation order: Deny list -> Allow list -> Signals -> Custom rules -> Score clamp (0–100) -> Decision thresholds -> Rule overrides
  - All 21 signals: Identity (`SIG-EMAIL-DISPOSABLE`, `SIG-EMAIL-NO-MX`, `SIG-EMAIL-RANDOM`, `SIG-EMAIL-ALIAS-REUSE`, `SIG-PW-COMMON`), IP (`SIG-IP-ABUSE`, `SIG-IP-DATACENTER`, `SIG-IP-GEO-BLOCKED`), Velocity (`SIG-VEL-IP-SIGNUP`, `SIG-VEL-DEVICE-SIGNUP`, `SIG-VEL-LOGIN-FAIL-IP`, `SIG-VEL-LOGIN-FAIL-USER`, `SIG-VEL-STUFFING`, `SIG-VEL-PAY-FAIL`, `SIG-VEL-PAY-CARDS`, `SIG-VEL-PAY-BURST`), Behavior (`SIG-LOGIN-NEW-DEVICE`, `SIG-LOGIN-IMPOSSIBLE-TRAVEL`, `SIG-PAY-GEO-MISMATCH`, `SIG-PAY-AMOUNT-SPIKE`, `SIG-PAY-HIGH-FIRST`)
- **Events API (`FR-EVT-1..8`, Section 6)**:
  - `POST /api/v1/events`, `GET /api/v1/events/{id}`, `POST /api/v1/events/{id}/feedback`
  - Zod validation + Luhn/sensitive field rejection (`422 sensitive_field_rejected`)
  - Idempotency-Key (24h, `409 idempotency_conflict` on body mismatch)
  - Rate limiting via atomic MongoDB TTL counters + fail-open (`degraded: true`, `SIGNAL_UNAVAILABLE`)
- **Console UI**: Events table (cursor pagination, filters, search), Event detail (score gauge, reasons, timeline, sanitized payload), Playground with 5 presets
- **Tests**: Unit tests (>=80% coverage on risk engine), API integration tests, tenant isolation tests.

---

## Phase 2 — Review Console (MVP Part 2)
**Goal**: Overview dashboard, Review Queue, Allow/Deny lists, Settings (thresholds, blocked countries, members, 2FA, danger zone), and Audit Log writes.

- **Overview Dashboard (`FR-DASH-1..5`)**:
  - KPI cards (24h events, flagged %, blocked count, avg score, confirmed fraud rate) with period-over-period delta
  - Stacked decision chart (24h / 7d / 30d), top reasons bar chart, score distribution histogram, recent high-risk events
- **Review Queue (`FR-REV-1..5`)**:
  - Pending `review` events newest-first, approve/reject/note actions, one-click add to allow/deny list, bulk actions, keyboard shortcuts (`A`, `R`, arrows)
- **Allow & Deny Lists (`FR-LST-1..3`)**:
  - Manage `email`, `email_domain`, `ip`, `device_id`, `external_user_id` with hashed matching, masked display, optional expiry, bulk paste import
- **Settings (`FR-RISK-4..5`, `FR-AUTH-5`, `FR-ORG-3`)**:
  - Review/block thresholds, blocked countries, high-value threshold, toggle individual signals, members & invite links, TOTP 2FA setup + recovery codes, org deletion
- **Audit Log (`FR-AUD-1`)**:
  - Immutable append-only `auditLogs` written on logins, org changes, key create/revoke, list changes, rule changes, review actions, settings changes.

---

## Phase 3 — Product Layer
**Goal**: Custom Rules builder, Webhooks + delivery log, Usage metering & plans, Audit Log UI, Notifications, Documentation site, and `fraudgate-js` SDK.

- **Custom Rules (`FR-RULE-1..5`)**:
  - Rule builder UI (`all`/`any` conditions, 8 operators, `add_points`/`force_review`/`force_block`/`force_allow`), max 25 rules/org, dry-run against last 100 events
- **Webhooks & Notifications (`FR-HOOK-1..5`, `NFR-SEC-6`)**:
  - Up to 5 HTTPS endpoints/org, HMAC-SHA256 `FraudGate-Signature` header (`t=...,v1=...`), SSRF protection (block private/loopback/link-local IPs, no redirects, 5s timeout), Slack/Discord format option, delivery log, test-send, in-app notification center
- **Usage & Plans (`FR-BILL-1..5`)**:
  - Monthly metering, Free (1k/mo, 60 rpm, 30d) & Pro (50k/mo, 600 rpm, 90d), `429 quota_exceeded`, daily usage chart, 80%/100% notices
- **Audit Log UI (`FR-AUD-2`)**: Filterable audit log browser
- **Documentation Site (`FR-DOC-1`)**: Public `/docs` with quickstart, auth, events reference, reason-code catalog, rate limits & errors, idempotency, webhooks, SDK, best practices, changelog
- **JavaScript SDK (`FR-SDK-1..4`)**: `sdk/` (`fraudgate-js`) with `FraudGate`, `score()`, `failOpen`, `checkPasswordCommon()`, `verifyWebhook()`.

---

## Phase 4 — Launch Polish
**Goal**: Platform admin, Demo store, Attack simulator with report, Worker cron jobs, CSV export, E2E smoke tests, `SECURITY.md`, `README.md`, seed & data refresh scripts.

- **Platform Admin (`FR-BILL-3`, `NFR-OBS-1`)**: List all orgs, assign plans/quotas, browse `errors` collection
- **Worker Jobs (`worker/index.ts`)**: Daily retention cleanup, webhook retry processor (exponential backoff up to 5 attempts), `ipReputation` 30d aggregator, monthly usage rollover, heartbeat writer
- **Demo Store (`/demo`, `FR-DEMO-1`)**: Interactive signup/login/checkout storefront calling FraudGate server-side with test key
- **Attack Simulator (`scripts/simulate-attacks.ts`, `FR-DEMO-2..3`)**: 7 scenarios (200 mixed baseline + 6 attack types), prints detection rate (>=90%), false positive rate (<5%), p50/p95 latency (labeled synthetic)
- **Exports & Polish**: CSV export (`FR-LIST-4`), `scripts/refresh-data.ts`, `scripts/seed.ts`, `SECURITY.md` (OWASP Top 10), `README.md` (architecture diagram + self-hosting guide), Playwright smoke tests.
