import { NextResponse } from "next/server";
import { z } from "zod";
import mongoose from "mongoose";
import { Rule } from "@/lib/db/models";
import { requireConsoleAuth, getClientIpFromHeaders } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit";

export const runtime = "nodejs";

const conditionSchema = z.object({
  field: z.enum([
    "type",
    "payment.amount",
    "payment.currency",
    "ipCountry",
    "billingCountry",
    "emailDomain",
    "daysSinceFirstSeen",
    "velocity.signupsPerIp10m",
    "velocity.signupsPerDevice60m",
    "velocity.failedLoginsPerIp10m",
    "velocity.failedLoginsPerUser10m",
    "velocity.distinctLoginUsersPerIp10m",
    "velocity.failedPaymentsPerIpOrDevice10m",
    "velocity.distinctCardsPerIpOrDevice60m",
    "velocity.paymentsPerUser10m",
  ]),
  operator: z.enum(["equals", "not_equals", "gt", "gte", "lt", "lte", "in", "not_in"]),
  value: z.union([z.string(), z.number(), z.array(z.string())]),
});

const ruleSchema = z.object({
  name: z.string().min(1).max(100),
  enabled: z.boolean().default(true),
  logic: z.enum(["all", "any"]),
  conditions: z.array(conditionSchema).min(1).max(10),
  action: z.enum(["add_points", "force_review", "force_block", "force_allow"]),
  points: z.number().int().min(0).max(100).default(0),
});

export async function GET() {
  const auth = await requireConsoleAuth("viewer");
  if ("error" in auth) return auth.error;

  const rules = await Rule.find({ orgId: auth.ctx.org!._id }).sort({ createdAt: -1 }).lean();
  return NextResponse.json({
    rules: rules.map((r) => ({
      id: String(r._id),
      name: r.name,
      enabled: r.enabled,
      logic: r.logic,
      conditions: r.conditions,
      action: r.action,
      points: r.points,
      createdAt: r.createdAt,
    })),
  });
}

export async function POST(req: Request) {
  const auth = await requireConsoleAuth("analyst", true);
  if ("error" in auth) return auth.error;

  const existingCount = await Rule.countDocuments({ orgId: auth.ctx.org!._id });
  if (existingCount >= 25) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Maximum 25 custom rules per organization" } },
      { status: 400 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = ruleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Validation failed", details: parsed.error.flatten() } },
      { status: 400 },
    );
  }

  const rule = await Rule.create({
    orgId: auth.ctx.org!._id,
    ...parsed.data,
    createdBy: auth.ctx.user._id,
  });

  await writeAuditLog({
    orgId: auth.ctx.org!._id,
    actorType: "user",
    actorId: String(auth.ctx.user._id),
    action: "rule.created",
    targetType: "rule",
    targetId: String(rule._id),
    meta: { name: rule.name, action: rule.action },
    ip: getClientIpFromHeaders(req.headers),
  });

  return NextResponse.json({ id: String(rule._id) }, { status: 201 });
}

export async function PATCH(req: Request) {
  const auth = await requireConsoleAuth("analyst", true);
  if ("error" in auth) return auth.error;

  const body = await req.json().catch(() => null);
  if (!body || typeof body.id !== "string" || !mongoose.isValidObjectId(body.id)) {
    return NextResponse.json({ error: { code: "not_found", message: "Rule not found" } }, { status: 404 });
  }

  const rule = await Rule.findOne({ _id: body.id, orgId: auth.ctx.org!._id });
  if (!rule) {
    return NextResponse.json({ error: { code: "not_found", message: "Rule not found" } }, { status: 404 });
  }

  if (typeof body.enabled === "boolean") rule.enabled = body.enabled;
  await rule.save();

  await writeAuditLog({
    orgId: auth.ctx.org!._id,
    actorType: "user",
    actorId: String(auth.ctx.user._id),
    action: "rule.toggled",
    targetType: "rule",
    targetId: String(rule._id),
    meta: { enabled: rule.enabled },
    ip: getClientIpFromHeaders(req.headers),
  });

  return NextResponse.json({ ok: true, enabled: rule.enabled });
}

export async function DELETE(req: Request) {
  const auth = await requireConsoleAuth("analyst", true);
  if ("error" in auth) return auth.error;

  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!id || !mongoose.isValidObjectId(id)) {
    return NextResponse.json({ error: { code: "not_found", message: "Rule not found" } }, { status: 404 });
  }

  const deleted = await Rule.findOneAndDelete({ _id: id, orgId: auth.ctx.org!._id });
  if (!deleted) {
    return NextResponse.json({ error: { code: "not_found", message: "Rule not found" } }, { status: 404 });
  }

  await writeAuditLog({
    orgId: auth.ctx.org!._id,
    actorType: "user",
    actorId: String(auth.ctx.user._id),
    action: "rule.deleted",
    targetType: "rule",
    targetId: id,
    meta: { name: deleted.name },
    ip: getClientIpFromHeaders(req.headers),
  });

  return NextResponse.json({ ok: true });
}
