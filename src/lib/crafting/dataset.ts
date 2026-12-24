import data from "@/data/crafting.json";
import enchantData from "@/data/enchants.json";
import type { CraftingDataset, EnchantDataset } from "./types";

/** Importierter Datenbestand (scripts/import-crafting.mts); zur Laufzeit nur gelesen. */
export const DATASET = data as unknown as CraftingDataset;

/** Von Hand geprüfte Verzauberungen mit Rollen, Formelquelle und Reagenzien. */
export const ENCHANTS = enchantData as EnchantDataset;

/** Handelbare Items der Verzauberungen: Formeln und Reagenzien, die nicht beim Aufheben binden. */
const enchantItems = new Map(
  ENCHANTS.enchants.flatMap((e) => [
    ...(e.formula.bindsOnPickup === false ? [[e.itemId, `Formula: ${e.name}`] as const] : []),
    ...e.materials.filter((m) => !m.bindsOnPickup).map((m) => [m.itemId, m.name] as const),
  ]),
);

/**
 * Alle Items, deren Preise für Writs, Kisten und Verzauberungen gebraucht werden: Writs, Kisten,
 * benötigte Items, Füllungen, versiegelte Writs, Formeln und Reagenzien. Werden zusätzlich zu den
 * Kategorien mitgespeichert.
 */
export const CRAFTING_ITEM_IDS: readonly number[] = [
  ...new Set(
    [
      ...DATASET.writs.flatMap((w) => [w.itemId, ...w.requiredItems.map((r) => r.itemId)]),
      ...DATASET.crates.flatMap((c) => [c.itemId, ...c.fillOptions.map((r) => r.itemId)]),
      ...DATASET.sealedWrits.map((s) => s.itemId),
      ...enchantItems.keys(),
    ].filter((id): id is number => id !== null),
  ),
].sort((a, b) => a - b);

export function craftingItemName(itemId: number): string | undefined {
  return DATASET.items[String(itemId)] ?? enchantItems.get(itemId);
}
