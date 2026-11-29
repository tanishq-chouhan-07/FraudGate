import { z } from "zod";
import net from "node:net";

const FORBIDDEN_KEYS = new Set(["password", "cardnumber", "pan", "cvv"]);

export function passesLuhn(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function findSensitiveField(obj: unknown, path = ""): string | null {
  if (obj === null || obj === undefined) return null;
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      const found = findSensitiveField(obj[i], `${path}[${i}]`);
      if (found) return found;
    }
    return null;
  }
  if (typeof obj === "object") {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const currPath = path ? `${path}.${k}` : k;
      if (FORBIDDEN_KEYS.has(k.toLowerCase())) {
        return currPath;
      }
      const found = findSensitiveField(v, currPath);
      if (found) return found;
    }
    return null;
  }
  if (typeof obj === "string") {
    const stripped = obj.replace(/[\s-]/g, "");
    if (/^\d{13,19}$/.test(stripped) && passesLuhn(stripped)) {
      return path || "value";
    }
  }
  return null;
}

export const eventInputSchema = z
  .object({
    type: z.enum(["signup", "login", "payment"]),
    externalUserId: z.string().min(1).max(128),
    ip: z.string().refine((val) => net.isIP(val) !== 0, "Invalid IPv4 or IPv6 address"),
    email: z.string().email().max(320).optional(),
    deviceId: z.string().min(1).max(256).optional(),
    userAgent: z.string().max(512).optional(),
    occurredAt: z
      .string()
      .datetime()
      .optional()
      .refine((val) => {
        if (!val) return true;
        const dt = new Date(val).getTime();
        const now = Date.now();
        return dt >= now - 24 * 60 * 60 * 1000 && dt <= now + 5 * 60 * 1000;
      }, "occurredAt must not be older than 24 hours"),
    login: z
      .object({
        success: z.boolean(),
      })
      .optional(),
    payment: z
      .object({
        amount: z.number().nonnegative(),
        currency: z.string().length(3).transform((s) => s.toUpperCase()),
        status: z.enum(["attempted", "succeeded", "failed"]),
        cardFingerprint: z.string().min(1).max(128).optional(),
        billingCountry: z
          .string()
          .length(2)
          .transform((s) => s.toUpperCase())
          .optional(),
      })
      .optional(),
    signals: z
      .object({
        passwordCommon: z.boolean().optional(),
      })
      .optional(),
    metadata: z
      .record(z.union([z.string(), z.number(), z.boolean()]))
      .optional()
      .refine((val) => {
        if (!val) return true;
        return Buffer.byteLength(JSON.stringify(val), "utf8") <= 2048;
      }, "metadata must be at most 2 KB"),
  })
  .superRefine((data, ctx) => {
    if (data.type === "signup" && !data.email) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["email"],
        message: "email is required for signup events",
      });
    }
    if (data.type === "login" && !data.login) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["login"],
        message: "login.success is required for login events",
      });
    }
    if (data.type === "payment" && !data.payment) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["payment"],
        message: "payment object is required for payment events",
      });
    }
  });

export type EventInput = z.infer<typeof eventInputSchema>;

export const eventFeedbackSchema = z.object({
  outcome: z.enum(["fraud", "legit"]),
  note: z.string().max(1000).optional(),
});
