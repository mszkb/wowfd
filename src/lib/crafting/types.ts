/**
 * Datenbestand für Craftsman's Writs und Waylaid Crates (src/data/crafting.json).
 * Erzeugt von scripts/import-crafting.mts; fehlende Werte sind null und stehen in `issues`.
 */

export const TIERS = ["apprentice", "journeyman", "expert", "artisan"] as const;
export type Tier = (typeof TIERS)[number];
export type Side = "horde" | "alliance";

export interface ItemRef {
  /** null, wenn der Name keinem Item eindeutig zugeordnet werden konnte. */
  itemId: number | null;
  name: string;
  /** Stückzahl; null = von keiner Quelle belegt. */
  quantity: number | null;
}

export interface ReputationReward {
  factionId: number;
  value: number;
}

export interface TurnIn {
  npc: string;
  zone: string;
  x: number | null;
  y: number | null;
}

export interface Provenance {
  /** IDs aus `sources` bzw. "override". */
  sources: string[];
  /** Datum (YYYY-MM-DD), an dem die Werte zuletzt aus der Quelle gelesen wurden. */
  verifiedAt: string;
  /** Felder ohne belegten Wert. */
  missing: string[];
  /** Felder, deren Wert nur aus einer einzelnen Quelle oder aus unbestätigten Spielerberichten stammt. */
  unconfirmed: string[];
}

export interface Writ extends Provenance {
  itemId: number;
  questId: number | null;
  name: string;
  tier: Tier | null;
  requiredLevel: number | null;
  requiredItems: ItemRef[];
  reputation: ReputationReward[];
  /** Goldbelohnung in Kupfer; null = unbekannt. */
  goldReward: number | null;
  turnIn: Partial<Record<Side, TurnIn>> | null;
  repeatable: boolean | null;
  prerequisites: { minLevel: number | null; notes: string[] };
}

export interface Crate extends Provenance {
  itemId: number;
  name: string;
  tier: Tier | null;
  /** Herbs, Ore, Fabrics, … (Rest des Namens nach der Stufe). */
  category: string;
  quality: string | null;
  requiredLevel: number | null;
  /** Gefüllte Kiste, die abgegeben wird (aus Stufe und Qualität abgeleitet). */
  sealedCrateItemId: number | null;
  /** Alternativen: eine beliebige Füllung genügt. */
  fillOptions: ItemRef[];
  merchantsFavor: number | null;
  goldReward: number | null;
  /** null = unbekannt, [] = belegt: keine Rufbelohnung. */
  reputation: ReputationReward[] | null;
  turnIn: Partial<Record<Side, TurnIn>> | null;
  repeatable: boolean | null;
  /** Einschränkungen und Hinweise (z. B. Bindung der gefüllten Kiste). */
  notes: string[];
}

export interface SealedWrit {
  itemId: number;
  name: string;
  tier: Tier | null;
  requiredLevel: number | null;
}

export interface SealedCrate {
  itemId: number;
  name: string;
  tier: string | null;
  quality: string | null;
  /** Laut Blizzard-API beim Aufheben gebunden (nicht handelbar); null = unbekannt. */
  bindsOnPickup: boolean | null;
}

export interface Issue {
  severity: "error" | "warning" | "info";
  code: string;
  /** z. B. "writ:264015" oder "crate:248682". */
  subject: string;
  message: string;
}

export interface Source {
  id: string;
  name: string;
  url: string;
  usedFor: string;
}

export interface CraftingDataset {
  schemaVersion: 1;
  importedAt: string;
  sources: Source[];
  factions: { id: number; name: string; side: Side }[];
  writs: Writ[];
  crates: Crate[];
  sealedWrits: SealedWrit[];
  sealedCrates: SealedCrate[];
  /** Namen aller referenzierten Items. */
  items: Record<string, string>;
  issues: Issue[];
}
