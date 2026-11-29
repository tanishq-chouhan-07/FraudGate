import { NextResponse } from "next/server";
import { z } from "zod";
import mongoose from "mongoose";
import { Membership, User, Invitation, PasswordReset } from "@/lib/db/models";
import { requireConsoleAuth, getClientIpFromHeaders } from "@/lib/auth/session";
import { randomToken, sha256 } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { writeAuditLog } from "@/lib/audit";

export const runtime = "nodejs";

export async function GET() {
  const auth = await requireConsoleAuth("viewer");
  if ("error" in auth) return auth.error;
  const orgId = auth.ctx.org!._id;

  const memberships = await Membership.find({ orgId }).lean();
  const users = await User.find({ _id: { $in: memberships.map((m) => m.userId) } })
    .select("email name")
    .lean();
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  const invitations = await Invitation.find({
    orgId,
    acceptedAt: null,
    expiresAt: { $gt: new Date() },
  })
    .sort({ createdAt: -1 })
    .lean();

  return NextResponse.json({
    members: memberships.map((m) => {
      const u = userMap.get(String(m.userId));
      return {
        id: String(m._id),
        userId: String(m.userId),
        email: u?.email ?? "",
        name: u?.name ?? "",
        role: m.role,
        createdAt: m.createdAt,
      };
    }),
    invitations: invitations.map((i) => ({
      id: String(i._id),
      email: i.email,
      role: i.role,
      expiresAt: i.expiresAt,
      createdAt: i.createdAt,
    })),
  });
}

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("invite"),
    email: z.string().email().optional(),
    role: z.enum(["admin", "analyst", "viewer"]),
  }),
  z.object({
    action: z.literal("reset_link"),
    userId: z.string().refine((v) => mongoose.isValidObjectId(v)),
  }),
]);

export async function POST(req: Request) {
  const auth = await requireConsoleAuth("admin", true);
  if ("error" in auth) return auth.error;
  const orgId = auth.ctx.org!._id;

  const body = await req.json().catch(() => null);
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Validation failed" } },
      { status: 400 },
    );
  }

  const baseUrl = getEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, "");

  if (parsed.data.action === "invite") {
    const rawToken = randomToken(24);
    await Invitation.create({
      orgId,
      email: parsed.data.email?.toLowerCase(),
      role: parsed.data.role,
      tokenHash: sha256(rawToken),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      createdBy: auth.ctx.user._id,
    });

    await writeAuditLog({
      orgId,
      actorType: "user",
      actorId: String(auth.ctx.user._id),
      action: "member.invited",
      targetType: "invitation",
      targetId: parsed.data.email ?? "link",
      meta: { role: parsed.data.role },
      ip: getClientIpFromHeaders(req.headers),
    });

    return NextResponse.json(
      { inviteUrl: `${baseUrl}/login?invite=${rawToken}` },
      { status: 201 },
    );
  }

  // Generate 30-min password reset link (FR-AUTH-6)
  if (auth.ctx.role !== "owner" && !auth.ctx.user.isPlatformAdmin) {
    return NextResponse.json(
      { error: { code: "forbidden", message: "Only org owner or platform admin can generate reset links" } },
      { status: 403 },
    );
  }

  const targetMembership = await Membership.findOne({ orgId, userId: parsed.data.userId });
  if (!targetMembership) {
    return NextResponse.json({ error: { code: "not_found", message: "Member not found" } }, { status: 404 });
  }

  const rawToken = randomToken(24);
  await PasswordReset.create({
    userId: targetMembership.userId,
    tokenHash: sha256(rawToken),
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
  });

  await writeAuditLog({
    orgId,
    actorType: "user",
    actorId: String(auth.ctx.user._id),
    action: "member.password_reset_link_created",
    targetType: "user",
    targetId: String(targetMembership.userId),
    ip: getClientIpFromHeaders(req.headers),
  });

  return NextResponse.json({ resetUrl: `${baseUrl}/login?reset=${rawToken}` }, { status: 201 });
}

export async function DELETE(req: Request) {
  const auth = await requireConsoleAuth("admin", true);
  if ("error" in auth) return auth.error;

  const url = new URL(req.url);
  const memberId = url.searchParams.get("id");
  if (!memberId || !mongoose.isValidObjectId(memberId)) {
    return NextResponse.json({ error: { code: "not_found", message: "Member not found" } }, { status: 404 });
  }

  const m = await Membership.findOne({ _id: memberId, orgId: auth.ctx.org!._id });
  if (!m) {
    return NextResponse.json({ error: { code: "not_found", message: "Member not found" } }, { status: 404 });
  }
  if (m.role === "owner") {
    return NextResponse.json(
      { error: { code: "forbidden", message: "Cannot remove organization owner" } },
      { status: 403 },
    );
  }

  await m.deleteOne();
  return NextResponse.json({ ok: true });
}
