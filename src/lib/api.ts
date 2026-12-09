import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { HttpError } from "./errors";

export function jsonError(e: unknown) {
  if (e instanceof HttpError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
  if (e instanceof ZodError) return NextResponse.json({ error: e.issues.map((i) => i.message).join(" "), code: "VALIDATION" }, { status: 422 });
  console.error(e);
  return NextResponse.json({ error: "Erreur inattendue. Réessayez ou contactez le club." }, { status: 500 });
}
