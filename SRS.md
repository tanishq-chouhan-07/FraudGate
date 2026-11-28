FraudGate - Software Requirements Specification
Version 1.1 (self-hosted, no third-party services) | 28 November 2026 | Prepared for the project author and the AI coding agent (Antigravity)
0. How to use this document
• This is the single source of truth for building FraudGate. Build phase by phase (Section 13) and do not skip ahead.
• Priorities: P0 = MVP, must ship. P1 = should ship. P2 = nice to have.
• Reference requirement IDs (FR-..., NFR-...) in commit messages and test names.
• Agent rules: TypeScript strict mode; no mock or hard-coded data in production code paths; validate every input with Zod; scope every database query by orgId; write tests alongside features; record any assumption made where this spec is silent in DECISIONS.md; finish each phase with a working, deployable app.
• No third-party services: do not integrate any external API, SaaS or hosted dependency at runtime. Only open-source libraries and local data files are allowed (Section 3.1). Keep every data source behind an interface so it can be replaced later.
1. Introduction
1.1 Purpose
This document defines the requirements for FraudGate, a multi-tenant, self-hostable SaaS that helps small online businesses detect and stop fraud and abuse on signups, logins and payments through one API call and a review console.
1.2 Problem statement
Indie SaaS founders, small e-commerce stores and startups suffer from fake signups, free-trial abuse, credential stuffing, account takeover and card-testing attacks. Enterprise tools (Sift, Arkose, Stripe Radar) are costly or overkill for them, so most small teams have no protection at all.
1.3 Product summary
The product has exactly two core features:
1.  Risk-scoring API: the customer's backend sends an event (signup, login or payment). FraudGate returns a risk score from 0 to 100, a decision (allow, review, block) and human-readable reasons, fast.
2.  Review console: customers see events, review flagged ones, manage allow and deny lists, tune thresholds, write custom rules and receive alerts.
Supporting capabilities: multi-tenancy, API keys, usage metering, documentation, a JavaScript SDK, a demo store with an attack simulator, and a Docker Compose deployment that runs entirely on the customer's own infrastructure.
1.4 Target users
• Integrator (developer): wants a 5-minute integration, clear docs, predictable JSON and low latency.
• Fraud reviewer (founder or ops): wants a review queue, clear reasons and one-click actions.
• Organization owner: wants usage, billing, members and security controls.
1.5 Definitions
• Event: one signup, login or payment attempt submitted for scoring.
• Decision: allow, review or block.
• Signal: one detectable risk indicator that adds points to the score.
• Reason: a signal or rule that fired, with a stable code, a message and points.
• Environment: test or live. Each API key belongs to one environment and data never mixes.
• Velocity: counts of events inside a sliding time window.
2. Scope
In scope: multi-tenant accounts, API keys, the events API, the rules-based risk engine, the review console, lists, custom rules, webhooks, usage metering and plans, audit log, documentation site, JavaScript SDK, demo store and attack simulator, Docker Compose deployment.
Out of scope (v1): machine learning models, device fingerprinting libraries, SSO/SAML, mobile SDKs, chargeback management, identity document verification, multi-region deployment, payment processing and billing of any kind, and any integration with third-party services (email providers, OAuth providers, IP intelligence APIs, error trackers, managed databases or caches).
3. Technology and constraints
• Next.js (latest stable, App Router) with TypeScript strict mode, built with standalone output and run as a long-lived Node.js server inside Docker. Route handlers that use Mongoose, DNS or the file system run on the Node.js runtime.
• MongoDB (official Docker image, self-hosted) with Mongoose and a single cached connection. MongoDB also replaces Redis: TTL indexes for rate limits and caches, indexed queries and atomic upserts for velocity counters.
• Authentication built in-house: email and password with Argon2id hashing, server-side sessions in MongoDB and optional TOTP two-factor authentication (otplib). No OAuth providers and no email delivery.
• Zod, Tailwind CSS, shadcn/ui, Lucide icons, Recharts, React Hook Form and TanStack Table. These are open-source libraries that run inside the app.
• Bundled local data files in data/, refreshed by scripts/refresh-data.ts: disposable email domains, common passwords, a country and ASN database (DB-IP Lite, free download, attribution required), public cloud provider IP ranges and a Tor exit list.
• A separate worker container running node-cron for retention cleanup, webhook retries and usage rollover.
• Vitest and Playwright for tests, ESLint and Prettier for style. CI is a local npm run ci script; GitHub Actions is optional.
• Deployment: Docker Compose with three services (app, mongo, worker). It runs on a laptop or any VPS and starts with docker compose up.
• Constraints: free and open-source software only; DNS MX lookups use the system resolver; no in-memory state may be required for correctness because the app can be restarted at any time.
• Repository layout: one Next.js app plus an sdk/ folder in the same repository.
3.1 No third-party services
• Allowed: open-source libraries installed from npm, and static data files downloaded once into the repository.
• Not allowed at runtime: any call to an external API or hosted service. Customer-configured webhooks to the customer's own URLs are a product feature, not a dependency.
• Replacements: Redis becomes MongoDB TTL collections; OAuth and magic links become email and password plus TOTP; IP reputation and geolocation APIs become internal reputation plus an offline database; password breach APIs become a bundled common-password list; payments become admin-assigned plans; email alerts become in-app notifications; error tracking becomes logs plus an errors collection; managed hosting becomes Docker Compose.
• Known trade-offs to document in the README: IP intelligence starts weak and improves with real traffic, password reset needs an admin, and there are no real payments.
4. Architecture
4.1 Components
• Public site: landing page, pricing and docs.
• Console: the authenticated application under /app.
• Ingestion API: /api/v1/*, authenticated by API key.
• Risk engine: a pure TypeScript module. It does no network I/O itself; providers are injected so it is fully unit-testable.
• Providers: IpIntelProvider (offline database plus internal reputation), EmailIntelProvider (bundled lists plus DNS), PasswordCheckProvider (bundled list) and a MongoDB-backed counter and cache.
• Webhook dispatcher and a worker process (node-cron) for retention cleanup, usage rollover and webhook retries.
4.2 Scoring request flow
1.  Authenticate the API key (hash lookup, cached in process memory for 60 seconds).
2.  Apply rate limit and quota checks.
3.  Validate the body with Zod and reject sensitive fields.
4.  Check the idempotency key.
5.  Normalize and hash identifiers (email, IP, device).
6.  Check allow and deny lists.
7.  Gather signals in parallel with per-lookup timeouts.
8.  Update velocity counters and user profile state.
9.  Evaluate custom rules.
10.  Compute score and decision.
11.  Persist the event.
12.  Dispatch a webhook if a trigger matches.
13.  Respond with score, decision and reasons.
4.3 Suggested folder structure
• src/app/(marketing) landing, pricing, docs
• src/app/(console)/app/... console pages
• src/app/api/v1/events/route.ts public API
• src/app/api/app/... internal session-authenticated console API
• src/lib/risk-engine/ signals, rules, scoring
• src/lib/providers/ offline IP, email and password intelligence
• src/lib/db/models/ Mongoose models
• src/lib/auth, src/lib/counters, src/lib/webhooks, src/lib/usage
• src/components/, sdk/, scripts/simulate-attacks.ts, scripts/refresh-data.ts, tests/
• data/ bundled data files (disposable domains, common passwords, country and ASN database, cloud IP ranges, Tor exit list)
• worker/ node-cron jobs, Dockerfile, docker-compose.yml, .env.example
5. Functional requirements
5.1 Authentication and accounts
• FR-AUTH-1 (P0) Users sign up and log in with email and password. Passwords are hashed with Argon2id, must be at least 10 characters and must not appear in the bundled common-password list.
• FR-AUTH-2 (P0) After the first login the user is prompted to create an organization.
• FR-AUTH-3 (P0) Sessions are stored server-side in MongoDB and sent as httpOnly, secure, sameSite=lax cookies. All mutations are CSRF-protected.
• FR-AUTH-4 (P1) Login throttling and temporary lockout after repeated failures, using MongoDB TTL counters.
• FR-AUTH-5 (P1) Optional TOTP two-factor authentication with recovery codes.
• FR-AUTH-6 (P1) No email is sent. An organization owner or the platform admin resets a password by generating a one-time reset link that expires in 30 minutes.
• FR-AUTH-7 (P1) A user can delete their account and associated data.
5.2 Organizations and roles
• FR-ORG-1 (P0) A user can create and belong to multiple organizations, with an organization switcher.
• FR-ORG-2 (P0) Roles: owner (everything), admin (everything except billing and deleting the organization), analyst (review events, manage lists and rules), viewer (read-only).
• FR-ORG-3 (P1) Invite members with a generated invitation link (copied and shared by the inviter) using expiring single-use tokens. No email is sent.
• FR-ORG-4 (P0) The orgId is always derived from the session or API key, never trusted from client input. Cross-tenant access returns 404.
5.3 API keys
• FR-KEY-1 (P0) Create named keys for the test or live environment. Format: fg_test_ or fg_live_ followed by 32 random base62 characters. The full key is shown once.
• FR-KEY-2 (P0) Store only a SHA-256 hash, the first 8 characters as a display prefix, and last-used time.
• FR-KEY-3 (P0) Revocation takes effect immediately, including invalidating the in-process key cache.
• FR-KEY-4 (P1) Key rotation helper that creates a new key and schedules the old one for revocation.
5.4 Events API (Feature 1)
• FR-EVT-1 (P0) POST /api/v1/events accepts signup, login and payment events (contract in Section 6).
• FR-EVT-2 (P0) Returns score, decision and reasons with p95 server-side latency under 300 ms.
• FR-EVT-3 (P0) Test-environment events are isolated from live data and do not count toward usage.
• FR-EVT-4 (P0) The Idempotency-Key header is supported. The same key within 24 hours returns the original response.
• FR-EVT-5 (P0) Raw email and IP are not stored by default. Store an HMAC hash plus a masked display value (Section 8.4).
• FR-EVT-6 (P0) Fail-open: if a DNS lookup or the counter store fails or times out, skip that signal, add a SIGNAL_UNAVAILABLE note and set degraded to true.
• FR-EVT-7 (P1) GET /api/v1/events/{id} returns a previously scored event.
• FR-EVT-8 (P1) POST /api/v1/events/{id}/feedback reports the real outcome (fraud or legit), which feeds console metrics.
5.5 Risk engine
• FR-RISK-1 (P0) A pure function evaluates a context and returns score, decision and reasons.
• FR-RISK-2 (P0) Signals are those listed in Section 8, each with a stable code, a message and points.
• FR-RISK-3 (P0) Output is deterministic for identical inputs and counter values.
• FR-RISK-4 (P1) Per-organization thresholds, blocked countries and high-value threshold.
• FR-RISK-5 (P1) Per-organization enabling and disabling of individual signals.
5.6 Console overview (Feature 2)
• FR-DASH-1 (P0) KPI cards: events in the last 24 hours, flagged percentage, blocked count, average score, each with change versus the previous period.
• FR-DASH-2 (P0) Line chart of events over time stacked by decision (24h, 7d, 30d ranges).
• FR-DASH-3 (P0) Bar chart of top reasons and a histogram of the score distribution.
• FR-DASH-4 (P0) A recent high-risk events list that links to event detail.
• FR-DASH-5 (P0) A header toggle for test or live environment.
5.7 Events list and detail
• FR-LIST-1 (P0) Table columns: time, type, external user id, masked email, masked IP, country, score badge, decision badge, top reason.
• FR-LIST-2 (P0) Filters for type, decision, score range, date range and search by external user id. Sortable, with cursor pagination.
• FR-LIST-3 (P0) Detail page: score gauge, ordered reasons with points, request summary, geo info, review status and actions, related events (same device, IP hash or user) as a timeline, sanitized raw payload.
• FR-LIST-4 (P1) CSV export of the filtered list.
5.8 Review queue
• FR-REV-1 (P0) A queue of events with decision review and pending review status, newest first.
• FR-REV-2 (P0) Reviewer actions: approve (legit), reject (confirmed fraud), add note. Each action records reviewer, time and note.
• FR-REV-3 (P0) From the action dialog the reviewer can add the email, domain, IP, device or user to the allow or deny list.
• FR-REV-4 (P1) Bulk actions and keyboard shortcuts (A to approve, R to reject, arrows to move).
• FR-REV-5 (P1) Reviewer outcomes appear as a confirmed fraud rate metric on the overview.
5.9 Allow and deny lists
• FR-LST-1 (P0) Entry types: email, email domain, IP, device id, external user id. Each has an optional reason and optional expiry.
• FR-LST-2 (P0) Matching uses hashed values. The console shows masked values.
• FR-LST-3 (P1) Bulk paste import.
5.10 Custom rules
• FR-RULE-1 (P1) Rule builder UI: name, enabled flag, conditions combined with all or any, and an action.
• FR-RULE-2 (P1) Fields: event type, payment amount, payment currency, IP country, billing country, email domain, days since user first seen, and velocity counters.
• FR-RULE-3 (P1) Operators: equals, not_equals, gt, gte, lt, lte, in, not_in.
• FR-RULE-4 (P1) Actions: add_points (1 to 100), force_review, force_block, force_allow.
• FR-RULE-5 (P1) Dry-run a rule against the last 100 events and show how many would trigger. Maximum 25 rules per organization.
5.11 Webhooks and alerts
• FR-HOOK-1 (P1) Up to 5 HTTPS endpoints per organization, each with chosen triggers (decision is block, decision is review, or score at or above a value).
• FR-HOOK-2 (P1) Payloads are signed with HMAC-SHA256 in a FraudGate-Signature header that includes a timestamp.
• FR-HOOK-3 (P1) Retries with exponential backoff, up to 5 attempts, driven by cron. A delivery log shows status and response code. A test-send button is available.
• FR-HOOK-4 (P1) A Slack-compatible payload format option so a Slack or Discord incoming webhook URL works directly.
• FR-HOOK-5 (P2) In-app notification center for blocked events and webhook delivery failures.
5.12 Usage and plans
• FR-BILL-1 (P1) Usage metering per organization per month, with quota enforcement. When the quota is exceeded the API returns 429 quota_exceeded, and the docs tell customers to treat this as allow.
• FR-BILL-2 (P1) Plans. Free: 1,000 events per month, 60 requests per minute per key, 30-day retention. Pro: 50,000 events per month, 600 requests per minute per key, 90-day retention. Plans are assigned by a platform admin; there is no payment processing.
• FR-BILL-3 (P1) A platform admin page, visible only to users flagged as platform admin, to list all organizations and change an organization's plan or quotas.
• FR-BILL-4 (P1) Usage page with the monthly total and a daily chart.
• FR-BILL-5 (P2) In-app notices at 80 and 100 percent of quota.
5.13 Audit log
• FR-AUD-1 (P0) Record logins, organization changes, key creation and revocation, list changes, rule changes, review actions and settings changes. There are no update or delete operations on audit records.
• FR-AUD-2 (P1) Console page to browse and filter the audit log.
5.14 Playground
• FR-PLAY-1 (P0) A console form that sends a sample event using the test environment and shows the full response with reasons.
• FR-PLAY-2 (P0) Presets: normal signup, disposable email, bot burst, card testing, impossible travel.
5.15 Documentation site
• FR-DOC-1 (P1) Pages: 5-minute quickstart, authentication, events reference, decisions and reason-code catalog, rate limits and errors, idempotency, webhooks with signature verification examples, SDK usage, best practices (fail-open, never send passwords or card numbers), changelog.
5.16 JavaScript SDK
• FR-SDK-1 (P1) Package fraudgate-js in sdk/, TypeScript, ESM and CJS, no dependencies beyond the platform fetch and Node crypto.
• FR-SDK-2 (P1) new FraudGate({ apiKey, baseUrl?, timeoutMs = 2000, failOpen = true }) and score(event). With failOpen, network errors return decision allow with degraded true.
• FR-SDK-3 (P1) checkPasswordCommon(password) checks the password against a small bundled common-password list on the integrator's own machine, makes no network call, and returns a boolean that the integrator passes as signals.passwordCommon. FraudGate never receives password material.
• FR-SDK-4 (P1) verifyWebhook(payload, signature, secret, toleranceSeconds = 300).
5.17 Demo store and attack simulator
• FR-DEMO-1 (P1) A route group /demo with a small storefront (signup, login, checkout) that calls FraudGate server-side with a test key and displays the verdict.
• FR-DEMO-2 (P1) scripts/simulate-attacks.ts runs these scenarios: legitimate baseline (200 mixed events), bot signup burst with disposable emails, credential stuffing, brute force on one account, card testing, account takeover with impossible travel, and free-trial abuse (many accounts from one device).
• FR-DEMO-3 (P1) The script prints a report: detection rate per scenario, false-positive rate on the baseline, and p50 and p95 latency. Results must be labeled as synthetic traffic wherever they are quoted.
6. API specification
Base path /api/v1. All requests and responses are JSON.
6.1 Authentication, headers and limits
• Authorization: Bearer <api key> is required. The key's environment (test or live) determines where data is stored.
• Idempotency-Key (optional): a unique string up to 128 characters.
• Every response includes X-Request-Id. Rate-limited responses include X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset and Retry-After.
6.2 POST /api/v1/events
Request fields
• type (required): signup, login or payment.
• externalUserId (required): the customer's own user id, up to 128 characters.
• ip (required): IPv4 or IPv6 address of the end user.
• email: required for signup, optional otherwise.
• deviceId: a stable browser or device identifier, optional.
• userAgent: optional.
• occurredAt: optional ISO 8601 timestamp, defaults to now, must not be older than 24 hours.
• login.success: required boolean when type is login.
• payment.amount (number in major units), payment.currency (ISO 4217), payment.status (attempted, succeeded or failed) are required when type is payment. payment.cardFingerprint (an opaque string, never a card number) and payment.billingCountry (ISO 3166-1 alpha-2) are optional.
• signals.passwordCommon: optional boolean.
• metadata: optional flat object of string, number or boolean values, up to 2 KB.
Sensitive field rejection: any field named password, cardNumber, pan or cvv, and any value that looks like a 13 to 19 digit card number passing the Luhn check, is rejected with 422 sensitive_field_rejected and is never stored or logged.
Success response (200)
• id, environment, score (integer 0 to 100), decision (allow, review or block).
• reasons: array of objects with code, message and points.
• degraded (boolean) and createdAt.
6.3 Other public endpoints
• GET /api/v1/events/{id} (P1): returns the stored event result for the calling organization and environment.
• POST /api/v1/events/{id}/feedback (P1): body has outcome (fraud or legit) and optional note.
6.4 Error format
Every error returns an object with error.code, error.message, optional error.details, and requestId.
• 400 invalid_request
• 401 unauthorized (missing, malformed or revoked key)
• 403 forbidden
• 404 not_found
• 409 idempotency_conflict (same key, different body)
• 422 sensitive_field_rejected
• 429 rate_limited or quota_exceeded
• 500 internal_error
6.5 Internal console API
Routes under /api/app/* are session-authenticated, role-checked and scoped by organization. They are not part of the public documentation. Required resource groups: organizations, members, api-keys, events, review, lists, rules, webhooks, usage, plans, platform-admin, notifications, audit-log, settings, playground and stats.
7. Data model (MongoDB)
Every collection that holds organization data carries orgId and timestamps. Every query filters by orgId.
• users: email (unique), name, passwordHash (Argon2id), isPlatformAdmin, totp (encrypted secret, enabled, recovery code hashes), failedLoginCount, lockedUntil.
• sessions: userId, tokenHash, userAgent, ipMasked, createdAt, lastSeenAt, expiresAt (TTL index).
• organizations: name, slug, plan, quota overrides, settings (reviewThreshold, blockThreshold, blockedCountries, highValueThreshold, disabledSignals, retentionDays).
• memberships: orgId, userId, role. Unique on (orgId, userId).
• invitations: orgId, email (optional label), role, tokenHash, expiresAt, acceptedAt.
• apiKeys: orgId, name, environment, prefix, keyHash (unique), lastUsedAt, revokedAt, createdBy.
• events: orgId, environment, type, externalUserId, emailHash, emailMasked, emailDomain, ipHash, ipMasked, ipCountry, asn, deviceHash, userAgent, payload (type-specific fields), score, decision, reasons[], degraded, review (status, reviewerId, outcome, note, reviewedAt), idempotencyKey, createdAt.
• profiles: orgId, environment, externalUserId, firstSeenAt, lastLoginAt, lastLoginCountry, knownDeviceHashes[], paymentCount, paymentAmountSum, normalizedEmailHash. Unique on (orgId, environment, externalUserId).
• rules: name, enabled, logic (all or any), conditions[], action, points, createdBy.
• listEntries: kind (allow or deny), entityType, valueHash, valueMasked, reason, expiresAt, createdBy.
• webhooks: url, secretEncrypted, triggers, format, enabled.
• webhookDeliveries: webhookId, eventId, attempt, status, responseCode, nextAttemptAt.
• usageCounters: orgId, period (YYYY-MM), eventCount, dailyCounts.
• auditLogs: actorType, actorId, action, targetType, targetId, meta, ipMasked, createdAt.
• counters: key, count, windowStart, expiresAt (TTL index). Used for rate limits, login throttling and quota counting.
• ipReputation: orgId, ipHash, eventCount30d, blockCount30d, confirmedFraud30d, updatedAt. Rebuilt by the worker from events and reviewer outcomes.
• dnsCache: domain, hasMx, expiresAt (TTL index).
• notifications: orgId, type, message, eventId, readAt, createdAt.
• errors: requestId, route, message, stack (no personal data), createdAt (TTL index, 30 days).
Indexes: events on (orgId, environment, createdAt desc), (orgId, decision, createdAt desc), (orgId, review.status, createdAt desc), (orgId, externalUserId, createdAt desc), (orgId, idempotencyKey) sparse unique; profiles on (orgId, environment, normalizedEmailHash); listEntries on (orgId, kind, entityType, valueHash); apiKeys on keyHash. Retention is enforced by a daily worker job that deletes events older than the plan retention. TTL indexes expire sessions, counters, dnsCache and errors automatically.
8. Risk engine specification
8.1 Evaluation order
1.  Deny list: any match returns score 100, decision block, reason DENYLIST_MATCH.
2.  Allow list: if there is no deny match, any allow match returns score 0, decision allow, reason ALLOWLIST_MATCH. Deny always beats allow.
3.  Signals: sum the points of all signals that fire (Section 8.2).
4.  Custom rules: add_points rules add to the sum. The total is clamped to 0 to 100.
5.  Decision: score at or above blockThreshold is block, at or above reviewThreshold is review, otherwise allow. Defaults are review 50 and block 80. Block must be greater than review.
6.  Rule overrides: force_block beats force_review, which beats the threshold result. force_allow applies only when there is no deny match and no force_block.
8.2 Signals
Thresholds count the current event, so the sixth signup from an IP triggers a rule defined as more than 5.
Identity (signup, and others where an email is present)
• SIG-EMAIL-DISPOSABLE (+40): the domain is in the bundled open-source disposable domain list.
• SIG-EMAIL-NO-MX (+25): the domain has no MX or A records (DNS lookup, 150 ms timeout, cached 24 hours).
• SIG-EMAIL-RANDOM (+10): the local part has high Shannon entropy (above 3.5 and length at least 10) or a long run of digits.
• SIG-EMAIL-ALIAS-REUSE (+25): the normalized email (lowercase, Gmail dots and plus tags removed) is already linked to a different externalUserId.
• SIG-PW-COMMON (+15): the client supplied signals.passwordCommon as true.
IP
• SIG-IP-ABUSE (+30): internal reputation, scoped to the organization: the IP hash has 3 or more reviewer-confirmed fraud events, or a block rate above 50 percent over at least 10 events, in the last 30 days (ipReputation collection, rebuilt by the worker). +15 when it has 1 or 2 confirmed fraud events.
• SIG-IP-DATACENTER (+20): the IP falls inside a bundled public cloud or hosting range, or is on the bundled Tor exit list. Commercial VPN detection is P2.
• SIG-IP-GEO-BLOCKED (+40): the IP country, taken from the offline country database, is in the organization's blocked list.
Velocity (MongoDB)
• SIG-VEL-IP-SIGNUP (+35): more than 5 signups from the same IP in 10 minutes.
• SIG-VEL-DEVICE-SIGNUP (+35): more than 3 signups from the same device in 60 minutes.
• SIG-VEL-LOGIN-FAIL-IP (+40): more than 10 failed logins from the same IP in 10 minutes.
• SIG-VEL-LOGIN-FAIL-USER (+30): more than 5 failed logins for the same user in 10 minutes.
• SIG-VEL-STUFFING (+45): logins attempted for more than 5 distinct users from the same IP in 10 minutes.
• SIG-VEL-PAY-FAIL (+40): 3 or more failed payments from the same IP or device in 10 minutes (card testing).
• SIG-VEL-PAY-CARDS (+40): 3 or more distinct card fingerprints from the same device or IP in 60 minutes.
• SIG-VEL-PAY-BURST (+20): more than 5 payment attempts by the same user in 10 minutes.
Behavior (profiles)
• SIG-LOGIN-NEW-DEVICE (+10): a previously seen user logs in from a device not in knownDeviceHashes.
• SIG-LOGIN-IMPOSSIBLE-TRAVEL (+35): a successful login whose country differs from the user's previous successful login country within 60 minutes.
• SIG-PAY-GEO-MISMATCH (+15): billing country differs from the IP country.
• SIG-PAY-AMOUNT-SPIKE (+20): amount above 5 times the user's average, with at least 3 prior payments.
• SIG-PAY-HIGH-FIRST (+10): the user's first payment exceeds the organization's high-value threshold (compared only when currencies match).
8.3 Velocity counter design
Velocity signals are computed from MongoDB, so no separate cache server is needed. Counts of events (signups per IP, failed logins per user, payment attempts) are indexed counts over the events collection filtered by orgId, environment, the identifier hash, the event type and createdAt inside the window. Distinct counts (distinct users per IP, distinct cards per device) use an indexed $group aggregation over the same window. Rate limits, login throttling and quotas use the counters collection: one atomic upsert with $inc per request, keyed by org, environment, metric, value hash and window start, with a TTL index on expiresAt. Required compound indexes: (orgId, environment, ipHash, type, createdAt) and (orgId, environment, deviceHash, type, createdAt). Run the window queries for one event concurrently with Promise.all. If a counter query times out, skip that signal and set degraded to true. At the expected scale (up to roughly one million events per month) this meets the latency target; a dedicated cache such as Redis is a future optimization, not a requirement.
8.4 Privacy transforms
• Email: lowercase and trim, then HMAC-SHA256 with HASH_PEPPER. Store the hash, the domain and a masked display value such as j***@example.com.
• IP: HMAC the full address. Store a masked display value (last IPv4 octet or last 80 bits of IPv6 zeroed) plus country and ASN derived at ingest. Country and ASN come from the offline database file, so no IP address ever leaves the server.
• Device id and card fingerprint: HMAC before storage and use in counters.
9. UI and UX requirements
• Design direction: clean, modern, professional. Neutral palette with one accent color. Risk colors are consistent everywhere: green for allow, amber for review, red for block. Inter font, shadcn/ui components, sidebar layout with a top bar for the organization switcher, environment toggle and user menu.
• Pages (public): landing (hero, how it works, features, pricing, call to action), pricing, docs, login and signup.
• Pages (console): Overview, Events, Event detail, Review queue, Lists, Rules, Webhooks, API keys, Usage and plans, Audit log, Notifications, Playground, Settings (thresholds, blocked countries, members, two-factor, danger zone), Platform admin (platform admin users only).
• Every page needs loading skeletons, helpful empty states with a clear next action, and error toasts.
• Dark and light mode, responsive down to tablet width, keyboard navigable, WCAG AA contrast.
• The first-run experience should guide a new organization to create a test key, send a test event from the playground and see it appear in Events.
10. Non-functional requirements
Performance
• NFR-PERF-1: p95 server-side latency under 300 ms for POST /api/v1/events on the Docker deployment. Local lookups and DNS are capped at 150 ms and run in parallel, and counter queries use indexes and run concurrently.
• NFR-PERF-2: console pages load in under 2 seconds on broadband. All tables use cursor pagination.
Security
• NFR-SEC-1: document OWASP Top 10 mitigations in SECURITY.md. Validate all input with Zod. Never use dangerouslySetInnerHTML with user data.
• NFR-SEC-2: API keys are stored as SHA-256 hashes, compared in constant time and never logged. Webhook secrets and TOTP secrets are encrypted at rest with AES-256-GCM using a key from the environment.
• NFR-SEC-3: strict security headers: Content-Security-Policy, HSTS, X-Content-Type-Options, Referrer-Policy and frame-ancestors none on the console.
• NFR-SEC-4: automated tests prove tenant isolation for every console route and API endpoint.
• NFR-SEC-5: sensitive fields are rejected and scrubbed from logs (Section 6.2).
• NFR-SEC-6: SSRF protection for webhooks: HTTPS only, resolve DNS and block private, loopback and link-local addresses, no redirects, 5 second timeout.
• NFR-SEC-7: rate limit authentication endpoints and console mutations.
Privacy
• NFR-PRIV-1: HMAC hashing and masked display as in Section 8.4. Retention per plan. Organization data deletion on request.
Reliability and observability
• NFR-REL-1: fail-open design, idempotent ingestion, webhook retries and graceful degradation when the counter store or a lookup is down.
• NFR-OBS-1: structured JSON logs containing requestId, orgId, latency and decision, with no personal data. Unhandled errors are written to an errors collection (30-day TTL) that platform admins can browse (P1). A /api/health endpoint checks MongoDB and the worker heartbeat.
Quality
• NFR-QA-1: lint, typecheck and tests run in CI on every pull request. At least 80 percent coverage on the risk engine.
11. Environment variables
• MONGODB_URI
• AUTH_SECRET (session signing key)
• HASH_PEPPER (HMAC key for identifiers) and ENCRYPTION_KEY (AES-256-GCM key for webhook secrets and TOTP secrets)
• PLATFORM_ADMIN_EMAIL (the account that is flagged as platform admin when it signs up)
• INTERNAL_JOB_SECRET (protects any internal job endpoint the worker calls)
• DATA_DIR (path to the bundled data files, default ./data)
• LOG_LEVEL
• NEXT_PUBLIC_APP_URL
No variable holds a key for an external service. All variables are validated at startup with Zod, and the app must fail fast with a clear message if a required one is missing. Provide a .env.example file.
12. Testing strategy
• Unit tests: every signal with boundary cases, the rule evaluator, score clamping, decision thresholds, list precedence, masking and hashing helpers.
• Integration tests: the events API (valid, invalid, sensitive fields, idempotency, rate limit, quota, revoked key), velocity behavior across repeated calls, and tenant isolation.
• End-to-end smoke tests (P1): sign up, create organization, create key, send event, review it, add a list entry.
• Simulation: the attack simulator (FR-DEMO-2) doubles as a regression check. Target: at least 90 percent detection on the scripted attack scenarios and under 5 percent false positives on the baseline. These figures describe synthetic traffic only.
13. Delivery phases and acceptance criteria
The MVP is Phases 0 to 2.
Phase 0 - Foundation
Repository with TypeScript strict mode, ESLint, Prettier, Tailwind and shadcn/ui; env validation; MongoDB client with TTL index setup; Dockerfile and Docker Compose (app, mongo, worker); local CI script; /api/health; marketing and console layout shells.
• Accept when: docker compose up starts the app, mongo and worker, the app builds, the local CI script passes and /api/health reports MongoDB and the worker as healthy.
Phase 1 - Core ingestion (MVP part 1)
Auth, organizations and roles, API keys, the events API with identity, IP, velocity and behavior signals, scoring, persistence, test and live environments, idempotency, rate limiting, events list and detail pages, and the playground.
• Accept when: a curl request with a test key returns score, decision and reasons; repeated requests trigger velocity signals; a revoked key is rejected; tenant isolation tests pass; p95 latency target is met in a local benchmark.
Phase 2 - Review console (MVP part 2)
Overview dashboard, review queue, allow and deny lists, thresholds and blocked countries in settings, and audit log writes.
• Accept when: a reviewer can approve and reject events; adding a list entry changes the next decision; changing thresholds changes decisions; dashboard figures match database counts.
Phase 3 - Product layer
Custom rules builder, webhooks with delivery log, usage metering and quotas, audit log UI, documentation site and the SDK.
• Accept when: a custom rule changes a decision; a webhook is delivered and its signature verifies with the SDK; the quota is enforced; a new developer can complete the quickstart in under 10 minutes.
Phase 4 - Launch polish
Platform admin page, demo store, attack simulator with report, retention job in the worker, CSV export, Playwright smoke tests, errors page, README with architecture diagram and self-hosting guide, SECURITY.md, data refresh script, seed script for a demo organization, and Docker Compose deployment.
• Accept when: the simulator report is generated and meets Section 12 targets; a fresh machine runs the whole system with docker compose up after copying .env.example; all P0 and P1 requirements pass.
14. Out of scope and future work
• Machine learning scoring (for example gradient boosting or isolation forest trained on reviewer feedback), as an additional signal beside the rules.
• Device fingerprinting library, VPN detection, graph-based linked-account analysis.
• SSO/SAML, SDKs for other languages, mobile SDKs, chargeback tooling, multi-region deployment.
• Optional adapters for third-party services (a Redis cache, an email provider, OAuth login, commercial IP intelligence, payments) behind the existing provider interfaces, disabled by default.
15. Kickoff prompt for the coding agent
Read this entire SRS before writing code. Build FraudGate phase by phase starting with Phase 0. After each phase, run lint, typecheck and tests, update DECISIONS.md with any assumptions, summarize what is done against the acceptance criteria, then continue to the next phase. Never use mock data in production code paths, never store raw emails, IPs, passwords or card numbers, scope every query by organization, call no third-party service (only open-source libraries and bundled data files), and make the whole system start with docker compose up.