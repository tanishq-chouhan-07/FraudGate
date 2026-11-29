import { describe, it, expect, beforeEach } from "vitest";
import {
  hmacSha256,
  sha256,
  encryptSecret,
  decryptSecret,
  maskEmail,
  maskIp,
  canonicalizeEmailForAlias,
  randomBase62,
} from "@/lib/crypto";
import { getEnv, resetEnvCache } from "@/lib/env";

describe("Phase 0: Crypto, Masking & Env Validation", () => {
  beforeEach(() => {
    resetEnvCache();
    process.env.MONGODB_URI = "mongodb://localhost:27017/fraudgate_test";
    process.env.AUTH_SECRET = "test-auth-secret-32-chars-minimum";
    process.env.HASH_PEPPER = "test-hash-pepper-32-chars-minimum";
    process.env.ENCRYPTION_KEY = "test-encryption-key-32-chars-min";
    process.env.INTERNAL_JOB_SECRET = "test-job-secret-32-chars-minimum";
  });

  it("validates environment variables with Zod", () => {
    const env = getEnv();
    expect(env.MONGODB_URI).toBe("mongodb://localhost:27017/fraudgate_test");
    expect(env.DATA_DIR).toBe("./data");
  });

  it("throws when required env var is missing", () => {
    delete process.env.AUTH_SECRET;
    expect(() => getEnv()).toThrow(/Invalid environment configuration/);
  });

  it("encrypts and decrypts secrets with AES-256-GCM", () => {
    const cipher = encryptSecret("whsec_super_secret_123");
    expect(cipher).not.toContain("whsec_super_secret_123");
    expect(decryptSecret(cipher)).toBe("whsec_super_secret_123");
  });

  it("masks emails and IPs per Section 8.4", () => {
    expect(maskEmail("John.Doe@Example.com")).toBe("j***@example.com");
    expect(maskIp("203.0.113.42")).toBe("203.0.113.0");
    expect(maskIp("2001:0db8:85a3:0000:0000:8a2e:0370:7334")).toBe("2001:0db8:85a3::");
  });

  it("canonicalizes Gmail aliases properly", () => {
    expect(canonicalizeEmailForAlias("J.Doe+promo@gmail.com")).toBe("jdoe@gmail.com");
    expect(canonicalizeEmailForAlias("user+tag@company.com")).toBe("user@company.com");
  });

  it("generates deterministic HMAC and SHA-256 hashes and base62 keys", () => {
    expect(hmacSha256("test@example.com")).toHaveLength(64);
    expect(sha256("fg_test_123")).toHaveLength(64);
    expect(randomBase62(32)).toMatch(/^[0-9A-Za-z]{32}$/);
  });
});
