import { NextResponse } from "next/server";
import { z } from "zod";
import mongoose from "mongoose";
import { Event, IpReputation, ListEntry } from "@/lib/db/models";
import { requireConsoleAuth, getClientIpFromHeaders } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit";
import { hmacSha256, maskGenericValue } from "@/lib/crypto";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const auth = await requireConsoleAuth("viewer");
  if ("error" in auth) return auth.error;

  const url = new URL(req.url);
  const environment = url.searchParams.get("env") === "live" ? "live" : "test";
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 50)));

  const events = await Event.find({
    orgId: auth.ctx.org!._id,
    environment,
    decision: "review",
    "review.status": "pending",
  })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  return NextResponse.json({
    events: events.map((e) => ({
      id: String(e._id),
      environment: e.environment,
      type: e.type,
      externalUserId: e.externalUserId,
      emailMasked: e.emailMasked,
      emailDomain: e.emailDomain,
      ipMasked: e.ipMasked,
      ipCountry: e.ipCountry,
      asn: e.asn,
      score: e.score,
      decision: e.decision,
      reasons: e.reasons,
      review: e.review,
      hasDevice: Boolean(e.deviceHash),
      createdAt: e.createdAt,
    })),
  });
}

const reviewActionSchema = z.object({
  eventIds: z.array(z.string()).min(1).max(50),
  action: z.enum(["approve", "reject"]),
  note: z.string().max(1000).optional(),
  addToList: z
    .object({
      kind: z.enum(["allow", "deny"]),
      entityType: z.enum(["email_domain", "external_user_id", "ip", "email", "device_id"]),
    })
    .optional(),
});

export async function POST(req: Request) {
  const auth = await requireConsoleAuth("analyst", true);
  if ("error" in auth) return auth.error;

  const body = await req.json().catch(() => null);
  const parsed = reviewActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Validation failed", details: parsed.error.flatten() } },
      { status: 400 },
    );
  }

  const orgId = auth.ctx.org!._id;
  const validIds = parsed.data.eventIds
    .filter((id) => mongoose.isValidObjectId(id))
    .map((id) => new mongoose.Types.ObjectId(id));

  const events = await Event.find({ _id: { $in: validIds }, orgId });
  if (events.length === 0) {
    return NextResponse.json({ error: { code: "not_found", message: "Events not found" } }, { status: 404 });
  }

  const now = new Date();
  const isApprove = parsed.data.action === "approve";
  const status = isApprove ? "approved" : "rejected";
  const outcome = isApprove ? "legit" : "fraud";

  for (const ev of events) {
    ev.review = {
      status,
      reviewerId: auth.ctx.user._id,
      outcome,
      note: parsed.data.note ?? "",
      reviewedAt: now,
    };
    await ev.save();

    if (outcome === "fraud") {
      await IpReputation.findOneAndUpdate(
        { orgId, ipHash: ev.ipHash },
        { $inc: { confirmedFraud30d: 1 }, $set: { updatedAt: now } },
        { upsert: true },
      ).catch(() => {});
    }

    if (parsed.data.addToList && events.length === 1) {
      const { kind, entityType } = parsed.data.addToList;
      let valueHash: string | null = null;
      let valueMasked = "";

      if (entityType === "ip") {
        valueHash = ev.ipHash;
        valueMasked = ev.ipMasked;
      } else if (entityType === "email" && ev.emailHash) {
        valueHash = ev.emailHash;
        valueMasked = ev.emailMasked ?? "***";
      } else if (entityType === "email_domain" && ev.emailDomain) {
        valueHash = hmacSha256(ev.emailDomain.toLowerCase());
        valueMasked = ev.emailDomain;
      } else if (entityType === "device_id" && ev.deviceHash) {
        valueHash = ev.deviceHash;
        valueMasked = "dev_***";
      } else if (entityType === "external_user_id") {
        valueHash = hmacSha256(ev.externalUserId);
        valueMasked = maskGenericValue(ev.externalUserId);
      }

      if (valueHash) {
        await ListEntry.create({
          orgId,
          kind,
          entityType,
          valueHash,
          valueMasked,
          reason: parsed.data.note || `Added from review (${outcome})`,
          createdBy: auth.ctx.user._id,
        }).catch(() => {});
      }
    }
  }

  await writeAuditLog({
    orgId,
    actorType: "user",
    actorId: String(auth.ctx.user._id),
    action: `review.${parsed.data.action}`,
    targetType: "event",
    targetId: events.map((e) => String(e._id)).join(","),
    meta: { count: events.length, note: parsed.data.note ?? "" },
    ip: getClientIpFromHeaders(req.headers),
  });

  return NextResponse.json({ ok: true, updated: events.length });
}
