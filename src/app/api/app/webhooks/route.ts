import { NextResponse } from "next/server";
import { z } from "zod";
import mongoose from "mongoose";
import { Webhook, WebhookDelivery } from "@/lib/db/models";
import { requireConsoleAuth, getClientIpFromHeaders } from "@/lib/auth/session";
import { validateWebhookUrl } from "@/lib/webhooks/dispatcher";
import { encryptSecret, randomToken } from "@/lib/crypto";
import { writeAuditLog } from "@/lib/audit";

export const runtime = "nodejs";

export async function GET() {
  const auth = await requireConsoleAuth("viewer");
  if ("error" in auth) return auth.error;

  const [webhooks, deliveries] = await Promise.all([
    Webhook.find({ orgId: auth.ctx.org!._id }).sort({ createdAt: -1 }).lean(),
    WebhookDelivery.find({ orgId: auth.ctx.org!._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
  ]);

  return NextResponse.json({
    webhooks: webhooks.map((w) => ({
      id: String(w._id),
      url: w.url,
      triggers: w.triggers,
      format: w.format,
      enabled: w.enabled,
      createdAt: w.createdAt,
    })),
    deliveries: deliveries.map((d) => ({
      id: String(d._id),
      webhookId: String(d.webhookId),
      eventId: String(d.eventId),
      attempt: d.attempt,
      status: d.status,
      responseCode: d.responseCode,
      createdAt: d.createdAt,
    })),
  });
}

const createWebhookSchema = z.object({
  url: z.string().url(),
  format: z.enum(["json", "slack"]).default("json"),
  triggers: z
    .array(
      z.object({
        type: z.enum(["decision_block", "decision_review", "score_gte"]),
        scoreThreshold: z.number().int().min(1).max(100).optional(),
      }),
    )
    .min(1),
});

export async function POST(req: Request) {
  const auth = await requireConsoleAuth("admin", true);
  if ("error" in auth) return auth.error;

  const count = await Webhook.countDocuments({ orgId: auth.ctx.org!._id });
  if (count >= 5) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Maximum 5 webhooks per organization" } },
      { status: 400 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = createWebhookSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Validation failed", details: parsed.error.flatten() } },
      { status: 400 },
    );
  }

  const ssrf = await validateWebhookUrl(parsed.data.url);
  if (!ssrf.ok) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: ssrf.error ?? "Invalid webhook URL" } },
      { status: 400 },
    );
  }

  const rawSecret = `whsec_${randomToken(24)}`;
  const wh = await Webhook.create({
    orgId: auth.ctx.org!._id,
    url: parsed.data.url,
    secretEncrypted: encryptSecret(rawSecret),
    triggers: parsed.data.triggers,
    format: parsed.data.format,
    enabled: true,
  });

  await writeAuditLog({
    orgId: auth.ctx.org!._id,
    actorType: "user",
    actorId: String(auth.ctx.user._id),
    action: "webhook.created",
    targetType: "webhook",
    targetId: String(wh._id),
    meta: { url: wh.url, format: wh.format },
    ip: getClientIpFromHeaders(req.headers),
  });

  return NextResponse.json(
    {
      webhook: {
        id: String(wh._id),
        url: wh.url,
        secret: rawSecret, // shown once
      },
    },
    { status: 201 },
  );
}

export async function DELETE(req: Request) {
  const auth = await requireConsoleAuth("admin", true);
  if ("error" in auth) return auth.error;

  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!id || !mongoose.isValidObjectId(id)) {
    return NextResponse.json({ error: { code: "not_found", message: "Webhook not found" } }, { status: 404 });
  }

  const deleted = await Webhook.findOneAndDelete({ _id: id, orgId: auth.ctx.org!._id });
  if (!deleted) {
    return NextResponse.json({ error: { code: "not_found", message: "Webhook not found" } }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
