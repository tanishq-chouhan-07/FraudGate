import mongoose from "mongoose";
import { ApiKey, Organization, type EnvironmentType, type IOrganization } from "@/lib/db/models";
import { randomBase62, sha256, timingSafeEqualHex } from "@/lib/crypto";
import { connectDB } from "@/lib/db/connection";

export interface AuthenticatedApiKey {
  keyId: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  environment: EnvironmentType;
  org: IOrganization;
}

interface CachedKeyEntry {
  data: AuthenticatedApiKey;
  expiresAt: number;
}

const KEY_CACHE_TTL_MS = 60_000;
const keyCache = new Map<string, CachedKeyEntry>();

export function generateApiKey(environment: EnvironmentType): {
  rawKey: string;
  prefix: string;
  keyHash: string;
} {
  const token = randomBase62(32);
  const rawKey = `fg_${environment}_${token}`;
  const prefix = rawKey.slice(0, 16); // e.g. fg_test_AbCdEfGh (first 8 chars of random or prefix)
  const keyHash = sha256(rawKey);
  return { rawKey, prefix, keyHash };
}

export function invalidateApiKeyCacheByHash(keyHash: string): void {
  keyCache.delete(keyHash);
}

export function clearApiKeyCache(): void {
  keyCache.clear();
}

export async function authenticateApiKey(
  authHeader: string | null,
): Promise<AuthenticatedApiKey | null> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const rawKey = authHeader.slice(7).trim();
  if (!/^fg_(test|live)_[0-9A-Za-z]{32}$/.test(rawKey)) {
    return null;
  }

  const keyHash = sha256(rawKey);
  const now = Date.now();
  const cached = keyCache.get(keyHash);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }
  if (cached) {
    keyCache.delete(keyHash);
  }

  await connectDB();
  const keyDoc = await ApiKey.findOne({ keyHash });
  if (!keyDoc || keyDoc.revokedAt) {
    return null;
  }
  if (keyDoc.revokeScheduledAt && keyDoc.revokeScheduledAt <= new Date()) {
    keyDoc.revokedAt = new Date();
    await keyDoc.save().catch(() => {});
    return null;
  }
  if (!timingSafeEqualHex(keyDoc.keyHash, keyHash)) {
    return null;
  }

  const org = await Organization.findById(keyDoc.orgId);
  if (!org) return null;

  keyDoc.lastUsedAt = new Date();
  await keyDoc.save().catch(() => {});

  const result: AuthenticatedApiKey = {
    keyId: keyDoc._id as mongoose.Types.ObjectId,
    orgId: org._id as mongoose.Types.ObjectId,
    environment: keyDoc.environment,
    org,
  };

  keyCache.set(keyHash, { data: result, expiresAt: now + KEY_CACHE_TTL_MS });
  return result;
}
