import { describe, it, expect } from "vitest";
import { FraudGate, checkPasswordCommon, verifyWebhook } from "../sdk/src/index";
import { signWebhookPayload, isPrivateOrReservedIp } from "@/lib/webhooks/dispatcher";

describe("SDK & Webhook Security", () => {
  it("detects common passwords locally without network calls", () => {
    expect(checkPasswordCommon("password123")).toBe(true);
    expect(checkPasswordCommon("correct-horse-99-unique-!@#")).toBe(false);
  });

  it("verifies signed webhook payloads and rejects tampered or expired ones", () => {
    const secret = "whsec_test_secret_123";
    const payload = JSON.stringify({ event: "risk.evaluated", score: 85 });
    const nowSec = Math.floor(Date.now() / 1000);
    const sig = signWebhookPayload(payload, secret, nowSec);

    expect(verifyWebhook(payload, sig, secret)).toBe(true);
    expect(verifyWebhook(payload + " ", sig, secret)).toBe(false);
    expect(verifyWebhook(payload, sig, "wrong_secret")).toBe(false);

    const oldSig = signWebhookPayload(payload, secret, nowSec - 600);
    expect(verifyWebhook(payload, oldSig, secret, 300)).toBe(false);
  });

  it("fails open when FraudGate API is unreachable", async () => {
    const fg = new FraudGate({
      apiKey: "fg_test_01234567890123456789012345678901",
      baseUrl: "http://127.0.0.1:59999",
      timeoutMs: 200,
      failOpen: true,
    });
    const res = await fg.score({
      type: "login",
      externalUserId: "u1",
      ip: "192.0.2.1",
      login: { success: true },
    });
    expect(res.decision).toBe("allow");
    expect(res.degraded).toBe(true);
  });

  it("blocks private/loopback/link-local IPs for SSRF protection", () => {
    expect(isPrivateOrReservedIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("10.0.0.5")).toBe(true);
    expect(isPrivateOrReservedIp("192.168.1.1")).toBe(true);
    expect(isPrivateOrReservedIp("169.254.169.254")).toBe(true);
    expect(isPrivateOrReservedIp("::1")).toBe(true);
    expect(isPrivateOrReservedIp("8.8.8.8")).toBe(false);
  });
});
