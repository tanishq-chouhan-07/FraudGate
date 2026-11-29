import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IUsageCounter extends Document {
  orgId: mongoose.Types.ObjectId;
  period: string; // YYYY-MM
  eventCount: number;
  dailyCounts: Map<string, number>;
  notified80: boolean;
  notified100: boolean;
}

const UsageCounterSchema = new Schema<IUsageCounter>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  period: { type: String, required: true },
  eventCount: { type: Number, default: 0 },
  dailyCounts: { type: Map, of: Number, default: {} },
  notified80: { type: Boolean, default: false },
  notified100: { type: Boolean, default: false },
});
UsageCounterSchema.index({ orgId: 1, period: 1 }, { unique: true });

export const UsageCounter: Model<IUsageCounter> =
  mongoose.models.UsageCounter ||
  mongoose.model<IUsageCounter>("UsageCounter", UsageCounterSchema);

export interface IAuditLog extends Document {
  orgId: mongoose.Types.ObjectId | null;
  actorType: "user" | "api_key" | "system";
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  meta: Record<string, unknown>;
  ipMasked: string;
  createdAt: Date;
}

const AuditLogSchema = new Schema<IAuditLog>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", default: null, index: true },
  actorType: { type: String, enum: ["user", "api_key", "system"], required: true },
  actorId: { type: String, required: true },
  action: { type: String, required: true, index: true },
  targetType: { type: String, required: true },
  targetId: { type: String, required: true },
  meta: { type: Schema.Types.Mixed, default: {} },
  ipMasked: { type: String, default: "0.0.0.0" },
  createdAt: { type: Date, default: Date.now, index: true },
});
AuditLogSchema.index({ orgId: 1, createdAt: -1 });

export const AuditLog: Model<IAuditLog> =
  mongoose.models.AuditLog || mongoose.model<IAuditLog>("AuditLog", AuditLogSchema);

export interface ICounter extends Document {
  key: string;
  count: number;
  windowStart: Date;
  expiresAt: Date;
}

const CounterSchema = new Schema<ICounter>({
  key: { type: String, required: true, unique: true },
  count: { type: Number, default: 0 },
  windowStart: { type: Date, required: true },
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
});

export const Counter: Model<ICounter> =
  mongoose.models.Counter || mongoose.model<ICounter>("Counter", CounterSchema);

export interface IIpReputation extends Document {
  orgId: mongoose.Types.ObjectId;
  ipHash: string;
  eventCount30d: number;
  blockCount30d: number;
  confirmedFraud30d: number;
  updatedAt: Date;
}

const IpReputationSchema = new Schema<IIpReputation>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  ipHash: { type: String, required: true },
  eventCount30d: { type: Number, default: 0 },
  blockCount30d: { type: Number, default: 0 },
  confirmedFraud30d: { type: Number, default: 0 },
  updatedAt: { type: Date, default: Date.now },
});
IpReputationSchema.index({ orgId: 1, ipHash: 1 }, { unique: true });

export const IpReputation: Model<IIpReputation> =
  mongoose.models.IpReputation ||
  mongoose.model<IIpReputation>("IpReputation", IpReputationSchema);

export interface IDnsCache extends Document {
  domain: string;
  hasMx: boolean;
  expiresAt: Date;
}

const DnsCacheSchema = new Schema<IDnsCache>({
  domain: { type: String, required: true, unique: true, lowercase: true },
  hasMx: { type: Boolean, required: true },
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
});

export const DnsCache: Model<IDnsCache> =
  mongoose.models.DnsCache || mongoose.model<IDnsCache>("DnsCache", DnsCacheSchema);

export interface INotification extends Document {
  orgId: mongoose.Types.ObjectId;
  type: "blocked_event" | "webhook_failure" | "quota_warning";
  message: string;
  eventId?: mongoose.Types.ObjectId | null;
  readAt: Date | null;
  createdAt: Date;
}

const NotificationSchema = new Schema<INotification>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
  type: {
    type: String,
    enum: ["blocked_event", "webhook_failure", "quota_warning"],
    required: true,
  },
  message: { type: String, required: true },
  eventId: { type: Schema.Types.ObjectId, ref: "Event", default: null },
  readAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
});

export const Notification: Model<INotification> =
  mongoose.models.Notification ||
  mongoose.model<INotification>("Notification", NotificationSchema);

export interface IErrorLog extends Document {
  requestId: string;
  route: string;
  message: string;
  stack: string;
  createdAt: Date;
}

const ErrorLogSchema = new Schema<IErrorLog>({
  requestId: { type: String, required: true },
  route: { type: String, required: true },
  message: { type: String, required: true },
  stack: { type: String, default: "" },
  createdAt: {
    type: Date,
    default: Date.now,
    index: { expireAfterSeconds: 30 * 24 * 60 * 60 },
  },
});

export const ErrorLog: Model<IErrorLog> =
  mongoose.models.ErrorLog || mongoose.model<IErrorLog>("ErrorLog", ErrorLogSchema);

export interface IWorkerHeartbeat extends Document {
  workerId: string;
  lastBeatAt: Date;
  meta?: Record<string, unknown>;
}

const WorkerHeartbeatSchema = new Schema<IWorkerHeartbeat>({
  workerId: { type: String, required: true, unique: true },
  lastBeatAt: { type: Date, required: true },
  meta: { type: Schema.Types.Mixed, default: {} },
});

export const WorkerHeartbeat: Model<IWorkerHeartbeat> =
  mongoose.models.WorkerHeartbeat ||
  mongoose.model<IWorkerHeartbeat>("WorkerHeartbeat", WorkerHeartbeatSchema);
