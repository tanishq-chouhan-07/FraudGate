import { NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/db/connection";
import { User } from "@/lib/db/models";
import { OfflinePasswordCheckProvider } from "@/lib/providers/password-check";
import {
  hashPassword,
  createSession,
  setSessionCookie,
  getClientIpFromHeaders,
} from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { writeAuditLog } from "@/lib/audit";

export const runtime = "nodejs";

const signupSchema = z.object({
  email: z.string().email().max(320),
  name: z.string().min(1).max(100),
  password: z.string().min(10, "Password must be at least 10 characters").max(128),
});

const pwCheck = new OfflinePasswordCheckProvider();

export async function POST(req: Request) {
  try {
    await connectDB();
    const body = await req.json().catch(() => null);
    const parsed = signupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "Validation failed", details: parsed.error.flatten() } },
        { status: 400 },
      );
    }

    const email = parsed.data.email.trim().toLowerCase();
    if (pwCheck.isCommonPassword(parsed.data.password)) {
      return NextResponse.json(
        {
          error: {
            code: "invalid_request",
            message: "Password is too common. Please choose a stronger password.",
          },
        },
        { status: 400 },
      );
    }

    const existing = await User.findOne({ email });
    if (existing) {
      return NextResponse.json(
        { error: { code: "conflict", message: "An account with this email already exists" } },
        { status: 409 },
      );
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const isPlatformAdmin = email === getEnv().PLATFORM_ADMIN_EMAIL.toLowerCase();

    const user = await User.create({
      email,
      name: parsed.data.name.trim(),
      passwordHash,
      isPlatformAdmin,
    });

    const token = await createSession(user._id, null, req.headers);
    await setSessionCookie(token);

    await writeAuditLog({
      orgId: null,
      actorType: "user",
      actorId: String(user._id),
      action: "user.signup",
      targetType: "user",
      targetId: String(user._id),
      ip: getClientIpFromHeaders(req.headers),
    });

    return NextResponse.json(
      {
        user: {
          id: String(user._id),
          email: user.email,
          name: user.name,
          isPlatformAdmin: user.isPlatformAdmin,
        },
        needsOrganization: true,
      },
      { status: 201 },
    );
  } catch {
    return NextResponse.json(
      { error: { code: "internal_error", message: "Failed to create account" } },
      { status: 500 },
    );
  }
}
