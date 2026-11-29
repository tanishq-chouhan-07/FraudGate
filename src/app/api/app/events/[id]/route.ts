import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { Event } from "@/lib/db/models";
import { requireConsoleAuth } from "@/lib/auth/session";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireConsoleAuth("viewer");
  if ("error" in auth) return auth.error;

  const { id } = await context.params;
  if (!mongoose.isValidObjectId(id)) {
    return NextResponse.json({ error: { code: "not_found", message: "Event not found" } }, { status: 404 });
  }

  const event = await Event.findOne({
    _id: id,
    orgId: auth.ctx.org!._id,
  }).lean();

  if (!event) {
    return NextResponse.json({ error: { code: "not_found", message: "Event not found" } }, { status: 404 });
  }

  const orRelated: Array<Record<string, unknown>> = [
    { externalUserId: event.externalUserId },
    { ipHash: event.ipHash },
  ];
  if (event.deviceHash) {
    orRelated.push({ deviceHash: event.deviceHash });
  }

  const related = await Event.find({
    orgId: auth.ctx.org!._id,
    environment: event.environment,
    _id: { $ne: event._id },
    $or: orRelated,
  })
    .sort({ createdAt: -1 })
    .limit(15)
    .lean();

  return NextResponse.json({
    event: {
      id: String(event._id),
      environment: event.environment,
      type: event.type,
      externalUserId: event.externalUserId,
      emailMasked: event.emailMasked,
      emailDomain: event.emailDomain,
      ipMasked: event.ipMasked,
      ipCountry: event.ipCountry,
      asn: event.asn,
      userAgent: event.userAgent,
      payload: event.payload,
      score: event.score,
      decision: event.decision,
      reasons: event.reasons,
      degraded: event.degraded,
      review: event.review,
      createdAt: event.createdAt,
    },
    related: related.map((r) => ({
      id: String(r._id),
      type: r.type,
      externalUserId: r.externalUserId,
      ipMasked: r.ipMasked,
      score: r.score,
      decision: r.decision,
      createdAt: r.createdAt,
    })),
  });
}
