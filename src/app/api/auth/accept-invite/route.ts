import { NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/db/connection";
import { Invitation, Membership, Session } from "@/lib/db/models";
import { getAuthContext, verifyCsrfOrigin } from "@/lib/auth/session";
import { sha256 } from "@/lib/crypto";
import { writeAuditLog } from "@/lib/audit";

export const runtime = "nodejs";

const acceptSchema = z.object({
  token: z.string().min(10),
});

export async function POST(req: Request) {
  if (!verifyCsrfOrigin(req.headers)) {
    return NextResponse.json(
      { error: { code: "forbidden", message: "CSRF origin mismatch" } },
      { status: 403 },
    );
  }

  await connectDB();
  const ctx = await getAuthContext();
  if (!ctx) {
    return NextResponse.json(
      { error: { code: "unauthorized", message: "Please log in first to accept an invitation" } },
      { status: 401 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = acceptSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Invalid invitation token" } },
      { status: 400 },
    );
  }

  const inv = await Invitation.findOne({
    tokenHash: sha256(parsed.data.token),
    acceptedAt: null,
    expiresAt: { $gt: new Date() },
  });

  if (!inv) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Invitation is invalid or expired" } },
      { status: 400 },
    );
  }

  await Membership.findOneAndUpdate(
    { orgId: inv.orgId, userId: ctx.user._id },
    { $set: { role: inv.role } },
    { upsert: true },
  );

  inv.acceptedAt = new Date();
  await inv.save();

  await Session.updateOne({ _id: ctx.sessionId }, { $set: { activeOrgId: inv.orgId } });

  await writeAuditLog({
    orgId: inv.orgId,
    actorType: "user",
    actorId: String(ctx.user._id),
    action: "member.invite_accepted",
    targetType: "membership",
    targetId: String(ctx.user._id),
    meta: { role: inv.role },
  });

  return NextResponse.json({ ok: true, orgId: String(inv.orgId) });
}
