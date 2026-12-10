import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { accessibleHouseholdIds, assertSameOrigin, clientIp, createSession, getSession, setSessionCookie } from "@/lib/auth";
import { jsonError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { HttpError } from "@/lib/errors";
import { createFamilyRegistrations, familyRegistrationInput } from "@/lib/registration";
import { config } from "@/lib/env";
import { db } from "@/db";
import { queueEmail } from "@/lib/email";

/** Inscription d'un ou plusieurs participants. Sans session : création du compte (email + mot de passe). */
export async function POST(req: Request) {
  try {
    await assertSameOrigin();
    const ip = await clientIp();
    if (!(await rateLimit(`reg:${ip}`, 20, 3600))) throw new HttpError(429, "Trop de tentatives. Réessayez dans un moment.");
    const input = familyRegistrationInput.parse(await req.json());
    // Provenance mémorisée (lien de campagne, QR, publicité) si la page ne l'a pas transmise
    if (!input.source.campaign || !input.source.src) {
      try {
        const saved = JSON.parse((await cookies()).get("acacias_src")?.value ?? "{}");
        input.source = { src: input.source.src ?? (saved.src === "qr" ? "qr" : saved.src ? "link" : undefined), campaign: input.source.campaign ?? saved.c };
      } catch { /* cookie illisible */ }
    }
    const ctx = await getSession();
    const isStaff = !!ctx?.user.staffRole && ctx.mfaVerified && !ctx.scopeHouseholdId && input.source.src === "club";
    const householdIds = isStaff ? [] : await accessibleHouseholdIds(ctx);
    const userId = ctx && !ctx.scopeHouseholdId && !isStaff ? ctx.user.id : null;
    const r = await createFamilyRegistrations(input, { householdIds, userId, staffUserId: isStaff ? ctx!.user.id : null, ip });
    if (r.createdUserId) {
      const { token } = await createSession(r.createdUserId);
      await setSessionCookie(token);
      const email = input.guardian?.email ?? input.participants[0].participant.email!;
      await queueEmail(db, { to: email, template: "welcome", dedupeKey: `welcome:${r.createdUserId}`, data: { url: `${config.appUrl}/compte/connexion` } });
    }
    return NextResponse.json({ registrationIds: r.registrations.map((x) => x.registrationId), next: r.next });
  } catch (e) {
    return jsonError(e);
  }
}
