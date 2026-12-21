import { NextResponse } from "next/server";
import { QueryError, type Params } from "./crafting/query";

/**
 * Schutz der öffentlichen Daten-API: einfaches Fenster-Limit je Client-IP und Function-Instanz
 * plus CDN-Caching der GET-Antworten (s-maxage), sodass Wiederholungen gar nicht erst ankommen.
 * Bewusst ohne Redis o. Ä.: Die Endpunkte lesen nur gespeicherte Daten, das Limit verhindert
 * vor allem, dass einzelne Clients Rechenzeit verbrauchen.
 */
export const RATE_LIMIT = { windowMs: 60_000, max: 120 };
const hits = new Map<string, { start: number; count: number }>();

export function clientKey(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  return fwd?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

/** Gibt die Sekunden bis zum nächsten Fenster zurück, wenn das Limit erreicht ist, sonst null. */
export function rateLimited(key: string, now = Date.now()): number | null {
  const entry = hits.get(key);
  if (!entry || now - entry.start >= RATE_LIMIT.windowMs) {
    hits.set(key, { start: now, count: 1 });
    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (now - v.start >= RATE_LIMIT.windowMs) hits.delete(k);
    }
    return null;
  }
  entry.count++;
  return entry.count > RATE_LIMIT.max ? Math.ceil((entry.start + RATE_LIMIT.windowMs - now) / 1000) : null;
}

export function resetRateLimit() {
  hits.clear();
}

const CACHE_HEADERS = {
  // Preise ändern sich höchstens stündlich; die CDN-Kopie fängt Wiederholungen ab.
  "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
  "Access-Control-Allow-Origin": "*",
};

/** Führt eine Abfrage aus: Limit prüfen, Fehler als 400/500 mit Text, Erfolg als JSON. */
export async function handle(
  request: Request,
  run: () => Promise<unknown>,
  { cache = true }: { cache?: boolean } = {},
): Promise<Response> {
  const retryAfter = rateLimited(clientKey(request));
  if (retryAfter !== null) {
    return NextResponse.json(
      { error: "Zu viele Anfragen", retryAfterSeconds: retryAfter },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }
  try {
    const body = await run();
    return NextResponse.json(body, {
      headers: cache ? CACHE_HEADERS : { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" },
    });
  } catch (err) {
    if (err instanceof QueryError) {
      return NextResponse.json({ error: err.message, docs: "/openapi.json" }, { status: 400 });
    }
    console.error(err);
    return NextResponse.json({ error: "Interner Fehler" }, { status: 500 });
  }
}

export function searchParams(request: Request): Params {
  return Object.fromEntries(new URL(request.url).searchParams);
}

/** Liest einen kleinen JSON-Body (höchstens 32 KB). */
export async function jsonBody(request: Request): Promise<Params> {
  const text = await request.text();
  if (text.length > 32_768) throw new QueryError("Body zu groß (max. 32 KB)");
  try {
    const body = JSON.parse(text || "{}");
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error();
    return body as Params;
  } catch {
    throw new QueryError("Body muss ein JSON-Objekt sein");
  }
}
