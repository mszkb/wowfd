import { handle, searchParams } from "@/lib/api";
import { queryCrates } from "@/lib/crafting/query";

/** Alle Waylaid Crates mit Füllungen, Preisen und Kosten (siehe /openapi.json). */
export function GET(request: Request) {
  return handle(request, () => queryCrates(searchParams(request)));
}
