import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { ApiKey } from "@/lib/db/models";
import { requireConsoleAuth, getClientIpFromHeaders } from "@/lib/auth/session";
import { generateApiKey } from "@/lib/auth/api-key";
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

  const oldKey = await ApiKey.findOne({ _id: id, orgId: auth.ctx.org!._id, revokedAt: null });
  if (!oldKey) {
    return NextResponse.json({ error: { code: "not_found", message: "Active key not found" } }, { status: 404 });
  }

  // Schedule old key for revocation in 24 hours
  oldKey.revokeScheduledAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await oldKey.save();

  const { rawKey, prefix, keyHash } = generateApiKey(oldKey.environment);
  const newKey = await ApiKey.create({
    orgId: auth.ctx.org!._id,
    name: `${oldKey.name} (rotated)`,
    environment: oldKey.environment,
    prefix,
    keyHash,
    createdBy: auth.ctx.user._id,
  });

  await writeAuditLog({
    orgId: auth.ctx.org!._id,
    actorType: "user",
    actorId: String(auth.ctx.user._id),
    action: "api_key.rotated",
    targetType: "api_key",
    targetId: String(newKey._id),
    meta: { oldKeyId: String(oldKey._id), prefix },
    ip: getClientIpFromHeaders(req.headers),
  });

  return NextResponse.json(
    {
      key: {
        id: String(newKey._id),
        name: newKey.name,
        environment: newKey.environment,
        prefix: newKey.prefix,
        rawKey,
        createdAt: newKey.createdAt,
      },
      oldKeyRevokeScheduledAt: oldKey.revokeScheduledAt,
    },
    { status: 201 },
  );
}
