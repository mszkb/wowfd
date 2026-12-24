import type { Snapshot } from "../tsm";
import { DATASET, ENCHANTS } from "./dataset";
import {
  priceCrate, priceEnchant, priceLookup, priceWrit,
  type CrateView, type EnchantView, type WritView,
} from "./pricing";

/** Felder der Tabellen; die Oberfläche fragt die API mit fields=… nur danach. */
export const WRIT_FIELDS = [
  "name", "tier", "requiredItems", "writPrice", "itemsCost", "totalCost", "goldReward",
  "netCost", "reputation", "netCostPer1000Rep", "accuracy", "assumptions",
] as const;
export const CRATE_FIELDS = [
  "name", "tier", "quality", "cratePrice", "cheapestFill", "fillCost", "totalCost",
  "merchantsFavor", "costPerFavor", "accuracy", "assumptions",
] as const;

export const ENCHANT_FIELDS = [
  "name", "slots", "effect", "roles", "skill", "formula", "formulaPrice", "materials",
  "materialCost", "accuracy", "assumptions", "unconfirmed",
] as const;

export type WritRow = Pick<WritView, "itemId" | (typeof WRIT_FIELDS)[number]>;
export type CrateRow = Pick<CrateView, "itemId" | (typeof CRATE_FIELDS)[number]>;

export type EnchantRow = Pick<EnchantView, "itemId" | (typeof ENCHANT_FIELDS)[number]>;

export interface CraftingRows {
  writs: WritRow[];
  crates: CrateRow[];
  enchants: EnchantRow[];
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
    enchants: ENCHANTS.enchants.map((e) => pickFields(priceEnchant(e, prices, ENCHANTS.verifiedAt), ENCHANT_FIELDS) as EnchantRow),
    dataUpdatedAt: snapshot.tsmUpdatedAt,
  };
}
