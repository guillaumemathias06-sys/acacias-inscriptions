import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getSession, hasRole } from "@/lib/auth";
import { config } from "@/lib/env";

/** QR code d'une offre : URL publique uniquement (aucune donnée personnelle). */
export async function GET(req: Request) {
  const ctx = await getSession();
  if (!ctx?.mfaVerified || ctx.scopeHouseholdId || !hasRole(ctx, ["ADMIN", "REGISTRAR"])) return new NextResponse("Non autorisé", { status: 401 });
  const u = new URL(req.url);
  const id = u.searchParams.get("offer") ?? "";
  const code = (u.searchParams.get("c") ?? "").replace(/[^a-z0-9-]/g, "");
  const cat = ["tennis", "stages", "padel"].includes(u.searchParams.get("cat") ?? "") ? u.searchParams.get("cat")! : "";
  let target: string; let base: string;
  if (id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse("Offre invalide", { status: 400 });
    const [offer] = await db.select().from(schema.offers).where(eq(schema.offers.id, id));
    if (!offer) return new NextResponse("Offre introuvable", { status: 404 });
    target = `${config.appUrl}/offres/${offer.slug}?src=qr${code ? `&c=${code}` : ""}`;
    base = offer.slug;
  } else {
    target = `${config.appUrl}/${cat ? `offres?cat=${cat}&` : "?"}src=qr${code ? `&c=${code}` : ""}`;
    base = cat || "accueil";
  }
  const name = `qr-${base}${code ? `-${code}` : ""}`;
  const opts = { errorCorrectionLevel: "M" as const, margin: 2, color: { dark: "#0B1B3F", light: "#FFFFFF" } };
  if (u.searchParams.get("format") === "png") {
    const buf = await QRCode.toBuffer(target, { ...opts, type: "png", width: 1024 });
    return new NextResponse(new Uint8Array(buf), { headers: { "Content-Type": "image/png", "Content-Disposition": `attachment; filename="${name}.png"` } });
  }
  const svg = await QRCode.toString(target, { ...opts, type: "svg" });
  return new NextResponse(svg, { headers: { "Content-Type": "image/svg+xml", "Content-Disposition": `attachment; filename="${name}.svg"` } });
}
