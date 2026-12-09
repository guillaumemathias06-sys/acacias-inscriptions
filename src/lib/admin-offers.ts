import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { audit } from "./audit";
import { publicationIssues } from "./catalog";
import { HttpError } from "./errors";

export async function publishOffer(offerId: string, actorId: string) {
  return db.transaction(async (tx) => {
    const issues = await publicationIssues(tx, offerId);
    if (issues.length) throw new HttpError(422, "Publication bloquée : " + issues.join(" "), "INCOMPLETE");
    const [before] = await tx.select().from(schema.offers).where(eq(schema.offers.id, offerId));
    await tx.update(schema.offers).set({ status: "PUBLISHED" }).where(eq(schema.offers.id, offerId));
    await audit(tx, { actorId, action: "offer.publish", entity: "offer", entityId: offerId, before: { status: before.status }, after: { status: "PUBLISHED" } });
  });
}

export async function setOfferStatus(offerId: string, status: "DRAFT" | "UNPUBLISHED" | "ARCHIVED", actorId: string, note?: string) {
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(schema.offers).where(eq(schema.offers.id, offerId));
    if (!before) throw new HttpError(404, "Offre introuvable");
    await tx.update(schema.offers).set({ status, archivedNote: status === "ARCHIVED" ? note ?? before.archivedNote : before.archivedNote }).where(eq(schema.offers.id, offerId));
    await audit(tx, { actorId, action: `offer.${status.toLowerCase()}`, entity: "offer", entityId: offerId, before: { status: before.status }, after: { status } });
  });
}

/** Suppression définitive : uniquement un brouillon sans inscription ni paiement. Sinon, archiver. */
export async function deleteDraftOffer(offerId: string, actorId: string) {
  await db.transaction(async (tx) => {
    const [o] = await tx.select().from(schema.offers).where(eq(schema.offers.id, offerId)).for("update");
    if (!o) throw new HttpError(404, "Offre introuvable");
    if (o.status !== "DRAFT") throw new HttpError(409, "Seul un brouillon peut être supprimé. Archivez l'offre pour conserver l'historique.");
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.registrations).where(eq(schema.registrations.offerId, offerId));
    if (n > 0) throw new HttpError(409, "Offre liée à des inscriptions : archivez-la au lieu de la supprimer.");
    const variants = await tx.select({ id: schema.offerVariants.id }).from(schema.offerVariants).where(eq(schema.offerVariants.offerId, offerId));
    const groups = await tx.select({ id: schema.groups.id }).from(schema.groups).where(eq(schema.groups.offerId, offerId));
    for (const g of groups) {
      await tx.delete(schema.groupVariants).where(eq(schema.groupVariants.groupId, g.id));
      await tx.delete(schema.activitySessions).where(eq(schema.activitySessions.groupId, g.id));
    }
    await tx.delete(schema.groups).where(eq(schema.groups.offerId, offerId));
    for (const v of variants) await tx.delete(schema.priceVersions).where(eq(schema.priceVersions.variantId, v.id));
    await tx.delete(schema.offerVariants).where(eq(schema.offerVariants.offerId, offerId));
    await tx.delete(schema.offerOptions).where(eq(schema.offerOptions.offerId, offerId));
    await tx.delete(schema.paymentPlanOptions).where(eq(schema.paymentPlanOptions.offerId, offerId));
    await tx.delete(schema.campaigns).where(eq(schema.campaigns.offerId, offerId));
    await tx.delete(schema.interestRequests).where(eq(schema.interestRequests.offerId, offerId));
    await tx.delete(schema.offers).where(eq(schema.offers.id, offerId));
    await audit(tx, { actorId, action: "offer.delete_draft", entity: "offer", entityId: offerId, before: { slug: o.slug, title: o.title } });
  });
}

/** Nouveau tarif : nouvelle version datée. Les inscriptions engagées gardent leur instantané. */
export async function changePrice(variantId: string, amountCents: number | null, actorId: string, validFrom = new Date()) {
  await db.transaction(async (tx) => {
    const [prev] = await tx.select().from(schema.priceVersions).where(eq(schema.priceVersions.variantId, variantId)).orderBy(sql`valid_from desc`).limit(1);
    await tx.insert(schema.priceVersions).values({ variantId, amountCents, validFrom, createdById: actorId, source: "Administration" });
    await audit(tx, { actorId, action: "price.change", entity: "offer_variant", entityId: variantId, before: { amountCents: prev?.amountCents ?? null }, after: { amountCents, validFrom } });
  });
}

/** Duplique une offre (variantes, prix courants, options, échéanciers) en brouillon. */
export async function duplicateOffer(offerId: string, actorId: string) {
  return db.transaction(async (tx) => {
    const [o] = await tx.select().from(schema.offers).where(eq(schema.offers.id, offerId));
    if (!o) throw new HttpError(404, "Offre introuvable");
    const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = o;
    let slug = `${o.slug}-copie`;
    for (let i = 2; (await tx.select({ id: schema.offers.id }).from(schema.offers).where(eq(schema.offers.slug, slug))).length; i++) slug = `${o.slug}-copie-${i}`;
    const [copy] = await tx.insert(schema.offers).values({ ...rest, slug, title: `${o.title} (copie)`, status: "DRAFT" }).returning();
    const variants = await tx.select().from(schema.offerVariants).where(eq(schema.offerVariants.offerId, offerId));
    for (const v of variants) {
      const { id, createdAt: _a, updatedAt: _b, ...vr } = v;
      const [nv] = await tx.insert(schema.offerVariants).values({ ...vr, offerId: copy.id }).returning();
      const [p] = await tx.select().from(schema.priceVersions).where(and(eq(schema.priceVersions.variantId, id))).orderBy(sql`valid_from desc`).limit(1);
      if (p) await tx.insert(schema.priceVersions).values({ variantId: nv.id, amountCents: p.amountCents, source: `Copie de ${o.slug}`, createdById: actorId });
    }
    for (const op of await tx.select().from(schema.offerOptions).where(eq(schema.offerOptions.offerId, offerId))) {
      const { id: _x, createdAt: _y, updatedAt: _z, ...r } = op;
      await tx.insert(schema.offerOptions).values({ ...r, offerId: copy.id });
    }
    for (const pl of await tx.select().from(schema.paymentPlanOptions).where(eq(schema.paymentPlanOptions.offerId, offerId))) {
      const { id: _x, createdAt: _y, ...r } = pl;
      await tx.insert(schema.paymentPlanOptions).values({ ...r, offerId: copy.id });
    }
    await audit(tx, { actorId, action: "offer.duplicate", entity: "offer", entityId: copy.id, after: { from: offerId } });
    return copy;
  });
}
