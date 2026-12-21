import { NextResponse } from "next/server";
import { clientKey, rateLimited } from "@/lib/api";
import { handleRpc } from "@/lib/mcp";

/**
 * Read-only MCP-Endpunkt (Streamable HTTP, zustandslos, JSON statt SSE).
 * Einbinden z. B. mit: claude mcp add --transport http wowfd https://<host>/api/mcp
 */
export async function POST(request: Request) {
  const retryAfter = rateLimited(clientKey(request));
  if (retryAfter !== null) {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32000, message: "Zu viele Anfragen" } },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 65_536) throw new Error("too large");
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  const messages = Array.isArray(body) ? body.slice(0, 20) : [body];
  const replies = (await Promise.all(messages.map((m) => handleRpc(m as never)))).filter((r) => r !== null);
  if (replies.length === 0) return new Response(null, { status: 202 });
  return NextResponse.json(Array.isArray(body) ? replies : replies[0], {
    headers: { "Cache-Control": "no-store" },
  });
}

/** Kein Server-Sent-Events-Stream: der Server sendet nie von sich aus. */
export function GET() {
  return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}
