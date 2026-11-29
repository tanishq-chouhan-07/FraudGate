"use client";

import { useState, useEffect } from "react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from "@/components/ui/primitives";

interface UsageData {
  plan: string;
  period: string;
  eventCount: number;
  limits: { monthlyEvents: number; rpm: number; retentionDays: number };
  daily: Array<{ day: string; count: number }>;
}

export default function UsagePage() {
  const [data, setData] = useState<UsageData | null>(null);

  useEffect(() => {
    fetch("/api/app/usage")
      .then((r) => r.json())
      .then(setData);
  }, []);

  if (!data) return <Skeleton className="h-72" />;

  const pct = Math.min(100, Math.round((data.eventCount / data.limits.monthlyEvents) * 100));

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Usage & Plans</h1>

      <div className="grid sm:grid-cols-3 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-xs text-slate-500">Current Plan</CardTitle></CardHeader>
          <CardContent className="text-2xl font-bold uppercase">{data.plan}</CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-xs text-slate-500">Live Events ({data.period})</CardTitle></CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {data.eventCount.toLocaleString()} / {data.limits.monthlyEvents.toLocaleString()}
            </div>
            <div className="w-full h-2 bg-slate-200 dark:bg-slate-800 rounded mt-2 overflow-hidden">
              <div className="h-full bg-blue-600" style={{ width: `${pct}%` }} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-xs text-slate-500">Limits</CardTitle></CardHeader>
          <CardContent className="text-sm">
            {data.limits.rpm} req/min · {data.limits.retentionDays}-day retention
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Daily Live Events</CardTitle></CardHeader>
        <CardContent className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.daily}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
              <XAxis dataKey="day" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="count" fill="#3b82f6" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>
    </div>
  );
}
