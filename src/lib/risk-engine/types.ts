import type { DecisionType, EventType, IReason } from "@/lib/db/models";
import type { IRule, IRuleCondition } from "@/lib/db/models/rules-lists";

export interface VelocitySnapshot {
  signupsPerIp10m: number;
  signupsPerDevice60m: number;
  failedLoginsPerIp10m: number;
  failedLoginsPerUser10m: number;
  distinctLoginUsersPerIp10m: number;
  failedPaymentsPerIpOrDevice10m: number;
  distinctCardsPerIpOrDevice60m: number;
  paymentsPerUser10m: number;
  unavailable?: boolean;
}

export interface ProfileSnapshot {
  exists: boolean;
  firstSeenAt?: Date;
  lastLoginAt?: Date | null;
  lastLoginCountry?: string | null;
  knownDeviceHashes: string[];
  paymentCount: number;
  paymentAmountSum: number;
}

export interface IpReputationSnapshot {
  eventCount30d: number;
  blockCount30d: number;
  confirmedFraud30d: number;
}

export interface OrgRiskConfig {
  reviewThreshold: number;
  blockThreshold: number;
  blockedCountries: string[];
  highValueThreshold: number;
  highValueCurrency: string;
  disabledSignals: string[];
}

export interface CustomRuleInput {
  id: string;
  name: string;
  enabled: boolean;
  logic: IRule["logic"];
  conditions: IRuleCondition[];
  action: IRule["action"];
  points: number;
}

export interface RiskEvaluationInput {
  type: EventType;
  externalUserId: string;
  email?: string;
  emailDomain?: string;
  deviceHash?: string;
  occurredAt: Date;
  login?: {
    success: boolean;
  };
  payment?: {
    amount: number;
    currency: string;
    status: "attempted" | "succeeded" | "failed";
    billingCountry?: string;
  };
  signals?: {
    passwordCommon?: boolean;
  };
  denyListMatch: boolean;
  allowListMatch: boolean;
  ipIntel: {
    country: string;
    asn: string;
    isDatacenter: boolean;
    isTor: boolean;
  };
  emailIntel: {
    isDisposable: boolean;
    hasMx: boolean | null;
  };
  aliasReuseDetected: boolean;
  ipReputation: IpReputationSnapshot | null;
  velocity: VelocitySnapshot;
  profile: ProfileSnapshot;
  orgConfig: OrgRiskConfig;
  customRules: CustomRuleInput[];
}

export interface RiskEvaluationResult {
  score: number;
  decision: DecisionType;
  reasons: IReason[];
  degraded: boolean;
}
