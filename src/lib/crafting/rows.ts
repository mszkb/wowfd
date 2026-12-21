import type { Snapshot } from "../tsm";
import { DATASET } from "./dataset";
import { priceCrate, priceLookup, priceWrit, type CrateView, type WritView } from "./pricing";

/** Felder der beiden Tabellen; die Oberfläche fragt die API mit fields=… nur danach. */
export const WRIT_FIELDS = [
  "name", "tier", "requiredItems", "writPrice", "itemsCost", "totalCost", "goldReward",
  "netCost", "reputation", "netCostPer1000Rep", "accuracy", "assumptions",
] as const;
export const CRATE_FIELDS = [
  "name", "tier", "quality", "cratePrice", "cheapestFill", "fillCost", "totalCost",
  "merchantsFavor", "costPerFavor", "accuracy", "assumptions",
] as const;

export type WritRow = Pick<WritView, "itemId" | (typeof WRIT_FIELDS)[number]>;
export type CrateRow = Pick<CrateView, "itemId" | (typeof CRATE_FIELDS)[number]>;

export interface CraftingRows {
  writs: WritRow[];
  crates: CrateRow[];
  dataUpdatedAt: string | null;
}

const pickFields = <T extends object, K extends keyof T>(row: T, keys: readonly K[]) =>
  Object.fromEntries((["itemId", ...keys] as (keyof T)[]).map((k) => [k, row[k]])) as Pick<T, K>;

/** Tabellenzeilen aus einem bereits geladenen TSM-Snapshot (serverseitiges Rendern der Seite). */
export function craftingRowsFromSnapshot(snapshot: Snapshot): CraftingRows {
  const prices = priceLookup(snapshot, "tsm", "marketValue");
  return {
    writs: DATASET.writs.map((w) => pickFields(priceWrit(w, prices, DATASET.factions), WRIT_FIELDS) as WritRow),
    crates: DATASET.crates.map((c) => pickFields(priceCrate(c, prices, DATASET.factions), CRATE_FIELDS) as CrateRow),
    dataUpdatedAt: snapshot.tsmUpdatedAt,
  };
}
