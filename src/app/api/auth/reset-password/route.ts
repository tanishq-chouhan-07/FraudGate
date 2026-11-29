import { NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/db/connection";
import { PasswordReset, User, Session } from "@/lib/db/models";
import { OfflinePasswordCheckProvider } from "@/lib/providers/password-check";
import { hashPassword } from "@/lib/auth/session";
import { sha256 } from "@/lib/crypto";

export const runtime = "nodejs";

const resetSchema = z.object({
  token: z.string().min(10),
  password: z.string().min(10).max(128),
});

const pwCheck = new OfflinePasswordCheckProvider();

export async function POST(req: Request) {
  await connectDB();
  const body = await req.json().catch(() => null);
  const parsed = resetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Invalid reset token or password" } },
      { status: 400 },
    );
  }

  if (pwCheck.isCommonPassword(parsed.data.password)) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Password is too common" } },
      { status: 400 },
    );
  }

  const tokenHash = sha256(parsed.data.token);
  const resetDoc = await PasswordReset.findOne({
    tokenHash,
    usedAt: null,
    expiresAt: { $gt: new Date() },
  });

  if (!resetDoc) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Reset link is invalid or expired" } },
      { status: 400 },
    );
  }

  const user = await User.findById(resetDoc.userId);
  if (!user) {
    return NextResponse.json(
      { error: { code: "not_found", message: "User not found" } },
      { status: 404 },
    );
  }

  user.passwordHash = await hashPassword(parsed.data.password);
  user.failedLoginCount = 0;
  user.lockedUntil = null;
  await user.save();

  resetDoc.usedAt = new Date();
  await resetDoc.save();

  await Session.deleteMany({ userId: user._id });

  return NextResponse.json({ ok: true });
}
