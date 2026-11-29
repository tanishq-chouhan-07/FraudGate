import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db/connection";
import { Organization } from "@/lib/db/models";
import { eventInputSchema, findSensitiveField } from "@/lib/validation/events";
import { scoreAndPersistEvent } from "@/lib/events/service";

export const runtime = "nodejs";

export async function POST(req: Request) {
  await connectDB();
  const rawBody = await req.json().catch(() => null);
  const sensitive = findSensitiveField(rawBody);
  if (sensitive) {
    return NextResponse.json(
      { error: { code: "sensitive_field_rejected", message: `Sensitive field at "${sensitive}"` } },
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

  let demoOrg = await Organization.findOne({ slug: "demo-store" });
  if (!demoOrg) {
    demoOrg = await Organization.create({
      name: "FraudGate Demo Store",
      slug: "demo-store",
      plan: "pro",
    });
  }

  const ev = await scoreAndPersistEvent({
    org: demoOrg,
    environment: "test",
    input: parsed.data,
  });

  return NextResponse.json({
    id: String(ev._id),
    environment: ev.environment,
    score: ev.score,
    decision: ev.decision,
    reasons: ev.reasons,
    degraded: ev.degraded,
    createdAt: ev.createdAt.toISOString(),
  });
}
