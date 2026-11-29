import type { DecisionType, IReason } from "@/lib/db/models";
import type { IRuleCondition } from "@/lib/db/models/rules-lists";
import type {
  CustomRuleInput,
  RiskEvaluationInput,
  RiskEvaluationResult,
} from "./types";

export function shannonEntropy(str: string): number {
  if (str.length === 0) return 0;
  const freq = new Map<string, number>();
  for (const ch of str) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / str.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

export function isRandomLocalPart(email: string): boolean {
  const atIdx = email.lastIndexOf("@");
  if (atIdx <= 0) return false;
  const local = email.slice(0, atIdx);
  if (local.length >= 10 && shannonEntropy(local) > 3.5) {
    return true;
  }
  if (/\d{6,}/.test(local)) {
    return true;
  }
  return false;
}

function resolveRuleFieldValue(
  field: string,
  input: RiskEvaluationInput,
): string | number | undefined {
  switch (field) {
    case "type":
      return input.type;
    case "payment.amount":
      return input.payment?.amount;
    case "payment.currency":
      return input.payment?.currency;
    case "ipCountry":
      return input.ipIntel.country;
    case "billingCountry":
      return input.payment?.billingCountry;
    case "emailDomain":
      return input.emailDomain;
    case "daysSinceFirstSeen": {
      if (!input.profile.exists || !input.profile.firstSeenAt) return 0;
      const diffMs = input.occurredAt.getTime() - input.profile.firstSeenAt.getTime();
      return Math.max(0, Math.floor(diffMs / (24 * 60 * 60 * 1000)));
    }
    case "velocity.signupsPerIp10m":
      return input.velocity.signupsPerIp10m;
    case "velocity.signupsPerDevice60m":
      return input.velocity.signupsPerDevice60m;
    case "velocity.failedLoginsPerIp10m":
      return input.velocity.failedLoginsPerIp10m;
    case "velocity.failedLoginsPerUser10m":
      return input.velocity.failedLoginsPerUser10m;
    case "velocity.distinctLoginUsersPerIp10m":
      return input.velocity.distinctLoginUsersPerIp10m;
    case "velocity.failedPaymentsPerIpOrDevice10m":
      return input.velocity.failedPaymentsPerIpOrDevice10m;
    case "velocity.distinctCardsPerIpOrDevice60m":
      return input.velocity.distinctCardsPerIpOrDevice60m;
    case "velocity.paymentsPerUser10m":
      return input.velocity.paymentsPerUser10m;
    default:
      return undefined;
  }
}

function evaluateCondition(cond: IRuleCondition, input: RiskEvaluationInput): boolean {
  const actual = resolveRuleFieldValue(cond.field, input);
  if (actual === undefined) return false;

  const target = cond.value;
  switch (cond.operator) {
    case "equals":
      return String(actual).toLowerCase() === String(target).toLowerCase();
    case "not_equals":
      return String(actual).toLowerCase() !== String(target).toLowerCase();
    case "gt":
      return typeof actual === "number" && typeof target === "number" && actual > target;
    case "gte":
      return typeof actual === "number" && typeof target === "number" && actual >= target;
    case "lt":
      return typeof actual === "number" && typeof target === "number" && actual < target;
    case "lte":
      return typeof actual === "number" && typeof target === "number" && actual <= target;
    case "in": {
      const list = Array.isArray(target)
        ? target.map((v) => String(v).toLowerCase())
        : String(target)
            .split(",")
            .map((v) => v.trim().toLowerCase());
      return list.includes(String(actual).toLowerCase());
    }
    case "not_in": {
      const list = Array.isArray(target)
        ? target.map((v) => String(v).toLowerCase())
        : String(target)
            .split(",")
            .map((v) => v.trim().toLowerCase());
      return !list.includes(String(actual).toLowerCase());
    }
    default:
      return false;
  }
}

export function matchesCustomRule(rule: CustomRuleInput, input: RiskEvaluationInput): boolean {
  if (!rule.enabled || rule.conditions.length === 0) return false;
  if (rule.logic === "all") {
    return rule.conditions.every((c) => evaluateCondition(c, input));
  }
  return rule.conditions.some((c) => evaluateCondition(c, input));
}

export function evaluateRisk(input: RiskEvaluationInput): RiskEvaluationResult {
  // 1. Deny list always wins
  if (input.denyListMatch) {
    return {
      score: 100,
      decision: "block",
      reasons: [{ code: "DENYLIST_MATCH", message: "Matched organization deny list", points: 100 }],
      degraded: Boolean(input.velocity.unavailable),
    };
  }

  // 2. Allow list
  if (input.allowListMatch) {
    return {
      score: 0,
      decision: "allow",
      reasons: [{ code: "ALLOWLIST_MATCH", message: "Matched organization allow list", points: 0 }],
      degraded: Boolean(input.velocity.unavailable),
    };
  }

  const disabled = new Set(input.orgConfig.disabledSignals);
  const reasons: IReason[] = [];
  let degraded = Boolean(input.velocity.unavailable);

  const addSignal = (code: string, message: string, points: number) => {
    if (disabled.has(code)) return;
    reasons.push({ code, message, points });
  };

  if (degraded) {
    reasons.push({
      code: "SIGNAL_UNAVAILABLE",
      message: "Velocity counter store unavailable; velocity signals skipped",
      points: 0,
    });
  }

  // 3. Identity signals
  if (input.email) {
    if (input.emailIntel.isDisposable) {
      addSignal("SIG-EMAIL-DISPOSABLE", "Disposable email domain detected", 40);
    }
    if (input.emailIntel.hasMx === null) {
      degraded = true;
      reasons.push({
        code: "SIGNAL_UNAVAILABLE",
        message: "Email DNS MX lookup timed out or failed",
        points: 0,
      });
    } else if (input.emailIntel.hasMx === false) {
      addSignal("SIG-EMAIL-NO-MX", "Email domain has no MX or A records", 25);
    }
    if (isRandomLocalPart(input.email)) {
      addSignal("SIG-EMAIL-RANDOM", "Email local part appears randomly generated", 10);
    }
    if (input.aliasReuseDetected) {
      addSignal(
        "SIG-EMAIL-ALIAS-REUSE",
        "Normalized email alias is already linked to another user",
        25,
      );
    }
  }

  if (input.signals?.passwordCommon) {
    addSignal("SIG-PW-COMMON", "Password matches a known common password", 15);
  }

  // IP signals
  if (input.ipReputation) {
    const { eventCount30d, blockCount30d, confirmedFraud30d } = input.ipReputation;
    const blockRate = eventCount30d >= 10 ? blockCount30d / eventCount30d : 0;
    if (confirmedFraud30d >= 3 || blockRate > 0.5) {
      addSignal("SIG-IP-ABUSE", "IP has high historical abuse rate in this organization", 30);
    } else if (confirmedFraud30d >= 1) {
      addSignal("SIG-IP-ABUSE", "IP has prior confirmed fraud in this organization", 15);
    }
  }

  if (input.ipIntel.isDatacenter || input.ipIntel.isTor) {
    addSignal(
      "SIG-IP-DATACENTER",
      input.ipIntel.isTor
        ? "IP is a known Tor exit node"
        : "IP belongs to a public cloud or hosting provider",
      20,
    );
  }

  if (
    input.ipIntel.country !== "XX" &&
    input.orgConfig.blockedCountries.includes(input.ipIntel.country.toUpperCase())
  ) {
    addSignal(
      "SIG-IP-GEO-BLOCKED",
      `IP country (${input.ipIntel.country}) is in organization blocked list`,
      40,
    );
  }

  // Velocity signals (skipped if velocity store was unavailable)
  if (!input.velocity.unavailable) {
    if (input.type === "signup" && input.velocity.signupsPerIp10m > 5) {
      addSignal("SIG-VEL-IP-SIGNUP", "More than 5 signups from this IP in 10 minutes", 35);
    }
    if (input.type === "signup" && input.velocity.signupsPerDevice60m > 3) {
      addSignal("SIG-VEL-DEVICE-SIGNUP", "More than 3 signups from this device in 60 minutes", 35);
    }
    if (input.type === "login" && input.velocity.failedLoginsPerIp10m > 10) {
      addSignal("SIG-VEL-LOGIN-FAIL-IP", "More than 10 failed logins from this IP in 10 minutes", 40);
    }
    if (input.type === "login" && input.velocity.failedLoginsPerUser10m > 5) {
      addSignal(
        "SIG-VEL-LOGIN-FAIL-USER",
        "More than 5 failed logins for this user in 10 minutes",
        30,
      );
    }
    if (input.type === "login" && input.velocity.distinctLoginUsersPerIp10m > 5) {
      addSignal(
        "SIG-VEL-STUFFING",
        "Login attempts for more than 5 distinct users from this IP in 10 minutes",
        45,
      );
    }
    if (input.type === "payment" && input.velocity.failedPaymentsPerIpOrDevice10m >= 3) {
      addSignal(
        "SIG-VEL-PAY-FAIL",
        "3 or more failed payments from this IP or device in 10 minutes",
        40,
      );
    }
    if (input.type === "payment" && input.velocity.distinctCardsPerIpOrDevice60m >= 3) {
      addSignal(
        "SIG-VEL-PAY-CARDS",
        "3 or more distinct card fingerprints from this IP or device in 60 minutes",
        40,
      );
    }
    if (input.type === "payment" && input.velocity.paymentsPerUser10m > 5) {
      addSignal("SIG-VEL-PAY-BURST", "More than 5 payment attempts by this user in 10 minutes", 20);
    }
  }

  // Behavior signals
  if (input.type === "login") {
    if (
      input.profile.exists &&
      input.deviceHash &&
      !input.profile.knownDeviceHashes.includes(input.deviceHash)
    ) {
      addSignal("SIG-LOGIN-NEW-DEVICE", "Login from a previously unseen device", 10);
    }
    if (
      input.login?.success &&
      input.profile.exists &&
      input.profile.lastLoginAt &&
      input.profile.lastLoginCountry &&
      input.profile.lastLoginCountry !== "XX" &&
      input.ipIntel.country !== "XX" &&
      input.profile.lastLoginCountry !== input.ipIntel.country
    ) {
      const diffMs = input.occurredAt.getTime() - input.profile.lastLoginAt.getTime();
      if (diffMs >= 0 && diffMs <= 60 * 60 * 1000) {
        addSignal(
          "SIG-LOGIN-IMPOSSIBLE-TRAVEL",
          `Successful login from ${input.ipIntel.country} within 60 minutes of login from ${input.profile.lastLoginCountry}`,
          35,
        );
      }
    }
  }

  if (input.type === "payment" && input.payment) {
    if (
      input.payment.billingCountry &&
      input.ipIntel.country !== "XX" &&
      input.payment.billingCountry.toUpperCase() !== input.ipIntel.country.toUpperCase()
    ) {
      addSignal(
        "SIG-PAY-GEO-MISMATCH",
        `Billing country (${input.payment.billingCountry}) differs from IP country (${input.ipIntel.country})`,
        15,
      );
    }

    if (input.profile.paymentCount >= 3 && input.profile.paymentAmountSum > 0) {
      const avg = input.profile.paymentAmountSum / input.profile.paymentCount;
      if (input.payment.amount > 5 * avg) {
        addSignal("SIG-PAY-AMOUNT-SPIKE", "Payment amount exceeds 5x user's historical average", 20);
      }
    } else if (
      input.profile.paymentCount === 0 &&
      input.payment.currency.toUpperCase() === input.orgConfig.highValueCurrency.toUpperCase() &&
      input.payment.amount > input.orgConfig.highValueThreshold
    ) {
      addSignal(
        "SIG-PAY-HIGH-FIRST",
        "First payment exceeds organization high-value threshold",
        10,
      );
    }
  }

  // 4. Custom rules
  let forceBlock = false;
  let forceReview = false;
  let forceAllow = false;

  for (const rule of input.customRules) {
    if (!matchesCustomRule(rule, input)) continue;
    const ruleCode = `RULE_${rule.name.toUpperCase().replace(/[^A-Z0-9]+/g, "_").slice(0, 32)}`;
    if (rule.action === "add_points") {
      reasons.push({
        code: ruleCode,
        message: `Custom rule "${rule.name}" matched`,
        points: rule.points,
      });
    } else if (rule.action === "force_block") {
      forceBlock = true;
      reasons.push({
        code: ruleCode,
        message: `Custom rule "${rule.name}" forced block`,
        points: 0,
      });
    } else if (rule.action === "force_review") {
      forceReview = true;
      reasons.push({
        code: ruleCode,
        message: `Custom rule "${rule.name}" forced review`,
        points: 0,
      });
    } else if (rule.action === "force_allow") {
      forceAllow = true;
      reasons.push({
        code: ruleCode,
        message: `Custom rule "${rule.name}" forced allow`,
        points: 0,
      });
    }
  }

  // 5. Sum and clamp score
  const rawScore = reasons.reduce((acc, r) => acc + r.points, 0);
  const score = Math.max(0, Math.min(100, rawScore));

  // 6. Threshold decision
  let decision: DecisionType = "allow";
  if (score >= input.orgConfig.blockThreshold) {
    decision = "block";
  } else if (score >= input.orgConfig.reviewThreshold) {
    decision = "review";
  }

  // 7. Rule overrides: force_block > force_review > threshold; force_allow if no force_block
  if (forceBlock) {
    decision = "block";
  } else if (forceReview) {
    decision = "review";
  } else if (forceAllow) {
    decision = "allow";
  }

  reasons.sort((a, b) => b.points - a.points);

  return { score, decision, reasons, degraded };
}
