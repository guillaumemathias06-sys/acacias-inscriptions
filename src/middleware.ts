import { NextResponse, type NextRequest } from "next/server";

/**
 * Provenance : un visiteur arrivé par un lien de campagne (?c=…), un QR (?src=qr) ou une publicité (utm_campaign)
 * garde cette provenance 30 jours, même s'il navigue avant de s'inscrire. Aucune donnée personnelle.
 */
export function middleware(req: NextRequest) {
  const u = req.nextUrl;
  const c = (u.searchParams.get("c") ?? u.searchParams.get("utm_campaign") ?? "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 60);
  const src = u.searchParams.get("src") === "qr" ? "qr" : u.searchParams.get("src") ? "link" : "";
  if (!c && !src) return NextResponse.next();
  const res = NextResponse.next();
  res.cookies.set("acacias_src", JSON.stringify({ c: c || undefined, src: src || undefined }), { maxAge: 30 * 86400, sameSite: "lax", path: "/", httpOnly: true });
  return res;
}
export const config = { matcher: ["/", "/offres/:path*"] };
