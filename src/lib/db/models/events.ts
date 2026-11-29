import mongoose, { Schema, type Document, type Model } from "mongoose";
import type { EnvironmentType } from "./org";

export type EventType = "signup" | "login" | "payment";
export type DecisionType = "allow" | "review" | "block";
export type ReviewStatus = "none" | "pending" | "approved" | "rejected";
export type ReviewOutcome = "legit" | "fraud" | null;

export interface IReason {
  code: string;
  message: string;
  points: number;
}

export interface IEvent extends Document {
  orgId: mongoose.Types.ObjectId;
  environment: EnvironmentType;
  type: EventType;
  externalUserId: string;
  emailHash?: string;
  emailMasked?: string;
  emailDomain?: string;
  ipHash: string;
  ipMasked: string;
  ipCountry: string;
  asn: string;
  deviceHash?: string;
  cardFingerprintHash?: string;
  userAgent?: string;
  payload: Record<string, unknown>;
  score: number;
  decision: DecisionType;
  reasons: IReason[];
  degraded: boolean;
  review: {
    status: ReviewStatus;
    reviewerId?: mongoose.Types.ObjectId | null;
    outcome?: ReviewOutcome;
    note?: string;
    reviewedAt?: Date | null;
  };
  idempotencyKey?: string;
  idempotencyBodyHash?: string;
  createdAt: Date;
}

const EventSchema = new Schema<IEvent>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  environment: { type: String, enum: ["test", "live"], required: true },
  type: { type: String, enum: ["signup", "login", "payment"], required: true },
  externalUserId: { type: String, required: true },
  emailHash: { type: String },
  emailMasked: { type: String },
  emailDomain: { type: String },
  ipHash: { type: String, required: true },
  ipMasked: { type: String, required: true },
  ipCountry: { type: String, default: "XX" },
  asn: { type: String, default: "AS0" },
  deviceHash: { type: String },
  cardFingerprintHash: { type: String },
  userAgent: { type: String },
  payload: { type: Schema.Types.Mixed, default: {} },
  score: { type: Number, required: true, min: 0, max: 100 },
  decision: { type: String, enum: ["allow", "review", "block"], required: true },
  reasons: [
    {
      _id: false,
      code: { type: String, required: true },
      message: { type: String, required: true },
      points: { type: Number, required: true },
    },
  ],
  degraded: { type: Boolean, default: false },
  review: {
    status: {
      type: String,
      enum: ["none", "pending", "approved", "rejected"],
      default: "none",
    },
    reviewerId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    outcome: { type: String, enum: ["legit", "fraud", null], default: null },
    note: { type: String, default: "" },
    reviewedAt: { type: Date, default: null },
  },
  idempotencyKey: { type: String },
  idempotencyBodyHash: { type: String },
  createdAt: { type: Date, default: Date.now },
});

EventSchema.index({ orgId: 1, environment: 1, createdAt: -1 });
EventSchema.index({ orgId: 1, decision: 1, createdAt: -1 });
EventSchema.index({ orgId: 1, "review.status": 1, createdAt: -1 });
EventSchema.index({ orgId: 1, externalUserId: 1, createdAt: -1 });
EventSchema.index(
  { orgId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } },
);
EventSchema.index({ orgId: 1, environment: 1, ipHash: 1, type: 1, createdAt: -1 });
EventSchema.index({ orgId: 1, environment: 1, deviceHash: 1, type: 1, createdAt: -1 });

export const Event: Model<IEvent> =
  mongoose.models.Event || mongoose.model<IEvent>("Event", EventSchema);

export interface IProfile extends Document {
  orgId: mongoose.Types.ObjectId;
  environment: EnvironmentType;
  externalUserId: string;
  firstSeenAt: Date;
  lastLoginAt: Date | null;
  lastLoginCountry: string | null;
  knownDeviceHashes: string[];
  paymentCount: number;
  paymentAmountSum: number;
  normalizedEmailHash?: string;
}

const ProfileSchema = new Schema<IProfile>({
  orgId: { type: Schema.Types.ObjectId, required: true },
  environment: { type: String, enum: ["test", "live"], required: true },
  externalUserId: { type: String, required: true },
  firstSeenAt: { type: Date, default: Date.now },
  lastLoginAt: { type: Date, default: null },
  lastLoginCountry: { type: String, default: null },
  knownDeviceHashes: { type: [String], default: [] },
  paymentCount: { type: Number, default: 0 },
  paymentAmountSum: { type: Number, default: 0 },
  normalizedEmailHash: { type: String },
});

ProfileSchema.index({ orgId: 1, environment: 1, externalUserId: 1 }, { unique: true });
ProfileSchema.index({ orgId: 1, environment: 1, normalizedEmailHash: 1 });

export const Profile: Model<IProfile> =
  mongoose.models.Profile || mongoose.model<IProfile>("Profile", ProfileSchema);
