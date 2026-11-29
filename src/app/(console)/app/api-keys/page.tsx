"use client";

import { useState, useEffect } from "react";
import { KeyRound, RefreshCw, Trash2 } from "lucide-react";
import { useConsole } from "@/components/console/console-context";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";
import { formatDate } from "@/lib/utils";

interface KeyRow {
  id: string;
  name: string;
  environment: "test" | "live";
  prefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export default function ApiKeysPage() {
  const { toast } = useConsole();
  const [keys, setKeys] = useState<KeyRow[]>([]);
  const [name, setName] = useState("");
  const [environment, setEnvironment] = useState<"test" | "live">("test");
  const [newRawKey, setNewRawKey] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/app/api-keys");
    if (res.ok) {
      const data = await res.json();
      setKeys(data.keys ?? []);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function createKey(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/app/api-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, environment }),
    });
    const data = await res.json();
    if (res.ok) {
      setNewRawKey(data.key.rawKey);
      setName("");
      toast("API key created");
      await load();
    } else {
      toast(data?.error?.message || "Failed to create key", "error");
    }
  }

  async function revokeKey(id: string) {
    const res = await fetch(`/api/app/api-keys/${id}/revoke`, { method: "POST" });
    if (res.ok) {
      toast("API key revoked immediately");
      await load();
    }
  }

  async function rotateKey(id: string) {
    const res = await fetch(`/api/app/api-keys/${id}/rotate`, { method: "POST" });
    const data = await res.json();
    if (res.ok) {
      setNewRawKey(data.key.rawKey);
      toast("New key created; old key scheduled for revocation in 24h");
      await load();
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">API Keys</h1>

      {newRawKey && (
        <Card className="border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30">
          <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Copy your new API key now — it will not be shown again:</p>
              <code className="text-xs font-mono bg-white dark:bg-slate-900 px-2 py-1 rounded mt-1 inline-block">
                {newRawKey}
              </code>
            </div>
            <Button size="sm" variant="outline" onClick={() => setNewRawKey(null)}>
              Dismiss
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Create API Key</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={createKey} className="flex flex-wrap gap-3">
            <Input
              placeholder="Key name (e.g. Backend Production)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="w-64"
            />
            <Select
              value={environment}
              onChange={(e) => setEnvironment(e.target.value as "test" | "live")}
              className="w-36"
            >
              <option value="test">Test</option>
              <option value="live">Live</option>
            </Select>
            <Button type="submit">
              <KeyRound className="w-4 h-4" /> Create Key
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
            <tr>
              <th className="p-3">Name</th>
              <th className="p-3">Environment</th>
              <th className="p-3">Prefix</th>
              <th className="p-3">Last Used</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {keys.map((k) => (
              <tr key={k.id}>
                <td className="p-3 font-medium">{k.name}</td>
                <td className="p-3">
                  <Badge className={k.environment === "live" ? "bg-emerald-500/15 text-emerald-700" : "bg-amber-500/15 text-amber-700"}>
                    {k.environment}
                  </Badge>
                </td>
                <td className="p-3 font-mono text-xs">{k.prefix}...</td>
                <td className="p-3 text-xs text-slate-500">
                  {k.lastUsedAt ? formatDate(k.lastUsedAt) : "Never"}
                </td>
                <td className="p-3">
                  {k.revokedAt ? (
                    <Badge className="bg-red-500/15 text-red-700">Revoked</Badge>
                  ) : (
                    <Badge className="bg-emerald-500/15 text-emerald-700">Active</Badge>
                  )}
                </td>
                <td className="p-3 text-right space-x-2">
                  {!k.revokedAt && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => void rotateKey(k.id)}>
                        <RefreshCw className="w-3.5 h-3.5" /> Rotate
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => void revokeKey(k.id)}>
                        <Trash2 className="w-3.5 h-3.5" /> Revoke
                      </Button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
