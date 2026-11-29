import { NextResponse } from "next/server";
import { authenticateApiKey } from "@/lib/auth/api-key";
import { checkApiRateLimit, checkAndIncrementMonthlyQuota, getOrgLimits } from "@/lib/counters/rate-limit";
import { eventInputSchema, findSensitiveField } from "@/lib/validation/events";
import { Event } from "@/lib/db/models";
import { sha256 } from "@/lib/crypto";
import { scoreAndPersistEvent } from "@/lib/events/service";
import { apiError, newRequestId, recordUnhandledError } from "@/lib/api-response";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const requestId = newRequestId();
  const startedAt = Date.now();

  try {
    const auth = await authenticateApiKey(req.headers.get("authorization"));
    if (!auth) {
      return apiError(401, "unauthorized", "Missing, invalid, or revoked API key", requestId);
    }

    const limits = getOrgLimits(auth.org);
    const rl = await checkApiRateLimit(auth.keyId, limits.rpm);
    const rlHeaders = {
      "X-RateLimit-Limit": String(rl.limit),
      "X-RateLimit-Remaining": String(rl.remaining),
      "X-RateLimit-Reset": String(rl.resetUnix),
    };

    if (!rl.allowed) {
      const retryAfter = Math.max(1, rl.resetUnix - Math.floor(Date.now() / 1000));
      return apiError(429, "rate_limited", "Rate limit exceeded", requestId, undefined, {
        ...rlHeaders,
        "Retry-After": String(retryAfter),
      });
    }

    const quota = await checkAndIncrementMonthlyQuota(auth.org, auth.environment);
    if (!quota.allowed) {
      return apiError(
        429,
        "quota_exceeded",
        "Monthly event quota exceeded for this organization",
        requestId,
        { limit: quota.limit },
        rlHeaders,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return apiError(400, "invalid_request", "Malformed JSON body", requestId, undefined, rlHeaders);
    }

    // Check sensitive fields BEFORE Zod or logging (Section 6.2)
    const sensitivePath = findSensitiveField(rawBody);
    if (sensitivePath) {
      return apiError(
        422,
        "sensitive_field_rejected",
        `Sensitive field or card number detected at "${sensitivePath}". Never send passwords, PANs, or CVVs.`,
        requestId,
        undefined,
        rlHeaders,
      );
    }

    const parsed = eventInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      return apiError(
        400,
        "invalid_request",
        "Validation failed",
        requestId,
        parsed.error.flatten(),
        rlHeaders,
      );
    }

    const idempotencyKey = req.headers.get("idempotency-key")?.trim() || undefined;
    if (idempotencyKey && idempotencyKey.length > 128) {
      return apiError(
        400,
        "invalid_request",
        "Idempotency-Key must be at most 128 characters",
        requestId,
        undefined,
        rlHeaders,
      );
    }

    const idempotencyBodyHash = idempotencyKey ? sha256(JSON.stringify(parsed.data)) : undefined;

    if (idempotencyKey) {
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const existing = await Event.findOne({
        orgId: auth.orgId,
        idempotencyKey,
        createdAt: { $gte: cutoff },
      }).lean();

      if (existing) {
        if (existing.idempotencyBodyHash !== idempotencyBodyHash) {
          return apiError(
            409,
            "idempotency_conflict",
            "Idempotency-Key already used with a different request body",
            requestId,
            undefined,
            rlHeaders,
          );
        }
        return NextResponse.json(
          {
            id: String(existing._id),
            environment: existing.environment,
            score: existing.score,
            decision: existing.decision,
            reasons: existing.reasons,
            degraded: existing.degraded,
            createdAt: new Date(existing.createdAt).toISOString(),
          },
          {
            status: 200,
            headers: {
              "X-Request-Id": requestId,
              ...rlHeaders,
            },
          },
        );
      }
    }

    const eventDoc = await scoreAndPersistEvent({
      org: auth.org,
      environment: auth.environment,
      input: parsed.data,
      idempotencyKey,
      idempotencyBodyHash,
    });

    logger.info("Event scored", {
      requestId,
      orgId: String(auth.orgId),
      environment: auth.environment,
      type: eventDoc.type,
      decision: eventDoc.decision,
      score: eventDoc.score,
      latencyMs: Date.now() - startedAt,
    });

    return NextResponse.json(
      {
        id: String(eventDoc._id),
        environment: eventDoc.environment,
        score: eventDoc.score,
        decision: eventDoc.decision,
        reasons: eventDoc.reasons,
        degraded: eventDoc.degraded,
        createdAt: eventDoc.createdAt.toISOString(),
      },
      {
        status: 200,
        headers: {
          "X-Request-Id": requestId,
          ...rlHeaders,
        },
      },
    );
  } catch (err) {
    await recordUnhandledError(requestId, "/api/v1/events", err);
    return apiError(500, "internal_error", "Internal server error", requestId);
  }
}
