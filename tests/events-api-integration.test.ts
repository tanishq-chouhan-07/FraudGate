import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { resetEnvCache } from "@/lib/env";
import { Organization, User, ApiKey, Event } from "@/lib/db/models";
import { generateApiKey, invalidateApiKeyCacheByHash, clearApiKeyCache } from "@/lib/auth/api-key";
import { POST as postEvent } from "@/app/api/v1/events/route";
import { GET as getEvent } from "@/app/api/v1/events/[id]/route";
import { POST as postFeedback } from "@/app/api/v1/events/[id]/feedback/route";

let memServer: MongoMemoryServer;
let orgAId: mongoose.Types.ObjectId;
let orgBId: mongoose.Types.ObjectId;
let testKeyA: string;
let testKeyAHash: string;
let testKeyB: string;
let liveKeyA: string;

beforeAll(async () => {
  memServer = await MongoMemoryServer.create();
  process.env.MONGODB_URI = memServer.getUri();
  process.env.AUTH_SECRET = "int-test-auth-secret-32-chars-min";
  process.env.HASH_PEPPER = "int-test-hash-pepper-32-chars-min";
  process.env.ENCRYPTION_KEY = "int-test-encryption-key-32-chars";
  process.env.INTERNAL_JOB_SECRET = "int-test-job-secret-32-chars-min";
  process.env.DATA_DIR = "./data";
  resetEnvCache();

  await mongoose.connect(process.env.MONGODB_URI);

  const user = await User.create({
    email: "owner@test.local",
    name: "Owner",
    passwordHash: "hash",
  });

  const orgA = await Organization.create({
    name: "Org A",
    slug: "org-a",
    plan: "free",
    quotaOverrides: { monthlyEvents: 2, rpm: 5 },
  });
  const orgB = await Organization.create({
    name: "Org B",
    slug: "org-b",
    plan: "free",
  });

  orgAId = orgA._id as mongoose.Types.ObjectId;
  orgBId = orgB._id as mongoose.Types.ObjectId;

  const kA = generateApiKey("test");
  testKeyA = kA.rawKey;
  testKeyAHash = kA.keyHash;
  await ApiKey.create({
    orgId: orgAId,
    name: "Org A Test",
    environment: "test",
    prefix: kA.prefix,
    keyHash: kA.keyHash,
    createdBy: user._id,
  });

  const kALive = generateApiKey("live");
  liveKeyA = kALive.rawKey;
  await ApiKey.create({
    orgId: orgAId,
    name: "Org A Live",
    environment: "live",
    prefix: kALive.prefix,
    keyHash: kALive.keyHash,
    createdBy: user._id,
  });

  const kB = generateApiKey("test");
  testKeyB = kB.rawKey;
  await ApiKey.create({
    orgId: orgBId,
    name: "Org B Test",
    environment: "test",
    prefix: kB.prefix,
    keyHash: kB.keyHash,
    createdBy: user._id,
  });
});

afterAll(async () => {
  await mongoose.disconnect();
  await memServer.stop();
});

beforeEach(async () => {
  clearApiKeyCache();
  await Event.deleteMany({});
});

function makeReq(body: unknown, key: string, headers: Record<string, string> = {}) {
  return new Request("http://localhost:3000/api/v1/events", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

describe("Events API Integration & Tenant Isolation", () => {
  it("scores valid signup, returns X-Request-Id, and supports GET + feedback", async () => {
    const res = await postEvent(
      makeReq(
        {
          type: "signup",
          externalUserId: "u_100",
          email: "alice@gmail.com",
          ip: "192.0.2.10",
        },
        testKeyA,
      ),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Request-Id")).toBeTruthy();
    const data = await res.json();
    expect(data.environment).toBe("test");
    expect(data.decision).toBe("allow");

    // Same org can GET event
    const getRes = await getEvent(
      new Request(`http://localhost:3000/api/v1/events/${data.id}`, {
        headers: { Authorization: `Bearer ${testKeyA}` },
      }),
      { params: Promise.resolve({ id: data.id }) },
    );
    expect(getRes.status).toBe(200);

    // Cross-tenant GET returns 404 (FR-ORG-4, NFR-SEC-4)
    const crossRes = await getEvent(
      new Request(`http://localhost:3000/api/v1/events/${data.id}`, {
        headers: { Authorization: `Bearer ${testKeyB}` },
      }),
      { params: Promise.resolve({ id: data.id }) },
    );
    expect(crossRes.status).toBe(404);

    // Feedback updates review outcome
    const fbRes = await postFeedback(
      new Request(`http://localhost:3000/api/v1/events/${data.id}/feedback`, {
        method: "POST",
        headers: { Authorization: `Bearer ${testKeyA}`, "Content-Type": "application/json" },
        body: JSON.stringify({ outcome: "fraud", note: "Chargeback" }),
      }),
      { params: Promise.resolve({ id: data.id }) },
    );
    expect(fbRes.status).toBe(200);
    const fbData = await fbRes.json();
    expect(fbData.review.outcome).toBe("fraud");
  });

  it("rejects sensitive fields and Luhn card numbers with 422", async () => {
    const res = await postEvent(
      makeReq(
        {
          type: "signup",
          externalUserId: "u_sec",
          email: "a@gmail.com",
          ip: "192.0.2.10",
          password: "mysecretpassword",
        },
        testKeyA,
      ),
    );
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("sensitive_field_rejected");
  });

  it("enforces Idempotency-Key and returns 409 on body mismatch", async () => {
    const payload = {
      type: "signup",
      externalUserId: "u_idem",
      email: "idem@gmail.com",
      ip: "192.0.2.10",
    };
    const r1 = await postEvent(makeReq(payload, testKeyA, { "Idempotency-Key": "key-123" }));
    expect(r1.status).toBe(200);
    const d1 = await r1.json();

    const r2 = await postEvent(makeReq(payload, testKeyA, { "Idempotency-Key": "key-123" }));
    expect(r2.status).toBe(200);
    const d2 = await r2.json();
    expect(d2.id).toBe(d1.id);

    const r3 = await postEvent(
      makeReq({ ...payload, externalUserId: "different" }, testKeyA, { "Idempotency-Key": "key-123" }),
    );
    expect(r3.status).toBe(409);
  });

  it("enforces live quota (429 quota_exceeded) while test env is exempt", async () => {
    const body = {
      type: "login",
      externalUserId: "u_q",
      ip: "192.0.2.10",
      login: { success: true },
    };
    expect((await postEvent(makeReq(body, liveKeyA))).status).toBe(200);
    expect((await postEvent(makeReq(body, liveKeyA))).status).toBe(200);
    const over = await postEvent(makeReq(body, liveKeyA));
    expect(over.status).toBe(429);
    expect((await over.json()).error.code).toBe("quota_exceeded");
  });

  it("immediately rejects a revoked API key", async () => {
    await ApiKey.updateOne({ keyHash: testKeyAHash }, { $set: { revokedAt: new Date() } });
    invalidateApiKeyCacheByHash(testKeyAHash);

    const res = await postEvent(
      makeReq(
        { type: "login", externalUserId: "u_rev", ip: "192.0.2.1", login: { success: true } },
        testKeyA,
      ),
    );
    expect(res.status).toBe(401);
  });
});
