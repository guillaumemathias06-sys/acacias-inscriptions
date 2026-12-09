import { NextResponse } from "next/server";
import { config } from "@/lib/env";
import { stripeClient } from "@/lib/payments/stripe";
import { processStripeEvent } from "@/lib/payments/webhook";

export const runtime = "nodejs";

/** Seule source de confirmation des paiements Stripe : webhook à signature vérifiée. */
export async function POST(req: Request) {
  if (!config.stripeWebhookSecret || !config.stripeSecretKey) return new NextResponse("Non configuré", { status: 503 });
  const sig = req.headers.get("stripe-signature");
  const body = await req.text();
  let event;
  try {
    event = stripeClient().webhooks.constructEvent(body, sig ?? "", config.stripeWebhookSecret);
  } catch {
    return new NextResponse("Signature invalide", { status: 400 });
  }
  try {
    const r = await processStripeEvent(event);
    return NextResponse.json({ received: true, result: r });
  } catch (e) {
    console.error("[stripe webhook]", event.type, e instanceof Error ? e.message : e);
    return new NextResponse("Erreur de traitement", { status: 500 }); // Stripe retentera
  }
}
