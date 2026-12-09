import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { assertSameOrigin, clientIp } from "@/lib/auth";
import { jsonError } from "@/lib/api";
import { queueEmail } from "@/lib/email";
import { HttpError } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";

const input = z.object({
  offerSlug: z.string(), name: z.string().trim().min(2).max(120), email: z.string().trim().email("Email invalide"),
  phone: z.string().trim().max(30).optional(), message: z.string().trim().max(1000).optional(),
});

export async function POST(req: Request) {
  try {
    await assertSameOrigin();
    if (!(await rateLimit(`interest:${await clientIp()}`, 10, 3600))) throw new HttpError(429, "Trop de demandes.");
    const d = input.parse(await req.json());
    const [offer] = await db.select().from(schema.offers).where(eq(schema.offers.slug, d.offerSlug));
    if (!offer || offer.status !== "PUBLISHED") throw new HttpError(404, "Offre introuvable.");
    await db.transaction(async (tx) => {
      const [row] = await tx.insert(schema.interestRequests).values({ offerId: offer.id, name: d.name, email: d.email.toLowerCase(), phone: d.phone || null, message: d.message || null }).returning();
      await queueEmail(tx, { to: d.email, template: "interest_ack", dedupeKey: `interest:${row.id}`, data: { offer: offer.title } });
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return jsonError(e);
  }
}
