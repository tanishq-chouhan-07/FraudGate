import { NextResponse } from "next/server";
import { Event } from "@/lib/db/models";
import { requireConsoleAuth } from "@/lib/auth/session";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const auth = await requireConsoleAuth("viewer");
  if ("error" in auth) return auth.error;

  const url = new URL(req.url);
  const environment = url.searchParams.get("env") === "live" ? "live" : "test";
  const range = url.searchParams.get("range") || "24h";

  const orgId = auth.ctx.org!._id;
  const now = new Date();
  const h24 = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const h48 = new Date(now.getTime() - 48 * 60 * 60 * 1000);

  const rangeMs =
    range === "30d"
      ? 30 * 24 * 60 * 60 * 1000
      : range === "7d"
        ? 7 * 24 * 60 * 60 * 1000
        : 24 * 60 * 60 * 1000;
  const rangeStart = new Date(now.getTime() - rangeMs);

  const [curr24, prev24, seriesRaw, topReasonsRaw, histogramRaw, recentHighRisk, reviewedStats] =
    await Promise.all([
      Event.aggregate<{
        total: number;
        flagged: number;
        blocked: number;
        avgScore: number;
      }>([
        { $match: { orgId, environment, createdAt: { $gte: h24 } } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            flagged: { $sum: { $cond: [{ $ne: ["$decision", "allow"] }, 1, 0] } },
            blocked: { $sum: { $cond: [{ $eq: ["$decision", "block"] }, 1, 0] } },
            avgScore: { $avg: "$score" },
          },
        },
      ]),
      Event.aggregate<{
        total: number;
        flagged: number;
        blocked: number;
        avgScore: number;
      }>([
        { $match: { orgId, environment, createdAt: { $gte: h48, $lt: h24 } } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            flagged: { $sum: { $cond: [{ $ne: ["$decision", "allow"] }, 1, 0] } },
            blocked: { $sum: { $cond: [{ $eq: ["$decision", "block"] }, 1, 0] } },
            avgScore: { $avg: "$score" },
          },
        },
      ]),
      Event.aggregate<{
        _id: { bucket: string; decision: string };
        count: number;
      }>([
        { $match: { orgId, environment, createdAt: { $gte: rangeStart } } },
        {
          $group: {
            _id: {
              bucket: {
                $dateToString: {
                  format: range === "24h" ? "%Y-%m-%d %H:00" : "%Y-%m-%d",
                  date: "$createdAt",
                },
              },
              decision: "$decision",
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { "_id.bucket": 1 } },
      ]),
      Event.aggregate<{ _id: string; count: number }>([
        { $match: { orgId, environment, createdAt: { $gte: rangeStart } } },
        { $unwind: "$reasons" },
        { $match: { "reasons.points": { $gt: 0 } } },
        { $group: { _id: "$reasons.code", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 8 },
      ]),
      Event.aggregate<{ _id: number | string; count: number }>([
        { $match: { orgId, environment, createdAt: { $gte: rangeStart } } },
        {
          $bucket: {
            groupBy: "$score",
            boundaries: [0, 20, 40, 60, 80, 101],
            default: "other",
            output: { count: { $sum: 1 } },
          },
        },
      ]),
      Event.find({ orgId, environment, score: { $gte: 50 } })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
      Event.aggregate<{ _id: string; count: number }>([
        {
          $match: {
            orgId,
            environment,
            "review.outcome": { $in: ["fraud", "legit"] },
          },
        },
        { $group: { _id: "$review.outcome", count: { $sum: 1 } } },
      ]),
    ]);

  const c = curr24[0] ?? { total: 0, flagged: 0, blocked: 0, avgScore: 0 };
  const p = prev24[0] ?? { total: 0, flagged: 0, blocked: 0, avgScore: 0 };

  const currFlaggedPct = c.total > 0 ? (c.flagged / c.total) * 100 : 0;
  const prevFlaggedPct = p.total > 0 ? (p.flagged / p.total) * 100 : 0;

  const seriesMap = new Map<string, { bucket: string; allow: number; review: number; block: number }>();
  for (const row of seriesRaw) {
    const b = row._id.bucket;
    if (!seriesMap.has(b)) seriesMap.set(b, { bucket: b, allow: 0, review: 0, block: 0 });
    const entry = seriesMap.get(b)!;
    if (row._id.decision === "allow") entry.allow += row.count;
    if (row._id.decision === "review") entry.review += row.count;
    if (row._id.decision === "block") entry.block += row.count;
  }

  const bucketLabels: Record<string, string> = {
    "0": "0-19",
    "20": "20-39",
    "40": "40-59",
    "60": "60-79",
    "80": "80-100",
  };
  const histogram = ["0", "20", "40", "60", "80"].map((k) => {
    const found = histogramRaw.find((h) => String(h._id) === k);
    return { range: bucketLabels[k]!, count: found?.count ?? 0 };
  });

  const fraudCount = reviewedStats.find((r) => r._id === "fraud")?.count ?? 0;
  const legitCount = reviewedStats.find((r) => r._id === "legit")?.count ?? 0;
  const totalReviewed = fraudCount + legitCount;
  const confirmedFraudRate = totalReviewed > 0 ? Math.round((fraudCount / totalReviewed) * 1000) / 10 : 0;

  return NextResponse.json({
    kpis: {
      events24h: c.total,
      events24hDelta: c.total - p.total,
      flaggedPct: Math.round(currFlaggedPct * 10) / 10,
      flaggedPctDelta: Math.round((currFlaggedPct - prevFlaggedPct) * 10) / 10,
      blocked24h: c.blocked,
      blocked24hDelta: c.blocked - p.blocked,
      avgScore: Math.round((c.avgScore ?? 0) * 10) / 10,
      avgScoreDelta: Math.round(((c.avgScore ?? 0) - (p.avgScore ?? 0)) * 10) / 10,
      confirmedFraudRate,
      totalReviewed,
    },
    series: Array.from(seriesMap.values()),
    topReasons: topReasonsRaw.map((r) => ({ code: r._id, count: r.count })),
    histogram,
    recentHighRisk: recentHighRisk.map((e) => ({
      id: String(e._id),
      type: e.type,
      externalUserId: e.externalUserId,
      score: e.score,
      decision: e.decision,
      topReason: e.reasons[0]?.code ?? "—",
      createdAt: e.createdAt,
    })),
  });
}
