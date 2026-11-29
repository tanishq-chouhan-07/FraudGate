import Link from "next/link";
import { ShieldAlert, Zap, Lock, Activity, CheckCircle2, Terminal } from "lucide-react";

export default function LandingPage() {
  return (
    <div>
      {/* Hero */}
      <section className="py-20 px-4 max-w-6xl mx-auto text-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/50 px-3 py-1 text-xs font-medium text-blue-700 dark:text-blue-300 mb-6">
          100% Self-Hosted · Zero Third-Party Runtime Dependencies
        </div>
        <h1 className="text-4xl sm:text-6xl font-bold tracking-tight max-w-3xl mx-auto">
          Stop fake signups, account takeover & card testing in one API call.
        </h1>
        <p className="mt-6 text-lg text-slate-600 dark:text-slate-400 max-w-2xl mx-auto">
          FraudGate is a multi-tenant, self-hostable risk engine and review console built for
          indie SaaS founders, startups, and small e-commerce teams.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-4">
          <Link
            href="/signup"
            className="bg-blue-600 text-white hover:bg-blue-700 px-6 py-3 rounded-md font-medium"
          >
            Start Free
          </Link>
          <Link
            href="/docs"
            className="border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 px-6 py-3 rounded-md font-medium"
          >
            Read 5-min Quickstart
          </Link>
          <Link
            href="/demo"
            className="border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 px-6 py-3 rounded-md font-medium"
          >
            Try Demo Store
          </Link>
        </div>

        {/* Code preview */}
        <div className="mt-14 max-w-2xl mx-auto text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-5 shadow-xl overflow-x-auto">
          <div className="flex items-center gap-2 text-xs text-slate-400 mb-3">
            <Terminal className="w-4 h-4" />
            <span>POST /api/v1/events</span>
          </div>
          <pre className="text-xs sm:text-sm leading-relaxed">
{`const res = await fraudgate.score({
  type: "signup",
  externalUserId: "usr_9182",
  email: "bot@tempmail.org",
  ip: "198.51.100.42",
  deviceId: "dev_abc123"
});
// -> { score: 85, decision: "block", reasons: ["SIG-EMAIL-DISPOSABLE", "SIG-VEL-IP-SIGNUP"] }`}
          </pre>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="py-16 bg-slate-50 dark:bg-slate-900/50 border-y border-slate-200 dark:border-slate-800">
        <div className="max-w-6xl mx-auto px-4">
          <h2 className="text-2xl sm:text-3xl font-bold text-center mb-12">How FraudGate Works</h2>
          <div className="grid md:grid-cols-3 gap-8">
            <div className="p-6 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <Zap className="w-8 h-8 text-blue-600 mb-4" />
              <h3 className="font-semibold text-lg mb-2">1. Send an Event</h3>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Submit signup, login, or payment attempts via our REST API or `fraudgate-js` SDK.
              </p>
            </div>
            <div className="p-6 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <ShieldAlert className="w-8 h-8 text-amber-500 mb-4" />
              <h3 className="font-semibold text-lg mb-2">2. Deterministic Risk Engine</h3>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                21+ identity, IP, velocity, and behavioral signals plus your custom rules compute a 0–100 score in under 300ms.
              </p>
            </div>
            <div className="p-6 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <Activity className="w-8 h-8 text-emerald-600 mb-4" />
              <h3 className="font-semibold text-lg mb-2">3. Review & Automate</h3>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Inspect flagged events in the Review Queue, update allow/deny lists, and receive signed webhooks.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="py-16 px-4 max-w-6xl mx-auto">
        <h2 className="text-2xl sm:text-3xl font-bold text-center mb-12">Built for Privacy & Self-Hosting</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6 text-sm">
          {[
            "HMAC-SHA256 hashed emails, IPs & devices",
            "Offline IP geo, ASN, cloud & Tor detection",
            "Test & Live environments completely isolated",
            "Custom rule builder with 100-event dry-run",
            "Signed webhooks with SSRF protection & retries",
            "Docker Compose ready: app, mongo & worker",
          ].map((feat) => (
            <div key={feat} className="flex items-start gap-3 p-4 rounded-lg border border-slate-200 dark:border-slate-800">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <span>{feat}</span>
            </div>
          ))}
        </div>
        <div className="mt-12 text-center">
          <Link
            href="/pricing"
            className="inline-flex items-center gap-2 text-blue-600 hover:underline font-medium"
          >
            <Lock className="w-4 h-4" />
            Compare Free & Pro Plans
          </Link>
        </div>
      </section>
    </div>
  );
}
