import { NextResponse } from "next/server";
import { config } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { tick } from "@/lib/tasks";

/** Déclencheur externe (cron de l'hébergeur) : Authorization: Bearer CRON_SECRET. Le worker `npm run worker` fait de même en continu. */
async function handle(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  if (!config.cronSecret || !safeEqual(auth, `Bearer ${config.cronSecret}`)) return new NextResponse("Non autorisé", { status: 401 });
  const n = await tick();
  return NextResponse.json({ processed: n });
}

export const POST = handle;
export const GET = handle; // Vercel Cron / pg_cron
export const maxDuration = 60;
