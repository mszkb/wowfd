import { handle, searchParams } from "@/lib/api";
import { queryWrits } from "@/lib/crafting/query";

/** Alle Craftsman's Writs mit Preisen und berechneten Kosten (siehe /openapi.json). */
export function GET(request: Request) {
  return handle(request, () => queryWrits(searchParams(request)));
}
