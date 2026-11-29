import { NextResponse } from "next/server";
import { z } from "zod";
import { Organization } from "@/lib/db/models";
import { requireConsoleAuth, getClientIpFromHeaders } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit";

export const runtime = "nodejs";

export async function GET() {
  const auth = await requireConsoleAuth("viewer");
  if ("error" in auth) return auth.error;

  const org = auth.ctx.org!;
  return NextResponse.json({
    name: org.name,
    settings: org.settings,
  });
}

const updateSettingsSchema = z
  .object({
    name: z.string().min(2).max(80).optional(),
    reviewThreshold: z.number().int().min(1).max(99).optional(),
    blockThreshold: z.number().int().min(2).max(100).optional(),
    blockedCountries: z.array(z.string().length(2).transform((s) => s.toUpperCase())).optional(),
    highValueThreshold: z.number().nonnegative().optional(),
    highValueCurrency: z.string().length(3).transform((s) => s.toUpperCase()).optional(),
    disabledSignals: z.array(z.string()).optional(),
  })
  .refine(
    (d) =>
      d.reviewThreshold === undefined ||
      d.blockThreshold === undefined ||
      d.blockThreshold > d.reviewThreshold,
    { message: "blockThreshold must be greater than reviewThreshold" },
  );

export async function PATCH(req: Request) {
  const auth = await requireConsoleAuth("admin", true);
  if ("error" in auth) return auth.error;

  const body = await req.json().catch(() => null);
  const parsed = updateSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Validation failed", details: parsed.error.flatten() } },
      { status: 400 },
    );
  }

  const org = await Organization.findById(auth.ctx.org!._id);
  if (!org) {
    return NextResponse.json({ error: { code: "not_found", message: "Organization not found" } }, { status: 404 });
  }

  const d = parsed.data;
  const nextReview = d.reviewThreshold ?? org.settings.reviewThreshold;
  const nextBlock = d.blockThreshold ?? org.settings.blockThreshold;
  if (nextBlock <= nextReview) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "blockThreshold must be greater than reviewThreshold" } },
      { status: 400 },
    );
  }

  if (d.name) org.name = d.name.trim();
  org.settings.reviewThreshold = nextReview;
  org.settings.blockThreshold = nextBlock;
  if (d.blockedCountries !== undefined) org.settings.blockedCountries = d.blockedCountries;
  if (d.highValueThreshold !== undefined) org.settings.highValueThreshold = d.highValueThreshold;
  if (d.highValueCurrency !== undefined) org.settings.highValueCurrency = d.highValueCurrency;
  if (d.disabledSignals !== undefined) org.settings.disabledSignals = d.disabledSignals;

  await org.save();

  await writeAuditLog({
    orgId: org._id,
    actorType: "user",
    actorId: String(auth.ctx.user._id),
    action: "settings.updated",
    targetType: "organization",
    targetId: String(org._id),
    meta: d,
    ip: getClientIpFromHeaders(req.headers),
  });

  return NextResponse.json({ name: org.name, settings: org.settings });
}
