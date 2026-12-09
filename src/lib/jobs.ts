import { eq, sql } from "drizzle-orm";
import { db, schema, type DbOrTx } from "@/db";

export async function enqueueJob(tx: DbOrTx, type: string, payload: Record<string, unknown>, opts: { dedupeKey?: string; runAt?: Date; maxAttempts?: number } = {}) {
  await tx.insert(schema.jobs)
    .values({ type, payload, dedupeKey: opts.dedupeKey ?? null, runAt: opts.runAt ?? new Date(), maxAttempts: opts.maxAttempts ?? 5 })
    .onConflictDoNothing();
}

type Handler = (payload: Record<string, unknown>) => Promise<void>;
const handlers = new Map<string, Handler>();
export function registerJob(type: string, h: Handler) {
  handlers.set(type, h);
}

/** Traite les tâches dues. Sûr en parallèle (SKIP LOCKED) ; reprise après erreur avec délai croissant. */
export async function runDueJobs(limit = 20) {
  const claimed = await db.execute<{ id: string; type: string; payload: Record<string, unknown>; attempts: number; max_attempts: number }>(sql`
    update jobs set status = 'running', locked_at = now(), attempts = attempts + 1, updated_at = now()
    where id in (
      select id from jobs
      where (status = 'pending' and run_at <= now())
         or (status = 'running' and locked_at < now() - interval '10 minutes')
      order by run_at limit ${limit} for update skip locked)
    returning id, type, payload, attempts, max_attempts`);
  let done = 0;
  for (const job of claimed.rows) {
    const h = handlers.get(job.type);
    try {
      if (!h) throw new Error(`Aucun gestionnaire pour ${job.type}`);
      await h(job.payload);
      await db.update(schema.jobs).set({ status: "done", lockedAt: null, lastError: null }).where(eq(schema.jobs.id, job.id));
      done++;
    } catch (e) {
      const failed = job.attempts >= job.max_attempts;
      const delayMin = Math.min(60, 2 ** job.attempts);
      await db.update(schema.jobs).set({
        status: failed ? "failed" : "pending",
        lockedAt: null,
        lastError: String(e instanceof Error ? e.message : e).slice(0, 1000),
        runAt: new Date(Date.now() + delayMin * 60_000),
      }).where(eq(schema.jobs.id, job.id));
      console.error(`[job] ${job.type} ${job.id} échec (tentative ${job.attempts})`, e instanceof Error ? e.message : e);
    }
  }
  return { claimed: claimed.rows.length, done };
}
