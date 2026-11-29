import Link from "next/link";
import { Check } from "lucide-react";

export default function PricingPage() {
  return (
    <div className="max-w-5xl mx-auto px-4 py-16">
      <div className="text-center mb-12">
        <h1 className="text-3xl sm:text-4xl font-bold">Simple, Self-Hosted Plans</h1>
        <p className="mt-3 text-slate-600 dark:text-slate-400">
          No per-seat fees. Plans are assigned by your platform administrator—no external billing.
        </p>
      </div>

      <div className="grid md:grid-cols-2 gap-8 max-w-4xl mx-auto">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-8 flex flex-col">
          <h2 className="text-xl font-bold">Free</h2>
          <p className="text-sm text-slate-500 mt-1">For side projects and early validation</p>
          <div className="mt-6 text-4xl font-bold">
            $0 <span className="text-sm font-normal text-slate-500">/ month</span>
          </div>
          <ul className="mt-6 space-y-3 text-sm flex-1">
            {[
              "1,000 live events per month",
              "Unlimited test-environment events",
              "60 requests per minute per API key",
              "30-day event retention",
              "All 21 built-in risk signals",
              "Review queue, allow/deny lists & playground",
            ].map((item) => (
              <li key={item} className="flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <Link
            href="/signup"
            className="mt-8 block text-center rounded-md border border-slate-300 dark:border-slate-700 py-2.5 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Get Started
          </Link>
        </div>

        <div className="rounded-xl border-2 border-blue-600 p-8 flex flex-col relative">
          <span className="absolute -top-3 right-6 bg-blue-600 text-white text-xs font-semibold px-3 py-0.5 rounded-full">
            Recommended
          </span>
          <h2 className="text-xl font-bold">Pro</h2>
          <p className="text-sm text-slate-500 mt-1">For growing SaaS & e-commerce teams</p>
          <div className="mt-6 text-4xl font-bold">
            Self-Hosted <span className="text-sm font-normal text-slate-500">Admin-assigned</span>
          </div>
          <ul className="mt-6 space-y-3 text-sm flex-1">
            {[
              "50,000 live events per month",
              "Unlimited test-environment events",
              "600 requests per minute per API key",
              "90-day event retention",
              "Custom rules (up to 25) & dry-run",
              "Signed webhooks (up to 5 endpoints) + Slack format",
            ].map((item) => (
              <li key={item} className="flex items-center gap-2">
                <Check className="w-4 h-4 text-blue-600 shrink-0" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <Link
            href="/signup"
            className="mt-8 block text-center rounded-md bg-blue-600 text-white py-2.5 text-sm font-medium hover:bg-blue-700"
          >
            Deploy Pro
          </Link>
        </div>
      </div>
    </div>
  );
}
