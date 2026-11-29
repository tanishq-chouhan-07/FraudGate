"use client";

import { useState, useEffect } from "react";
import { Card, Input } from "@/components/ui/primitives";
import { formatDate } from "@/lib/utils";

interface AuditRow {
  id: string;
  actorType: string;
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  ipMasked: string;
  createdAt: string;
}

export default function AuditLogPage() {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    const qs = filter ? `?action=${encodeURIComponent(filter)}` : "";
    fetch(`/api/app/audit-log${qs}`)
      .then((r) => r.json())
      .then((d) => setLogs(d.logs ?? []));
  }, [filter]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Audit Log</h1>
        <Input
          placeholder="Filter by action (e.g. api_key)..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="w-64"
        />
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
            <tr>
              <th className="p-3">Time</th>
              <th className="p-3">Action</th>
              <th className="p-3">Actor</th>
              <th className="p-3">Target</th>
              <th className="p-3">IP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {logs.map((l) => (
              <tr key={l.id}>
                <td className="p-3 whitespace-nowrap">{formatDate(l.createdAt)}</td>
                <td className="p-3 font-mono font-semibold">{l.action}</td>
                <td className="p-3 font-mono">{l.actorType}:{l.actorId.slice(-6)}</td>
                <td className="p-3 font-mono">{l.targetType}:{l.targetId.slice(-8)}</td>
                <td className="p-3 font-mono">{l.ipMasked}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
