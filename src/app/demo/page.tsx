"use client";

import { useState } from "react";
import Link from "next/link";
import { ShieldCheck, ShoppingBag, UserPlus, LogIn } from "lucide-react";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Badge } from "@/components/ui/primitives";
import { decisionBadgeClass } from "@/lib/utils";

interface DemoResult {
  id: string;
  score: number;
  decision: "allow" | "review" | "block";
  reasons: Array<{ code: string; message: string; points: number }>;
  degraded: boolean;
}

export default function DemoStorePage() {
  const [tab, setTab] = useState<"signup" | "login" | "payment">("signup");
  const [externalUserId, setExternalUserId] = useState("demo_user_1");
  const [email, setEmail] = useState("buyer@example.com");
  const [ip, setIp] = useState("192.0.2.25");
  const [deviceId, setDeviceId] = useState("dev_browser_01");
  const [loginSuccess, setLoginSuccess] = useState(true);
  const [amount, setAmount] = useState(49);
  const [billingCountry, setBillingCountry] = useState("US");
  const [result, setResult] = useState<DemoResult | null>(null);
  const [loading, setLoading] = useState(false);

  async function submitDemo(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const payload: Record<string, unknown> = {
        type: tab,
        externalUserId,
        ip,
        deviceId,
      };
      if (tab === "signup") payload.email = email;
      if (tab === "login") payload.login = { success: loginSuccess };
      if (tab === "payment") {
        payload.payment = {
          amount: Number(amount),
          currency: "USD",
          status: "attempted",
          billingCountry,
          cardFingerprint: "card_fp_demo_1",
        };
      }

      const res = await fetch("/api/demo/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok) setResult(data);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 py-10 px-4">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-blue-600" />
            <h1 className="text-2xl font-bold">FraudGate Demo Store</h1>
          </div>
          <Link href="/" className="text-sm text-blue-600 hover:underline">
            Back to FraudGate
          </Link>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Simulate a storefront signup, login, or checkout. Submissions call FraudGate server-side
          in the isolated test environment and display the real-time risk verdict.
        </p>

        <div className="grid md:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={tab === "signup" ? "primary" : "outline"}
                  onClick={() => setTab("signup")}
                >
                  <UserPlus className="w-4 h-4" /> Signup
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={tab === "login" ? "primary" : "outline"}
                  onClick={() => setTab("login")}
                >
                  <LogIn className="w-4 h-4" /> Login
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={tab === "payment" ? "primary" : "outline"}
                  onClick={() => setTab("payment")}
                >
                  <ShoppingBag className="w-4 h-4" /> Checkout
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={submitDemo} className="space-y-3">
                <div>
                  <label className="text-xs font-medium">User ID</label>
                  <Input value={externalUserId} onChange={(e) => setExternalUserId(e.target.value)} required />
                </div>
                {tab === "signup" && (
                  <div>
                    <label className="text-xs font-medium">Email (try tempmail.org for risk)</label>
                    <Input value={email} onChange={(e) => setEmail(e.target.value)} required />
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-medium">IP Address</label>
                    <Input value={ip} onChange={(e) => setIp(e.target.value)} required />
                  </div>
                  <div>
                    <label className="text-xs font-medium">Device ID</label>
                    <Input value={deviceId} onChange={(e) => setDeviceId(e.target.value)} />
                  </div>
                </div>
                {tab === "login" && (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={loginSuccess}
                      onChange={(e) => setLoginSuccess(e.target.checked)}
                    />
                    Login Succeeded
                  </label>
                )}
                {tab === "payment" && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-xs font-medium">Amount (USD)</label>
                      <Input type="number" value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
                    </div>
                    <div>
                      <label className="text-xs font-medium">Billing Country</label>
                      <Input value={billingCountry} onChange={(e) => setBillingCountry(e.target.value)} maxLength={2} />
                    </div>
                  </div>
                )}
                <Button type="submit" className="w-full" disabled={loading}>
                  {loading ? "Scoring..." : `Submit ${tab}`}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>FraudGate Verdict</CardTitle>
            </CardHeader>
            <CardContent>
              {!result ? (
                <p className="text-sm text-slate-500">Submit the form to see the live verdict.</p>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs text-slate-500">Risk Score</p>
                      <p className="text-3xl font-bold">{result.score}/100</p>
                    </div>
                    <Badge className={decisionBadgeClass(result.decision)}>{result.decision}</Badge>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase text-slate-500 mb-2">Reasons</p>
                    {result.reasons.length === 0 ? (
                      <p className="text-xs text-slate-500">No risk signals triggered.</p>
                    ) : (
                      <ul className="space-y-1.5 text-xs">
                        {result.reasons.map((r, i) => (
                          <li key={i} className="flex justify-between p-2 rounded bg-slate-100 dark:bg-slate-800">
                            <span>
                              <strong className="font-mono">{r.code}</strong>: {r.message}
                            </span>
                            <span className="font-mono">+{r.points}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
