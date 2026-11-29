"use client";

import { useState, useEffect } from "react";
import { Send, Trash2 } from "lucide-react";
import { useConsole } from "@/components/console/console-context";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";
import { formatDate } from "@/lib/utils";

interface WebhookRow {
  id: string;
  url: string;
  format: string;
  enabled: boolean;
  triggers: Array<{ type: string; scoreThreshold?: number }>;
}

interface DeliveryRow {
  id: string;
  webhookId: string;
  eventId: string;
  attempt: number;
  status: string;
  responseCode: number | null;
  createdAt: string;
}

export default function WebhooksPage() {
  const { toast } = useConsole();
  const [webhooks, setWebhooks] = useState<WebhookRow[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [url, setUrl] = useState("");
  const [format, setFormat] = useState<"json" | "slack">("json");
  const [trigger, setTrigger] = useState<"decision_block" | "decision_review" | "score_gte">("decision_block");
  const [newSecret, setNewSecret] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/app/webhooks");
    if (res.ok) {
      const data = await res.json();
      setWebhooks(data.webhooks ?? []);
      setDeliveries(data.deliveries ?? []);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function createWebhook(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/app/webhooks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url,
        format,
        triggers: [{ type: trigger, ...(trigger === "score_gte" ? { scoreThreshold: 70 } : {}) }],
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setNewSecret(data.webhook.secret);
      setUrl("");
      toast("Webhook added");
      await load();
    } else {
      toast(data?.error?.message || "Failed to create webhook", "error");
    }
  }

  async function testWebhook(id: string) {
    const res = await fetch(`/api/app/webhooks/${id}/test`, { method: "POST" });
    const data = await res.json();
    toast(data.ok ? `Test delivered (${data.statusCode})` : `Test failed: ${data.body}`, data.ok ? "info" : "error");
  }

  async function deleteWebhook(id: string) {
    await fetch(`/api/app/webhooks?id=${id}`, { method: "DELETE" });
    toast("Webhook deleted");
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Webhooks & Alerts</h1>

      {newSecret && (
        <Card className="border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30">
          <CardContent className="p-4 flex justify-between items-center">
            <div>
              <p className="text-sm font-semibold">Webhook Signing Secret (copy now):</p>
              <code className="text-xs font-mono">{newSecret}</code>
            </div>
            <Button size="sm" variant="outline" onClick={() => setNewSecret(null)}>Dismiss</Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Add HTTPS Webhook Endpoint (max 5)</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={createWebhook} className="flex flex-wrap gap-3">
            <Input
              type="url"
              placeholder="https://api.yourapp.com/webhooks/fraudgate"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              required
              className="flex-1 min-w-[260px]"
            />
            <Select value={format} onChange={(e) => setFormat(e.target.value as "json" | "slack")} className="w-36">
              <option value="json">JSON (Signed)</option>
              <option value="slack">Slack / Discord</option>
            </Select>
            <Select value={trigger} onChange={(e) => setTrigger(e.target.value as "decision_block" | "decision_review" | "score_gte")} className="w-44">
              <option value="decision_block">On Block</option>
              <option value="decision_review">On Review</option>
              <option value="score_gte">Score &gt;= 70</option>
            </Select>
            <Button type="submit">Add Endpoint</Button>
          </form>
        </CardContent>
      </Card>

      <Card className="divide-y divide-slate-200 dark:divide-slate-800">
        {webhooks.map((w) => (
          <div key={w.id} className="p-4 flex items-center justify-between gap-4">
            <div>
              <p className="font-mono text-sm">{w.url}</p>
              <p className="text-xs text-slate-500 uppercase">{w.format} · {w.triggers.map((t) => t.type).join(", ")}</p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => void testWebhook(w.id)}>
                <Send className="w-3.5 h-3.5" /> Test Send
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void deleteWebhook(w.id)}>
                <Trash2 className="w-4 h-4 text-red-500" />
              </Button>
            </div>
          </div>
        ))}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recent Deliveries</CardTitle>
        </CardHeader>
        <CardContent>
          {deliveries.length === 0 ? (
            <p className="text-sm text-slate-500">No webhook deliveries recorded yet.</p>
          ) : (
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2">Time</th>
                  <th className="py-2">Event ID</th>
                  <th className="py-2">Attempt</th>
                  <th className="py-2">Status</th>
                  <th className="py-2">HTTP Code</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {deliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2">{formatDate(d.createdAt)}</td>
                    <td className="py-2 font-mono">{d.eventId}</td>
                    <td className="py-2">{d.attempt}</td>
                    <td className="py-2">
                      <Badge className={d.status === "success" ? "bg-emerald-500/15 text-emerald-700" : "bg-amber-500/15 text-amber-700"}>
                        {d.status}
                      </Badge>
                    </td>
                    <td className="py-2 font-mono">{d.responseCode ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
