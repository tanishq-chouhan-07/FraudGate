import crypto from "node:crypto";
import { getEnv } from "./env";

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export function randomBase62(length: number): string {
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += BASE62[bytes[i]! % BASE62.length];
  }
  return out;
}

export function randomToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString("hex");
}

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function hmacSha256(value: string, pepper?: string): string {
  const key = pepper ?? getEnv().HASH_PEPPER;
  return crypto.createHmac("sha256", key).update(value, "utf8").digest("hex");
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return crypto.timingSafeEqual(bufA, bufB);
}

function deriveAesKey(secret?: string): Buffer {
  const raw = secret ?? getEnv().ENCRYPTION_KEY;
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

export function encryptSecret(plaintext: string, secret?: string): string {
  const key = deriveAesKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSecret(payload: string, secret?: string): string {
  const parts = payload.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted secret format");
  }
  const [ivB64, tagB64, dataB64] = parts as [string, string, string];
  const key = deriveAesKey(secret);
  const iv = Buffer.from(ivB64, "base64");
  const authTag = Buffer.from(tagB64, "base64");
  const data = Buffer.from(dataB64, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString("utf8");
}

/**
 * Privacy transforms (Section 8.4)
 */
export function normalizeEmailForHash(email: string): string {
  return email.trim().toLowerCase();
}

export function canonicalizeEmailForAlias(email: string): string {
  const normalized = normalizeEmailForHash(email);
  const atIdx = normalized.lastIndexOf("@");
  if (atIdx <= 0) return normalized;
  let local = normalized.slice(0, atIdx);
  const domain = normalized.slice(atIdx + 1);

  // Remove +tag for all domains; remove dots for gmail/googlemail
  const plusIdx = local.indexOf("+");
  if (plusIdx !== -1) {
    local = local.slice(0, plusIdx);
  }
  if (domain === "gmail.com" || domain === "googlemail.com") {
    local = local.replace(/\./g, "");
  }
  return `${local}@${domain}`;
}

export function maskEmail(email: string): string {
  const normalized = normalizeEmailForHash(email);
  const atIdx = normalized.lastIndexOf("@");
  if (atIdx <= 0) return "***";
  const local = normalized.slice(0, atIdx);
  const domain = normalized.slice(atIdx + 1);
  const firstChar = local[0] ?? "*";
  return `${firstChar}***@${domain}`;
}

export function maskIp(ip: string): string {
  const trimmed = ip.trim();
  // IPv4
  if (trimmed.includes(".") && !trimmed.includes(":")) {
    const parts = trimmed.split(".");
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.0`;
    }
  }
  // IPv6: keep first 48 bits (first 3 hextets), zero last 80 bits
  if (trimmed.includes(":")) {
    const expanded = expandIpv6(trimmed);
    if (expanded) {
      return `${expanded.slice(0, 3).join(":")}::`;
    }
  }
  return "0.0.0.0";
}

function expandIpv6(ip: string): string[] | null {
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const middle = Array.from({ length: missing }, () => "0");
  return [...left, ...middle, ...right].map((h) => h.padStart(1, "0"));
}

export function maskGenericValue(val: string): string {
  const t = val.trim();
  if (t.length <= 4) return "***";
  return `${t.slice(0, 2)}***${t.slice(-2)}`;
}
