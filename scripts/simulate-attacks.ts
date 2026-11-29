/**
 * FraudGate Attack Simulator & Regression Benchmark (FR-DEMO-2 / FR-DEMO-3)
 * Note: All results produced by this script use SYNTHETIC TRAFFIC only.
 */
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { Organization } from "../src/lib/db/models";
import { scoreAndPersistEvent } from "../src/lib/events/service";
import { resetEnvCache } from "../src/lib/env";

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx]!;
}

async function runSimulation() {
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "sim-auth-secret-32-chars-minimum";
  process.env.HASH_PEPPER = process.env.HASH_PEPPER || "sim-hash-pepper-32-chars-minimum";
  process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || "sim-encryption-key-32-chars-min";
  process.env.INTERNAL_JOB_SECRET = process.env.INTERNAL_JOB_SECRET || "sim-job-secret-32-chars-min";
  process.env.DATA_DIR = process.env.DATA_DIR || "./data";
  resetEnvCache();

  let memServer: MongoMemoryServer | null = null;
  if (!process.env.MONGODB_URI) {
    memServer = await MongoMemoryServer.create();
    process.env.MONGODB_URI = memServer.getUri();
  }

  await mongoose.connect(process.env.MONGODB_URI);

  const org = await Organization.create({
    name: "Simulator Synthetic Org",
    slug: `sim-${Date.now()}`,
    plan: "pro",
  });

  const latencies: number[] = [];
  const timedScore = async (input: Parameters<typeof scoreAndPersistEvent>[0]["input"]) => {
    const start = performance.now();
    const res = await scoreAndPersistEvent({ org, environment: "test", input });
    latencies.push(performance.now() - start);
    return res;
  };

  // 1. Legitimate baseline (200 mixed events)
  let baselineFlagged = 0;
  for (let i = 0; i < 200; i++) {
    const ip = `192.0.2.${(i % 200) + 1}`;
    const type = i % 3 === 0 ? "signup" : i % 3 === 1 ? "login" : "payment";
    const ev = await timedScore({
      type,
      externalUserId: `legit_user_${i}`,
      ip,
      deviceId: `legit_dev_${i}`,
      ...(type === "signup" ? { email: `legit.user.${i}@gmail.com` } : {}),
      ...(type === "login" ? { login: { success: true } } : {}),
      ...(type === "payment"
        ? {
            payment: {
              amount: 25 + (i % 50),
              currency: "USD",
              status: "succeeded",
              billingCountry: "US",
              cardFingerprint: `legit_card_${i}`,
            },
          }
        : {}),
    });
    if (ev.decision !== "allow") baselineFlagged += 1;
  }

  // 2. Bot signup burst with disposable emails (10 events from same IP)
  let botDetected = 0;
  for (let i = 0; i < 10; i++) {
    const ev = await timedScore({
      type: "signup",
      externalUserId: `bot_signup_${i}`,
      email: `bot99${i}xyzabc@tempmail.org`,
      ip: "198.51.100.130",
      deviceId: "bot_dev_burst",
      signals: { passwordCommon: true },
    });
    if (ev.decision !== "allow") botDetected += 1;
  }

  // 3. Credential stuffing (10 distinct users from same IP)
  let stuffingDetected = 0;
  for (let i = 0; i < 10; i++) {
    const ev = await timedScore({
      type: "login",
      externalUserId: `victim_${i}`,
      ip: "185.220.100.240",
      deviceId: "stuff_dev_1",
      login: { success: false },
    });
    if (ev.decision !== "allow") stuffingDetected += 1;
  }

  // 4. Brute force on one account (12 failed logins)
  let bruteDetected = 0;
  for (let i = 0; i < 12; i++) {
    const ev = await timedScore({
      type: "login",
      externalUserId: "target_brute_user",
      ip: "138.68.10.20",
      deviceId: "brute_dev_1",
      login: { success: false },
    });
    if (i >= 5 && ev.decision !== "allow") bruteDetected += 1;
  }

  // 5. Card testing (6 failed payments with distinct cards)
  let cardTestDetected = 0;
  for (let i = 0; i < 6; i++) {
    const ev = await timedScore({
      type: "payment",
      externalUserId: "card_tester_99",
      ip: "138.68.10.25",
      deviceId: "card_test_dev",
      payment: {
        amount: 1,
        currency: "USD",
        status: "failed",
        cardFingerprint: `stolen_card_${i}`,
        billingCountry: "US",
      },
    });
    if (i >= 2 && ev.decision !== "allow") cardTestDetected += 1;
  }

  // 6. Impossible travel (US login then NG login within 5 minutes)
  await timedScore({
    type: "login",
    externalUserId: "travel_victim_1",
    ip: "192.0.2.50",
    deviceId: "travel_dev_home",
    login: { success: true },
  });
  const travelEv = await timedScore({
    type: "login",
    externalUserId: "travel_victim_1",
    ip: "197.210.10.50", // NG
    deviceId: "travel_dev_attacker",
    login: { success: true },
  });
  const travelDetected = travelEv.decision !== "allow" || travelEv.score >= 45 ? 1 : 0;

  // 7. Free-trial abuse (6 accounts from one device)
  let trialAbuseDetected = 0;
  for (let i = 0; i < 6; i++) {
    const ev = await timedScore({
      type: "signup",
      externalUserId: `trial_abuser_${i}`,
      email: `trial${i}999999@yopmail.com`,
      ip: `203.0.113.${10 + i}`,
      deviceId: "shared_trial_device",
    });
    if (ev.decision !== "allow") trialAbuseDetected += 1;
  }

  latencies.sort((a, b) => a - b);
  const fpRate = (baselineFlagged / 200) * 100;
  const totalAttackChecks = 10 + 10 + 7 + 4 + 1 + 6;
  const totalAttackDetected =
    botDetected + stuffingDetected + bruteDetected + cardTestDetected + travelDetected + trialAbuseDetected;
  const overallDetectionRate = (totalAttackDetected / totalAttackChecks) * 100;

  console.log("\n=== FraudGate Synthetic Traffic Simulation Report ===");
  console.log("(All metrics below are from SYNTHETIC TRAFFIC only)");
  console.log(`Baseline False Positive Rate: ${fpRate.toFixed(1)}% (${baselineFlagged}/200 flagged)`);
  console.log(`Bot Signup Burst Detection:   ${botDetected}/10`);
  console.log(`Credential Stuffing Detection:${stuffingDetected}/10`);
  console.log(`Brute Force (post-threshold): ${bruteDetected}/7`);
  console.log(`Card Testing (post-threshold):${cardTestDetected}/4`);
  console.log(`Impossible Travel Detection:  ${travelDetected}/1`);
  console.log(`Free-Trial Abuse Detection:   ${trialAbuseDetected}/6`);
  console.log(`Overall Attack Detection:     ${overallDetectionRate.toFixed(1)}%`);
  console.log(`Latency p50: ${percentile(latencies, 50).toFixed(1)} ms`);
  console.log(`Latency p95: ${percentile(latencies, 95).toFixed(1)} ms`);

  await mongoose.disconnect();
  if (memServer) await memServer.stop();
}

runSimulation().catch((err) => {
  console.error(err);
  process.exit(1);
});
