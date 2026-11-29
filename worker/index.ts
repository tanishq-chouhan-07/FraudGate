import cron from "node-cron";
import { getEnv } from "../src/lib/env";
import { connectDB } from "../src/lib/db/connection";
import {
  WorkerHeartbeat,
  Event,
  Organization,
  Webhook,
  WebhookDelivery,
  IpReputation,
} from "../src/lib/db/models";
import { getOrgLimits } from "../src/lib/counters/rate-limit";
import { deliverWebhookOnce } from "../src/lib/webhooks/dispatcher";
import { logger } from "../src/lib/logger";

export async function recordHeartbeat(): Promise<void> {
  await WorkerHeartbeat.findOneAndUpdate(
    { workerId: "main" },
    { $set: { lastBeatAt: new Date(), meta: { pid: process.pid } } },
    { upsert: true },
  );
}

export async function processWebhookRetries(): Promise<number> {
  const now = new Date();
  const pending = await WebhookDelivery.find({
    status: "pending",
    nextAttemptAt: { $lte: now },
  }).limit(50);

  let processed = 0;
  for (const delivery of pending) {
    processed += 1;
    const webhook = await Webhook.findById(delivery.webhookId);
    if (!webhook || !webhook.enabled) {
      delivery.status = "failed";
      delivery.nextAttemptAt = null;
      await delivery.save();
      continue;
    }

    const nextAttempt = delivery.attempt + 1;
    const res = await deliverWebhookOnce(webhook, delivery.payloadJson);
    delivery.attempt = nextAttempt;
    delivery.responseCode = res.statusCode;
    delivery.responseBody = res.body;

    if (res.ok) {
      delivery.status = "success";
      delivery.nextAttemptAt = null;
    } else if (nextAttempt >= 5) {
      delivery.status = "failed";
      delivery.nextAttemptAt = null;
    } else {
      // Exponential backoff: 1m, 4m, 16m, 64m
      const delayMs = Math.pow(4, nextAttempt - 1) * 60_000;
      delivery.nextAttemptAt = new Date(Date.now() + delayMs);
    }
    await delivery.save();
  }
  return processed;
}

export async function runRetentionCleanup(): Promise<number> {
  const orgs = await Organization.find();
  let deletedTotal = 0;
  for (const org of orgs) {
    const { retentionDays } = getOrgLimits(org);
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
    const res = await Event.deleteMany({ orgId: org._id, createdAt: { $lt: cutoff } });
    deletedTotal += res.deletedCount ?? 0;
  }
  return deletedTotal;
}

export async function rebuildIpReputation(): Promise<void> {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const agg = await Event.aggregate<{
    _id: { orgId: unknown; ipHash: string };
    eventCount30d: number;
    blockCount30d: number;
    confirmedFraud30d: number;
  }>([
    { $match: { createdAt: { $gte: thirtyDaysAgo } } },
    {
      $group: {
        _id: { orgId: "$orgId", ipHash: "$ipHash" },
        eventCount30d: { $sum: 1 },
        blockCount30d: { $sum: { $cond: [{ $eq: ["$decision", "block"] }, 1, 0] } },
        confirmedFraud30d: { $sum: { $cond: [{ $eq: ["$review.outcome", "fraud"] }, 1, 0] } },
      },
    },
  ]);

  for (const row of agg) {
    await IpReputation.findOneAndUpdate(
      { orgId: row._id.orgId, ipHash: row._id.ipHash },
      {
        $set: {
          eventCount30d: row.eventCount30d,
          blockCount30d: row.blockCount30d,
          confirmedFraud30d: row.confirmedFraud30d,
          updatedAt: new Date(),
        },
      },
      { upsert: true },
    );
  }
}

async function main() {
  getEnv();
  await connectDB();
  await recordHeartbeat();
  logger.info("FraudGate worker started");

  cron.schedule("*/30 * * * * *", async () => {
    try {
      await recordHeartbeat();
      await processWebhookRetries();
    } catch (err) {
      logger.error("Worker tick failed", { error: String(err) });
    }
  });

  // Daily retention cleanup & IP reputation rebuild at 02:00 UTC
  cron.schedule("0 2 * * *", async () => {
    try {
      const deleted = await runRetentionCleanup();
      await rebuildIpReputation();
      logger.info("Daily maintenance complete", { deletedEvents: deleted });
    } catch (err) {
      logger.error("Daily maintenance failed", { error: String(err) });
    }
  });
}

if (require.main === module) {
  main().catch((err) => {
    logger.error("Worker fatal error", { error: String(err) });
    process.exit(1);
  });
}
