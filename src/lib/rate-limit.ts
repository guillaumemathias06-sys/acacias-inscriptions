import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";

/** Limitation persistante (fonctionne avec plusieurs instances). */
export async function rateLimit(key: string, max: number, windowSeconds: number) {
  const since = new Date(Date.now() - windowSeconds * 1000);
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.rateLimitHits)
    .where(and(eq(schema.rateLimitHits.key, key), gt(schema.rateLimitHits.createdAt, since)));
  if (n >= max) return false;
  await db.insert(schema.rateLimitHits).values({ key });
  if (Math.random() < 0.02) {
    await db.delete(schema.rateLimitHits).where(lt(schema.rateLimitHits.createdAt, new Date(Date.now() - 86400_000)));
  }
  return true;
}
