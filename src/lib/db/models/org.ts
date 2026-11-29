import mongoose, { Schema, type Document, type Model } from "mongoose";

export type PlanTier = "free" | "pro";
export type OrgRole = "owner" | "admin" | "analyst" | "viewer";

export interface IOrgSettings {
  reviewThreshold: number;
  blockThreshold: number;
  blockedCountries: string[];
  highValueThreshold: number;
  highValueCurrency: string;
  disabledSignals: string[];
  retentionDays: number;
}

export interface IOrganization extends Document {
  name: string;
  slug: string;
  plan: PlanTier;
  quotaOverrides: {
    monthlyEvents?: number;
    rpm?: number;
    retentionDays?: number;
  };
  settings: IOrgSettings;
  createdAt: Date;
  updatedAt: Date;
}

const OrganizationSchema = new Schema<IOrganization>(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    plan: { type: String, enum: ["free", "pro"], default: "free" },
    quotaOverrides: {
      monthlyEvents: { type: Number },
      rpm: { type: Number },
      retentionDays: { type: Number },
    },
    settings: {
      reviewThreshold: { type: Number, default: 50, min: 1, max: 99 },
      blockThreshold: { type: Number, default: 80, min: 2, max: 100 },
      blockedCountries: { type: [String], default: [] },
      highValueThreshold: { type: Number, default: 500 },
      highValueCurrency: { type: String, default: "USD" },
      disabledSignals: { type: [String], default: [] },
      retentionDays: { type: Number, default: 30 },
    },
  },
  { timestamps: true },
);

export const Organization: Model<IOrganization> =
  mongoose.models.Organization ||
  mongoose.model<IOrganization>("Organization", OrganizationSchema);

export interface IMembership extends Document {
  orgId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  role: OrgRole;
  createdAt: Date;
  updatedAt: Date;
}

const MembershipSchema = new Schema<IMembership>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    role: { type: String, enum: ["owner", "admin", "analyst", "viewer"], required: true },
  },
  { timestamps: true },
);
MembershipSchema.index({ orgId: 1, userId: 1 }, { unique: true });

export const Membership: Model<IMembership> =
  mongoose.models.Membership || mongoose.model<IMembership>("Membership", MembershipSchema);

export interface IInvitation extends Document {
  orgId: mongoose.Types.ObjectId;
  email?: string;
  role: OrgRole;
  tokenHash: string;
  expiresAt: Date;
  acceptedAt: Date | null;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
}

const InvitationSchema = new Schema<IInvitation>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
    email: { type: String, trim: true, lowercase: true },
    role: { type: String, enum: ["admin", "analyst", "viewer"], required: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    acceptedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const Invitation: Model<IInvitation> =
  mongoose.models.Invitation || mongoose.model<IInvitation>("Invitation", InvitationSchema);

export type EnvironmentType = "test" | "live";

export interface IApiKey extends Document {
  orgId: mongoose.Types.ObjectId;
  name: string;
  environment: EnvironmentType;
  prefix: string;
  keyHash: string;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  revokeScheduledAt: Date | null;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ApiKeySchema = new Schema<IApiKey>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
    name: { type: String, required: true, trim: true },
    environment: { type: String, enum: ["test", "live"], required: true },
    prefix: { type: String, required: true },
    keyHash: { type: String, required: true, unique: true },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokeScheduledAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

export const ApiKey: Model<IApiKey> =
  mongoose.models.ApiKey || mongoose.model<IApiKey>("ApiKey", ApiKeySchema);
