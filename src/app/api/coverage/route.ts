import { handle, searchParams } from "@/lib/api";
import { queryCoverage } from "@/lib/crafting/query";

/** Data-Coverage-Report: Lücken im Datenbestand und fehlende Preise je Quelle. */
export function GET(request: Request) {
  return handle(request, () => queryCoverage(searchParams(request)));
}
