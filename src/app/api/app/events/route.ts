import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { Event } from "@/lib/db/models";
import { requireConsoleAuth } from "@/lib/auth/session";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const auth = await requireConsoleAuth("viewer");
  if ("error" in auth) return auth.error;

  const url = new URL(req.url);
  const environment = url.searchParams.get("env") === "live" ? "live" : "test";
  const type = url.searchParams.get("type");
  const decision = url.searchParams.get("decision");
  const search = url.searchParams.get("q")?.trim();
  const minScore = url.searchParams.get("minScore");
  const maxScore = url.searchParams.get("maxScore");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const cursor = url.searchParams.get("cursor");
  const format = url.searchParams.get("format");
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 25)));

  const filter: Record<string, unknown> = {
    orgId: auth.ctx.org!._id,
    environment,
  };

  if (type && ["signup", "login", "payment"].includes(type)) {
    filter.type = type;
  }
  if (decision && ["allow", "review", "block"].includes(decision)) {
    filter.decision = decision;
  }
  if (search) {
    filter.externalUserId = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
  }
  if (minScore || maxScore) {
    const scoreFilter: Record<string, number> = {};
    if (minScore && !Number.isNaN(Number(minScore))) scoreFilter.$gte = Number(minScore);
    if (maxScore && !Number.isNaN(Number(maxScore))) scoreFilter.$lte = Number(maxScore);
    if (Object.keys(scoreFilter).length > 0) filter.score = scoreFilter;
  }
  if (from || to) {
    const dateFilter: Record<string, Date> = {};
    if (from) dateFilter.$gte = new Date(from);
    if (to) dateFilter.$lte = new Date(to);
    filter.createdAt = dateFilter;
  }
  if (cursor && mongoose.isValidObjectId(cursor)) {
    filter._id = { $lt: new mongoose.Types.ObjectId(cursor) };
  }

  if (format === "csv") {
    const rows = await Event.find(filter).sort({ createdAt: -1, _id: -1 }).limit(1000).lean();
    const header = "id,createdAt,environment,type,externalUserId,emailMasked,ipMasked,ipCountry,score,decision,topReason\n";
    const escapeCsv = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const body = rows
      .map((e) =>
        [
          String(e._id),
          new Date(e.createdAt).toISOString(),
          e.environment,
          e.type,
          escapeCsv(e.externalUserId),
          escapeCsv(e.emailMasked ?? ""),
          escapeCsv(e.ipMasked),
          e.ipCountry,
          String(e.score),
          e.decision,
          escapeCsv(e.reasons[0]?.code ?? ""),
        ].join(","),
      )
      .join("\n");

    return new NextResponse(header + body, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="fraudgate-events-${environment}.csv"`,
      },
    });
  }

  const items = await Event.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();

  const hasMore = items.length > limit;
  const pageItems = hasMore ? items.slice(0, limit) : items;
  const nextCursor = hasMore ? String(pageItems[pageItems.length - 1]?._id) : null;

  return NextResponse.json({
    events: pageItems.map((e) => ({
      id: String(e._id),
      environment: e.environment,
      type: e.type,
      externalUserId: e.externalUserId,
      emailMasked: e.emailMasked,
      ipMasked: e.ipMasked,
      ipCountry: e.ipCountry,
      asn: e.asn,
      score: e.score,
      decision: e.decision,
      reasons: e.reasons,
      review: e.review,
      createdAt: e.createdAt,
    })),
    nextCursor,
  });
}
