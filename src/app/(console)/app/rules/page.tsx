"use client";

import { useState, useEffect } from "react";
import { Trash2, FlaskConical } from "lucide-react";
import { useConsole } from "@/components/console/console-context";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

interface RuleRow {
  id: string;
  name: string;
  enabled: boolean;
  logic: "all" | "any";
  conditions: Array<{ field: string; operator: string; value: string | number }>;
  action: string;
  points: number;
}

export default function RulesPage() {
  const { toast } = useConsole();
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [name, setName] = useState("");
  const [logic, setLogic] = useState<"all" | "any">("all");
  const [field, setField] = useState("payment.amount");
  const [operator, setOperator] = useState("gt");
  const [value, setValue] = useState("500");
  const [action, setAction] = useState("add_points");
  const [points, setPoints] = useState(25);
  const [dryRunResult, setDryRunResult] = useState<{ totalTested: number; matchedCount: number } | null>(null);

  async function load() {
    const res = await fetch("/api/app/rules");
    if (res.ok) {
      const data = await res.json();
      setRules(data.rules ?? []);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function buildPayload() {
    const isNumeric = field === "payment.amount" || field === "daysSinceFirstSeen" || field.startsWith("velocity.");
    const parsedValue = isNumeric && !Number.isNaN(Number(value)) ? Number(value) : value;
    return {
      name,
      enabled: true,
      logic,
      conditions: [{ field, operator, value: parsedValue }],
      action,
      points: action === "add_points" ? Number(points) : 0,
    };
  }

  async function createRule(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/app/rules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildPayload()),
    });
    const data = await res.json();
    if (res.ok) {
      setName("");
      setDryRunResult(null);
      toast("Rule created");
      await load();
    } else {
      toast(data?.error?.message || "Failed to create rule", "error");
    }
  }

  async function dryRun() {
    const payload = buildPayload();
    const res = await fetch("/api/app/rules/dry-run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setDryRunResult(await res.json());
    }
  }

  async function toggleRule(id: string, enabled: boolean) {
    await fetch("/api/app/rules", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, enabled: !enabled }),
    });
    await load();
  }

  async function deleteRule(id: string) {
    await fetch(`/api/app/rules?id=${id}`, { method: "DELETE" });
    toast("Rule deleted");
    await load();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Custom Rules</h1>
        <p className="text-sm text-slate-500">Up to 25 rules per organization.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Rule Builder</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={createRule} className="space-y-4">
            <div className="grid sm:grid-cols-3 gap-3">
              <Input
                placeholder="Rule name (e.g. High Value NG Payment)"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <Select value={logic} onChange={(e) => setLogic(e.target.value as "all" | "any")}>
                <option value="all">Match ALL conditions</option>
                <option value="any">Match ANY condition</option>
              </Select>
              <Select value={action} onChange={(e) => setAction(e.target.value)}>
                <option value="add_points">Add Points</option>
                <option value="force_review">Force Review</option>
                <option value="force_block">Force Block</option>
                <option value="force_allow">Force Allow</option>
              </Select>
            </div>

            <div className="grid sm:grid-cols-4 gap-3">
              <Select value={field} onChange={(e) => setField(e.target.value)}>
                <option value="type">Event Type</option>
                <option value="payment.amount">Payment Amount</option>
                <option value="payment.currency">Payment Currency</option>
                <option value="ipCountry">IP Country</option>
                <option value="billingCountry">Billing Country</option>
                <option value="emailDomain">Email Domain</option>
                <option value="daysSinceFirstSeen">Days Since First Seen</option>
                <option value="velocity.signupsPerIp10m">Signups / IP (10m)</option>
                <option value="velocity.failedLoginsPerIp10m">Failed Logins / IP (10m)</option>
              </Select>
              <Select value={operator} onChange={(e) => setOperator(e.target.value)}>
                <option value="equals">equals</option>
                <option value="not_equals">not_equals</option>
                <option value="gt">gt</option>
                <option value="gte">gte</option>
                <option value="lt">lt</option>
                <option value="lte">lte</option>
                <option value="in">in (comma-separated)</option>
                <option value="not_in">not_in</option>
              </Select>
              <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Value" required />
              {action === "add_points" && (
                <Input
                  type="number"
                  min={1}
                  max={100}
                  value={points}
                  onChange={(e) => setPoints(Number(e.target.value))}
                  placeholder="Points"
                />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit">Save Rule</Button>
              <Button type="button" variant="outline" onClick={() => void dryRun()}>
                <FlaskConical className="w-4 h-4" /> Dry-Run (Last 100 Events)
              </Button>
              {dryRunResult && (
                <span className="text-sm text-blue-600 font-medium">
                  Would trigger on {dryRunResult.matchedCount} of {dryRunResult.totalTested} recent events.
                </span>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="divide-y divide-slate-200 dark:divide-slate-800">
        {rules.length === 0 ? (
          <CardContent className="p-6 text-sm text-slate-500">No custom rules configured yet.</CardContent>
        ) : (
          rules.map((r) => (
            <div key={r.id} className="p-4 flex items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm">{r.name}</span>
                  <Badge className={r.enabled ? "bg-emerald-500/15 text-emerald-700" : "bg-slate-200 text-slate-600"}>
                    {r.enabled ? "Enabled" : "Disabled"}
                  </Badge>
                  <span className="text-xs font-mono text-slate-500">
                    {r.action} {r.action === "add_points" ? `(+${r.points})` : ""}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1 font-mono">
                  {r.logic.toUpperCase()}: {r.conditions.map((c) => `${c.field} ${c.operator} ${String(c.value)}`).join(" & ")}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => void toggleRule(r.id, r.enabled)}>
                  {r.enabled ? "Disable" : "Enable"}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void deleteRule(r.id)}>
                  <Trash2 className="w-4 h-4 text-red-500" />
                </Button>
              </div>
            </div>
          ))
        )}
      </Card>
    </div>
  );
}
