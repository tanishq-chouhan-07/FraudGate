import type mongoose from "mongoose";
import { Event, type EnvironmentType, type EventType } from "@/lib/db/models";
import type { VelocitySnapshot } from "@/lib/risk-engine/types";

const VELOCITY_TIMEOUT_MS = 150;

export async function gatherVelocitySnapshot(params: {
  orgId: mongoose.Types.ObjectId;
  environment: EnvironmentType;
  type: EventType;
  externalUserId: string;
  ipHash: string;
  deviceHash?: string;
  cardFingerprintHash?: string;
  loginSuccess?: boolean;
  paymentStatus?: string;
  now: Date;
}): Promise<VelocitySnapshot> {
  const {
    orgId,
    environment,
    type,
    externalUserId,
    ipHash,
    deviceHash,
    cardFingerprintHash,
    loginSuccess,
    paymentStatus,
    now,
  } = params;
  const tenMinAgo = new Date(now.getTime() - 10 * 60 * 1000);
  const sixtyMinAgo = new Date(now.getTime() - 60 * 60 * 1000);

  const runWithTimeout = async (): Promise<VelocitySnapshot> => {
    const base = { orgId, environment };

    const [
      signupsPerIp10m,
      signupsPerDevice60m,
      failedLoginsPerIp10m,
      failedLoginsPerUser10m,
      distinctLoginUsersPerIpAgg,
      failedPaymentsPerIpOrDevice10m,
      distinctCardsPerIpOrDeviceAgg,
      paymentsPerUser10m,
    ] = await Promise.all([
      type === "signup"
        ? Event.countDocuments({
            ...base,
            type: "signup",
            ipHash,
            createdAt: { $gte: tenMinAgo },
          })
        : Promise.resolve(0),

      type === "signup" && deviceHash
        ? Event.countDocuments({
            ...base,
            type: "signup",
            deviceHash,
            createdAt: { $gte: sixtyMinAgo },
          })
        : Promise.resolve(0),

      type === "login"
        ? Event.countDocuments({
            ...base,
            type: "login",
            ipHash,
            "payload.login.success": false,
            createdAt: { $gte: tenMinAgo },
          })
        : Promise.resolve(0),

      type === "login"
        ? Event.countDocuments({
            ...base,
            type: "login",
            externalUserId,
            "payload.login.success": false,
            createdAt: { $gte: tenMinAgo },
          })
        : Promise.resolve(0),

      type === "login"
        ? Event.aggregate<{ _id: string }>([
            {
              $match: {
                ...base,
                type: "login",
                ipHash,
                createdAt: { $gte: tenMinAgo },
              },
            },
            { $group: { _id: "$externalUserId" } },
          ])
        : Promise.resolve([]),

      type === "payment"
        ? Event.countDocuments({
            ...base,
            type: "payment",
            "payload.payment.status": "failed",
            createdAt: { $gte: tenMinAgo },
            $or: deviceHash ? [{ ipHash }, { deviceHash }] : [{ ipHash }],
          })
        : Promise.resolve(0),

      type === "payment"
        ? Event.aggregate<{ _id: string }>([
            {
              $match: {
                ...base,
                type: "payment",
                cardFingerprintHash: { $exists: true, $ne: null },
                createdAt: { $gte: sixtyMinAgo },
                $or: deviceHash ? [{ ipHash }, { deviceHash }] : [{ ipHash }],
              },
            },
            { $group: { _id: "$cardFingerprintHash" } },
          ])
        : Promise.resolve([]),

      type === "payment"
        ? Event.countDocuments({
            ...base,
            type: "payment",
            externalUserId,
            createdAt: { $gte: tenMinAgo },
          })
        : Promise.resolve(0),
    ]);

    const distinctLoginUsers = new Set(distinctLoginUsersPerIpAgg.map((d) => d._id));
    if (type === "login") distinctLoginUsers.add(externalUserId);

    const distinctCards = new Set(distinctCardsPerIpOrDeviceAgg.map((d) => d._id));
    if (type === "payment" && cardFingerprintHash) distinctCards.add(cardFingerprintHash);

    // Include current event in thresholds per Section 8.2
    return {
      signupsPerIp10m: signupsPerIp10m + (type === "signup" ? 1 : 0),
      signupsPerDevice60m: signupsPerDevice60m + (type === "signup" && deviceHash ? 1 : 0),
      failedLoginsPerIp10m:
        failedLoginsPerIp10m + (type === "login" && loginSuccess === false ? 1 : 0),
      failedLoginsPerUser10m:
        failedLoginsPerUser10m + (type === "login" && loginSuccess === false ? 1 : 0),
      distinctLoginUsersPerIp10m: distinctLoginUsers.size,
      failedPaymentsPerIpOrDevice10m:
        failedPaymentsPerIpOrDevice10m +
        (type === "payment" && paymentStatus === "failed" ? 1 : 0),
      distinctCardsPerIpOrDevice60m: distinctCards.size,
      paymentsPerUser10m: paymentsPerUser10m + (type === "payment" ? 1 : 0),
      unavailable: false,
    };
  };

  const timeoutPromise = new Promise<VelocitySnapshot>((resolve) =>
    setTimeout(
      () =>
        resolve({
          signupsPerIp10m: 0,
          signupsPerDevice60m: 0,
          failedLoginsPerIp10m: 0,
          failedLoginsPerUser10m: 0,
          distinctLoginUsersPerIp10m: 0,
          failedPaymentsPerIpOrDevice10m: 0,
          distinctCardsPerIpOrDevice60m: 0,
          paymentsPerUser10m: 0,
          unavailable: true,
        }),
      VELOCITY_TIMEOUT_MS,
    ),
  );

  try {
    return await Promise.race([runWithTimeout(), timeoutPromise]);
  } catch {
    return {
      signupsPerIp10m: 0,
      signupsPerDevice60m: 0,
      failedLoginsPerIp10m: 0,
      failedLoginsPerUser10m: 0,
      distinctLoginUsersPerIp10m: 0,
      failedPaymentsPerIpOrDevice10m: 0,
      distinctCardsPerIpOrDevice60m: 0,
      paymentsPerUser10m: 0,
      unavailable: true,
    };
  }
}
