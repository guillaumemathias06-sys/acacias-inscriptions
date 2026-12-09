/** Worker persistant : réservations expirées, listes d'attente, prélèvements d'échéances, relances, emails. */
import { pool } from "../src/db";
import { tick } from "../src/lib/tasks";

const INTERVAL = Number(process.env.WORKER_INTERVAL_SECONDS ?? 60) * 1000;
let stopping = false;
process.on("SIGTERM", () => { stopping = true; });
process.on("SIGINT", () => { stopping = true; });

(async () => {
  console.log(`[worker] démarré (intervalle ${INTERVAL / 1000} s)`);
  while (!stopping) {
    try {
      const n = await tick();
      if (n) console.log(`[worker] ${n} tâche(s) traitée(s)`);
    } catch (e) {
      console.error("[worker] erreur", e instanceof Error ? e.message : e); // reprise au prochain tour
    }
    await new Promise((r) => setTimeout(r, INTERVAL));
  }
  await pool.end();
  console.log("[worker] arrêté");
})();
