import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectDB } from "@/lib/db/connection";
import { WorkerHeartbeat } from "@/lib/db/models";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const startedAt = Date.now();
  let mongoStatus: "ok" | "error" = "error";
  let workerStatus: "ok" | "stale" | "unknown" = "unknown";
  let lastBeatAt: string | null = null;

  try {
    await connectDB();
    if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
      await mongoose.connection.db.admin().ping();
      mongoStatus = "ok";
    }

    const beat = await WorkerHeartbeat.findOne({ workerId: "main" }).lean();
    if (beat) {
      lastBeatAt = new Date(beat.lastBeatAt).toISOString();
      const ageMs = Date.now() - new Date(beat.lastBeatAt).getTime();
      workerStatus = ageMs < 120_000 ? "ok" : "stale";
    }
  } catch {
    mongoStatus = "error";
  }

  const healthy = mongoStatus === "ok";
  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      mongo: mongoStatus,
      worker: workerStatus,
      workerLastBeatAt: lastBeatAt,
      latencyMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    },
    { status: healthy ? 200 : 503 },
  );
}
