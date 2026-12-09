import { sql } from "drizzle-orm";
import type { DbOrTx } from "@/db";

/** Numérotation continue sans trou (transactionnelle) : reçus, avoirs, commandes, références. */
export async function nextNumber(tx: DbOrTx, key: string): Promise<number> {
  const r = await tx.execute<{ value: number }>(sql`
    insert into number_sequences (key, value) values (${key}, 1)
    on conflict (key) do update set value = number_sequences.value + 1
    returning value`);
  return Number(r.rows[0].value);
}
export async function formatted(tx: DbOrTx, prefix: string, year: number, pad = 6) {
  const n = await nextNumber(tx, `${prefix}-${year}`);
  return `${prefix}-${year}-${String(n).padStart(pad, "0")}`;
}
