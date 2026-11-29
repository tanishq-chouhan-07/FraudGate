import mongoose from "mongoose";
import {
  Event,
  Profile,
  ListEntry,
  Rule,
  IpReputation,
  Notification,
  type EnvironmentType,
  type IOrganization,
  type IEvent,
} from "@/lib/db/models";
import {
  hmacSha256,
  normalizeEmailForHash,
  canonicalizeEmailForAlias,
  maskEmail,
  maskIp,
} from "@/lib/crypto";
import { OfflineIpIntelProvider } from "@/lib/providers/ip-intel";
import { OfflineEmailIntelProvider } from "@/lib/providers/email-intel";
import { gatherVelocitySnapshot } from "@/lib/counters/velocity";
import { evaluateRisk } from "@/lib/risk-engine/engine";
import { dispatchWebhooksForEvent } from "@/lib/webhooks/dispatcher";
import type { EventInput } from "@/lib/validation/events";

const ipIntelProvider = new OfflineIpIntelProvider();
const emailIntelProvider = new OfflineEmailIntelProvider();

export async function scoreAndPersistEvent(params: {
  org: IOrganization;
  environment: EnvironmentType;
  input: EventInput;
  idempotencyKey?: string;
  idempotencyBodyHash?: string;
}): Promise<IEvent> {
  const { org, environment, input, idempotencyKey, idempotencyBodyHash } = params;
  const orgId = org._id as mongoose.Types.ObjectId;
  const now = input.occurredAt ? new Date(input.occurredAt) : new Date();

  const ipHash = hmacSha256(input.ip.trim());
  const ipMasked = maskIp(input.ip);
  const emailNorm = input.email ? normalizeEmailForHash(input.email) : undefined;
  const emailHash = emailNorm ? hmacSha256(emailNorm) : undefined;
  const emailMasked = input.email ? maskEmail(input.email) : undefined;
  const emailDomain = emailNorm ? emailNorm.split("@")[1] : undefined;
  const emailDomainHash = emailDomain ? hmacSha256(emailDomain) : undefined;
  const normalizedEmailAliasHash = input.email
    ? hmacSha256(canonicalizeEmailForAlias(input.email))
    : undefined;
  const deviceHash = input.deviceId ? hmacSha256(input.deviceId.trim()) : undefined;
  const cardFingerprintHash = input.payment?.cardFingerprint
    ? hmacSha256(input.payment.cardFingerprint.trim())
    : undefined;
  const externalUserIdHash = hmacSha256(input.externalUserId.trim());

  // Build list matchers
  const listOrFilters: Array<{ entityType: string; valueHash: string }> = [
    { entityType: "ip", valueHash: ipHash },
    { entityType: "external_user_id", valueHash: externalUserIdHash },
  ];
  if (emailHash) listOrFilters.push({ entityType: "email", valueHash: emailHash });
  if (emailDomainHash) listOrFilters.push({ entityType: "email_domain", valueHash: emailDomainHash });
  if (deviceHash) listOrFilters.push({ entityType: "device_id", valueHash: deviceHash });

  // Gather all signals in parallel (Section 4.2 step 6-7)
  const [
    listMatches,
    ipIntel,
    emailIntel,
    velocity,
    profileDoc,
    aliasProfile,
    ipRep,
    rulesDocs,
  ] = await Promise.all([
    ListEntry.find({
      orgId,
      $or: listOrFilters,
      $and: [{ $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] }],
    }).lean(),
    ipIntelProvider.lookup(input.ip),
    emailDomain ? emailIntelProvider.checkDomain(emailDomain) : Promise.resolve({ isDisposable: false, hasMx: true }),
    gatherVelocitySnapshot({
      orgId,
      environment,
      type: input.type,
      externalUserId: input.externalUserId,
      ipHash,
      deviceHash,
      cardFingerprintHash,
      loginSuccess: input.login?.success,
      paymentStatus: input.payment?.status,
      now,
    }),
    Profile.findOne({ orgId, environment, externalUserId: input.externalUserId }).lean(),
    normalizedEmailAliasHash
      ? Profile.findOne({
          orgId,
          environment,
          normalizedEmailHash: normalizedEmailAliasHash,
          externalUserId: { $ne: input.externalUserId },
        }).lean()
      : Promise.resolve(null),
    IpReputation.findOne({ orgId, ipHash }).lean(),
    Rule.find({ orgId, enabled: true }).lean(),
  ]);

  const denyListMatch = listMatches.some((m) => m.kind === "deny");
  const allowListMatch = listMatches.some((m) => m.kind === "allow");

  const result = evaluateRisk({
    type: input.type,
    externalUserId: input.externalUserId,
    email: input.email,
    emailDomain,
    deviceHash,
    occurredAt: now,
    login: input.login,
    payment: input.payment
      ? {
          amount: input.payment.amount,
          currency: input.payment.currency,
          status: input.payment.status,
          billingCountry: input.payment.billingCountry,
        }
      : undefined,
    signals: input.signals,
    denyListMatch,
    allowListMatch,
    ipIntel,
    emailIntel,
    aliasReuseDetected: Boolean(aliasProfile),
    ipReputation: ipRep
      ? {
          eventCount30d: ipRep.eventCount30d,
          blockCount30d: ipRep.blockCount30d,
          confirmedFraud30d: ipRep.confirmedFraud30d,
        }
      : null,
    velocity,
    profile: profileDoc
      ? {
          exists: true,
          firstSeenAt: profileDoc.firstSeenAt,
          lastLoginAt: profileDoc.lastLoginAt,
          lastLoginCountry: profileDoc.lastLoginCountry,
          knownDeviceHashes: profileDoc.knownDeviceHashes,
          paymentCount: profileDoc.paymentCount,
          paymentAmountSum: profileDoc.paymentAmountSum,
        }
      : {
          exists: false,
          knownDeviceHashes: [],
          paymentCount: 0,
          paymentAmountSum: 0,
        },
    orgConfig: {
      reviewThreshold: org.settings.reviewThreshold,
      blockThreshold: org.settings.blockThreshold,
      blockedCountries: org.settings.blockedCountries,
      highValueThreshold: org.settings.highValueThreshold,
      highValueCurrency: org.settings.highValueCurrency,
      disabledSignals: org.settings.disabledSignals,
    },
    customRules: rulesDocs.map((r) => ({
      id: String(r._id),
      name: r.name,
      enabled: r.enabled,
      logic: r.logic,
      conditions: r.conditions,
      action: r.action,
      points: r.points,
    })),
  });

  // Update user profile state
  const profileSet: Record<string, unknown> = {};
  const profileAddToSet: Record<string, unknown> = {};
  const profileInc: Record<string, number> = {};

  if (normalizedEmailAliasHash && !profileDoc?.normalizedEmailHash) {
    profileSet.normalizedEmailHash = normalizedEmailAliasHash;
  }
  if (deviceHash) {
    profileAddToSet.knownDeviceHashes = deviceHash;
  }
  if (input.type === "login" && input.login?.success) {
    profileSet.lastLoginAt = now;
    profileSet.lastLoginCountry = ipIntel.country;
  }
  if (input.type === "payment" && input.payment && input.payment.status === "succeeded") {
    profileInc.paymentCount = 1;
    profileInc.paymentAmountSum = input.payment.amount;
  }

  const updateOp: Record<string, unknown> = {
    $setOnInsert: { firstSeenAt: now },
  };
  if (Object.keys(profileSet).length > 0) updateOp.$set = profileSet;
  if (Object.keys(profileAddToSet).length > 0) updateOp.$addToSet = profileAddToSet;
  if (Object.keys(profileInc).length > 0) updateOp.$inc = profileInc;

  await Profile.findOneAndUpdate(
    { orgId, environment, externalUserId: input.externalUserId },
    updateOp,
    { upsert: true },
  );

  // Persist event (sanitize payload: no raw email/ip/cardFingerprint)
  const sanitizedPayload: Record<string, unknown> = {};
  if (input.login) sanitizedPayload.login = input.login;
  if (input.payment) {
    sanitizedPayload.payment = {
      amount: input.payment.amount,
      currency: input.payment.currency,
      status: input.payment.status,
      billingCountry: input.payment.billingCountry,
    };
  }
  if (input.signals) sanitizedPayload.signals = input.signals;
  if (input.metadata) sanitizedPayload.metadata = input.metadata;

  const eventDoc = await Event.create({
    orgId,
    environment,
    type: input.type,
    externalUserId: input.externalUserId,
    emailHash,
    emailMasked,
    emailDomain,
    ipHash,
    ipMasked,
    ipCountry: ipIntel.country,
    asn: ipIntel.asn,
    deviceHash,
    cardFingerprintHash,
    userAgent: input.userAgent?.slice(0, 512),
    payload: sanitizedPayload,
    score: result.score,
    decision: result.decision,
    reasons: result.reasons,
    degraded: result.degraded,
    review: {
      status: result.decision === "review" ? "pending" : "none",
    },
    ...(idempotencyKey ? { idempotencyKey, idempotencyBodyHash } : {}),
    createdAt: now,
  });

  if (result.decision === "block") {
    await Notification.create({
      orgId,
      type: "blocked_event",
      message: `Blocked ${input.type} event for user "${input.externalUserId}" (score ${result.score}).`,
      eventId: eventDoc._id,
    }).catch(() => {});
  }

  // Dispatch webhooks asynchronously (do not block API latency)
  void dispatchWebhooksForEvent(eventDoc);

  return eventDoc;
}
