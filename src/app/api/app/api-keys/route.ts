import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiKey } from "@/lib/db/models";
import { requireConsoleAuth, getClientIpFromHeaders } from "@/lib/auth/session";
import { generateApiKey } from "@/lib/auth/api-key";
import { writeAuditLog } from "@/lib/audit";

export const runtime = "nodejs";

const createKeySchema = z.object({
  name: z.string().min(1).max(80),
  environment: z.enum(["test", "live"]),
});

export async function GET() {
  const auth = await requireConsoleAuth("viewer");
  if ("error" in auth) return auth.error;

  const keys = await ApiKey.find({ orgId: auth.ctx.org!._id })
    .sort({ createdAt: -1 })
    .lean();

  return NextResponse.json({
    keys: keys.map((k) => ({
      id: String(k._id),
      name: k.name,
      environment: k.environment,
      prefix: k.prefix,
      lastUsedAt: k.lastUsedAt,
      revokedAt: k.revokedAt,
      revokeScheduledAt: k.revokeScheduledAt,
      createdAt: k.createdAt,
    })),
  });
}

export async function POST(req: Request) {
  const auth = await requireConsoleAuth("admin", true);
  if ("error" in auth) return auth.error;

  const body = await req.json().catch(() => null);
  const parsed = createKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Name and environment are required" } },
      { status: 400 },
    );
  }

  const { rawKey, prefix, keyHash } = generateApiKey(parsed.data.environment);

  const keyDoc = await ApiKey.create({
    orgId: auth.ctx.org!._id,
    name: parsed.data.name.trim(),
    environment: parsed.data.environment,
    prefix,
    keyHash,
    createdBy: auth.ctx.user._id,
  });

  await writeAuditLog({
    orgId: auth.ctx.org!._id,
    actorType: "user",
    actorId: String(auth.ctx.user._id),
    action: "api_key.created",
    targetType: "api_key",
    targetId: String(keyDoc._id),
    meta: { name: keyDoc.name, environment: keyDoc.environment, prefix },
    ip: getClientIpFromHeaders(req.headers),
  });

  return NextResponse.json(
    {
      key: {
        id: String(keyDoc._id),
        name: keyDoc.name,
        environment: keyDoc.environment,
        prefix: keyDoc.prefix,
        rawKey, // Shown once!
        createdAt: keyDoc.createdAt,
      },
    },
    { status: 201 },
  );
}
