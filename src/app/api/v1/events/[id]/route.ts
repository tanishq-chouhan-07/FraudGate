import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { authenticateApiKey } from "@/lib/auth/api-key";
import { Event } from "@/lib/db/models";
import { apiError, newRequestId, recordUnhandledError } from "@/lib/api-response";

export const runtime = "nodejs";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = newRequestId();
  try {
    const auth = await authenticateApiKey(req.headers.get("authorization"));
    if (!auth) {
      return apiError(401, "unauthorized", "Missing, invalid, or revoked API key", requestId);
    }

    const { id } = await context.params;
    if (!mongoose.isValidObjectId(id)) {
      return apiError(404, "not_found", "Event not found", requestId);
    }

    const event = await Event.findOne({
      _id: id,
      orgId: auth.orgId,
      environment: auth.environment,
    }).lean();

    if (!event) {
      return apiError(404, "not_found", "Event not found", requestId);
    }

    return NextResponse.json(
      {
        id: String(event._id),
        environment: event.environment,
        type: event.type,
        externalUserId: event.externalUserId,
        emailMasked: event.emailMasked,
        ipMasked: event.ipMasked,
        ipCountry: event.ipCountry,
        asn: event.asn,
        score: event.score,
        decision: event.decision,
        reasons: event.reasons,
        degraded: event.degraded,
        review: event.review,
        createdAt: new Date(event.createdAt).toISOString(),
      },
      { status: 200, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    await recordUnhandledError(requestId, "/api/v1/events/[id]", err);
    return apiError(500, "internal_error", "Internal server error", requestId);
  }
}
