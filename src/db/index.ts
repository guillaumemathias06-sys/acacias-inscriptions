import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

declare global {
  // eslint-disable-next-line no-var
  var __acaciasPool: Pool | undefined;
}

const pool =
  globalThis.__acaciasPool ??
  new Pool({
    connectionString: process.env.DATABASE_URL,
    max: Number(process.env.DB_POOL_MAX ?? 10),
    ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "localhost") ? undefined : { rejectUnauthorized: false },
  });
if (process.env.NODE_ENV !== "production") globalThis.__acaciasPool = pool;

export const db = drizzle(pool, { schema });
export type DB = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type DbOrTx = DB | Tx;
export { pool, schema };
