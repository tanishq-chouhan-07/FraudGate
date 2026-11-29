"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { Check, X } from "lucide-react";
import { useConsole } from "@/components/console/console-context";
import { Badge, Button, Card, CardContent, Input, Select } from "@/components/ui/primitives";
import { decisionBadgeClass, formatDate } from "@/lib/utils";

interface ReviewEvent {
  id: string;
  type: string;
  externalUserId: string;
  emailMasked?: string;
  ipMasked: string;
  ipCountry: string;
  score: number;
  decision: string;
  reasons: Array<{ code: string; message: string; points: number }>;
  createdAt: string;
}

export default function ReviewQueuePage() {
  const { env, toast } = useConsole();
  const [events, setEvents] = useState<ReviewEvent[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [listAction, setListAction] = useState<"" | "allow_user" | "deny_ip" | "deny_user">("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/app/review?env=${env}`);
    if (res.ok) {
      const data = await res.json();
      setEvents(data.events ?? []);
      setSelectedIdx(0);
      setCheckedIds(new Set());
    }
  }, [env]);

  useEffect(() => {
    void load();
  }, [load]);

  const actOnEvent = useCallback(
    async (ids: string[], action: "approve" | "reject") => {
      if (ids.length === 0) return;
      let addToList: { kind: "allow" | "deny"; entityType: "external_user_id" | "ip" } | undefined;
      if (ids.length === 1 && listAction) {
        if (listAction === "allow_user") addToList = { kind: "allow", entityType: "external_user_id" };
        if (listAction === "deny_ip") addToList = { kind: "deny", entityType: "ip" };
        if (listAction === "deny_user") addToList = { kind: "deny", entityType: "external_user_id" };
      }
      const res = await fetch("/api/app/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventIds: ids, action, note, addToList }),
      });
      if (res.ok) {
        toast(`Marked ${ids.length} event(s) as ${action === "approve" ? "legit" : "fraud"}`);
        setNote("");
        setListAction("");
        await load();
      }
    },
    [listAction, note, toast, load],
  );

  // Keyboard shortcuts: A = approve, R = reject, ArrowUp/ArrowDown = navigate
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement)?.tagName)) return;
      const current = events[selectedIdx];
      if (!current) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(events.length - 1, i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key.toLowerCase() === "a") {
        void actOnEvent([current.id], "approve");
      } else if (e.key.toLowerCase() === "r") {
        void actOnEvent([current.id], "reject");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [events, selectedIdx, actOnEvent]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Review Queue</h1>
          <p className="text-xs text-slate-500">
            Shortcuts: <kbd className="px-1 border rounded">↑</kbd> / <kbd className="px-1 border rounded">↓</kbd> to navigate,{" "}
            <kbd className="px-1 border rounded">A</kbd> to approve, <kbd className="px-1 border rounded">R</kbd> to reject.
          </p>
        </div>
        {checkedIds.size > 0 && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => void actOnEvent(Array.from(checkedIds), "approve")}>
              Approve Selected ({checkedIds.size})
            </Button>
            <Button size="sm" variant="danger" onClick={() => void actOnEvent(Array.from(checkedIds), "reject")}>
              Reject Selected ({checkedIds.size})
            </Button>
          </div>
        )}
      </div>

      {events.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-sm text-slate-500">
            No pending review events in <span className="uppercase font-semibold">{env}</span>.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {events.map((ev, idx) => (
            <Card
              key={ev.id}
              className={idx === selectedIdx ? "ring-2 ring-blue-500" : ""}
              onClick={() => setSelectedIdx(idx)}
            >
              <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={checkedIds.has(ev.id)}
                    onChange={(e) => {
                      const next = new Set(checkedIds);
                      if (e.target.checked) next.add(ev.id);
                      else next.delete(ev.id);
                      setCheckedIds(next);
                    }}
                    className="mt-1"
                  />
                  <div>
                    <div className="flex items-center gap-2">
                      <Link href={`/app/events/${ev.id}`} className="font-mono font-semibold text-sm text-blue-600 hover:underline">
                        {ev.externalUserId}
                      </Link>
                      <Badge className={decisionBadgeClass(ev.decision)}>
                        {ev.decision} ({ev.score})
                      </Badge>
                      <span className="text-xs text-slate-500 capitalize">{ev.type}</span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {ev.emailMasked ?? "no email"} · {ev.ipMasked} ({ev.ipCountry}) · {formatDate(ev.createdAt)}
                    </p>
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {ev.reasons.map((r, i) => (
                        <span key={i} className="text-[11px] font-mono bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded">
                          {r.code} (+{r.points})
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    placeholder="Optional note..."
                    value={idx === selectedIdx ? note : ""}
                    onChange={(e) => {
                      setSelectedIdx(idx);
                      setNote(e.target.value);
                    }}
                    className="w-40 h-8 text-xs"
                  />
                  <Select
                    value={idx === selectedIdx ? listAction : ""}
                    onChange={(e) => {
                      setSelectedIdx(idx);
                      setListAction(e.target.value as "" | "allow_user" | "deny_ip" | "deny_user");
                    }}
                    className="w-40 h-8 text-xs"
                  >
                    <option value="">No list action</option>
                    <option value="allow_user">Allow User ID</option>
                    <option value="deny_user">Deny User ID</option>
                    <option value="deny_ip">Deny IP</option>
                  </Select>
                  <Button size="sm" variant="outline" onClick={() => void actOnEvent([ev.id], "approve")}>
                    <Check className="w-4 h-4 text-emerald-600" /> Approve
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => void actOnEvent([ev.id], "reject")}>
                    <X className="w-4 h-4" /> Reject
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
