"use client";

import { useState, useEffect } from "react";
import { useConsole } from "@/components/console/console-context";
import { Button, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { formatDate } from "@/lib/utils";

interface AdminOrg {
  id: string;
  name: string;
  slug: string;
  plan: "free" | "pro";
  createdAt: string;
}

interface AdminError {
  id: string;
  requestId: string;
  route: string;
  message: string;
  createdAt: string;
}

export default function PlatformAdminPage() {
  const { toast } = useConsole();
  const [orgs, setOrgs] = useState<AdminOrg[]>([]);
  const [errors, setErrors] = useState<AdminError[]>([]);

  async function load() {
    const res = await fetch("/api/app/platform-admin");
    if (res.ok) {
      const data = await res.json();
      setOrgs(data.organizations ?? []);
      setErrors(data.errors ?? []);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function setPlan(orgId: string, plan: "free" | "pro") {
    const res = await fetch("/api/app/platform-admin", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, plan }),
    });
    if (res.ok) {
      toast(`Updated plan to ${plan}`);
      await load();
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Platform Admin</h1>

      <Card>
        <CardHeader><CardTitle>Organizations ({orgs.length})</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
              <tr>
                <th className="py-2">Name</th>
                <th className="py-2">Slug</th>
                <th className="py-2">Plan</th>
                <th className="py-2 text-right">Assign Plan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {orgs.map((o) => (
                <tr key={o.id}>
                  <td className="py-2 font-medium">{o.name}</td>
                  <td className="py-2 font-mono text-xs">{o.slug}</td>
                  <td className="py-2 uppercase font-semibold text-xs">{o.plan}</td>
                  <td className="py-2 text-right space-x-2">
                    <Button size="sm" variant="outline" onClick={() => void setPlan(o.id, "free")}>
                      Free
                    </Button>
                    <Button size="sm" onClick={() => void setPlan(o.id, "pro")}>
                      Pro
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Recent Unhandled Errors (30-day TTL)</CardTitle></CardHeader>
        <CardContent>
          {errors.length === 0 ? (
            <p className="text-sm text-slate-500">No errors recorded.</p>
          ) : (
            <div className="space-y-2 text-xs font-mono">
              {errors.map((e) => (
                <div key={e.id} className="p-2 rounded bg-slate-100 dark:bg-slate-800">
                  <span className="text-slate-500">{formatDate(e.createdAt)}</span> · {e.route} · {e.requestId} — {e.message}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
