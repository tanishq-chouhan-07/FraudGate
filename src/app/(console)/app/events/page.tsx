"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { Download } from "lucide-react";
import { useConsole } from "@/components/console/console-context";
import { Badge, Button, Card, Input, Select, Skeleton } from "@/components/ui/primitives";
import { decisionBadgeClass, formatDate, scoreColorClass } from "@/lib/utils";

interface EventRow {
  id: string;
  type: string;
  externalUserId: string;
  emailMasked?: string;
  ipMasked: string;
  ipCountry: string;
  score: number;
  decision: string;
  reasons: Array<{ code: string }>;
  createdAt: string;
}

export default function EventsPage() {
  const { env } = useConsole();
  const [events, setEvents] = useState<EventRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [type, setType] = useState("");
  const [decision, setDecision] = useState("");
  const [search, setSearch] = useState("");

  const fetchEvents = useCallback(
    async (cursor?: string | null) => {
      setLoading(true);
      const qs = new URLSearchParams({ env });
      if (type) qs.set("type", type);
      if (decision) qs.set("decision", decision);
      if (search) qs.set("q", search);
      if (cursor) qs.set("cursor", cursor);

      const res = await fetch(`/api/app/events?${qs.toString()}`);
      const data = await res.json();
      if (cursor) {
        setEvents((prev) => [...prev, ...(data.events ?? [])]);
      } else {
        setEvents(data.events ?? []);
      }
      setNextCursor(data.nextCursor ?? null);
      setLoading(false);
    },
    [env, type, decision, search],
  );

  useEffect(() => {
    void fetchEvents(null);
  }, [fetchEvents]);

  const exportUrl = `/api/app/events?${new URLSearchParams({
    env,
    ...(type ? { type } : {}),
    ...(decision ? { decision } : {}),
    ...(search ? { q: search } : {}),
    format: "csv",
  }).toString()}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Events</h1>
        <a href={exportUrl}>
          <Button variant="outline" size="sm">
            <Download className="w-4 h-4" /> Export CSV
          </Button>
        </a>
      </div>

      <Card className="p-4 flex flex-wrap gap-3">
        <Input
          placeholder="Search externalUserId..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-56"
        />
        <Select value={type} onChange={(e) => setType(e.target.value)} className="w-36">
          <option value="">All types</option>
          <option value="signup">Signup</option>
          <option value="login">Login</option>
          <option value="payment">Payment</option>
        </Select>
        <Select value={decision} onChange={(e) => setDecision(e.target.value)} className="w-36">
          <option value="">All decisions</option>
          <option value="allow">Allow</option>
          <option value="review">Review</option>
          <option value="block">Block</option>
        </Select>
      </Card>

      <Card className="overflow-x-auto">
        {loading && events.length === 0 ? (
          <div className="p-6 space-y-3">
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
          </div>
        ) : events.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No events found in <span className="uppercase font-semibold">{env}</span>. Try sending one from the{" "}
            <Link href="/app/playground" className="text-blue-600 underline">
              Playground
            </Link>
            .
          </div>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-xs uppercase text-slate-500">
              <tr>
                <th className="p-3">Time</th>
                <th className="p-3">Type</th>
                <th className="p-3">User ID</th>
                <th className="p-3">Email</th>
                <th className="p-3">IP</th>
                <th className="p-3">Country</th>
                <th className="p-3">Score</th>
                <th className="p-3">Decision</th>
                <th className="p-3">Top Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {events.map((ev) => (
                <tr key={ev.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="p-3 whitespace-nowrap text-xs text-slate-500">
                    <Link href={`/app/events/${ev.id}`} className="hover:underline">
                      {formatDate(ev.createdAt)}
                    </Link>
                  </td>
                  <td className="p-3 capitalize">{ev.type}</td>
                  <td className="p-3 font-mono text-xs">
                    <Link href={`/app/events/${ev.id}`} className="text-blue-600 hover:underline">
                      {ev.externalUserId}
                    </Link>
                  </td>
                  <td className="p-3 font-mono text-xs">{ev.emailMasked ?? "—"}</td>
                  <td className="p-3 font-mono text-xs">{ev.ipMasked}</td>
                  <td className="p-3">{ev.ipCountry}</td>
                  <td className={`p-3 font-mono font-bold ${scoreColorClass(ev.score)}`}>
                    {ev.score}
                  </td>
                  <td className="p-3">
                    <Badge className={decisionBadgeClass(ev.decision)}>{ev.decision}</Badge>
                  </td>
                  <td className="p-3 font-mono text-xs">{ev.reasons[0]?.code ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {nextCursor && (
        <div className="text-center">
          <Button variant="outline" onClick={() => void fetchEvents(nextCursor)} disabled={loading}>
            Load More
          </Button>
        </div>
      )}
    </div>
  );
}
