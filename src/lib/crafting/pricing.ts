/**
 * Preisberechnung für Writs, Waylaid Crates und Verzauberungen aus einem vorhandenen Snapshot.
 * Rein und synchron: keine Netzwerkzugriffe, ein Snapshot reicht für beliebig viele Writs.
 * Alle Geldbeträge in Kupfer (10.000 Kupfer = 1 Gold).
 */
import type { SourceKey } from "../sources";
import type { Snapshot } from "../tsm";
import type { Crate, CraftingDataset, Enchant, ItemRef, Side, Writ } from "./types";

/**
 * ok: Preis vorhanden.
 * no_listings: Item wird verfolgt, im Auktionshaus aber gerade nicht angeboten (nur Blizzard).
 * no_price_data: Quelle hat für das Item keine Statistik bzw. keinen Wert im gewählten Feld.
 * not_in_snapshot: Item war beim Abruf nicht verfolgt oder es gibt keinen Snapshot.
 */
export type PriceStatus = "ok" | "no_listings" | "no_price_data" | "not_in_snapshot";

export interface PriceInfo {
  itemId: number;
  price: number | null;
  status: PriceStatus;
  /** Angebotene Menge (nur Blizzard). */
  available?: number;
}

export const PRICE_FIELDS: Record<SourceKey, readonly string[]> = {
  tsm: ["marketValue", "historical", "avgSalePrice"],
  blizzard: ["minBuyout"],
};
export const DEFAULT_PRICE_FIELD: Record<SourceKey, string> = { tsm: "marketValue", blizzard: "minBuyout" };

export type PriceLookup = (itemId: number) => PriceInfo;

/** Index über einen Snapshot: O(1) je Item, einmal pro Anfrage aufgebaut. */
export function priceLookup(snapshot: Snapshot | null, source: SourceKey, field: string): PriceLookup {
  const byId = new Map(snapshot?.items.map((i) => [i.itemId, i]) ?? []);
  const tracked = new Set(snapshot?.trackedItemIds ?? []);
  return (itemId) => {
    const item = byId.get(itemId);
    if (item) {
      const v = item.values[field];
      const available = source === "blizzard" ? item.values.quantity : undefined;
      if (typeof v === "number" && v > 0) {
        return { itemId, price: Math.round(v), status: "ok", ...(available !== undefined ? { available } : {}) };
      }
      return { itemId, price: null, status: "no_price_data" };
    }
    if (!snapshot || !tracked.has(itemId)) return { itemId, price: null, status: "not_in_snapshot" };
    return { itemId, price: null, status: source === "blizzard" ? "no_listings" : "no_price_data" };
  };
}

export interface Line {
  itemId: number | null;
  name: string;
  /** Belegte Stückzahl; null = unbelegt. */
  quantity: number | null;
  /** Für die Rechnung verwendete Stückzahl (bei fehlender Angabe die Mindestmenge 1). */
  quantityUsed: number;
  unitPrice: number | null;
  priceStatus: PriceStatus | "unresolved_item";
  cost: number | null;
  available?: number;
}

function line(ref: ItemRef, prices: PriceLookup): Line {
  const quantityUsed = ref.quantity ?? 1;
  if (ref.itemId === null) {
    return { ...ref, quantityUsed, unitPrice: null, priceStatus: "unresolved_item", cost: null };
  }
  const p = prices(ref.itemId);
  return {
    itemId: ref.itemId,
    name: ref.name,
    quantity: ref.quantity,
    quantityUsed,
    unitPrice: p.price,
    priceStatus: p.status,
    cost: p.price === null ? null : p.price * quantityUsed,
    ...(p.available !== undefined ? { available: p.available } : {}),
  };
}

const sum = (values: (number | null)[]) =>
  values.some((v) => v === null) ? null : values.reduce<number>((a, b) => a + (b as number), 0);

/** Ruf für eine Seite; ohne Seite der gemeinsame Wert, falls alle Fraktionen gleich viel geben. */
export function reputationFor(
  rewards: { factionId: number; value: number }[] | null,
  factions: CraftingDataset["factions"],
  side?: Side,
): number | null {
  if (!rewards) return null;
  // Belegt: kein Ruf.
  if (rewards.length === 0) return 0;
  if (side) {
    const id = factions.find((f) => f.side === side)?.id;
    return rewards.find((r) => r.factionId === id)?.value ?? null;
  }
  const values = new Set(rewards.map((r) => r.value));
  return values.size === 1 ? [...values][0] : null;
}

const per = (cost: number | null, amount: number | null, unit: number) =>
  cost === null || !amount ? null : Math.round((cost / amount) * unit);

/**
 * Blizzard liefert je Item nur den günstigsten Stückpreis und die Gesamtmenge über alle
 * Preisstufen. Wer mehr als ein Stück kauft, zahlt daher womöglich mehr als gerechnet.
 */
function bulkAssumption(lines: Line[]): string[] {
  return lines.some((l) => l.available !== undefined && l.quantityUsed > 1)
    ? ["Mehrere Stück zum günstigsten Angebotspreis gerechnet (keine Preisstaffel; available zählt alle Preisstufen): Untergrenze"]
    : [];
}

export interface WritView {
  itemId: number;
  questId: number | null;
  name: string;
  tier: Writ["tier"];
  requiredLevel: number | null;
  writPrice: number | null;
  writPriceStatus: PriceStatus;
  /** Angebotene Menge des Writs selbst (nur Blizzard). */
  writAvailable?: number;
  requiredItems: Line[];
  itemsCost: number | null;
  totalCost: number | null;
  goldReward: number | null;
  /** Gesamtkosten minus Goldbelohnung; negativ = Gewinn. */
  netCost: number | null;
  reputation: number | null;
  reputationByFaction: Writ["reputation"];
  netCostPer1000Rep: number | null;
  /** exact: alle Eingaben belegt; estimate: siehe assumptions. */
  accuracy: "exact" | "estimate";
  assumptions: string[];
  warnings: string[];
  turnIn: Writ["turnIn"];
  repeatable: boolean | null;
  prerequisites: Writ["prerequisites"];
  sources: string[];
  verifiedAt: string;
  missing: string[];
  unconfirmed: string[];
}

export function priceWrit(writ: Writ, prices: PriceLookup, factions: CraftingDataset["factions"], side?: Side): WritView {
  const writPrice = prices(writ.itemId);
  const lines = writ.requiredItems.map((r) => line(r, prices));
  const itemsCost = lines.length ? sum(lines.map((l) => l.cost)) : null;
  const totalCost = itemsCost === null || writPrice.price === null ? null : writPrice.price + itemsCost;
  const assumptions: string[] = [];
  if (lines.some((l) => l.quantity === null)) {
    assumptions.push("requiredItems.quantity unbelegt: mit Mindestmenge 1 gerechnet (Kosten sind eine Untergrenze)");
  } else if (writ.unconfirmed.includes("requiredItems.quantity")) {
    assumptions.push("requiredItems.quantity nur von einer Quelle belegt");
  }
  if (writ.goldReward === null) assumptions.push("goldReward unbelegt: mit 0 gerechnet");
  else if (writ.unconfirmed.includes("goldReward")) assumptions.push("goldReward nur von einer Quelle belegt");
  assumptions.push(...bulkAssumption(lines));
  const netCost = totalCost === null ? null : totalCost - (writ.goldReward ?? 0);
  const reputation = reputationFor(writ.reputation, factions, side);
  return {
    itemId: writ.itemId,
    questId: writ.questId,
    name: writ.name,
    tier: writ.tier,
    requiredLevel: writ.requiredLevel,
    writPrice: writPrice.price,
    writPriceStatus: writPrice.status,
    ...(writPrice.available !== undefined ? { writAvailable: writPrice.available } : {}),
    requiredItems: lines,
    itemsCost,
    totalCost,
    goldReward: writ.goldReward,
    netCost,
    reputation,
    reputationByFaction: writ.reputation,
    netCostPer1000Rep: per(netCost, reputation, 1000),
    accuracy: assumptions.length ? "estimate" : "exact",
    assumptions,
    warnings: warningsFor(lines),
    turnIn: writ.turnIn,
    repeatable: writ.repeatable,
    prerequisites: writ.prerequisites,
    sources: writ.sources,
    verifiedAt: writ.verifiedAt,
    missing: writ.missing,
    unconfirmed: writ.unconfirmed,
  };
}

function warningsFor(lines: Line[]): string[] {
  const out: string[] = [];
  for (const l of lines) {
    if (l.priceStatus !== "ok") out.push(`${l.name}: ${l.priceStatus}`);
    else if (l.available !== undefined && l.available < l.quantityUsed) {
      out.push(`${l.name}: nur ${l.available} angeboten, ${l.quantityUsed} benötigt`);
    }
  }
  return out;
}

export interface CrateView {
  itemId: number;
  name: string;
  tier: Crate["tier"];
  category: string;
  quality: string | null;
  requiredLevel: number | null;
  sealedCrateItemId: number | null;
  cratePrice: number | null;
  cratePriceStatus: PriceStatus;
  /** Angebotene Menge der leeren Kiste (nur Blizzard). */
  crateAvailable?: number;
  /** Alle Füllungen mit Kosten; es genügt eine davon. */
  fillOptions: Line[];
  /** Günstigste Füllung mit bekanntem Preis. */
  cheapestFill: Line | null;
  fillCost: number | null;
  totalCost: number | null;
  merchantsFavor: number | null;
  goldReward: number | null;
  netCost: number | null;
  costPerFavor: number | null;
  reputation: number | null;
  netCostPer1000Rep: number | null;
  accuracy: "exact" | "estimate";
  assumptions: string[];
  warnings: string[];
  turnIn: Crate["turnIn"];
  repeatable: boolean | null;
  notes: string[];
  sources: string[];
  verifiedAt: string;
  missing: string[];
  unconfirmed: string[];
}

export function priceCrate(crate: Crate, prices: PriceLookup, factions: CraftingDataset["factions"], side?: Side): CrateView {
  const cratePrice = prices(crate.itemId);
  const options = crate.fillOptions.map((r) => line(r, prices));
  const priced = options.filter((o) => o.cost !== null).sort((a, b) => a.cost! - b.cost!);
  const cheapestFill = priced[0] ?? null;
  const fillCost = cheapestFill?.cost ?? null;
  const totalCost = fillCost === null || cratePrice.price === null ? null : cratePrice.price + fillCost;
  const assumptions: string[] = [];
  if (crate.goldReward === null) assumptions.push("goldReward unbelegt: mit 0 gerechnet");
  else if (crate.unconfirmed.includes("goldReward")) assumptions.push("goldReward nur von einer Quelle belegt");
  if (crate.merchantsFavor !== null && crate.unconfirmed.includes("merchantsFavor")) {
    assumptions.push("merchantsFavor nur aus unbestätigten Spielerberichten");
  }
  assumptions.push(...bulkAssumption(cheapestFill ? [cheapestFill] : []));
  if (priced.length > 0 && priced.length < options.length) {
    assumptions.push("Nicht alle Füllungen haben einen Preis: günstigste nur unter den bepreisten");
  }
  const netCost = totalCost === null ? null : totalCost - (crate.goldReward ?? 0);
  const reputation = reputationFor(crate.reputation, factions, side);
  return {
    itemId: crate.itemId,
    name: crate.name,
    tier: crate.tier,
    category: crate.category,
    quality: crate.quality,
    requiredLevel: crate.requiredLevel,
    sealedCrateItemId: crate.sealedCrateItemId,
    cratePrice: cratePrice.price,
    cratePriceStatus: cratePrice.status,
    ...(cratePrice.available !== undefined ? { crateAvailable: cratePrice.available } : {}),
    fillOptions: options,
    cheapestFill,
    fillCost,
    totalCost,
    merchantsFavor: crate.merchantsFavor,
    goldReward: crate.goldReward,
    netCost,
    costPerFavor: per(netCost, crate.merchantsFavor, 1),
    reputation,
    netCostPer1000Rep: per(netCost, reputation, 1000),
    accuracy: assumptions.length ? "estimate" : "exact",
    assumptions,
    warnings: cheapestFill ? warningsFor([cheapestFill]) : ["Keine Füllung mit Preis"],
    turnIn: crate.turnIn,
    repeatable: crate.repeatable,
    notes: crate.notes,
    sources: crate.sources,
    verifiedAt: crate.verifiedAt,
    missing: crate.missing,
    unconfirmed: crate.unconfirmed,
  };
}

export interface EnchantView extends Omit<Enchant, "materials"> {
  /** Auktionshauspreis der Formel; null auch, wenn sie beim Aufheben bindet. */
  formulaPrice: number | null;
  /** null = Formel nicht handelbar oder Eintrag ohne Formel. */
  formulaPriceStatus: PriceStatus | null;
  /** Reagenzien; seelengebundene haben keinen Preis (priceStatus "binds_on_pickup"). */
  materials: (Omit<Line, "priceStatus"> & { priceStatus: Line["priceStatus"] | "binds_on_pickup" })[];
  /** Summe der handelbaren Reagenzien für eine Anwendung. */
  materialCost: number | null;
  accuracy: "exact" | "estimate";
  assumptions: string[];
  warnings: string[];
  verifiedAt: string;
}

export function priceEnchant(enchant: Enchant, prices: PriceLookup, verifiedAt: string): EnchantView {
  const formula = enchant.formula.bindsOnPickup === false ? prices(enchant.itemId) : null;
  const tradeable = enchant.materials.filter((m) => !m.bindsOnPickup).map((m) => line(m, prices));
  const bound = enchant.materials.filter((m) => m.bindsOnPickup);
  const assumptions = [
    ...(bound.length
      ? [`Ohne ${bound.map((m) => `${m.quantity}× ${m.name}`).join(", ")} gerechnet (bindet beim Aufheben, nicht kaufbar)`]
      : []),
    ...bulkAssumption(tradeable),
  ];
  return {
    ...enchant,
    formulaPrice: formula?.price ?? null,
    formulaPriceStatus: formula?.status ?? null,
    materials: [
      ...tradeable,
      ...bound.map(({ itemId, name, quantity }) => ({
        itemId, name, quantity, quantityUsed: quantity, unitPrice: null, priceStatus: "binds_on_pickup" as const, cost: null,
      })),
    ],
    materialCost: sum(tradeable.map((l) => l.cost)),
    accuracy: assumptions.length ? "estimate" : "exact",
    assumptions,
    warnings: warningsFor(tradeable),
    verifiedAt,
  };
}
