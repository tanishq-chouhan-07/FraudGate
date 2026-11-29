import type mongoose from "mongoose";
import { AuditLog } from "@/lib/db/models";
import { maskIp } from "@/lib/crypto";

export async function writeAuditLog(params: {
  orgId: mongoose.Types.ObjectId | null;
  actorType: "user" | "api_key" | "system";
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  meta?: Record<string, unknown>;
  ip?: string;
}): Promise<void> {
  try {
    await AuditLog.create({
      orgId: params.orgId,
      actorType: params.actorType,
      actorId: params.actorId,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      meta: params.meta ?? {},
      ipMasked: params.ip ? maskIp(params.ip) : "0.0.0.0",
      createdAt: new Date(),
    });
  } catch {
    // Audit log failure should never crash primary request
  }
}
