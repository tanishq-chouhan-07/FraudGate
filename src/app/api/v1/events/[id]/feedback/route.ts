import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { authenticateApiKey } from "@/lib/auth/api-key";
import { Event, IpReputation } from "@/lib/db/models";
import { eventFeedbackSchema } from "@/lib/validation/events";
import { apiError, newRequestId, recordUnhandledError } from "@/lib/api-response";

export const runtime = "nodejs";

export async function POST(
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

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return apiError(400, "invalid_request", "Malformed JSON body", requestId);
    }

    const parsed = eventFeedbackSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "invalid_request", "Validation failed", requestId, parsed.error.flatten());
    }

    const event = await Event.findOne({
      _id: id,
      orgId: auth.orgId,
      environment: auth.environment,
    });

    if (!event) {
      return apiError(404, "not_found", "Event not found", requestId);
    }

    event.review.status = parsed.data.outcome === "fraud" ? "rejected" : "approved";
    event.review.outcome = parsed.data.outcome;
    if (parsed.data.note) event.review.note = parsed.data.note;
    event.review.reviewedAt = new Date();
    await event.save();

    if (parsed.data.outcome === "fraud") {
      await IpReputation.findOneAndUpdate(
        { orgId: auth.orgId, ipHash: event.ipHash },
        {
          $inc: { confirmedFraud30d: 1 },
          $set: { updatedAt: new Date() },
        },
        { upsert: true },
      ).catch(() => {});
    }

    return NextResponse.json(
      {
        id: String(event._id),
        review: event.review,
      },
      { status: 200, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    await recordUnhandledError(requestId, "/api/v1/events/[id]/feedback", err);
    return apiError(500, "internal_error", "Internal server error", requestId);
  }
}
