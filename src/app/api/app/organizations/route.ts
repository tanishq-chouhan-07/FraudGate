import { NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/db/connection";
import {
  Organization,
  Membership,
  Session,
  ApiKey,
  Event,
  Profile,
  Rule,
  ListEntry,
  Webhook,
  WebhookDelivery,
  UsageCounter,
  IpReputation,
  Notification,
} from "@/lib/db/models";
import {
  getAuthContext,
  requireConsoleAuth,
  verifyCsrfOrigin,
  getClientIpFromHeaders,
} from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit";

export const runtime = "nodejs";

const createOrgSchema = z.object({
  name: z.string().min(2).max(80),
});

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 40) +
    "-" +
    Math.random().toString(36).slice(2, 6)
  );
}

export async function GET() {
  await connectDB();
  const ctx = await getAuthContext();
  if (!ctx) {
    return NextResponse.json(
      { error: { code: "unauthorized", message: "Authentication required" } },
      { status: 401 },
    );
  }
  const memberships = await Membership.find({ userId: ctx.user._id }).lean();
  const orgs = await Organization.find({
    _id: { $in: memberships.map((m) => m.orgId) },
  }).lean();
  const roleMap = new Map(memberships.map((m) => [String(m.orgId), m.role]));

  return NextResponse.json({
    organizations: orgs.map((o) => ({
      id: String(o._id),
      name: o.name,
      slug: o.slug,
      plan: o.plan,
      role: roleMap.get(String(o._id)) ?? "viewer",
    })),
  });
}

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
      { error: { code: "unauthorized", message: "Authentication required" } },
      { status: 401 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = createOrgSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Organization name is required" } },
      { status: 400 },
    );
  }

  const org = await Organization.create({
    name: parsed.data.name.trim(),
    slug: slugify(parsed.data.name),
    plan: "free",
  });

  await Membership.create({
    orgId: org._id,
    userId: ctx.user._id,
    role: "owner",
  });

  await Session.updateOne({ _id: ctx.sessionId }, { $set: { activeOrgId: org._id } });

  await writeAuditLog({
    orgId: org._id,
    actorType: "user",
    actorId: String(ctx.user._id),
    action: "org.created",
    targetType: "organization",
    targetId: String(org._id),
    meta: { name: org.name },
    ip: getClientIpFromHeaders(req.headers),
  });

  return NextResponse.json(
    {
      organization: {
        id: String(org._id),
        name: org.name,
        slug: org.slug,
        plan: org.plan,
        role: "owner",
      },
    },
    { status: 201 },
  );
}

export async function DELETE(req: Request) {
  const auth = await requireConsoleAuth("owner", true);
  if ("error" in auth) return auth.error;
  const orgId = auth.ctx.org!._id;

  await Promise.all([
    ApiKey.deleteMany({ orgId }),
    Event.deleteMany({ orgId }),
    Profile.deleteMany({ orgId }),
    Rule.deleteMany({ orgId }),
    ListEntry.deleteMany({ orgId }),
    Webhook.deleteMany({ orgId }),
    WebhookDelivery.deleteMany({ orgId }),
    UsageCounter.deleteMany({ orgId }),
    IpReputation.deleteMany({ orgId }),
    Notification.deleteMany({ orgId }),
    Membership.deleteMany({ orgId }),
    Organization.deleteOne({ _id: orgId }),
  ]);

  await Session.updateMany({ activeOrgId: orgId }, { $set: { activeOrgId: null } });

  await writeAuditLog({
    orgId: null,
    actorType: "user",
    actorId: String(auth.ctx.user._id),
    action: "org.deleted",
    targetType: "organization",
    targetId: String(orgId),
    ip: getClientIpFromHeaders(req.headers),
  });

  return NextResponse.json({ ok: true });
}
