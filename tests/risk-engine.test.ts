import { describe, it, expect } from "vitest";
import { evaluateRisk, isRandomLocalPart, shannonEntropy } from "@/lib/risk-engine/engine";
import type { RiskEvaluationInput } from "@/lib/risk-engine/types";

function makeBaseInput(overrides: Partial<RiskEvaluationInput> = {}): RiskEvaluationInput {
  return {
    type: "signup",
    externalUserId: "user_1",
    email: "alice@example.com",
    emailDomain: "example.com",
    deviceHash: "dev_hash_1",
    occurredAt: new Date("2026-11-28T12:00:00Z"),
    denyListMatch: false,
    allowListMatch: false,
    ipIntel: { country: "US", asn: "AS64512", isDatacenter: false, isTor: false },
    emailIntel: { isDisposable: false, hasMx: true },
    aliasReuseDetected: false,
    ipReputation: null,
    velocity: {
      signupsPerIp10m: 1,
      signupsPerDevice60m: 1,
      failedLoginsPerIp10m: 0,
      failedLoginsPerUser10m: 0,
      distinctLoginUsersPerIp10m: 0,
      failedPaymentsPerIpOrDevice10m: 0,
      distinctCardsPerIpOrDevice60m: 0,
      paymentsPerUser10m: 0,
    },
    profile: {
      exists: false,
      knownDeviceHashes: [],
      paymentCount: 0,
      paymentAmountSum: 0,
    },
    orgConfig: {
      reviewThreshold: 50,
      blockThreshold: 80,
      blockedCountries: ["KP"],
      highValueThreshold: 500,
      highValueCurrency: "USD",
      disabledSignals: [],
    },
    customRules: [],
    ...overrides,
  };
}

describe("Risk Engine Unit Tests (FR-RISK-1..5)", () => {
  it("returns deterministic allow for clean signup", () => {
    const res = evaluateRisk(makeBaseInput());
    expect(res.score).toBe(0);
    expect(res.decision).toBe("allow");
    expect(res.reasons).toHaveLength(0);
    expect(res.degraded).toBe(false);
  });

  it("deny list always beats allow list (Section 8.1)", () => {
    const res = evaluateRisk(makeBaseInput({ denyListMatch: true, allowListMatch: true }));
    expect(res.score).toBe(100);
    expect(res.decision).toBe("block");
    expect(res.reasons[0]?.code).toBe("DENYLIST_MATCH");
  });

  it("allow list returns score 0 and allow", () => {
    const res = evaluateRisk(
      makeBaseInput({
        allowListMatch: true,
        emailIntel: { isDisposable: true, hasMx: false },
      }),
    );
    expect(res.score).toBe(0);
    expect(res.decision).toBe("allow");
    expect(res.reasons[0]?.code).toBe("ALLOWLIST_MATCH");
  });

  it("fires identity signals and clamps score to 100", () => {
    const res = evaluateRisk(
      makeBaseInput({
        email: "x9k2m8q1z4w7@tempmail.org",
        emailIntel: { isDisposable: true, hasMx: false },
        aliasReuseDetected: true,
        signals: { passwordCommon: true },
        ipIntel: { country: "KP", asn: "AS1", isDatacenter: true, isTor: true },
      }),
    );
    expect(res.score).toBe(100);
    expect(res.decision).toBe("block");
    const codes = res.reasons.map((r) => r.code);
    expect(codes).toContain("SIG-EMAIL-DISPOSABLE");
    expect(codes).toContain("SIG-EMAIL-NO-MX");
    expect(codes).toContain("SIG-EMAIL-RANDOM");
    expect(codes).toContain("SIG-EMAIL-ALIAS-REUSE");
    expect(codes).toContain("SIG-PW-COMMON");
    expect(codes).toContain("SIG-IP-DATACENTER");
    expect(codes).toContain("SIG-IP-GEO-BLOCKED");
  });

  it("respects disabledSignals", () => {
    const res = evaluateRisk(
      makeBaseInput({
        emailIntel: { isDisposable: true, hasMx: true },
        orgConfig: {
          reviewThreshold: 50,
          blockThreshold: 80,
          blockedCountries: [],
          highValueThreshold: 500,
          highValueCurrency: "USD",
          disabledSignals: ["SIG-EMAIL-DISPOSABLE"],
        },
      }),
    );
    expect(res.score).toBe(0);
    expect(res.decision).toBe("allow");
  });

  it("sets degraded=true when DNS MX or velocity is unavailable", () => {
    const res = evaluateRisk(
      makeBaseInput({
        emailIntel: { isDisposable: false, hasMx: null },
        velocity: {
          signupsPerIp10m: 0,
          signupsPerDevice60m: 0,
          failedLoginsPerIp10m: 0,
          failedLoginsPerUser10m: 0,
          distinctLoginUsersPerIp10m: 0,
          failedPaymentsPerIpOrDevice10m: 0,
          distinctCardsPerIpOrDevice60m: 0,
          paymentsPerUser10m: 0,
          unavailable: true,
        },
      }),
    );
    expect(res.degraded).toBe(true);
    expect(res.reasons.some((r) => r.code === "SIGNAL_UNAVAILABLE")).toBe(true);
  });

  it("evaluates IP abuse reputation (+15 and +30)", () => {
    const low = evaluateRisk(
      makeBaseInput({ ipReputation: { eventCount30d: 5, blockCount30d: 1, confirmedFraud30d: 1 } }),
    );
    expect(low.reasons.find((r) => r.code === "SIG-IP-ABUSE")?.points).toBe(15);

    const high = evaluateRisk(
      makeBaseInput({ ipReputation: { eventCount30d: 10, blockCount30d: 6, confirmedFraud30d: 0 } }),
    );
    expect(high.reasons.find((r) => r.code === "SIG-IP-ABUSE")?.points).toBe(30);
  });

  it("evaluates all velocity thresholds", () => {
    const signupVel = evaluateRisk(
      makeBaseInput({
        type: "signup",
        velocity: {
          signupsPerIp10m: 6,
          signupsPerDevice60m: 4,
          failedLoginsPerIp10m: 0,
          failedLoginsPerUser10m: 0,
          distinctLoginUsersPerIp10m: 0,
          failedPaymentsPerIpOrDevice10m: 0,
          distinctCardsPerIpOrDevice60m: 0,
          paymentsPerUser10m: 0,
        },
      }),
    );
    expect(signupVel.reasons.map((r) => r.code)).toEqual(
      expect.arrayContaining(["SIG-VEL-IP-SIGNUP", "SIG-VEL-DEVICE-SIGNUP"]),
    );

    const loginVel = evaluateRisk(
      makeBaseInput({
        type: "login",
        email: undefined,
        velocity: {
          signupsPerIp10m: 0,
          signupsPerDevice60m: 0,
          failedLoginsPerIp10m: 11,
          failedLoginsPerUser10m: 6,
          distinctLoginUsersPerIp10m: 6,
          failedPaymentsPerIpOrDevice10m: 0,
          distinctCardsPerIpOrDevice60m: 0,
          paymentsPerUser10m: 0,
        },
      }),
    );
    expect(loginVel.reasons.map((r) => r.code)).toEqual(
      expect.arrayContaining([
        "SIG-VEL-LOGIN-FAIL-IP",
        "SIG-VEL-LOGIN-FAIL-USER",
        "SIG-VEL-STUFFING",
      ]),
    );

    const payVel = evaluateRisk(
      makeBaseInput({
        type: "payment",
        email: undefined,
        payment: { amount: 10, currency: "USD", status: "failed" },
        velocity: {
          signupsPerIp10m: 0,
          signupsPerDevice60m: 0,
          failedLoginsPerIp10m: 0,
          failedLoginsPerUser10m: 0,
          distinctLoginUsersPerIp10m: 0,
          failedPaymentsPerIpOrDevice10m: 3,
          distinctCardsPerIpOrDevice60m: 3,
          paymentsPerUser10m: 6,
        },
      }),
    );
    expect(payVel.reasons.map((r) => r.code)).toEqual(
      expect.arrayContaining(["SIG-VEL-PAY-FAIL", "SIG-VEL-PAY-CARDS", "SIG-VEL-PAY-BURST"]),
    );
  });

  it("evaluates behavior signals (new device, impossible travel, geo mismatch, spike, high first)", () => {
    const loginRes = evaluateRisk(
      makeBaseInput({
        type: "login",
        email: undefined,
        deviceHash: "new_dev",
        login: { success: true },
        ipIntel: { country: "NG", asn: "AS1", isDatacenter: false, isTor: false },
        profile: {
          exists: true,
          lastLoginAt: new Date("2026-11-28T11:30:00Z"),
          lastLoginCountry: "US",
          knownDeviceHashes: ["old_dev"],
          paymentCount: 0,
          paymentAmountSum: 0,
        },
      }),
    );
    expect(loginRes.reasons.map((r) => r.code)).toEqual(
      expect.arrayContaining(["SIG-LOGIN-NEW-DEVICE", "SIG-LOGIN-IMPOSSIBLE-TRAVEL"]),
    );

    const payFirst = evaluateRisk(
      makeBaseInput({
        type: "payment",
        email: undefined,
        payment: { amount: 600, currency: "USD", status: "attempted", billingCountry: "GB" },
      }),
    );
    expect(payFirst.reasons.map((r) => r.code)).toEqual(
      expect.arrayContaining(["SIG-PAY-GEO-MISMATCH", "SIG-PAY-HIGH-FIRST"]),
    );

    const paySpike = evaluateRisk(
      makeBaseInput({
        type: "payment",
        email: undefined,
        payment: { amount: 600, currency: "USD", status: "attempted" },
        profile: {
          exists: true,
          knownDeviceHashes: [],
          paymentCount: 3,
          paymentAmountSum: 150, // avg 50 -> 5x = 250
        },
      }),
    );
    expect(paySpike.reasons.map((r) => r.code)).toContain("SIG-PAY-AMOUNT-SPIKE");
  });

  it("applies custom rules and override precedence (force_block > force_review > force_allow)", () => {
    const res = evaluateRisk(
      makeBaseInput({
        type: "payment",
        email: undefined,
        payment: { amount: 1000, currency: "USD", status: "attempted" },
        customRules: [
          {
            id: "r1",
            name: "Allow high",
            enabled: true,
            logic: "all",
            conditions: [{ field: "payment.amount", operator: "gte", value: 1000 }],
            action: "force_allow",
            points: 0,
          },
          {
            id: "r2",
            name: "Review USD",
            enabled: true,
            logic: "any",
            conditions: [{ field: "payment.currency", operator: "in", value: ["USD", "EUR"] }],
            action: "force_review",
            points: 0,
          },
          {
            id: "r3",
            name: "Add 30",
            enabled: true,
            logic: "all",
            conditions: [{ field: "type", operator: "equals", value: "payment" }],
            action: "add_points",
            points: 30,
          },
        ],
      }),
    );
    expect(res.decision).toBe("review");
    expect(res.score).toBe(40); // +10 high first +30 rule
  });

  it("computes Shannon entropy and random local part", () => {
    expect(shannonEntropy("aaaa")).toBe(0);
    expect(isRandomLocalPart("x9k2m8q1z4w7@example.com")).toBe(true);
    expect(isRandomLocalPart("john123456@example.com")).toBe(true);
    expect(isRandomLocalPart("alice@example.com")).toBe(false);
  });
});
