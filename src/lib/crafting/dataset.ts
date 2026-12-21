import data from "@/data/crafting.json";
import type { CraftingDataset } from "./types";

/** Importierter Datenbestand (scripts/import-crafting.mts); zur Laufzeit nur gelesen. */
export const DATASET = data as unknown as CraftingDataset;

/**
 * Alle Items, deren Preise für Writs und Kisten gebraucht werden: Writs, Kisten, benötigte
 * Items, Füllungen und versiegelte Writs. Werden zusätzlich zu den Kategorien mitgespeichert.
 */
export const CRAFTING_ITEM_IDS: readonly number[] = [
  ...new Set(
    [
      ...DATASET.writs.flatMap((w) => [w.itemId, ...w.requiredItems.map((r) => r.itemId)]),
      ...DATASET.crates.flatMap((c) => [c.itemId, ...c.fillOptions.map((r) => r.itemId)]),
      ...DATASET.sealedWrits.map((s) => s.itemId),
    ].filter((id): id is number => id !== null),
  ),
].sort((a, b) => a - b);

export function craftingItemName(itemId: number): string | undefined {
  return DATASET.items[String(itemId)];
}
