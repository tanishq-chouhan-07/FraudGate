import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { ApiKey } from "@/lib/db/models";
import { requireConsoleAuth, getClientIpFromHeaders } from "@/lib/auth/session";
import { invalidateApiKeyCacheByHash } from "@/lib/auth/api-key";
import { writeAuditLog } from "@/lib/audit";

export const runtime = "nodejs";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireConsoleAuth("admin", true);
  if ("error" in auth) return auth.error;

  const { id } = await context.params;
  if (!mongoose.isValidObjectId(id)) {
    return NextResponse.json({ error: { code: "not_found", message: "Key not found" } }, { status: 404 });
  }

  const keyDoc = await ApiKey.findOne({ _id: id, orgId: auth.ctx.org!._id });
  if (!keyDoc) {
    return NextResponse.json({ error: { code: "not_found", message: "Key not found" } }, { status: 404 });
  }

  if (!keyDoc.revokedAt) {
    keyDoc.revokedAt = new Date();
    await keyDoc.save();
    invalidateApiKeyCacheByHash(keyDoc.keyHash);

    await writeAuditLog({
      orgId: auth.ctx.org!._id,
      actorType: "user",
      actorId: String(auth.ctx.user._id),
      action: "api_key.revoked",
      targetType: "api_key",
      targetId: String(keyDoc._id),
      meta: { name: keyDoc.name, prefix: keyDoc.prefix },
      ip: getClientIpFromHeaders(req.headers),
    });
  }

  return NextResponse.json({ ok: true, revokedAt: keyDoc.revokedAt });
}
