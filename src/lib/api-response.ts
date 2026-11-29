import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { ErrorLog } from "@/lib/db/models";
import { logger } from "@/lib/logger";

export function newRequestId(): string {
  return `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

export function apiError(
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
  extraHeaders?: Record<string, string>,
): NextResponse {
  return NextResponse.json(
    {
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
      requestId,
    },
    {
      status,
      headers: {
        "X-Request-Id": requestId,
        ...(extraHeaders ?? {}),
      },
    },
  );
}

export async function recordUnhandledError(
  requestId: string,
  route: string,
  err: unknown,
): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? (err.stack ?? "").slice(0, 2000) : "";
  logger.error("Unhandled route error", { requestId, route, message });
  await ErrorLog.create({
    requestId,
    route,
    message: message.slice(0, 500),
    stack,
    createdAt: new Date(),
  }).catch(() => {});
}
