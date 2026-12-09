import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

// DIRECT_URL (connexion directe ou pooler en mode session) pour les migrations ; sinon DATABASE_URL.
const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL manquant"); process.exit(1); }
const pool = new Pool({ connectionString: url, max: 1, ssl: /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false } });
migrate(drizzle(pool), { migrationsFolder: "./drizzle" })
  .then(() => { console.log("Migrations appliquées."); return pool.end(); })
  .catch((e) => { console.error(e); process.exit(1); });
