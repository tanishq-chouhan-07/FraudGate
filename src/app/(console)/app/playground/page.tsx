"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import { Button, Card, CardContent, CardHeader, CardTitle, Textarea, Badge } from "@/components/ui/primitives";
import { decisionBadgeClass } from "@/lib/utils";

const PRESETS: Record<string, object> = {
  "Normal Signup": {
    type: "signup",
    externalUserId: "user_normal_1",
    email: "alice.smith@gmail.com",
    ip: "192.0.2.15",
    deviceId: "dev_clean_1",
  },
  "Disposable Email": {
    type: "signup",
    externalUserId: "user_disp_1",
    email: "bot99123456@tempmail.org",
    ip: "185.220.100.240",
    deviceId: "dev_tor_1",
    signals: { passwordCommon: true },
  },
  "Bot Burst": {
    type: "signup",
    externalUserId: "bot_user_99",
    email: "xj9k2m8q1z4w@mailinator.com",
    ip: "198.51.100.130",
    deviceId: "dev_bot_farm",
  },
  "Card Testing": {
    type: "payment",
    externalUserId: "card_tester_1",
    ip: "138.68.10.5",
    deviceId: "dev_card_test",
    payment: {
      amount: 1.0,
      currency: "USD",
      status: "failed",
      cardFingerprint: "fp_card_991",
      billingCountry: "US",
    },
  },
  "Impossible Travel": {
    type: "login",
    externalUserId: "travel_user_1",
    ip: "197.210.10.5",
    deviceId: "dev_unknown_99",
    login: { success: true },
  },
};

export default function PlaygroundPage() {
  const [payloadText, setPayloadText] = useState(JSON.stringify(PRESETS["Normal Signup"], null, 2));
  const [response, setResponse] = useState<{
    id?: string;
    score?: number;
    decision?: string;
    reasons?: Array<{ code: string; message: string; points: number }>;
    error?: { code: string; message: string };
  } | null>(null);
  const [loading, setLoading] = useState(false);

  async function runTest() {
    setLoading(true);
    try {
      const parsed = JSON.parse(payloadText);
      const res = await fetch("/api/app/playground", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const data = await res.json();
      setResponse(data);
    } catch {
      setResponse({ error: { code: "invalid_json", message: "Invalid JSON payload" } });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Playground</h1>
        <p className="text-sm text-slate-500">
          Send sample events to the isolated <span className="font-semibold">Test</span> environment.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {Object.entries(PRESETS).map(([name, obj]) => (
          <Button
            key={name}
            size="sm"
            variant="outline"
            onClick={() => setPayloadText(JSON.stringify(obj, null, 2))}
          >
            {name}
          </Button>
        ))}
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Request Payload</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Textarea
              className="font-mono text-xs min-h-[280px]"
              value={payloadText}
              onChange={(e) => setPayloadText(e.target.value)}
            />
            <Button onClick={runTest} disabled={loading}>
              <Play className="w-4 h-4" /> {loading ? "Scoring..." : "Send Test Event"}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Response</CardTitle>
          </CardHeader>
          <CardContent>
            {!response ? (
              <p className="text-sm text-slate-500">Click &quot;Send Test Event&quot; to inspect the score and reasons.</p>
            ) : (
              <div className="space-y-4">
                {response.decision && (
                  <div className="flex items-center gap-3">
                    <span className="text-2xl font-bold">{response.score}/100</span>
                    <Badge className={decisionBadgeClass(response.decision)}>{response.decision}</Badge>
                  </div>
                )}
                <pre className="text-xs bg-slate-950 text-slate-100 p-4 rounded overflow-x-auto">
                  {JSON.stringify(response, null, 2)}
                </pre>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
