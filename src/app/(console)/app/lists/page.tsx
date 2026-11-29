"use client";

import { useState, useEffect } from "react";
import { Trash2 } from "lucide-react";
import { useConsole } from "@/components/console/console-context";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Select, Textarea } from "@/components/ui/primitives";
import { formatDate } from "@/lib/utils";

interface ListRow {
  id: string;
  kind: "allow" | "deny";
  entityType: string;
  valueMasked: string;
  reason: string;
  expiresAt: string | null;
  createdAt: string;
}

export default function ListsPage() {
  const { toast } = useConsole();
  const [entries, setEntries] = useState<ListRow[]>([]);
  const [kind, setKind] = useState<"allow" | "deny">("deny");
  const [entityType, setEntityType] = useState("ip");
  const [bulkText, setBulkText] = useState("");
  const [reason, setReason] = useState("");
  const [expiresInDays, setExpiresInDays] = useState("");

  async function load() {
    const res = await fetch("/api/app/lists");
    if (res.ok) {
      const data = await res.json();
      setEntries(data.entries ?? []);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function addEntries(e: React.FormEvent) {
    e.preventDefault();
    const values = bulkText
      .split(/[\n,]+/)
      .map((v) => v.trim())
      .filter(Boolean);
    if (values.length === 0) return;

    const res = await fetch("/api/app/lists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind,
        entityType,
        values,
        reason: reason || undefined,
        expiresInDays: expiresInDays ? Number(expiresInDays) : undefined,
      }),
    });
    if (res.ok) {
      setBulkText("");
      setReason("");
      setExpiresInDays("");
      toast(`Added ${values.length} entry(ies)`);
      await load();
    } else {
      const data = await res.json();
      toast(data?.error?.message || "Failed to add entries", "error");
    }
  }

  async function removeEntry(id: string) {
    const res = await fetch(`/api/app/lists?id=${id}`, { method: "DELETE" });
    if (res.ok) {
      toast("Entry removed");
      await load();
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Allow & Deny Lists</h1>

      <Card>
        <CardHeader>
          <CardTitle>Add or Bulk Import Entries</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={addEntries} className="space-y-3">
            <div className="grid sm:grid-cols-4 gap-3">
              <Select value={kind} onChange={(e) => setKind(e.target.value as "allow" | "deny")}>
                <option value="deny">Deny (Block)</option>
                <option value="allow">Allow (Bypass)</option>
              </Select>
              <Select value={entityType} onChange={(e) => setEntityType(e.target.value)}>
                <option value="ip">IP Address</option>
                <option value="email">Email</option>
                <option value="email_domain">Email Domain</option>
                <option value="device_id">Device ID</option>
                <option value="external_user_id">External User ID</option>
              </Select>
              <Input
                placeholder="Reason (optional)"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <Input
                type="number"
                placeholder="Expires in days (optional)"
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
                min={1}
              />
            </div>
            <Textarea
              placeholder="Paste one or more values (comma or newline separated)..."
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              required
            />
            <Button type="submit">Add Entries</Button>
          </form>
        </CardContent>
      </Card>

      <Card className="overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
            <tr>
              <th className="p-3">List</th>
              <th className="p-3">Type</th>
              <th className="p-3">Masked Value</th>
              <th className="p-3">Reason</th>
              <th className="p-3">Expires</th>
              <th className="p-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {entries.map((e) => (
              <tr key={e.id}>
                <td className="p-3">
                  <Badge className={e.kind === "deny" ? "bg-red-500/15 text-red-700" : "bg-emerald-500/15 text-emerald-700"}>
                    {e.kind}
                  </Badge>
                </td>
                <td className="p-3 font-mono text-xs">{e.entityType}</td>
                <td className="p-3 font-mono text-xs">{e.valueMasked}</td>
                <td className="p-3 text-xs text-slate-500">{e.reason || "—"}</td>
                <td className="p-3 text-xs text-slate-500">
                  {e.expiresAt ? formatDate(e.expiresAt) : "Never"}
                </td>
                <td className="p-3 text-right">
                  <Button size="sm" variant="ghost" onClick={() => void removeEntry(e.id)}>
                    <Trash2 className="w-4 h-4 text-red-500" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
