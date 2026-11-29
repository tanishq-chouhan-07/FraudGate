import { NextResponse } from "next/server";
import { z } from "zod";
import { Event } from "@/lib/db/models";
import { requireConsoleAuth } from "@/lib/auth/session";
import { matchesCustomRule } from "@/lib/risk-engine/engine";

export const runtime = "nodejs";

const dryRunSchema = z.object({
  logic: z.enum(["all", "any"]),
  conditions: z.array(
    z.object({
      field: z.string(),
      operator: z.enum(["equals", "not_equals", "gt", "gte", "lt", "lte", "in", "not_in"]),
      value: z.union([z.string(), z.number(), z.array(z.string())]),
    }),
  ),
  action: z.enum(["add_points", "force_review", "force_block", "force_allow"]),
  points: z.number().int().min(0).max(100).default(0),
});

export async function POST(req: Request) {
  const auth = await requireConsoleAuth("analyst", true);
  if ("error" in auth) return auth.error;

  const body = await req.json().catch(() => null);
  const parsed = dryRunSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Invalid rule payload" } },
      { status: 400 },
    );
  }

  const events = await Event.find({ orgId: auth.ctx.org!._id })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();

  let matchedCount = 0;
  const matchedIds: string[] = [];

  for (const ev of events) {
    const payment = (ev.payload as { payment?: { amount?: number; currency?: string; status?: "attempted" | "succeeded" | "failed"; billingCountry?: string } })?.payment;
    const matched = matchesCustomRule(
      {
        id: "dry_run",
        name: "dry_run",
        enabled: true,
        logic: parsed.data.logic,
        conditions: parsed.data.conditions,
        action: parsed.data.action,
        points: parsed.data.points,
      },
      {
        type: ev.type,
        externalUserId: ev.externalUserId,
        emailDomain: ev.emailDomain,
        occurredAt: new Date(ev.createdAt),
        payment: payment
          ? {
              amount: payment.amount ?? 0,
              currency: payment.currency ?? "USD",
              status: payment.status ?? "attempted",
              billingCountry: payment.billingCountry,
            }
          : undefined,
        denyListMatch: false,
        allowListMatch: false,
        ipIntel: { country: ev.ipCountry, asn: ev.asn, isDatacenter: false, isTor: false },
        emailIntel: { isDisposable: false, hasMx: true },
        aliasReuseDetected: false,
        ipReputation: null,
        velocity: {
          signupsPerIp10m: 0,
          signupsPerDevice60m: 0,
          failedLoginsPerIp10m: 0,
          failedLoginsPerUser10m: 0,
          distinctLoginUsersPerIp10m: 0,
          failedPaymentsPerIpOrDevice10m: 0,
          distinctCardsPerIpOrDevice60m: 0,
          paymentsPerUser10m: 0,
        },
        profile: { exists: false, knownDeviceHashes: [], paymentCount: 0, paymentAmountSum: 0 },
        orgConfig: auth.ctx.org!.settings,
        customRules: [],
      },
    );
    if (matched) {
      matchedCount += 1;
      if (matchedIds.length < 10) matchedIds.push(String(ev._id));
    }
  }

  return NextResponse.json({
    totalTested: events.length,
    matchedCount,
    sampleEventIds: matchedIds,
  });
}
