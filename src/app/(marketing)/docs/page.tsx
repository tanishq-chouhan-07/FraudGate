import Link from "next/link";

const REASON_CODES = [
  ["DENYLIST_MATCH", "100", "Matched an entry on the organization deny list"],
  ["ALLOWLIST_MATCH", "0", "Matched an entry on the organization allow list"],
  ["SIG-EMAIL-DISPOSABLE", "+40", "Email domain is in the disposable email list"],
  ["SIG-EMAIL-NO-MX", "+25", "Email domain has no MX or A records"],
  ["SIG-EMAIL-RANDOM", "+10", "Local part has high Shannon entropy or long digit run"],
  ["SIG-EMAIL-ALIAS-REUSE", "+25", "Normalized email alias already linked to another user"],
  ["SIG-PW-COMMON", "+15", "Client reported signals.passwordCommon = true"],
  ["SIG-IP-ABUSE", "+15 / +30", "IP has prior confirmed fraud or >50% block rate in 30d"],
  ["SIG-IP-DATACENTER", "+20", "IP belongs to a cloud/hosting range or Tor exit node"],
  ["SIG-IP-GEO-BLOCKED", "+40", "IP country is in organization blockedCountries"],
  ["SIG-VEL-IP-SIGNUP", "+35", "> 5 signups from same IP in 10 minutes"],
  ["SIG-VEL-DEVICE-SIGNUP", "+35", "> 3 signups from same device in 60 minutes"],
  ["SIG-VEL-LOGIN-FAIL-IP", "+40", "> 10 failed logins from same IP in 10 minutes"],
  ["SIG-VEL-LOGIN-FAIL-USER", "+30", "> 5 failed logins for same user in 10 minutes"],
  ["SIG-VEL-STUFFING", "+45", "> 5 distinct users attempted from same IP in 10 minutes"],
  ["SIG-VEL-PAY-FAIL", "+40", ">= 3 failed payments from same IP/device in 10 minutes"],
  ["SIG-VEL-PAY-CARDS", "+40", ">= 3 distinct card fingerprints in 60 minutes"],
  ["SIG-VEL-PAY-BURST", "+20", "> 5 payment attempts by same user in 10 minutes"],
  ["SIG-LOGIN-NEW-DEVICE", "+10", "Previously seen user logged in from an unseen device"],
  ["SIG-LOGIN-IMPOSSIBLE-TRAVEL", "+35", "Successful login from a different country within 60 minutes"],
  ["SIG-PAY-GEO-MISMATCH", "+15", "Billing country differs from IP country"],
  ["SIG-PAY-AMOUNT-SPIKE", "+20", "Amount > 5x user's average (>= 3 prior payments)"],
  ["SIG-PAY-HIGH-FIRST", "+10", "First payment exceeds organization highValueThreshold"],
  ["SIGNAL_UNAVAILABLE", "0", "Lookup timed out; degraded=true (fail-open)"],
];

export default function DocsPage() {
  return (
    <div className="max-w-5xl mx-auto px-4 py-12 grid md:grid-cols-[220px_1fr] gap-10">
      <aside className="space-y-2 text-sm sticky top-20 self-start">
        <p className="font-semibold text-xs uppercase tracking-wider text-slate-500 mb-3">
          Documentation
        </p>
        {[
          ["#quickstart", "5-Minute Quickstart"],
          ["#auth", "Authentication"],
          ["#events", "Events Reference"],
          ["#reasons", "Decisions & Reason Codes"],
          ["#rate-limits", "Rate Limits & Errors"],
          ["#idempotency", "Idempotency"],
          ["#webhooks", "Webhooks & Signatures"],
          ["#sdk", "JavaScript SDK"],
          ["#best-practices", "Best Practices"],
          ["#changelog", "Changelog"],
        ].map(([href, label]) => (
          <a
            key={href}
            href={href}
            className="block py-1 text-slate-600 dark:text-slate-400 hover:text-blue-600"
          >
            {label}
          </a>
        ))}
      </aside>

      <article className="space-y-12 max-w-none">
        <section id="quickstart">
          <h1 className="text-3xl font-bold mb-3">FraudGate Documentation</h1>
          <p className="text-slate-600 dark:text-slate-400 mb-6">
            Integrate FraudGate into your signup, login, and payment flows in under 5 minutes.
          </p>
          <h2 className="text-xl font-semibold mb-2">5-Minute Quickstart</h2>
          <ol className="list-decimal list-inside space-y-2 text-sm text-slate-700 dark:text-slate-300 mb-4">
            <li>Sign up and create an organization in the <Link href="/app" className="text-blue-600 underline">Console</Link>.</li>
            <li>Create a Test API Key (`fg_test_...`) under API Keys.</li>
            <li>Send your first event via `curl` or the `fraudgate-js` SDK:</li>
          </ol>
          <pre className="rounded-lg bg-slate-950 text-slate-100 p-4 text-xs overflow-x-auto">
{`curl -X POST http://localhost:3000/api/v1/events \\
  -H "Authorization: Bearer fg_test_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "type": "signup",
    "externalUserId": "user_123",
    "email": "alice@example.com",
    "ip": "192.0.2.10",
    "deviceId": "dev_abc"
  }'`}
          </pre>
        </section>

        <section id="auth">
          <h2 className="text-xl font-semibold mb-2">Authentication</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Pass your API key in the `Authorization: Bearer &lt;api_key&gt;` header. Keys prefixed with
            `fg_test_` route to the isolated test environment; keys prefixed with `fg_live_` route
            to live and count toward your monthly quota.
          </p>
        </section>

        <section id="events">
          <h2 className="text-xl font-semibold mb-2">Events Reference</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-3">
            `POST /api/v1/events` accepts `signup`, `login`, and `payment` events.
          </p>
          <ul className="list-disc list-inside text-sm space-y-1 text-slate-700 dark:text-slate-300">
            <li>`type` (required): `&quot;signup&quot; | &quot;login&quot; | &quot;payment&quot;`</li>
            <li>`externalUserId` (required): your user ID (max 128 chars)</li>
            <li>`ip` (required): IPv4 or IPv6 address</li>
            <li>`email` (required for signup), `deviceId`, `userAgent`, `occurredAt` (max 24h old)</li>
            <li>`login.success` (boolean, required for login)</li>
            <li>`payment`: `amount`, `currency` (ISO 4217), `status` (`attempted | succeeded | failed`), optional `cardFingerprint`, `billingCountry`</li>
            <li>`signals.passwordCommon` (optional boolean from SDK `checkPasswordCommon`)</li>
          </ul>
          <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">
            Additional endpoints: `GET /api/v1/events/&#123;id&#125;` and `POST /api/v1/events/&#123;id&#125;/feedback` (`&#123; outcome: &quot;fraud&quot; | &quot;legit&quot;, note? &#125;`).
          </p>
        </section>

        <section id="reasons">
          <h2 className="text-xl font-semibold mb-3">Decisions & Reason-Code Catalog</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
            Scores range from 0 to 100. Default thresholds: `allow` (&lt; 50), `review` (50–79), `block` (&gt;= 80).
          </p>
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="p-2.5 font-semibold">Code</th>
                  <th className="p-2.5 font-semibold">Points</th>
                  <th className="p-2.5 font-semibold">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {REASON_CODES.map(([code, pts, desc]) => (
                  <tr key={code}>
                    <td className="p-2.5 font-mono">{code}</td>
                    <td className="p-2.5 font-mono">{pts}</td>
                    <td className="p-2.5">{desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section id="rate-limits">
          <h2 className="text-xl font-semibold mb-2">Rate Limits & Errors</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-2">
            Every response includes `X-Request-Id`. Rate-limited responses return `429 rate_limited`
            with `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `Retry-After`.
            When monthly quota is exceeded, the API returns `429 quota_exceeded` — treat this as `allow`
            in your application so legitimate users are never blocked.
          </p>
        </section>

        <section id="idempotency">
          <h2 className="text-xl font-semibold mb-2">Idempotency</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Include an `Idempotency-Key` header (up to 128 chars). Repeating the same key within 24
            hours with the same body returns the original response. Reusing a key with a different body
            returns `409 idempotency_conflict`.
          </p>
        </section>

        <section id="webhooks">
          <h2 className="text-xl font-semibold mb-2">Webhooks & Signature Verification</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-3">
            Webhooks are signed with HMAC-SHA256 in the `FraudGate-Signature: t=...,v1=...` header.
          </p>
          <pre className="rounded-lg bg-slate-950 text-slate-100 p-4 text-xs overflow-x-auto">
{`import { verifyWebhook } from "fraudgate-js";

const isValid = verifyWebhook(rawBody, req.headers["fraudgate-signature"], process.env.WEBHOOK_SECRET);`}
          </pre>
        </section>

        <section id="sdk">
          <h2 className="text-xl font-semibold mb-2">JavaScript SDK</h2>
          <pre className="rounded-lg bg-slate-950 text-slate-100 p-4 text-xs overflow-x-auto">
{`import { FraudGate, checkPasswordCommon } from "fraudgate-js";

const fg = new FraudGate({ apiKey: process.env.FRAUDGATE_KEY!, timeoutMs: 2000, failOpen: true });
const verdict = await fg.score({
  type: "signup",
  externalUserId: "u_42",
  email: "user@example.com",
  ip: "192.0.2.1",
  signals: { passwordCommon: checkPasswordCommon(rawPassword) }
});`}
          </pre>
        </section>

        <section id="best-practices">
          <h2 className="text-xl font-semibold mb-2">Best Practices</h2>
          <ul className="list-disc list-inside text-sm space-y-1 text-slate-700 dark:text-slate-300">
            <li>Always fail-open (`failOpen: true`) on timeouts, network errors, or `429 quota_exceeded`.</li>
            <li>Never send `password`, `cardNumber`, `pan`, or `cvv` — FraudGate rejects them with `422 sensitive_field_rejected`.</li>
            <li>Use `checkPasswordCommon()` locally in your backend so password material never leaves your server.</li>
          </ul>
        </section>

        <section id="changelog">
          <h2 className="text-xl font-semibold mb-2">Changelog</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            <strong>v1.1 (2026-11-28)</strong>: Initial self-hosted release with 21 risk signals,
            review console, custom rules, signed webhooks, `fraudgate-js` SDK, and Docker Compose.
          </p>
        </section>
      </article>
    </div>
  );
}
