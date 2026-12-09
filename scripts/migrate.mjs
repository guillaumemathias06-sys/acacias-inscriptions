// Migrations + catalogue initial (idempotent), en JavaScript pur : aucun outil de compilation requis au build.
import { readFileSync } from "node:fs";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!url) {
  console.error("✕ DATABASE_URL / DIRECT_URL absent : ajoutez-les dans Vercel → Settings → Environment Variables.");
  process.exit(1);
}
let host = "?";
try { const u = new URL(url); host = `${u.username}@${u.hostname}:${u.port}`; } catch { console.error("✕ Adresse de base illisible (caractère spécial dans le mot de passe ?)."); process.exit(1); }
console.log(`→ Base : ${host}`);
const local = /localhost|127\.0\.0\.1/.test(url);
const pool = new pg.Pool({ connectionString: url, max: 1, ssl: local ? undefined : { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
try {
  await pool.query("select 1");
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  console.log("✓ Migrations appliquées.");
  const { rows } = await pool.query("select count(*)::int as n from offers");
  if (rows[0].n === 0) {
    await pool.query(readFileSync("./drizzle/seed-catalogue.sql", "utf8"));
    console.log("✓ Catalogue initial importé (brouillon).");
  } else console.log(`✓ Catalogue déjà présent (${rows[0].n} offres).`);
} catch (e) {
  console.error(`✕ Erreur base (${host}) : ${e.code ?? ""} ${e.message}`);
  if (/password authentication/i.test(e.message)) console.error("  → Mot de passe incorrect dans l'adresse.");
  if (/ENOTFOUND|EHOSTUNREACH|ENETUNREACH/.test(String(e.code))) console.error("  → Hôte injoignable : utilisez l'adresse « pooler » (pas « Direct connection »).");
  process.exit(1);
} finally {
  await pool.end().catch(() => {});
}
