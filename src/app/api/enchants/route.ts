import { handle, searchParams } from "@/lib/api";
import { queryEnchants } from "@/lib/crafting/query";

/** Verzauberungen je Rolle mit Formelquelle, Reagenzien und Materialkosten (siehe /openapi.json). */
export function GET(request: Request) {
  return handle(request, () => queryEnchants(searchParams(request)));
}
