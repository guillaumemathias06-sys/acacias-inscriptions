import { NextResponse } from "next/server";
import { assertSameOrigin, logout } from "@/lib/auth";
import { config } from "@/lib/env";

export async function POST() {
  try { await assertSameOrigin(); } catch { return new NextResponse("Origine refusée", { status: 403 }); }
  await logout();
  return NextResponse.redirect(`${config.appUrl}/`, 303);
}
