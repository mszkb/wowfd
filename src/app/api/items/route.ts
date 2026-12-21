import { handle, searchParams } from "@/lib/api";
import { queryItems } from "@/lib/crafting/query";

/** Preise mehrerer Items: /api/items?ids=2447,765 (bis 500 IDs, dedupliziert). */
export function GET(request: Request) {
  return handle(request, () => queryItems(searchParams(request)));
}
