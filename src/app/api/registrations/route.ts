import { NextResponse } from "next/server";
import { accessibleHouseholdIds, assertSameOrigin, clientIp, createSession, getSession, setSessionCookie } from "@/lib/auth";
import { jsonError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { HttpError } from "@/lib/errors";
import { createRegistration, registrationInput } from "@/lib/registration";
import { findOrCreateUser } from "@/lib/auth-core";
import { db } from "@/db";

export async function POST(req: Request) {
  try {
    await assertSameOrigin();
    const ip = await clientIp();
    if (!(await rateLimit(`reg:${ip}`, 20, 3600))) throw new HttpError(429, "Trop de tentatives. Réessayez dans un moment.");
    const input = registrationInput.parse(await req.json());
    const ctx = await getSession();
    const isStaff = !!ctx?.user.staffRole && ctx.mfaVerified && !ctx.scopeHouseholdId && input.source.src === "club";
    const householdIds = isStaff ? [] : await accessibleHouseholdIds(ctx);
    const r = await createRegistration(input, { householdIds, staffUserId: isStaff ? ctx!.user.id : null, ip });
    if (!ctx && !isStaff) {
      // Session « invitée » limitée au foyer qui vient d'être créé (paiement, 2e enfant sans ressaisie)
      const user = await findOrCreateUser(db, r.contactEmail);
      const { token } = await createSession(user.id, { scopeHouseholdId: r.householdId });
      await setSessionCookie(token);
    }
    return NextResponse.json({ registrationId: r.registrationId, reference: r.reference, next: r.next });
  } catch (e) {
    return jsonError(e);
  }
}
