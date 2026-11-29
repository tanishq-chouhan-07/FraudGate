import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import {
  Webhook,
  WebhookDelivery,
  Notification,
  type IEvent,
  type IWebhook,
} from "@/lib/db/models";
import { decryptSecret } from "@/lib/crypto";
import { logger } from "@/lib/logger";

export function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    const [a, b] = parts as [number, number];
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // ULA
    if (lower.startsWith("fe80")) return true; // link-local
    if (lower.startsWith("::ffff:")) {
      return isPrivateOrReservedIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

export async function validateWebhookUrl(rawUrl: string): Promise<{ ok: boolean; error?: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: "Invalid URL" };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Webhook URL must use HTTPS" };
  }
  const hostname = parsed.hostname;
  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      return { ok: false, error: "Private, loopback, or link-local IPs are not allowed" };
    }
    return { ok: true };
  }

  try {
    const addrs = await dns.lookup(hostname, { all: true });
    if (addrs.length === 0) {
      return { ok: false, error: "Could not resolve hostname" };
    }
    for (const addr of addrs) {
      if (isPrivateOrReservedIp(addr.address)) {
        return { ok: false, error: "Hostname resolves to a private or reserved IP address" };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "DNS resolution failed" };
  }
}

export function signWebhookPayload(payload: string, secret: string, timestampSec: number): string {
  const signedContent = `${timestampSec}.${payload}`;
  const sig = crypto.createHmac("sha256", secret).update(signedContent, "utf8").digest("hex");
  return `t=${timestampSec},v1=${sig}`;
}

export function buildWebhookPayload(webhook: IWebhook, event: IEvent): string {
  if (webhook.format === "slack") {
    const reasonText =
      event.reasons.map((r) => `• \`${r.code}\` (+${r.points}): ${r.message}`).join("\n") ||
      "No signals fired";
    return JSON.stringify({
      text: `[FraudGate] *${event.decision.toUpperCase()}* (${event.score}/100) — ${event.type} for \`${event.externalUserId}\``,
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: `*FraudGate Alert (${event.environment})*\n*Decision:* ${event.decision.toUpperCase()} | *Score:* ${event.score}/100\n*User:* \`${event.externalUserId}\` | *Type:* ${event.type}\n${reasonText}`,
          },
        },
      ],
    });
  }

  return JSON.stringify({
    event: "risk.evaluated",
    data: {
      id: String(event._id),
      environment: event.environment,
      type: event.type,
      externalUserId: event.externalUserId,
      score: event.score,
      decision: event.decision,
      reasons: event.reasons,
      degraded: event.degraded,
      createdAt: event.createdAt.toISOString(),
    },
  });
}

export async function deliverWebhookOnce(
  webhook: IWebhook,
  payloadJson: string,
): Promise<{ ok: boolean; statusCode: number | null; body: string }> {
  const ssrfCheck = await validateWebhookUrl(webhook.url);
  if (!ssrfCheck.ok) {
    return { ok: false, statusCode: null, body: ssrfCheck.error ?? "SSRF blocked" };
  }

  const secret = decryptSecret(webhook.secretEncrypted);
  const ts = Math.floor(Date.now() / 1000);
  const signature = signWebhookPayload(payloadJson, secret, ts);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(webhook.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "FraudGate-Signature": signature,
        "User-Agent": "FraudGate-Webhook/1.0",
      },
      body: payloadJson,
      redirect: "error",
      signal: controller.signal,
    });
    const text = (await res.text().catch(() => "")).slice(0, 500);
    return { ok: res.ok, statusCode: res.status, body: text };
  } catch (err) {
    return { ok: false, statusCode: null, body: String(err).slice(0, 500) };
  } finally {
    clearTimeout(timeout);
  }
}

export function webhookMatchesEvent(webhook: IWebhook, event: IEvent): boolean {
  if (!webhook.enabled) return false;
  return webhook.triggers.some((t) => {
    if (t.type === "decision_block" && event.decision === "block") return true;
    if (t.type === "decision_review" && event.decision === "review") return true;
    if (t.type === "score_gte" && typeof t.scoreThreshold === "number") {
      return event.score >= t.scoreThreshold;
    }
    return false;
  });
}

export async function dispatchWebhooksForEvent(event: IEvent): Promise<void> {
  try {
    const webhooks = await Webhook.find({ orgId: event.orgId, enabled: true });
    for (const wh of webhooks) {
      if (!webhookMatchesEvent(wh, event)) continue;
      const payloadJson = buildWebhookPayload(wh, event);
      const res = await deliverWebhookOnce(wh, payloadJson);

      if (res.ok) {
        await WebhookDelivery.create({
          orgId: event.orgId,
          webhookId: wh._id,
          eventId: event._id,
          attempt: 1,
          status: "success",
          responseCode: res.statusCode,
          responseBody: res.body,
          nextAttemptAt: null,
          payloadJson,
        });
      } else {
        // Schedule retry with exponential backoff (attempt 2 in 1 minute)
        await WebhookDelivery.create({
          orgId: event.orgId,
          webhookId: wh._id,
          eventId: event._id,
          attempt: 1,
          status: "pending",
          responseCode: res.statusCode,
          responseBody: res.body,
          nextAttemptAt: new Date(Date.now() + 60_000),
          payloadJson,
        });
        await Notification.create({
          orgId: event.orgId,
          type: "webhook_failure",
          message: `Webhook delivery to ${wh.url} failed (status ${res.statusCode ?? "network error"}). Retrying.`,
          eventId: event._id,
        }).catch(() => {});
      }
    }
  } catch (err) {
    logger.error("Webhook dispatch error", { error: String(err) });
  }
}
