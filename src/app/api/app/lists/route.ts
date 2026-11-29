import { NextResponse } from "next/server";
import { z } from "zod";
import mongoose from "mongoose";
import { ListEntry, type ListEntityType } from "@/lib/db/models";
import { requireConsoleAuth, getClientIpFromHeaders } from "@/lib/auth/session";
import {
  hmacSha256,
  maskEmail,
  maskIp,
  maskGenericValue,
  normalizeEmailForHash,
} from "@/lib/crypto";
import { writeAuditLog } from "@/lib/audit";

export const runtime = "nodejs";

function hashAndMaskListValue(
  entityType: ListEntityType,
  rawValue: string,
): { valueHash: string; valueMasked: string } {
  const trimmed = rawValue.trim();
  switch (entityType) {
    case "email": {
      const norm = normalizeEmailForHash(trimmed);
      return { valueHash: hmacSha256(norm), valueMasked: maskEmail(norm) };
    }
    case "email_domain": {
      const domain = trimmed.toLowerCase();
      return { valueHash: hmacSha256(domain), valueMasked: domain };
    }
    case "ip":
      return { valueHash: hmacSha256(trimmed), valueMasked: maskIp(trimmed) };
    case "device_id":
    case "external_user_id":
      return { valueHash: hmacSha256(trimmed), valueMasked: maskGenericValue(trimmed) };
  }
}

export async function GET(req: Request) {
  const auth = await requireConsoleAuth("viewer");
  if ("error" in auth) return auth.error;

  const url = new URL(req.url);
  const kind = url.searchParams.get("kind");

  const filter: Record<string, unknown> = { orgId: auth.ctx.org!._id };
  if (kind === "allow" || kind === "deny") {
    filter.kind = kind;
  }

  const entries = await ListEntry.find(filter).sort({ createdAt: -1 }).limit(200).lean();

  return NextResponse.json({
    entries: entries.map((e) => ({
      id: String(e._id),
      kind: e.kind,
      entityType: e.entityType,
      valueMasked: e.valueMasked,
      reason: e.reason,
      expiresAt: e.expiresAt,
      createdAt: e.createdAt,
    })),
  });
}

const createListSchema = z.object({
  kind: z.enum(["allow", "deny"]),
  entityType: z.enum(["email", "email_domain", "ip", "device_id", "external_user_id"]),
  values: z.array(z.string().min(1).max(320)).min(1).max(200),
  reason: z.string().max(300).optional(),
  expiresInDays: z.number().int().min(1).max(3650).optional(),
});

export async function POST(req: Request) {
  const auth = await requireConsoleAuth("analyst", true);
  if ("error" in auth) return auth.error;

  const body = await req.json().catch(() => null);
  const parsed = createListSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Validation failed", details: parsed.error.flatten() } },
      { status: 400 },
    );
  }

  const expiresAt = parsed.data.expiresInDays
    ? new Date(Date.now() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000)
    : null;

  const docs = parsed.data.values.map((v) => {
    const { valueHash, valueMasked } = hashAndMaskListValue(parsed.data.entityType, v);
    return {
      orgId: auth.ctx.org!._id,
      kind: parsed.data.kind,
      entityType: parsed.data.entityType,
      valueHash,
      valueMasked,
      reason: parsed.data.reason ?? "",
      expiresAt,
      createdBy: auth.ctx.user._id,
    };
  });

  const created = await ListEntry.insertMany(docs);

  await writeAuditLog({
    orgId: auth.ctx.org!._id,
    actorType: "user",
    actorId: String(auth.ctx.user._id),
    action: `list.${parsed.data.kind}_added`,
    targetType: "list_entry",
    targetId: String(created[0]?._id ?? ""),
    meta: { entityType: parsed.data.entityType, count: created.length },
    ip: getClientIpFromHeaders(req.headers),
  });

  return NextResponse.json({ ok: true, count: created.length }, { status: 201 });
}

export async function DELETE(req: Request) {
  const auth = await requireConsoleAuth("analyst", true);
  if ("error" in auth) return auth.error;

  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!id || !mongoose.isValidObjectId(id)) {
    return NextResponse.json({ error: { code: "not_found", message: "Entry not found" } }, { status: 404 });
  }

  const deleted = await ListEntry.findOneAndDelete({ _id: id, orgId: auth.ctx.org!._id });
  if (!deleted) {
    return NextResponse.json({ error: { code: "not_found", message: "Entry not found" } }, { status: 404 });
  }

  await writeAuditLog({
    orgId: auth.ctx.org!._id,
    actorType: "user",
    actorId: String(auth.ctx.user._id),
    action: "list.entry_deleted",
    targetType: "list_entry",
    targetId: id,
    meta: { kind: deleted.kind, entityType: deleted.entityType },
    ip: getClientIpFromHeaders(req.headers),
  });

  return NextResponse.json({ ok: true });
}
