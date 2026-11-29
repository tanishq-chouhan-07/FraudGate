import crypto from "node:crypto";

export interface FraudGateOptions {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  failOpen?: boolean;
}

export interface ScoreEventRequest {
  type: "signup" | "login" | "payment";
  externalUserId: string;
  ip: string;
  email?: string;
  deviceId?: string;
  userAgent?: string;
  occurredAt?: string;
  login?: { success: boolean };
  payment?: {
    amount: number;
    currency: string;
    status: "attempted" | "succeeded" | "failed";
    cardFingerprint?: string;
    billingCountry?: string;
  };
  signals?: { passwordCommon?: boolean };
  metadata?: Record<string, string | number | boolean>;
}

export interface ScoreReason {
  code: string;
  message: string;
  points: number;
}

export interface ScoreEventResponse {
  id: string;
  environment: "test" | "live";
  score: number;
  decision: "allow" | "review" | "block";
  reasons: ScoreReason[];
  degraded: boolean;
  createdAt: string;
}

const COMMON_PASSWORDS = new Set([
  "123456",
  "123456789",
  "12345678",
  "1234567890",
  "password",
  "password123",
  "password1234",
  "qwerty1234",
  "admin12345",
  "letmein123",
  "welcome123",
  "iloveyou12",
  "monkey1234",
  "dragon1234",
  "football12",
  "baseball12",
  "superman12",
  "trustno123",
  "sunshine12",
  "princess12",
  "starwars12",
  "passw0rd12",
  "abc1234567",
  "0000000000",
  "1111111111",
  "qwertyuiop",
  "asdfghjkl1",
  "zxcvbnm123",
  "changeme12",
]);

/**
 * Checks whether a password appears in the bundled common-password list locally.
 * Makes zero network calls and never transmits password material.
 */
export function checkPasswordCommon(password: string): boolean {
  return COMMON_PASSWORDS.has(password.trim().toLowerCase());
}

/**
 * Verifies a FraudGate webhook signature (`FraudGate-Signature: t=...,v1=...`).
 */
export function verifyWebhook(
  payload: string | Buffer,
  signatureHeader: string,
  secret: string,
  toleranceSeconds = 300,
): boolean {
  if (!signatureHeader || !secret) return false;
  const parts = Object.fromEntries(
    signatureHeader.split(",").map((kv) => {
      const idx = kv.indexOf("=");
      return idx === -1 ? [kv.trim(), ""] : [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()];
    }),
  );

  const ts = Number(parts.t);
  const v1 = parts.v1;
  if (!Number.isFinite(ts) || !v1) return false;

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > toleranceSeconds) return false;

  const bodyStr = typeof payload === "string" ? payload : payload.toString("utf8");
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${ts}.${bodyStr}`, "utf8")
    .digest("hex");

  const a = Buffer.from(v1, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export class FraudGate {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly failOpen: boolean;

  constructor(options: FraudGateOptions) {
    if (!options.apiKey) throw new Error("FraudGate apiKey is required");
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? "http://localhost:3000").replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? 2000;
    this.failOpen = options.failOpen ?? true;
  }

  async score(
    event: ScoreEventRequest,
    idempotencyKey?: string,
  ): Promise<ScoreEventResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      };
      if (idempotencyKey) {
        headers["Idempotency-Key"] = idempotencyKey;
      }

      const res = await fetch(`${this.baseUrl}/api/v1/events`, {
        method: "POST",
        headers,
        body: JSON.stringify(event),
        signal: controller.signal,
      });

      if (res.status === 429 && this.failOpen) {
        return this.failOpenResponse("RATE_OR_QUOTA_LIMITED");
      }
      if (!res.ok) {
        if (this.failOpen && res.status >= 500) {
          return this.failOpenResponse("UPSTREAM_ERROR");
        }
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error?.message || `FraudGate HTTP ${res.status}`);
      }

      return (await res.json()) as ScoreEventResponse;
    } catch (err) {
      if (this.failOpen) {
        return this.failOpenResponse("NETWORK_OR_TIMEOUT");
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private failOpenResponse(code: string): ScoreEventResponse {
    return {
      id: "fail_open",
      environment: this.apiKey.startsWith("fg_live_") ? "live" : "test",
      score: 0,
      decision: "allow",
      reasons: [{ code, message: "Fail-open fallback applied", points: 0 }],
      degraded: true,
      createdAt: new Date().toISOString(),
    };
  }
}
