import mongoose, { Schema, type Document, type Model } from "mongoose";

export type WebhookFormat = "json" | "slack";

export interface IWebhookTrigger {
  type: "decision_block" | "decision_review" | "score_gte";
  scoreThreshold?: number;
}

export interface IWebhook extends Document {
  orgId: mongoose.Types.ObjectId;
  url: string;
  secretEncrypted: string;
  triggers: IWebhookTrigger[];
  format: WebhookFormat;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const WebhookSchema = new Schema<IWebhook>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
    url: { type: String, required: true },
    secretEncrypted: { type: String, required: true },
    triggers: [
      {
        _id: false,
        type: {
          type: String,
          enum: ["decision_block", "decision_review", "score_gte"],
          required: true,
        },
        scoreThreshold: { type: Number },
      },
    ],
    format: { type: String, enum: ["json", "slack"], default: "json" },
    enabled: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export const Webhook: Model<IWebhook> =
  mongoose.models.Webhook || mongoose.model<IWebhook>("Webhook", WebhookSchema);

export interface IWebhookDelivery extends Document {
  orgId: mongoose.Types.ObjectId;
  webhookId: mongoose.Types.ObjectId;
  eventId: mongoose.Types.ObjectId;
  attempt: number;
  status: "pending" | "success" | "failed";
  responseCode: number | null;
  responseBody?: string;
  nextAttemptAt: Date | null;
  payloadJson: string;
  createdAt: Date;
  updatedAt: Date;
}

const WebhookDeliverySchema = new Schema<IWebhookDelivery>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
    webhookId: { type: Schema.Types.ObjectId, ref: "Webhook", required: true, index: true },
    eventId: { type: Schema.Types.ObjectId, ref: "Event", required: true },
    attempt: { type: Number, default: 1 },
    status: { type: String, enum: ["pending", "success", "failed"], default: "pending" },
    responseCode: { type: Number, default: null },
    responseBody: { type: String, default: "" },
    nextAttemptAt: { type: Date, default: null, index: true },
    payloadJson: { type: String, required: true },
  },
  { timestamps: true },
);

export const WebhookDelivery: Model<IWebhookDelivery> =
  mongoose.models.WebhookDelivery ||
  mongoose.model<IWebhookDelivery>("WebhookDelivery", WebhookDeliverySchema);
