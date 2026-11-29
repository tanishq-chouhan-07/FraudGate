import { cookies, headers } from "next/headers";
import { hash, verify } from "@node-rs/argon2";
import mongoose from "mongoose";
import {
  User,
  Session,
  Membership,
  Organization,
  Counter,
  type IUser,
  type IOrganization,
  type OrgRole,
} from "@/lib/db/models";
import { connectDB } from "@/lib/db/connection";
import { sha256, randomToken, maskIp } from "@/lib/crypto";
import { getEnv } from "@/lib/env";

export const SESSION_COOKIE_NAME = "fg_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export async function hashPassword(password: string): Promise<string> {
  return hash(password, {
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

export function getClientIpFromHeaders(hdrs: Headers): string {
  const forwarded = hdrs.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return hdrs.get("x-real-ip") ?? "127.0.0.1";
}

export async function checkLoginThrottle(
  email: string,
  ip: string,
): Promise<{ allowed: boolean; retryAfterSec?: number }> {
  const key = `login_throttle:${sha256(email.toLowerCase())}:${sha256(ip)}`;
  const now = new Date();
  const windowMs = 15 * 60 * 1000;
  const doc = await Counter.findOneAndUpdate(
    { key, expiresAt: { $gt: now } },
    {
      $inc: { count: 1 },
      $setOnInsert: { windowStart: now, expiresAt: new Date(now.getTime() + windowMs) },
    },
    { upsert: true, new: true },
  );
  if (doc.count > 10) {
    const retryAfterSec = Math.max(1, Math.ceil((doc.expiresAt.getTime() - now.getTime()) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true };
}

export async function createSession(
  userId: mongoose.Types.ObjectId,
  activeOrgId: mongoose.Types.ObjectId | null,
  reqHeaders: Headers,
): Promise<string> {
  const rawToken = randomToken(32);
  const tokenHash = sha256(rawToken);
  const ip = getClientIpFromHeaders(reqHeaders);

  await Session.create({
    userId,
    tokenHash,
    activeOrgId,
    userAgent: (reqHeaders.get("user-agent") ?? "").slice(0, 256),
    ipMasked: maskIp(ip),
    createdAt: new Date(),
    lastSeenAt: new Date(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });

  return rawToken;
}

export async function setSessionCookie(rawToken: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
}

export interface AuthContext {
  user: IUser;
  sessionId: mongoose.Types.ObjectId;
  org: IOrganization | null;
  role: OrgRole | null;
}

export async function getAuthContext(): Promise<AuthContext | null> {
  await connectDB();
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return null;

  const tokenHash = sha256(rawToken);
  const session = await Session.findOne({
    tokenHash,
    expiresAt: { $gt: new Date() },
  });
  if (!session) return null;

  const user = await User.findById(session.userId);
  if (!user) return null;

  session.lastSeenAt = new Date();
  await session.save().catch(() => {});

  let org: IOrganization | null = null;
  let role: OrgRole | null = null;

  if (session.activeOrgId) {
    const membership = await Membership.findOne({
      orgId: session.activeOrgId,
      userId: user._id,
    });
    if (membership) {
      org = await Organization.findById(session.activeOrgId);
      role = membership.role;
    }
  }

  if (!org) {
    const firstMembership = await Membership.findOne({ userId: user._id }).sort({ createdAt: 1 });
    if (firstMembership) {
      org = await Organization.findById(firstMembership.orgId);
      role = firstMembership.role;
      if (org) {
        session.activeOrgId = org._id as mongoose.Types.ObjectId;
        await session.save().catch(() => {});
      }
    }
  }

  return {
    user,
    sessionId: session._id as mongoose.Types.ObjectId,
    org,
    role,
  };
}

export function verifyCsrfOrigin(reqHeaders: Headers): boolean {
  const origin = reqHeaders.get("origin");
  const referer = reqHeaders.get("referer");
  const host = reqHeaders.get("host");
  const appUrl = getEnv().NEXT_PUBLIC_APP_URL;

  const allowedHosts = new Set<string>();
  if (host) allowedHosts.add(host.toLowerCase());
  try {
    allowedHosts.add(new URL(appUrl).host.toLowerCase());
  } catch {
    // ignore
  }

  if (origin) {
    try {
      return allowedHosts.has(new URL(origin).host.toLowerCase());
    } catch {
      return false;
    }
  }
  if (referer) {
    try {
      return allowedHosts.has(new URL(referer).host.toLowerCase());
    } catch {
      return false;
    }
  }
  return true;
}

const ROLE_RANK: Record<OrgRole, number> = {
  viewer: 1,
  analyst: 2,
  admin: 3,
  owner: 4,
};

export function hasMinRole(role: OrgRole | null, minRole: OrgRole): boolean {
  if (!role) return false;
  return ROLE_RANK[role] >= ROLE_RANK[minRole];
}

export async function requireConsoleAuth(
  minRole: OrgRole = "viewer",
  checkCsrf = false,
): Promise<{ ctx: AuthContext } | { error: Response }> {
  if (checkCsrf) {
    const hdrs = await headers();
    if (!verifyCsrfOrigin(hdrs)) {
      return {
        error: Response.json(
          { error: { code: "forbidden", message: "CSRF origin mismatch" } },
          { status: 403 },
        ),
      };
    }
  }

  const ctx = await getAuthContext();
  if (!ctx) {
    return {
      error: Response.json(
        { error: { code: "unauthorized", message: "Authentication required" } },
        { status: 401 },
      ),
    };
  }
  if (!ctx.org || !ctx.role) {
    return {
      error: Response.json(
        { error: { code: "forbidden", message: "No active organization" } },
        { status: 403 },
      ),
    };
  }
  if (!hasMinRole(ctx.role, minRole)) {
    return {
      error: Response.json(
        { error: { code: "forbidden", message: "Insufficient permissions" } },
        { status: 403 },
      ),
    };
  }

  return { ctx };
}
