import { NextResponse } from "next/server";
import { AuditLog } from "@/lib/db/models";
import { requireConsoleAuth } from "@/lib/auth/session";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const auth = await requireConsoleAuth("viewer");
  if ("error" in auth) return auth.error;

  const url = new URL(req.url);
  const action = url.searchParams.get("action")?.trim();

  const filter: Record<string, unknown> = { orgId: auth.ctx.org!._id };
  if (action) {
    filter.action = { $regex: action.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
  }

  const logs = await AuditLog.find(filter).sort({ createdAt: -1 }).limit(100).lean();

  return NextResponse.json({
    logs: logs.map((l) => ({
      id: String(l._id),
      actorType: l.actorType,
      actorId: l.actorId,
      action: l.action,
      targetType: l.targetType,
      targetId: l.targetId,
      meta: l.meta,
      ipMasked: l.ipMasked,
      createdAt: l.createdAt,
    })),
  });
}
