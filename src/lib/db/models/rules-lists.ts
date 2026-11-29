import mongoose, { Schema, type Document, type Model } from "mongoose";

export type RuleLogic = "all" | "any";
export type RuleOperator =
  | "equals"
  | "not_equals"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "in"
  | "not_in";
export type RuleAction = "add_points" | "force_review" | "force_block" | "force_allow";

export interface IRuleCondition {
  field: string;
  operator: RuleOperator;
  value: string | number | string[];
}

export interface IRule extends Document {
  orgId: mongoose.Types.ObjectId;
  name: string;
  enabled: boolean;
  logic: RuleLogic;
  conditions: IRuleCondition[];
  action: RuleAction;
  points: number;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const RuleSchema = new Schema<IRule>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
    name: { type: String, required: true, trim: true },
    enabled: { type: Boolean, default: true },
    logic: { type: String, enum: ["all", "any"], required: true },
    conditions: [
      {
        _id: false,
        field: { type: String, required: true },
        operator: {
          type: String,
          enum: ["equals", "not_equals", "gt", "gte", "lt", "lte", "in", "not_in"],
          required: true,
        },
        value: { type: Schema.Types.Mixed, required: true },
      },
    ],
    action: {
      type: String,
      enum: ["add_points", "force_review", "force_block", "force_allow"],
      required: true,
    },
    points: { type: Number, default: 0, min: 0, max: 100 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

export const Rule: Model<IRule> =
  mongoose.models.Rule || mongoose.model<IRule>("Rule", RuleSchema);

export type ListKind = "allow" | "deny";
export type ListEntityType = "email" | "email_domain" | "ip" | "device_id" | "external_user_id";

export interface IListEntry extends Document {
  orgId: mongoose.Types.ObjectId;
  kind: ListKind;
  entityType: ListEntityType;
  valueHash: string;
  valueMasked: string;
  reason?: string;
  expiresAt?: Date | null;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
}

const ListEntrySchema = new Schema<IListEntry>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    kind: { type: String, enum: ["allow", "deny"], required: true },
    entityType: {
      type: String,
      enum: ["email", "email_domain", "ip", "device_id", "external_user_id"],
      required: true,
    },
    valueHash: { type: String, required: true },
    valueMasked: { type: String, required: true },
    reason: { type: String, default: "" },
    expiresAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

ListEntrySchema.index({ orgId: 1, kind: 1, entityType: 1, valueHash: 1 });

export const ListEntry: Model<IListEntry> =
  mongoose.models.ListEntry || mongoose.model<IListEntry>("ListEntry", ListEntrySchema);
