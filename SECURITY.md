# FraudGate Security & OWASP Top 10 Mitigations

## OWASP Top 10 Coverage

1. **Broken Access Control (A01)**:
   - Every database query in `/api/app/*` and `/api/v1/*` derives `orgId` strictly from the authenticated server-side session or API key (`FR-ORG-4`).
   - Role-based access control (`owner`, `admin`, `analyst`, `viewer`) is enforced on every console mutation.
   - Cross-tenant resource lookups return `404 Not Found`.

2. **Cryptographic Failures (A02)**:
   - Passwords hashed with Argon2id (`@node-rs/argon2`).
   - API keys hashed with SHA-256 and compared in constant time (`crypto.timingSafeEqual`).
   - Webhook secrets and TOTP secrets encrypted at rest with AES-256-GCM (`ENCRYPTION_KEY`).
   - PII (emails, IPs, device IDs, card fingerprints) HMAC-SHA256 hashed with `HASH_PEPPER` before storage; raw values are never persisted.

3. **Injection (A03)**:
   - All request payloads are validated with strict Zod schemas.
   - Regex search inputs are escaped before MongoDB `$regex` queries.
   - `dangerouslySetInnerHTML` is never used.

4. **Insecure Design (A04)**:
   - Sensitive fields (`password`, `cardNumber`, `pan`, `cvv`, and Luhn-valid 13–19 digit strings) are rejected with `422 sensitive_field_rejected` before logging or storage.
   - Fail-open design ensures legitimate traffic is not blocked if DNS or counters time out.

5. **Security Misconfiguration (A05)**:
   - Strict security headers (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `frame-ancestors 'none'`) configured in `next.config.ts`.
   - Startup environment validation fails fast on missing secrets.

6. **Authentication Failures (A07)**:
   - `httpOnly`, `sameSite=lax` session cookies stored server-side in MongoDB.
   - CSRF origin verification on all cookie-authenticated mutations.
   - Login throttling via MongoDB TTL counters and temporary account lockout after 5 failures.
   - Optional TOTP two-factor authentication with single-use recovery codes.

7. **Server-Side Request Forgery (A10)**:
   - Webhook URLs must use HTTPS, resolve DNS prior to connection, block private/loopback/link-local/CGNAT IPs, disable HTTP redirects, and enforce a 5-second timeout (`NFR-SEC-6`).
