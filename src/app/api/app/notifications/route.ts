import { NextResponse } from "next/server";
import { Notification } from "@/lib/db/models";
import { requireConsoleAuth } from "@/lib/auth/session";

export const runtime = "nodejs";

export async function GET() {
  const auth = await requireConsoleAuth("viewer");
  if ("error" in auth) return auth.error;

  const items = await Notification.find({ orgId: auth.ctx.org!._id })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  return NextResponse.json({
    notifications: items.map((n) => ({
      id: String(n._id),
      type: n.type,
      message: n.message,
      eventId: n.eventId ? String(n.eventId) : null,
      readAt: n.readAt,
      createdAt: n.createdAt,
    })),
  });
}

export async function POST() {
  const auth = await requireConsoleAuth("viewer", true);
  if ("error" in auth) return auth.error;

  await Notification.updateMany(
    { orgId: auth.ctx.org!._id, readAt: null },
    { $set: { readAt: new Date() } },
  );

  return NextResponse.json({ ok: true });
}
