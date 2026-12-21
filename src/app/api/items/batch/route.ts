import { handle, jsonBody } from "@/lib/api";
import { queryItems } from "@/lib/crafting/query";

/** Wie GET /api/items, aber mit JSON-Body: {"ids":[2447,765],"region":"eu"}. */
export function POST(request: Request) {
  return handle(request, async () => queryItems(await jsonBody(request)), { cache: false });
}
