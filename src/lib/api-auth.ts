import { config } from "./env";
import { safeEqual } from "./crypto";
/** API de lecture pour le futur outil de pilotage : jeton porteur (API_READ_TOKEN), jamais exposé au navigateur. */
export function apiReadAuthorized(req: Request) {
  const h = req.headers.get("authorization") ?? "";
  return !!config.apiReadToken && config.apiReadToken.length >= 32 && safeEqual(h, `Bearer ${config.apiReadToken}`);
}
