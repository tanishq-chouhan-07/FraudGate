import { NextResponse } from "next/server";
import { UsageCounter } from "@/lib/db/models";
import { requireConsoleAuth } from "@/lib/auth/session";
import { getOrgLimits } from "@/lib/counters/rate-limit";

export const runtime = "nodejs";

export async function GET() {
  const auth = await requireConsoleAuth("viewer");
  if ("error" in auth) return auth.error;

  const org = auth.ctx.org!;
  const limits = getOrgLimits(org);
  const now = new Date();
  const period = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

  const counter = await UsageCounter.findOne({ orgId: org._id, period }).lean();
  const dailyMap = counter?.dailyCounts ?? {};
  const daily = Object.entries(dailyMap)
    .map(([day, count]) => ({ day: `${period}-${day}`, count: Number(count) }))
    .sort((a, b) => a.day.localeCompare(b.day));

  return NextResponse.json({
    plan: org.plan,
    period,
    eventCount: counter?.eventCount ?? 0,
    limits,
    daily,
  });
}
