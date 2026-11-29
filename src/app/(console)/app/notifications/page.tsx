"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useConsole } from "@/components/console/console-context";
import { Badge, Button, Card, CardContent } from "@/components/ui/primitives";
import { formatDate } from "@/lib/utils";

interface NotifRow {
  id: string;
  type: string;
  message: string;
  eventId: string | null;
  readAt: string | null;
  createdAt: string;
}

export default function NotificationsPage() {
  const { toast } = useConsole();
  const [items, setItems] = useState<NotifRow[]>([]);

  async function load() {
    const res = await fetch("/api/app/notifications");
    if (res.ok) {
      const data = await res.json();
      setItems(data.notifications ?? []);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function markAllRead() {
    await fetch("/api/app/notifications", { method: "POST" });
    toast("All notifications marked as read");
    await load();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Notifications</h1>
        <Button size="sm" variant="outline" onClick={() => void markAllRead()}>
          Mark all read
        </Button>
      </div>

      <Card className="divide-y divide-slate-200 dark:divide-slate-800">
        {items.length === 0 ? (
          <CardContent className="p-8 text-center text-sm text-slate-500">
            No notifications yet.
          </CardContent>
        ) : (
          items.map((n) => (
            <div key={n.id} className="p-4 flex items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Badge className={n.readAt ? "bg-slate-200 text-slate-600" : "bg-blue-500/15 text-blue-700"}>
                    {n.type}
                  </Badge>
                  <span className="text-xs text-slate-500">{formatDate(n.createdAt)}</span>
                </div>
                <p className="text-sm mt-1">{n.message}</p>
              </div>
              {n.eventId && (
                <Link href={`/app/events/${n.eventId}`} className="text-xs text-blue-600 hover:underline shrink-0">
                  View Event →
                </Link>
              )}
            </div>
          ))
        )}
      </Card>
    </div>
  );
}
