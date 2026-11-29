import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticator } from "otplib";
import { connectDB } from "@/lib/db/connection";
import { User, Membership } from "@/lib/db/models";
import {
  verifyPassword,
  createSession,
  setSessionCookie,
  checkLoginThrottle,
  getClientIpFromHeaders,
} from "@/lib/auth/session";
import { decryptSecret, sha256 } from "@/lib/crypto";
import { writeAuditLog } from "@/lib/audit";

export const runtime = "nodejs";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  totpCode: z.string().optional(),
});

export async function POST(req: Request) {
  try {
    await connectDB();
    const body = await req.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "Email and password are required" } },
        { status: 400 },
      );
    }

    const email = parsed.data.email.trim().toLowerCase();
    const ip = getClientIpFromHeaders(req.headers);

    const throttle = await checkLoginThrottle(email, ip);
    if (!throttle.allowed) {
      return NextResponse.json(
        {
          error: {
            code: "rate_limited",
            message: "Too many login attempts. Please try again later.",
          },
        },
        { status: 429, headers: { "Retry-After": String(throttle.retryAfterSec ?? 60) } },
      );
    }

    const user = await User.findOne({ email });
    if (!user) {
      return NextResponse.json(
        { error: { code: "unauthorized", message: "Invalid email or password" } },
        { status: 401 },
      );
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      return NextResponse.json(
        {
          error: {
            code: "forbidden",
            message: "Account temporarily locked due to repeated failed logins",
          },
        },
        { status: 403 },
      );
    }

    const validPw = await verifyPassword(user.passwordHash, parsed.data.password);
    if (!validPw) {
      user.failedLoginCount += 1;
      if (user.failedLoginCount >= 5) {
        user.lockedUntil = new Date(Date.now() + 15 * 60 * 1000);
      }
      await user.save();
      return NextResponse.json(
        { error: { code: "unauthorized", message: "Invalid email or password" } },
        { status: 401 },
      );
    }

    // Check TOTP 2FA if enabled
    if (user.totp?.enabled && user.totp.encryptedSecret) {
      const code = parsed.data.totpCode?.trim();
      if (!code) {
        return NextResponse.json(
          { error: { code: "totp_required", message: "Two-factor authentication code required" } },
          { status: 403 },
        );
      }
      const secret = decryptSecret(user.totp.encryptedSecret);
      const isValidTotp = authenticator.verify({ token: code, secret });
      if (!isValidTotp) {
        // Check recovery codes
        const codeHash = sha256(code);
        const idx = user.totp.recoveryCodeHashes.indexOf(codeHash);
        if (idx === -1) {
          return NextResponse.json(
            { error: { code: "unauthorized", message: "Invalid two-factor authentication code" } },
            { status: 401 },
          );
        }
        user.totp.recoveryCodeHashes.splice(idx, 1);
      }
    }

    user.failedLoginCount = 0;
    user.lockedUntil = null;
    await user.save();

    const membership = await Membership.findOne({ userId: user._id }).sort({ createdAt: 1 });
    const token = await createSession(user._id, membership?.orgId ?? null, req.headers);
    await setSessionCookie(token);

    await writeAuditLog({
      orgId: membership?.orgId ?? null,
      actorType: "user",
      actorId: String(user._id),
      action: "user.login",
      targetType: "user",
      targetId: String(user._id),
      ip,
    });

    return NextResponse.json({
      user: {
        id: String(user._id),
        email: user.email,
        name: user.name,
        isPlatformAdmin: user.isPlatformAdmin,
      },
      needsOrganization: !membership,
    });
  } catch {
    return NextResponse.json(
      { error: { code: "internal_error", message: "Login failed" } },
      { status: 500 },
    );
  }
}
