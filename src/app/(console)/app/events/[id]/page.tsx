"use client";

import { useState, useEffect, use, useCallback } from "react";
import Link from "next/link";
import { useConsole } from "@/components/console/console-context";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Skeleton } from "@/components/ui/primitives";
import { decisionBadgeClass, formatDate, scoreColorClass } from "@/lib/utils";

interface EventDetail {
  id: string;
  environment: string;
  type: string;
  externalUserId: string;
  emailMasked?: string;
  emailDomain?: string;
  ipMasked: string;
  ipCountry: string;
  asn: string;
  userAgent?: string;
  payload: Record<string, unknown>;
  score: number;
  decision: string;
  reasons: Array<{ code: string; message: string; points: number }>;
  degraded: boolean;
  review: { status: string; outcome?: string; note?: string };
  createdAt: string;
}

export default function EventDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { toast } = useConsole();
  const [event, setEvent] = useState<EventDetail | null>(null);
  const [related, setRelated] = useState<Array<{ id: string; type: string; externalUserId: string; score: number; decision: string; createdAt: string }>>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/app/events/${id}`);
    if (res.ok) {
      const data = await res.json();
      setEvent(data.event);
      setRelated(data.related ?? []);
    }
    setLoading(false);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleReview(action: "approve" | "reject") {
    const res = await fetch("/api/app/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventIds: [id], action }),
    });
    if (res.ok) {
      toast(`Event ${action === "approve" ? "approved" : "rejected"}`);
      await load();
    }
  }

  if (loading) return <Skeleton className="h-96" />;
  if (!event) return <div className="text-sm text-slate-500">Event not found.</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link href="/app/events" className="text-xs text-blue-600 hover:underline">
            ← Back to Events
          </Link>
          <h1 className="text-2xl font-bold mt-1">Event {event.id}</h1>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => void handleReview("approve")}>
            Approve (Legit)
          </Button>
          <Button size="sm" variant="danger" onClick={() => void handleReview("reject")}>
            Reject (Fraud)
          </Button>
        </div>
      </div>

      <div className="grid md:grid-cols-3 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Risk Score</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className={`text-5xl font-bold ${scoreColorClass(event.score)}`}>
              {event.score}
              <span className="text-base font-normal text-slate-400"> / 100</span>
            </div>
            <Badge className={decisionBadgeClass(event.decision)}>{event.decision}</Badge>
            {event.degraded && (
              <p className="text-xs text-amber-600">Degraded mode: one or more lookups timed out.</p>
            )}
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle>Summary & Geo</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 text-sm">
            <div><span className="text-slate-500">Type:</span> <span className="capitalize">{event.type}</span></div>
            <div><span className="text-slate-500">Environment:</span> <span className="uppercase">{event.environment}</span></div>
            <div><span className="text-slate-500">User ID:</span> <span className="font-mono">{event.externalUserId}</span></div>
            <div><span className="text-slate-500">Email:</span> <span className="font-mono">{event.emailMasked ?? "—"}</span></div>
            <div><span className="text-slate-500">IP:</span> <span className="font-mono">{event.ipMasked}</span></div>
            <div><span className="text-slate-500">Country / ASN:</span> {event.ipCountry} ({event.asn})</div>
            <div><span className="text-slate-500">Review Status:</span> <span className="capitalize">{event.review.status}</span></div>
            <div><span className="text-slate-500">Created:</span> {formatDate(event.createdAt)}</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Reasons ({event.reasons.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {event.reasons.length === 0 ? (
              <p className="text-sm text-slate-500">No risk signals triggered.</p>
            ) : (
              <div className="space-y-2">
                {event.reasons.map((r, idx) => (
                  <div key={idx} className="flex items-center justify-between p-2.5 rounded border border-slate-200 dark:border-slate-800 text-sm">
                    <div>
                      <p className="font-mono text-xs font-semibold">{r.code}</p>
                      <p className="text-xs text-slate-500">{r.message}</p>
                    </div>
                    <span className="font-mono font-bold">+{r.points}</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Related Events Timeline</CardTitle>
          </CardHeader>
          <CardContent>
            {related.length === 0 ? (
              <p className="text-sm text-slate-500">No related events for this user, IP, or device.</p>
            ) : (
              <div className="space-y-2">
                {related.map((r) => (
                  <Link
                    key={r.id}
                    href={`/app/events/${r.id}`}
                    className="flex items-center justify-between p-2 rounded hover:bg-slate-50 dark:hover:bg-slate-800 text-xs"
                  >
                    <span>
                      <span className="capitalize font-medium">{r.type}</span> · {r.externalUserId} · {formatDate(r.createdAt)}
                    </span>
                    <Badge className={decisionBadgeClass(r.decision)}>
                      {r.decision} ({r.score})
                    </Badge>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Sanitized Payload</CardTitle>
        </CardHeader>
        <CardContent>
          <pre className="text-xs bg-slate-950 text-slate-100 p-4 rounded overflow-x-auto">
            {JSON.stringify(event.payload, null, 2)}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}
