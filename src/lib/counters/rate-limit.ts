import type mongoose from "mongoose";
import { Counter, UsageCounter, Notification, type IOrganization, type PlanTier } from "@/lib/db/models";

export const PLAN_LIMITS: Record<
  PlanTier,
  { monthlyEvents: number; rpm: number; retentionDays: number }
> = {
  free: { monthlyEvents: 1000, rpm: 60, retentionDays: 30 },
  pro: { monthlyEvents: 50000, rpm: 600, retentionDays: 90 },
};

export function getOrgLimits(org: IOrganization) {
  const base = PLAN_LIMITS[org.plan] ?? PLAN_LIMITS.free;
  return {
    monthlyEvents: org.quotaOverrides?.monthlyEvents ?? base.monthlyEvents,
    rpm: org.quotaOverrides?.rpm ?? base.rpm,
    retentionDays: org.quotaOverrides?.retentionDays ?? base.retentionDays,
  };
}

export async function checkApiRateLimit(
  keyId: mongoose.Types.ObjectId,
  rpmLimit: number,
): Promise<{
  allowed: boolean;
  limit: number;
  remaining: number;
  resetUnix: number;
}> {
  const now = Date.now();
  const windowSec = 60;
  const windowStartMs = Math.floor(now / (windowSec * 1000)) * (windowSec * 1000);
  const expiresAt = new Date(windowStartMs + windowSec * 1000);
  const resetUnix = Math.ceil(expiresAt.getTime() / 1000);

  try {
    const key = `rl:${keyId.toString()}:${windowStartMs}`;
    const doc = await Counter.findOneAndUpdate(
      { key },
      {
        $inc: { count: 1 },
        $setOnInsert: {
          windowStart: new Date(windowStartMs),
          expiresAt,
        },
      },
      { upsert: true, new: true },
    );

    const remaining = Math.max(0, rpmLimit - doc.count);
    return {
      allowed: doc.count <= rpmLimit,
      limit: rpmLimit,
      remaining,
      resetUnix,
    };
  } catch {
    // Fail-open if counter store is temporarily unavailable
    return {
      allowed: true,
      limit: rpmLimit,
      remaining: rpmLimit,
      resetUnix,
    };
  }
}

export async function checkAndIncrementMonthlyQuota(
  org: IOrganization,
  environment: "test" | "live",
): Promise<{ allowed: boolean; current: number; limit: number }> {
  const limits = getOrgLimits(org);
  if (environment === "test") {
    // FR-EVT-3: Test-environment events do not count toward usage
    return { allowed: true, current: 0, limit: limits.monthlyEvents };
  }

  const now = new Date();
  const period = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const dayKey = String(now.getUTCDate()).padStart(2, "0");

  const existing = await UsageCounter.findOne({ orgId: org._id, period }).lean();
  if (existing && existing.eventCount >= limits.monthlyEvents) {
    if (!existing.notified100) {
      await UsageCounter.updateOne({ _id: existing._id }, { $set: { notified100: true } });
      await Notification.create({
        orgId: org._id,
        type: "quota_warning",
        message: `Monthly event quota reached 100% (${limits.monthlyEvents} events).`,
      }).catch(() => {});
    }
    return { allowed: false, current: existing.eventCount, limit: limits.monthlyEvents };
  }

  const updated = await UsageCounter.findOneAndUpdate(
    { orgId: org._id, period },
    {
      $inc: {
        eventCount: 1,
        [`dailyCounts.${dayKey}`]: 1,
      },
    },
    { upsert: true, new: true },
  );

  if (updated.eventCount >= limits.monthlyEvents * 0.8 && !updated.notified80) {
    await UsageCounter.updateOne({ _id: updated._id }, { $set: { notified80: true } });
    await Notification.create({
      orgId: org._id,
      type: "quota_warning",
      message: `Monthly event usage has reached 80% of your ${limits.monthlyEvents} event limit.`,
    }).catch(() => {});
  }

  return { allowed: true, current: updated.eventCount, limit: limits.monthlyEvents };
}
