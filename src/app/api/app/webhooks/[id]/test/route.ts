import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { Webhook } from "@/lib/db/models";
import { requireConsoleAuth } from "@/lib/auth/session";
import { deliverWebhookOnce } from "@/lib/webhooks/dispatcher";

export const runtime = "nodejs";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireConsoleAuth("admin", true);
  if ("error" in auth) return auth.error;

  const { id } = await context.params;
  if (!mongoose.isValidObjectId(id)) {
    return NextResponse.json({ error: { code: "not_found", message: "Webhook not found" } }, { status: 404 });
  }

  const wh = await Webhook.findOne({ _id: id, orgId: auth.ctx.org!._id });
  if (!wh) {
    return NextResponse.json({ error: { code: "not_found", message: "Webhook not found" } }, { status: 404 });
  }

  const payload =
    wh.format === "slack"
      ? JSON.stringify({ text: "[FraudGate] Test webhook notification from console" })
      : JSON.stringify({
          event: "webhook.test",
          data: { orgId: String(auth.ctx.org!._id), timestamp: new Date().toISOString() },
        });

  const result = await deliverWebhookOnce(wh, payload);
  return NextResponse.json(result);
}
