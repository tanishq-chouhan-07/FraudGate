# FraudGate — Architectural & Implementation Decisions

This file records assumptions and design decisions made where `SRS.md` is silent.

1. **Test Database Strategy**: Integration tests use `mongodb-memory-server` (or `MONGODB_URI` if provided) so the full test suite runs deterministically in `npm run ci` without requiring an external MongoDB process.
2. **Offline IP Geo/ASN Database**: Since no external runtime calls are permitted and `scripts/refresh-data.ts` fetches open-source lists on demand, the repository ships with a curated, self-contained `data/` bundle (CIDR ranges for countries/ASNs, major cloud providers AWS/GCP/Azure/DigitalOcean/Hetzner/OVH, Tor exit nodes, disposable email domains, and common passwords) using fast binary/prefix matching in pure TypeScript.
3. **Password Reset & Invitations**: Per `FR-AUTH-6` and `FR-ORG-3` (no email delivery), reset links and member invitation links are generated with cryptographically random tokens (SHA-256 hashed in MongoDB) and displayed in the UI for the admin/owner to copy and share.
4. **CSRF Protection**: All cookie-authenticated mutations under `/api/app/*` verify `Origin`/`Referer` host match against `NEXT_PUBLIC_APP_URL` (or request `Host` header) in addition to `sameSite=lax` `httpOnly` session cookies.
5. **Encryption at Rest**: Webhook secrets and TOTP secrets are encrypted with AES-256-GCM using a 32-byte key derived via SHA-256 from `ENCRYPTION_KEY`, storing `iv:authTag:ciphertext` in base64.
6. **API Key Cache**: The 60-second in-process API key cache is explicitly invalidated on key revocation/rotation (`FR-KEY-3`) and keyed by SHA-256(apiKey) so no raw key is ever retained in memory.
7. **Idempotency Body Hash**: `Idempotency-Key` stores a SHA-256 hash of the canonicalized request JSON body alongside the cached response (24h TTL). Same key + different body hash returns `409 idempotency_conflict`.
