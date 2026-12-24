/**
 * Gemeinsame Abfragelogik für /api/writs, /api/crates, /api/enchants, /api/items, /api/coverage und MCP.
 * Jede Abfrage liest genau einen gespeicherten Snapshot (getStoredSnapshot) und rechnet dann
 * lokal – unabhängig davon, wie viele Writs, Kisten oder Items angefragt werden.
 */
import { itemName, parseRegion, type Region } from "../config";
import { DEFAULT_HOUSE, HOUSES, type SourceKey, type SourceSelection } from "../sources";
import { getStoredSnapshot, type StoredSnapshot } from "../stored";
import { CRAFTING_ITEM_IDS, DATASET, ENCHANTS } from "./dataset";
import { coverageSummary } from "./importer";
import {
  DEFAULT_PRICE_FIELD,
  PRICE_FIELDS,
  priceCrate,
  priceEnchant,
  priceLookup,
  priceWrit,
  type PriceStatus,
} from "./pricing";
import { ENCHANT_ROLES, ENCHANT_SLOTS, TIERS, type Side, type Tier } from "./types";

export type Params = Record<string, string | number | (string | number)[] | null | undefined>;

export const MAX_IDS = 500;
const RULESETS = ["normal", "pvp", "roleplay", "roleplay-pvp"] as const;
/** Ab diesem Alter gelten Preise als veraltet (TSM ≈ täglich, Blizzard ≈ stündlich). */
const STALE_AFTER_SECONDS: Record<SourceKey, number> = { tsm: 36 * 3600, blizzard: 6 * 3600 };

export class QueryError extends Error {}

export interface Context {
  region: Region;
  selection: SourceSelection;
  side?: Side;
  priceField: string;
}

const str = (v: Params[string]) =>
  v === null || v === undefined ? undefined : Array.isArray(v) ? v.join(",") : String(v).trim() || undefined;

/** Kommagetrennte (oder als Liste übergebene) Item-IDs, dedupliziert. */
export function parseIds(v: Params[string], name = "ids"): number[] | undefined {
  const raw = str(v);
  if (raw === undefined) return undefined;
  const ids = raw.split(",").map((x) => x.trim()).filter(Boolean).map(Number);
  if (ids.some((n) => !Number.isInteger(n) || n <= 0)) {
    throw new QueryError(`${name}: nur positive ganze Zahlen, kommagetrennt`);
  }
  const unique = [...new Set(ids)];
  if (unique.length > MAX_IDS) throw new QueryError(`${name}: höchstens ${MAX_IDS} IDs je Anfrage`);
  return unique;
}

function parseList<T extends string>(v: Params[string], allowed: readonly T[], name: string): T[] | undefined {
  const raw = str(v);
  if (raw === undefined) return undefined;
  const list = raw.toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);
  const bad = list.filter((x) => !(allowed as readonly string[]).includes(x));
  if (bad.length) throw new QueryError(`${name}: unbekannt ${bad.join(", ")} (erlaubt: ${allowed.join(", ")})`);
  return list as T[];
}

/** Region, Quelle, Auktionshaus (direkt oder über ruleset + faction), Fraktion und Preisfeld. */
export function parseContext(p: Params): Context {
  const region = parseRegion(str(p.region) ?? null);
  if (!region) throw new QueryError("region: eu oder us");

  const faction = parseList(p.faction, ["horde", "alliance"] as const, "faction")?.[0];
  const ruleset = parseList(p.ruleset, RULESETS, "ruleset")?.[0];
  const houseRaw = str(p.house);
  let source = (str(p.source)?.toLowerCase() ?? (houseRaw || ruleset ? "blizzard" : "tsm")) as SourceKey;
  if (source !== "tsm" && source !== "blizzard") throw new QueryError("source: tsm oder blizzard");

  let house: number = DEFAULT_HOUSE;
  if (houseRaw) {
    const h = HOUSES.find((x) => x.id === Number(houseRaw));
    if (!h) throw new QueryError(`house: unbekannt (erlaubt: ${HOUSES.map((x) => x.id).join(", ")})`);
    house = h.id;
  } else if (source === "blizzard" && (ruleset || faction)) {
    // Auktionshaus aus Regelwerk (Standard: normal) und Fraktion, z. B. normal + horde → 114.
    if (!faction) throw new QueryError("faction: zusammen mit ruleset angeben (horde oder alliance) oder house setzen");
    house = HOUSES.find((x) => x.ruleset === (ruleset ?? "normal") && x.faction === faction)!.id;
  }
  if (source === "tsm" && (houseRaw || ruleset)) source = "blizzard";

  const houseFaction = HOUSES.find((x) => x.id === house)?.faction;
  const side: Side | undefined =
    faction ?? (source === "blizzard" && (houseFaction === "horde" || houseFaction === "alliance") ? houseFaction : undefined);

  const priceField = str(p.price) ?? DEFAULT_PRICE_FIELD[source];
  if (!PRICE_FIELDS[source].includes(priceField)) {
    throw new QueryError(`price: für ${source} erlaubt ${PRICE_FIELDS[source].join(", ")}`);
  }
  return { region, selection: { source, house }, side, priceField };
}

async function load(ctx: Context): Promise<StoredSnapshot> {
  try {
    return await getStoredSnapshot(ctx.region, ctx.selection);
  } catch (err) {
    // Ohne gespeicherte Preise bleiben die Stammdaten nutzbar; Preise sind dann null.
    return { snapshot: null, servedFrom: "blob", loadedAt: new Date().toISOString(), error: err instanceof Error ? err.message : String(err) };
  }
}

function meta(ctx: Context, stored: StoredSnapshot) {
  const s = stored.snapshot;
  const house = HOUSES.find((h) => h.id === ctx.selection.house);
  const ageSeconds = s ? Math.max(0, Math.round((Date.now() - Date.parse(s.tsmUpdatedAt)) / 1000)) : null;
  const staleAfterSeconds = STALE_AFTER_SECONDS[ctx.selection.source];
  const warnings: string[] = [];
  if (!s) warnings.push("Kein gespeicherter Preis-Snapshot für diese Quelle: alle Preise sind null.");
  else if (!s.trackedItemIds) warnings.push("Snapshot stammt von vor der Writ/Crate-Erweiterung: Preise für Writs und Kisten fehlen bis zum nächsten Abruf.");
  if (ageSeconds !== null && ageSeconds > staleAfterSeconds) warnings.push("Preisdaten sind veraltet (stale).");
  if (stored.servedFrom === "stale-memory") warnings.push("Speicher vorübergehend nicht erreichbar: letzter bekannter Stand.");
  return {
    region: ctx.region,
    source: ctx.selection.source,
    ...(ctx.selection.source === "blizzard"
      ? { house: ctx.selection.house, houseLabel: house?.label, ruleset: house?.ruleset, houseFaction: house?.faction }
      : { scope: "region (alle Regelwerke und Fraktionen)" }),
    faction: ctx.side ?? null,
    priceField: ctx.priceField,
    currency: "copper (10000 = 1 Gold)",
    dataUpdatedAt: s?.tsmUpdatedAt ?? null,
    fetchedAt: s?.fetchedAt ?? null,
    ageSeconds,
    staleAfterSeconds,
    stale: ageSeconds === null ? null : ageSeconds > staleAfterSeconds,
    snapshot: { servedFrom: stored.servedFrom, loadedAt: stored.loadedAt, ...(stored.error ? { error: stored.error } : {}) },
    dataset: { importedAt: DATASET.importedAt, schemaVersion: DATASET.schemaVersion },
    warnings,
  };
}

/** Behält nur die angefragten Felder (fields=itemId,name,netCost); immer mit itemId. */
function pick<T extends object>(rows: T[], fields: string | undefined): Partial<T>[] {
  if (!fields) return rows;
  const keys = new Set(["itemId", ...fields.split(",").map((f) => f.trim()).filter(Boolean)]);
  return rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => keys.has(k))) as Partial<T>);
}

/** Sortierung nach einem Feld; "-" davor = absteigend; null-Werte immer am Ende. */
function sortRows<T extends object>(rows: T[], sort: string | undefined, fallback: string): T[] {
  const spec = sort ?? fallback;
  const desc = spec.startsWith("-");
  const key = desc ? spec.slice(1) : spec;
  if (rows.length && !(key in rows[0])) throw new QueryError(`sort: unbekanntes Feld ${key}`);
  const val = (r: T) => (r as Record<string, unknown>)[key];
  return [...rows].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    if (x === y) return 0;
    if (x === null || x === undefined) return 1;
    if (y === null || y === undefined) return -1;
    const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return desc ? -cmp : cmp;
  });
}

function limitRows<T>(rows: T[], p: Params): T[] {
  const raw = str(p.limit);
  if (raw === undefined) return rows;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new QueryError("limit: positive ganze Zahl");
  return rows.slice(0, n);
}

export async function queryWrits(p: Params) {
  const ctx = parseContext(p);
  const tiers = parseList<Tier>(p.tier, TIERS, "tier");
  const ids = parseIds(p.itemId ?? p.ids, "itemId");
  const stored = await load(ctx);
  const prices = priceLookup(stored.snapshot, ctx.selection.source, ctx.priceField);

  const idSet = ids ? new Set(ids) : null;
  const rows = DATASET.writs
    .filter((w) => !tiers || (w.tier !== null && tiers.includes(w.tier)))
    .filter((w) => !idSet || idSet.has(w.itemId) || (w.questId !== null && idSet.has(w.questId)) || w.requiredItems.some((r) => r.itemId !== null && idSet.has(r.itemId)))
    .map((w) => priceWrit(w, prices, DATASET.factions, ctx.side));
  const sorted = limitRows(sortRows(rows, str(p.sort), "netCostPer1000Rep"), p);
  return { meta: meta(ctx, stored), count: sorted.length, writs: pick(sorted, str(p.fields)) };
}

export async function queryCrates(p: Params) {
  const ctx = parseContext(p);
  const tiers = parseList<Tier>(p.tier, TIERS, "tier");
  const qualities = parseList(p.quality, ["common", "uncommon", "rare"] as const, "quality");
  const ids = parseIds(p.itemId ?? p.ids, "itemId");
  const stored = await load(ctx);
  const prices = priceLookup(stored.snapshot, ctx.selection.source, ctx.priceField);

  const idSet = ids ? new Set(ids) : null;
  const rows = DATASET.crates
    .filter((c) => !tiers || (c.tier !== null && tiers.includes(c.tier)))
    .filter((c) => !qualities || (c.quality !== null && (qualities as string[]).includes(c.quality)))
    .filter((c) => !idSet || idSet.has(c.itemId) || (c.sealedCrateItemId !== null && idSet.has(c.sealedCrateItemId)) || c.fillOptions.some((r) => r.itemId !== null && idSet.has(r.itemId)))
    .map((c) => priceCrate(c, prices, DATASET.factions, ctx.side));
  const sorted = limitRows(sortRows(rows, str(p.sort), "totalCost"), p);
  return { meta: meta(ctx, stored), count: sorted.length, crates: pick(sorted, str(p.fields)) };
}

export async function queryEnchants(p: Params) {
  const ctx = parseContext(p);
  const roles = parseList(p.role, ENCHANT_ROLES, "role");
  const slots = parseList(p.slot, ENCHANT_SLOTS, "slot");
  const ids = parseIds(p.itemId ?? p.ids, "itemId");
  const stored = await load(ctx);
  const prices = priceLookup(stored.snapshot, ctx.selection.source, ctx.priceField);

  const idSet = ids ? new Set(ids) : null;
  const rows = ENCHANTS.enchants
    .filter((e) => !roles || e.roles.some((r) => roles.includes(r.role)))
    .filter((e) => !slots || e.slots.some((s) => slots.includes(s)))
    .filter((e) => !idSet || idSet.has(e.itemId) || e.materials.some((m) => idSet.has(m.itemId)))
    .map((e) => priceEnchant(e, prices, ENCHANTS.verifiedAt));
  // Ohne sort bleibt die Reihenfolge nach Ausrüstungsplatz.
  const sort = str(p.sort);
  const sorted = limitRows(sort ? sortRows(rows, sort, sort) : rows, p);
  return { meta: meta(ctx, stored), sources: ENCHANTS.sources, count: sorted.length, enchants: pick(sorted, str(p.fields)) };
}

export async function queryItems(p: Params) {
  const ctx = parseContext(p);
  const ids = parseIds(p.ids ?? p.itemId, "ids");
  if (!ids || ids.length === 0) throw new QueryError("ids: mindestens eine Item-ID angeben");
  const stored = await load(ctx);
  const prices = priceLookup(stored.snapshot, ctx.selection.source, ctx.priceField);
  const byId = new Map(stored.snapshot?.items.map((i) => [i.itemId, i]) ?? []);
  const rows = ids.map((id) => {
    const info = prices(id);
    return {
      itemId: id,
      name: itemName(id) ?? byId.get(id)?.name ?? null,
      price: info.price,
      status: info.status,
      ...(info.available !== undefined ? { available: info.available } : {}),
      values: byId.get(id)?.values ?? null,
    };
  });
  return { meta: meta(ctx, stored), count: rows.length, items: pick(rows, str(p.fields)) };
}

export async function queryCoverage(p: Params) {
  const ctx = parseContext(p);
  const severities = parseList(p.severity, ["error", "warning", "info"] as const, "severity") ?? ["error", "warning"];
  const stored = await load(ctx);
  const prices = priceLookup(stored.snapshot, ctx.selection.source, ctx.priceField);

  const byStatus: Record<PriceStatus, number[]> = { ok: [], no_listings: [], no_price_data: [], not_in_snapshot: [] };
  for (const id of CRAFTING_ITEM_IDS) byStatus[prices(id).status].push(id);
  const named = (list: number[]) => list.map((id) => ({ itemId: id, name: itemName(id) ?? null }));
  const writs = DATASET.writs.map((w) => priceWrit(w, prices, DATASET.factions, ctx.side));
  const crates = DATASET.crates.map((c) => priceCrate(c, prices, DATASET.factions, ctx.side));

  return {
    meta: meta(ctx, stored),
    dataset: coverageSummary(DATASET),
    prices: {
      items: CRAFTING_ITEM_IDS.length,
      ok: byStatus.ok.length,
      noListings: named(byStatus.no_listings),
      noPriceData: named(byStatus.no_price_data),
      notInSnapshot: byStatus.not_in_snapshot.length,
      writsWithTotalCost: writs.filter((w) => w.totalCost !== null).length,
      writsExact: writs.filter((w) => w.accuracy === "exact").length,
      cratesWithTotalCost: crates.filter((c) => c.totalCost !== null).length,
      cratesWithCostPerFavor: crates.filter((c) => c.costPerFavor !== null).length,
    },
    issues: DATASET.issues.filter((i) => (severities as string[]).includes(i.severity)),
  };
}
