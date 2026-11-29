import { NextResponse } from "next/server";
import { requireConsoleAuth } from "@/lib/auth/session";
import { eventInputSchema, findSensitiveField } from "@/lib/validation/events";
import { scoreAndPersistEvent } from "@/lib/events/service";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireConsoleAuth("analyst", true);
  if ("error" in auth) return auth.error;

  const rawBody = await req.json().catch(() => null);
  const sensitive = findSensitiveField(rawBody);
  if (sensitive) {
    return NextResponse.json(
      {
        error: {
          code: "sensitive_field_rejected",
          message: `Sensitive field detected at "${sensitive}"`,
        },
      },
      { status: 422 },
    );
  }

  const parsed = eventInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Validation failed", details: parsed.error.flatten() } },
      { status: 400 },
    );
  }

  const eventDoc = await scoreAndPersistEvent({
    org: auth.ctx.org!,
    environment: "test",
    input: parsed.data,
  });

  return NextResponse.json({
    id: String(eventDoc._id),
    environment: eventDoc.environment,
    score: eventDoc.score,
    decision: eventDoc.decision,
    reasons: eventDoc.reasons,
    degraded: eventDoc.degraded,
    createdAt: eventDoc.createdAt.toISOString(),
  });
}
