import { NextResponse } from "next/server";
import { z } from "zod";
import mongoose from "mongoose";
import { connectDB } from "@/lib/db/connection";
import { Organization, ErrorLog } from "@/lib/db/models";
import { getAuthContext, verifyCsrfOrigin } from "@/lib/auth/session";

export const runtime = "nodejs";

export async function GET() {
  await connectDB();
  const ctx = await getAuthContext();
  if (!ctx || !ctx.user.isPlatformAdmin) {
    return NextResponse.json(
      { error: { code: "forbidden", message: "Platform admin access required" } },
      { status: 403 },
    );
  }

  const [orgs, errors] = await Promise.all([
    Organization.find().sort({ createdAt: -1 }).lean(),
    ErrorLog.find().sort({ createdAt: -1 }).limit(50).lean(),
  ]);

  return NextResponse.json({
    organizations: orgs.map((o) => ({
      id: String(o._id),
      name: o.name,
      slug: o.slug,
      plan: o.plan,
      quotaOverrides: o.quotaOverrides,
      createdAt: o.createdAt,
    })),
    errors: errors.map((e) => ({
      id: String(e._id),
      requestId: e.requestId,
      route: e.route,
      message: e.message,
      createdAt: e.createdAt,
    })),
  });
}

const patchOrgSchema = z.object({
  orgId: z.string().refine((v) => mongoose.isValidObjectId(v)),
  plan: z.enum(["free", "pro"]),
  monthlyEvents: z.number().int().positive().optional(),
  rpm: z.number().int().positive().optional(),
});

export async function PATCH(req: Request) {
  if (!verifyCsrfOrigin(req.headers)) {
    return NextResponse.json({ error: { code: "forbidden", message: "CSRF origin mismatch" } }, { status: 403 });
  }
  await connectDB();
  const ctx = await getAuthContext();
  if (!ctx || !ctx.user.isPlatformAdmin) {
    return NextResponse.json(
      { error: { code: "forbidden", message: "Platform admin access required" } },
      { status: 403 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = patchOrgSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Validation failed" } },
      { status: 400 },
    );
  }

  const org = await Organization.findById(parsed.data.orgId);
  if (!org) {
    return NextResponse.json({ error: { code: "not_found", message: "Organization not found" } }, { status: 404 });
  }

  org.plan = parsed.data.plan;
  org.quotaOverrides = {
    monthlyEvents: parsed.data.monthlyEvents,
    rpm: parsed.data.rpm,
  };
  await org.save();

  return NextResponse.json({ ok: true });
}
