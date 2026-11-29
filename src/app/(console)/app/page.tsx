"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  BarChart,
  Bar,
  CartesianGrid,
} from "recharts";
import { useConsole } from "@/components/console/console-context";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Skeleton } from "@/components/ui/primitives";
import { decisionBadgeClass, formatDate } from "@/lib/utils";

interface StatsData {
  kpis: {
    events24h: number;
    events24hDelta: number;
    flaggedPct: number;
    flaggedPctDelta: number;
    blocked24h: number;
    blocked24hDelta: number;
    avgScore: number;
    avgScoreDelta: number;
    confirmedFraudRate: number;
    totalReviewed: number;
  };
  series: Array<{ bucket: string; allow: number; review: number; block: number }>;
  topReasons: Array<{ code: string; count: number }>;
  histogram: Array<{ range: string; count: number }>;
  recentHighRisk: Array<{
    id: string;
    type: string;
    externalUserId: string;
    score: number;
    decision: string;
    topReason: string;
    createdAt: string;
  }>;
}

export default function OverviewPage() {
  const { env } = useConsole();
  const [range, setRange] = useState<"24h" | "7d" | "30d">("24h");
  const [data, setData] = useState<StatsData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/app/stats?env=${env}&range=${range}`)
      .then((r) => r.json())
      .then((d) => setData(d))
      .finally(() => setLoading(false));
  }, [env, range]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <Skeleton className="h-72" />
      </div>
    );
  }

  const k = data?.kpis;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Overview</h1>
          <p className="text-sm text-slate-500">
            Showing <span className="font-semibold uppercase">{env}</span> environment metrics
          </p>
        </div>
        <div className="flex gap-1 rounded-md border border-slate-200 dark:border-slate-800 p-1 bg-white dark:bg-slate-900">
          {(["24h", "7d", "30d"] as const).map((r) => (
            <Button
              key={r}
              size="sm"
              variant={range === r ? "primary" : "ghost"}
              onClick={() => setRange(r)}
            >
              {r}
            </Button>
          ))}
        </div>
      </div>

      {k && k.events24h === 0 && (data?.recentHighRisk.length ?? 0) === 0 && (
        <Card className="border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/20">
          <CardContent className="p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-semibold">Welcome to FraudGate!</h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Create a test API key and send your first event from the Playground to see live scoring.
              </p>
            </div>
            <div className="flex gap-2">
              <Link href="/app/api-keys">
                <Button size="sm" variant="outline">Create API Key</Button>
              </Link>
              <Link href="/app/playground">
                <Button size="sm">Open Playground</Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-slate-500">Events (24h)</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{k?.events24h ?? 0}</div>
            <p className="text-xs text-slate-500 mt-1">
              {(k?.events24hDelta ?? 0) >= 0 ? `+${k?.events24hDelta ?? 0}` : k?.events24hDelta} vs prev 24h
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-slate-500">Flagged %</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{k?.flaggedPct ?? 0}%</div>
            <p className="text-xs text-slate-500 mt-1">
              {(k?.flaggedPctDelta ?? 0) >= 0 ? `+${k?.flaggedPctDelta ?? 0}` : k?.flaggedPctDelta}% vs prev 24h
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-slate-500">Blocked (24h)</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-600 dark:text-red-400">{k?.blocked24h ?? 0}</div>
            <p className="text-xs text-slate-500 mt-1">
              {(k?.blocked24hDelta ?? 0) >= 0 ? `+${k?.blocked24hDelta ?? 0}` : k?.blocked24hDelta} vs prev 24h
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-slate-500">Average Score</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{k?.avgScore ?? 0}</div>
            <p className="text-xs text-slate-500 mt-1">
              {(k?.avgScoreDelta ?? 0) >= 0 ? `+${k?.avgScoreDelta ?? 0}` : k?.avgScoreDelta} vs prev 24h
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-slate-500">Confirmed Fraud Rate</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{k?.confirmedFraudRate ?? 0}%</div>
            <p className="text-xs text-slate-500 mt-1">{k?.totalReviewed ?? 0} reviewed events</p>
          </CardContent>
        </Card>
      </div>

      {/* Charts */}
      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Events Over Time (Stacked by Decision)</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.series ?? []}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area type="monotone" dataKey="allow" stackId="1" stroke="#10b981" fill="#10b981" fillOpacity={0.5} />
                <Area type="monotone" dataKey="review" stackId="1" stroke="#f59e0b" fill="#f59e0b" fillOpacity={0.6} />
                <Area type="monotone" dataKey="block" stackId="1" stroke="#ef4444" fill="#ef4444" fillOpacity={0.7} />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Score Distribution</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.histogram ?? []}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis dataKey="range" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" fill="#3b82f6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Top Triggered Reasons</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.topReasons ?? []} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="code" width={150} tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey="count" fill="#f59e0b" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent High-Risk Events</CardTitle>
          </CardHeader>
          <CardContent>
            {data?.recentHighRisk.length === 0 ? (
              <p className="text-sm text-slate-500">No high-risk events yet.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {data?.recentHighRisk.map((ev) => (
                  <Link
                    key={ev.id}
                    href={`/app/events/${ev.id}`}
                    className="py-2.5 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/50 px-2 rounded"
                  >
                    <div>
                      <p className="text-sm font-medium">{ev.externalUserId}</p>
                      <p className="text-xs text-slate-500">
                        {ev.type} · {ev.topReason} · {formatDate(ev.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold">{ev.score}</span>
                      <Badge className={decisionBadgeClass(ev.decision)}>{ev.decision}</Badge>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
