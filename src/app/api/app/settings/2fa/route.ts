import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticator } from "otplib";
import { User } from "@/lib/db/models";
import { getAuthContext, verifyCsrfOrigin } from "@/lib/auth/session";
import { encryptSecret, decryptSecret, randomBase62, sha256 } from "@/lib/crypto";

export const runtime = "nodejs";

const actionSchema = z.object({
  action: z.enum(["setup", "enable", "disable"]),
  code: z.string().optional(),
});

export async function POST(req: Request) {
  if (!verifyCsrfOrigin(req.headers)) {
    return NextResponse.json(
      { error: { code: "forbidden", message: "CSRF origin mismatch" } },
      { status: 403 },
    );
  }

  const ctx = await getAuthContext();
  if (!ctx) {
    return NextResponse.json(
      { error: { code: "unauthorized", message: "Authentication required" } },
      { status: 401 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Invalid action" } },
      { status: 400 },
    );
  }

  const user = await User.findById(ctx.user._id);
  if (!user) {
    return NextResponse.json({ error: { code: "not_found", message: "User not found" } }, { status: 404 });
  }

  if (parsed.data.action === "setup") {
    const secret = authenticator.generateSecret();
    user.totp.encryptedSecret = encryptSecret(secret);
    user.totp.enabled = false;
    await user.save();

    const otpauthUrl = authenticator.keyuri(user.email, "FraudGate", secret);
    return NextResponse.json({ secret, otpauthUrl });
  }

  if (parsed.data.action === "enable") {
    if (!user.totp.encryptedSecret || !parsed.data.code) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "Setup 2FA and provide a TOTP code" } },
        { status: 400 },
      );
    }
    const secret = decryptSecret(user.totp.encryptedSecret);
    if (!authenticator.verify({ token: parsed.data.code.trim(), secret })) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "Invalid TOTP code" } },
        { status: 400 },
      );
    }
    const recoveryCodes = Array.from({ length: 6 }, () => `${randomBase62(4)}-${randomBase62(4)}`);
    user.totp.enabled = true;
    user.totp.recoveryCodeHashes = recoveryCodes.map((c) => sha256(c));
    await user.save();

    return NextResponse.json({ enabled: true, recoveryCodes });
  }

  // disable
  user.totp.enabled = false;
  user.totp.encryptedSecret = null;
  user.totp.recoveryCodeHashes = [];
  await user.save();
  return NextResponse.json({ enabled: false });
}
