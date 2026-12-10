/** Crée (ou promeut) un administrateur et affiche un lien de connexion à usage unique (30 min). */
import { db, pool, schema } from "../src/db";
import { createLoginToken } from "../src/lib/auth-core";
import { config } from "../src/lib/env";

async function main() {
  const email = (process.argv[2] ?? "").trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) { console.error("Usage : npm run admin:create -- prenom.nom@club.fr"); process.exit(1); }
  await db.insert(schema.users).values({ email, staffRole: "ADMIN" }).onConflictDoUpdate({ target: schema.users.email, set: { staffRole: "ADMIN", disabledAt: null } });
  const token = await createLoginToken(email, "/admin/mfa", "reset", 24 * 60);
  console.log(`Administrateur : ${email}\nLien pour choisir le mot de passe (24 h, usage unique) :\n${config.appUrl}/compte/reinitialiser?jeton=${token}\nÀ la 1re connexion, configurez l'application d'authentification (TOTP).`);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
