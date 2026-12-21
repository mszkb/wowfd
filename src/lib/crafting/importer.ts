/**
 * Reine Funktionen des Crafting-Imports: Erkennen, Parsen, Zuordnen, Validieren.
 * Ohne Netzwerk und ohne Laufzeit-Imports, damit scripts/import-crafting.mts sie direkt mit
 * Node (Type Stripping) laden und die Tests sie ohne Mocks prüfen können.
 */
import type {
  Crate,
  CraftingDataset,
  Issue,
  ItemRef,
  ReputationReward,
  SealedCrate,
  SealedWrit,
  Side,
  Source,
  Tier,
  TurnIn,
  Writ,
} from "./types";

export const WRIT_PREFIX = "Craftsman's Writ: ";
export const CRATE_PREFIX = "Waylaid Crate: ";
const TIER_WORDS: Record<string, Tier> = {
  apprentice: "apprentice",
  journeyman: "journeyman",
  expert: "expert",
  artisan: "artisan",
};

/** Ruf-Fraktionen der Handelsgesellschaften (IDs aus der Blizzard-API). */
export const SUPPLY_FACTIONS: { id: number; name: string; side: Side }[] = [
  { id: 2587, name: "Durotar Supply and Logistics", side: "horde" },
  { id: 2586, name: "Azeroth Commerce Authority", side: "alliance" },
];

// ---------------------------------------------------------------------------
// Minimale Formen der Blizzard-Antworten (nur die gelesenen Felder)

export interface BlizzardItem {
  id: number;
  name: string;
  quality?: { type: string };
  required_level?: number;
  description?: string;
  preview_item?: {
    name_description?: { display_string?: string };
    item_starts_quest?: { quest?: { id: number; name?: string } };
    spells?: { spell?: { id: number; name?: string }; description?: string }[];
    description?: string;
    binding?: { type?: string };
  };
}

export interface BlizzardQuest {
  id: number;
  title: string;
  requirements?: {
    min_character_level?: number;
    faction?: { type?: string };
    reputations?: unknown[];
  };
  rewards?: {
    reputations?: { reward: { id: number; name?: string }; value: number }[];
    money?: { value: number };
    items?: unknown;
  };
  is_repeatable?: boolean;
}

export interface NamedItem {
  id: number;
  name: string;
}

export interface Overrides {
  /** Quellen, auf die sich die Einträge per ID beziehen (landen in `sources` des Datenbestands). */
  sources?: Source[];
  writDefaults?: OverrideFields;
  crateDefaults?: OverrideFields;
  writs?: Record<string, OverrideFields>;
  crates?: Record<string, OverrideFields>;
  /** Belohnungen je gefüllter Kiste (Sealed … Crate); gelten für alle Kisten, die dazu werden. */
  sealedCrates?: Record<string, OverrideFields>;
}

export interface OverrideFields {
  requiredItems?: { itemId: number; quantity: number }[];
  goldReward?: number;
  merchantsFavor?: number;
  reputation?: ReputationReward[];
  turnIn?: Partial<Record<Side, TurnIn>>;
  repeatable?: boolean;
  /** Writs: Voraussetzungen; Kisten: Einschränkungen und Hinweise. */
  notes?: string[];
  /** Felder, deren Wert nur eine Quelle bzw. unbestätigte Spielerberichte belegen. */
  unconfirmed?: string[];
  /** Pflicht: woher der Wert stammt (URL, Quellen-ID oder "in-game"); mehrere erlaubt. */
  source?: string | string[];
  /** Pflicht: Datum der Prüfung (YYYY-MM-DD). */
  verifiedAt?: string;
}

// ---------------------------------------------------------------------------
// Parsen

export function tierFromText(text: string | undefined | null): Tier | null {
  if (!text) return null;
  for (const word of text.toLowerCase().split(/[^a-z]+/)) {
    if (TIER_WORDS[word]) return TIER_WORDS[word];
  }
  return null;
}

/** "Craftsman's Writ: Free Action Potion" → "Free Action Potion". */
export function writTarget(name: string): string | null {
  return name.startsWith(WRIT_PREFIX) ? name.slice(WRIT_PREFIX.length).trim() : null;
}

/** "Waylaid Crate: Earthly Expert Herbs" → { tier: "expert", category: "Earthly Herbs" }. */
export function crateParts(name: string): { tier: Tier | null; category: string } {
  const rest = name.startsWith(CRATE_PREFIX) ? name.slice(CRATE_PREFIX.length) : name;
  const tier = tierFromText(rest);
  const category = rest
    .split(/\s+/)
    .filter((w) => !TIER_WORDS[w.toLowerCase()])
    .join(" ");
  return { tier, category };
}

/**
 * Liest die Füllungen aus dem Zaubertext einer Kiste:
 * "Use: Fill the crate with any bundle from the following list:\n- 20 Peacebloom\n- 10 Earthroot"
 */
export function parseFillOptions(text: string): { quantity: number; name: string }[] {
  const out: { quantity: number; name: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*-\s*(\d+)\s*x?\s+(.+?)\s*$/.exec(line);
    if (m) out.push({ quantity: Number(m[1]), name: m[2] });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Namen → Item-IDs

/** Vergleichsform: Groß-/Kleinschreibung, Satzzeichen, Leerzeichen und "'s" egal. */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/'s\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function levenshtein(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

export type NameMatch =
  | { status: "exact" | "normalized"; item: NamedItem }
  | { status: "ambiguous"; candidates: NamedItem[] }
  | { status: "unresolved"; candidates: NamedItem[] };

const isRecipe = (n: string) => /^(recipe|pattern|plans|formula|schematic|manual)\s*:/i.test(n);
const isWrapper = (n: string) =>
  n.startsWith(WRIT_PREFIX) || n.startsWith(CRATE_PREFIX) || isRecipe(n);

/**
 * Ordnet einen Namen einem Item zu. Nur exakte und normalisierte Treffer gelten als Zuordnung;
 * ähnliche Namen (Tippfehler-Abstand ≤ 2) werden nur als Kandidaten gemeldet, nie übernommen.
 */
export function resolveName(name: string, pool: NamedItem[]): NameMatch {
  const items = dedupeItems(pool.filter((i) => !isWrapper(i.name)));
  const exact = items.filter((i) => i.name === name);
  if (exact.length === 1) return { status: "exact", item: exact[0] };
  if (exact.length > 1) return { status: "ambiguous", candidates: exact };
  const key = normalizeName(name);
  const normalized = items.filter((i) => normalizeName(i.name) === key);
  if (normalized.length === 1) return { status: "normalized", item: normalized[0] };
  if (normalized.length > 1) return { status: "ambiguous", candidates: normalized };
  const near = items
    .filter((i) => Math.abs(normalizeName(i.name).length - key.length) <= 2)
    .filter((i) => levenshtein(normalizeName(i.name), key) <= 2);
  return { status: "unresolved", candidates: near.slice(0, 5) };
}

function dedupeItems(items: NamedItem[]): NamedItem[] {
  const byId = new Map<number, NamedItem>();
  for (const i of items) if (!byId.has(i.id)) byId.set(i.id, i);
  return [...byId.values()];
}

// ---------------------------------------------------------------------------
// Aufbau

export interface ImportInput {
  importedAt: string;
  sources: Source[];
  /** Writ-, Kisten- und Sealed-Writ-IDs (aus TSM und Blizzard-Suche, dedupliziert). */
  writIds: number[];
  crateIds: number[];
  sealedWritIds: number[];
  /** Blizzard-Itemdaten je ID; fehlt ein Eintrag, war das Item nicht abrufbar. */
  items: Map<number, BlizzardItem>;
  quests: Map<number, BlizzardQuest>;
  /** Gefüllte Kisten aus der Blizzard-Suche. */
  sealedCrates: BlizzardItem[];
  /** Alle bekannten Items (TSM-CSV und Suchtreffer) für die Namenszuordnung. */
  namePool: NamedItem[];
  /** In welchen TSM-Regionen ein Item vorkommt. */
  tsmRegions: Map<number, string[]>;
  overrides: Overrides;
  /** Writ-Werte aus Community-Datenbanken (je Writ-Item-ID, wie Overrides) und ihre Meldungen. */
  community?: { writs: Record<string, OverrideFields>; issues: Issue[] };
  /** Füllmengen aus den Reagenzien der Client-Zauber: Kisten-ID → Item-ID → Menge. */
  fillQuantities?: Map<number, Map<number, number>>;
}

const quality = (i: BlizzardItem | undefined) => i?.quality?.type?.toLowerCase() ?? null;

function reputationOf(quest: BlizzardQuest | undefined): ReputationReward[] {
  return (quest?.rewards?.reputations ?? [])
    .map((r) => ({ factionId: r.reward.id, value: r.value }))
    .sort((a, b) => a.factionId - b.factionId);
}

function toRef(
  name: string,
  quantity: number | null,
  pool: NamedItem[],
  subject: string,
  issues: Issue[],
): ItemRef {
  const match = resolveName(name, pool);
  if (match.status === "exact" || match.status === "normalized") {
    if (match.status === "normalized") {
      issues.push({
        severity: "info",
        code: "name-normalized",
        subject,
        message: `"${name}" als "${match.item.name}" (${match.item.id}) zugeordnet (Schreibweise abweichend)`,
      });
    }
    return { itemId: match.item.id, name: match.item.name, quantity };
  }
  const candidates = "candidates" in match ? match.candidates : [];
  const list = candidates.map((c) => `${c.name} (${c.id})`).join(", ");
  issues.push({
    severity: "warning",
    code: match.status === "ambiguous" ? "name-ambiguous" : "name-unresolved",
    subject,
    message:
      match.status === "ambiguous"
        ? `"${name}" passt auf mehrere Items: ${list}`
        : `"${name}" keinem Item zuordenbar${list ? `; ähnlich: ${list}` : ""}`,
  });
  return { itemId: null, name, quantity };
}

function missingFields(record: Record<string, unknown>, fields: string[]): string[] {
  return fields.filter((f) => {
    const v = record[f];
    return v === null || v === undefined || (Array.isArray(v) && v.length === 0);
  });
}

const sourcesOf = (o: OverrideFields) => (Array.isArray(o.source) ? o.source : o.source ? [o.source] : []);

function overrideValid(o: OverrideFields, subject: string, issues: Issue[]): boolean {
  if (sourcesOf(o).length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(o.verifiedAt ?? "")) return true;
  issues.push({
    severity: "error",
    code: "override-unsourced",
    subject,
    message: "Override ohne source oder verifiedAt (YYYY-MM-DD) – ignoriert",
  });
  return false;
}

/**
 * Übernimmt geprüfte Werte aus Overrides bzw. Community-Daten, aber nur für Felder ohne Wert.
 * Widerspricht ein Eintrag einem vorhandenen Wert (API oder früher angewandter Eintrag), bleibt
 * der vorhandene Wert und der Konflikt wird gemeldet. Felder aus `unconfirmed` werden markiert.
 */
function applyOverride<T extends Writ | Crate>(
  record: T,
  o: OverrideFields | undefined,
  subject: string,
  pool: NamedItem[],
  issues: Issue[],
): void {
  if (!o || !overrideValid(o, subject, issues)) return;
  const label = sourcesOf(o).join(", ");
  const conflict = (field: string, current: unknown, given: unknown) =>
    issues.push({
      severity: "warning",
      code: "override-conflict",
      subject,
      message: `${field}: ${JSON.stringify(given)} (${label}) widerspricht vorhandenem Wert ${JSON.stringify(current)} – vorhandener Wert behalten`,
    });
  const used = new Set<string>();
  const sortRep = (r: ReputationReward[]) => [...r].sort((a, b) => a.factionId - b.factionId);

  if (o.reputation) {
    const current = record.reputation;
    if (current === null || (current.length === 0 && "questId" in record)) {
      record.reputation = sortRep(o.reputation);
      used.add("reputation");
    } else if (JSON.stringify(current) !== JSON.stringify(sortRep(o.reputation))) {
      conflict("reputation", current, o.reputation);
    }
  }
  for (const field of ["goldReward", "repeatable"] as const) {
    const given = o[field];
    if (given === undefined) continue;
    if (record[field] === null) {
      (record as unknown as Record<string, unknown>)[field] = given;
      used.add(field);
    } else if (record[field] !== given) conflict(field, record[field], given);
  }
  if (o.turnIn) {
    const current = record.turnIn ?? {};
    for (const [side, t] of Object.entries(o.turnIn) as [Side, TurnIn][]) {
      if (!current[side]) {
        current[side] = t;
        used.add("turnIn");
      } else if (current[side]!.npc !== t.npc) conflict(`turnIn.${side}`, current[side], t);
    }
    record.turnIn = Object.keys(current).length ? current : null;
  }
  if ("merchantsFavor" in record && o.merchantsFavor !== undefined) {
    if (record.merchantsFavor === null) {
      record.merchantsFavor = o.merchantsFavor;
      used.add("merchantsFavor");
    } else if (record.merchantsFavor !== o.merchantsFavor) {
      conflict("merchantsFavor", record.merchantsFavor, o.merchantsFavor);
    }
  }
  if ("requiredItems" in record && o.requiredItems) {
    for (const given of o.requiredItems) {
      const ref = record.requiredItems.find((r) => r.itemId === given.itemId);
      if (ref && ref.quantity === null) {
        ref.quantity = given.quantity;
        used.add("requiredItems.quantity");
      } else if (ref && ref.quantity !== given.quantity) {
        conflict(`requiredItems[${given.itemId}].quantity`, ref.quantity, given.quantity);
      } else if (!ref) {
        // Zusätzliches oder vom Namen nicht zuordenbares Item: aus dem Eintrag übernehmen.
        const unresolved = record.requiredItems.findIndex((r) => r.itemId === null);
        const name = pool.find((p) => p.id === given.itemId)?.name ?? `Item ${given.itemId}`;
        const entry = { itemId: given.itemId, name, quantity: given.quantity };
        if (unresolved >= 0) record.requiredItems[unresolved] = entry;
        else record.requiredItems.push(entry);
        used.add("requiredItems.itemId");
        used.add("requiredItems.quantity");
      }
    }
  }
  if (o.notes?.length) {
    const notes = "prerequisites" in record ? record.prerequisites.notes : record.notes;
    for (const n of o.notes) if (!notes.includes(n)) notes.push(n);
    used.add("notes");
  }
  if (used.size === 0) return;
  for (const src of sourcesOf(o)) if (!record.sources.includes(src)) record.sources.push(src);
  // Ältestes Prüfdatum der verwendeten Quellen.
  if (o.verifiedAt! < record.verifiedAt) record.verifiedAt = o.verifiedAt!;
  for (const f of o.unconfirmed ?? []) {
    if (used.has(f) && !record.unconfirmed.includes(f)) record.unconfirmed.push(f);
  }
}

export function buildDataset(input: ImportInput): CraftingDataset {
  const issues: Issue[] = [...(input.community?.issues ?? [])];
  const { items, quests, namePool, overrides, importedAt } = input;
  const names = new Map<number, string>();
  const note = (id: number | null, name: string) => id !== null && names.set(id, name);

  // --- Writs
  const writs: Writ[] = [];
  for (const itemId of unique(input.writIds)) {
    const subject = `writ:${itemId}`;
    const item = items.get(itemId);
    if (!item) {
      issues.push({ severity: "error", code: "item-missing", subject, message: "Blizzard-Itemdaten fehlen" });
      continue;
    }
    const questId = item.preview_item?.item_starts_quest?.quest?.id ?? null;
    const quest = questId ? quests.get(questId) : undefined;
    if (!questId) issues.push({ severity: "warning", code: "quest-missing", subject, message: "Item startet laut API keine Quest" });
    else if (!quest) issues.push({ severity: "warning", code: "quest-unavailable", subject, message: `Quest ${questId} nicht abrufbar` });
    if (quest && quest.title !== item.name) {
      issues.push({ severity: "warning", code: "title-mismatch", subject, message: `Questtitel "${quest.title}" ≠ Itemname "${item.name}"` });
    }

    const target = writTarget(item.name);
    const requiredItems = target ? [toRef(target, null, namePool, subject, issues)] : [];
    const level = item.required_level ?? null;
    const writ: Writ = {
      itemId,
      questId,
      name: item.name,
      tier: tierFromText(item.preview_item?.name_description?.display_string),
      requiredLevel: level,
      requiredItems,
      reputation: reputationOf(quest),
      // Die Quest-API nennt Geld nur, wenn es eine Geldbelohnung gibt; ohne Eintrag bleibt es unbelegt.
      goldReward: quest?.rewards?.money ? quest.rewards.money.value : null,
      turnIn: null,
      // Die API setzt is_repeatable nur bei wiederholbaren Quests.
      repeatable: quest ? quest.is_repeatable === true : null,
      prerequisites: {
        minLevel: quest?.requirements?.min_character_level ?? level,
        notes: [
          ...(quest?.requirements?.faction?.type ? [`Nur ${quest.requirements.faction.type.toLowerCase()}`] : []),
        ],
      },
      sources: ["blizzard-static", ...(input.tsmRegions.has(itemId) ? ["tsm-csv"] : [])],
      verifiedAt: importedAt,
      missing: [],
      unconfirmed: [],
    };
    if (!writ.tier) issues.push({ severity: "warning", code: "tier-missing", subject, message: "Writ-Stufe nicht erkennbar" });
    // Spezifische Einträge zuerst (Vorrang), dann Community-Daten, dann Vorgaben für alle.
    for (const o of [overrides.writs?.[itemId], input.community?.writs[itemId], overrides.writDefaults]) {
      if (!isEmptyOverride(o)) applyOverride(writ, o, subject, namePool, issues);
    }
    resolvedByOverride(writ.requiredItems, subject, issues);
    writ.missing = [
      ...missingFields(writ as unknown as Record<string, unknown>, ["questId", "tier", "reputation", "goldReward", "turnIn", "repeatable"]),
      ...(writ.requiredItems.some((r) => r.itemId === null) ? ["requiredItems.itemId"] : []),
      ...(writ.requiredItems.some((r) => r.quantity === null) ? ["requiredItems.quantity"] : []),
    ];
    note(itemId, item.name);
    for (const r of writ.requiredItems) note(r.itemId, r.name);
    writs.push(writ);
  }

  // --- Gefüllte Kisten (Sealed … Crate)
  const sealedCrates: SealedCrate[] = dedupeItems(input.sealedCrates)
    .map((i) => i as BlizzardItem)
    .map((i) => ({
      itemId: i.id,
      name: i.name,
      tier: /^Sealed (\w+) Crate$/.exec(i.name)?.[1]?.toLowerCase() ?? null,
      quality: quality(i),
      bindsOnPickup: i.preview_item?.binding?.type ? i.preview_item.binding.type === "ON_ACQUIRE" : null,
    }))
    .sort((a, b) => a.itemId - b.itemId);
  for (const s of sealedCrates) note(s.itemId, s.name);

  // --- Kisten
  const crates: Crate[] = [];
  for (const itemId of unique(input.crateIds)) {
    const subject = `crate:${itemId}`;
    const item = items.get(itemId);
    if (!item) {
      issues.push({ severity: "error", code: "item-missing", subject, message: "Blizzard-Itemdaten fehlen" });
      continue;
    }
    const { tier, category } = crateParts(item.name);
    const spellText = (item.preview_item?.spells ?? []).map((s) => s.description ?? "").join("\n");
    const parsed = parseFillOptions(spellText);
    if (parsed.length === 0) {
      issues.push({ severity: "warning", code: "fills-missing", subject, message: "Keine Füllungen im Zaubertext gefunden" });
    }
    const q = quality(item);
    const sealed = sealedCrates.filter((s) => s.tier === tier && s.quality === q);
    if (sealed.length !== 1) {
      issues.push({
        severity: "warning",
        code: "sealed-crate-unmapped",
        subject,
        message: `Gefüllte Kiste für Stufe ${tier} / Qualität ${q} nicht eindeutig (${sealed.length} Treffer)`,
      });
    }
    const fillOptions = parsed.map((f) => toRef(f.name, f.quantity, namePool, subject, issues));
    // Die Reagenzien des Füll-Zaubers sind maßgeblich, wenn sie vom Etikett abweichen.
    const reagents = input.fillQuantities?.get(itemId);
    let fromClient = false;
    for (const f of fillOptions) {
      const qty = f.itemId !== null ? reagents?.get(f.itemId) : undefined;
      if (qty === undefined || qty === f.quantity) continue;
      issues.push({
        severity: "info",
        code: "fill-quantity-from-client",
        subject,
        message: `${f.name}: Etikett nennt ${f.quantity}, der Füll-Zauber verbraucht ${qty} – ${qty} übernommen`,
      });
      f.quantity = qty;
      fromClient = true;
    }
    const sealedCrate = sealed.length === 1 ? sealed[0] : null;
    const crate: Crate = {
      itemId,
      name: item.name,
      tier,
      category,
      quality: q,
      requiredLevel: item.required_level ?? null,
      sealedCrateItemId: sealedCrate?.itemId ?? null,
      fillOptions,
      merchantsFavor: null,
      goldReward: null,
      reputation: null,
      turnIn: null,
      repeatable: null,
      notes: sealedCrate?.bindsOnPickup
        ? ["Gefüllte Kiste bindet beim Aufheben: nicht handelbar, nur leere Kisten gibt es im Auktionshaus"]
        : [],
      sources: [
        "blizzard-static",
        ...(input.tsmRegions.has(itemId) ? ["tsm-csv"] : []),
        ...(fromClient ? ["wago-db2"] : []),
      ],
      verifiedAt: importedAt,
      missing: [],
      unconfirmed: [],
    };
    const sealedOverride = crate.sealedCrateItemId ? overrides.sealedCrates?.[crate.sealedCrateItemId] : undefined;
    for (const o of [overrides.crates?.[itemId], sealedOverride, overrides.crateDefaults]) {
      if (!isEmptyOverride(o)) applyOverride(crate, o, subject, namePool, issues);
    }
    crate.missing = [
      ...missingFields(crate as unknown as Record<string, unknown>, [
        "tier", "sealedCrateItemId", "fillOptions", "merchantsFavor", "goldReward", "turnIn", "repeatable",
      ]),
      // Leere Liste heißt hier "keine Rufbelohnung" (belegt), nur null ist unbekannt.
      ...(crate.reputation === null ? ["reputation"] : []),
      ...(crate.fillOptions.some((r) => r.itemId === null) ? ["fillOptions.itemId"] : []),
    ];
    note(itemId, item.name);
    for (const r of crate.fillOptions) note(r.itemId, r.name);
    crates.push(crate);
  }

  // --- Versiegelte Writs (öffnen sich zu einem zufälligen Writ der Stufe)
  const sealedWrits: SealedWrit[] = unique(input.sealedWritIds).flatMap((itemId) => {
    const item = items.get(itemId);
    if (!item) return [];
    note(itemId, item.name);
    const spell = (item.preview_item?.spells ?? []).map((s) => s.description ?? "").join(" ");
    return [{ itemId, name: item.name, tier: tierFromText(item.name) ?? tierFromText(spell), requiredLevel: item.required_level ?? null }];
  });

  const dataset: CraftingDataset = {
    schemaVersion: 1,
    importedAt,
    sources: [...input.sources, ...(overrides.sources ?? []).filter((o) => !input.sources.some((x) => x.id === o.id))],
    factions: SUPPLY_FACTIONS,
    writs: writs.sort((a, b) => a.itemId - b.itemId),
    crates: crates.sort((a, b) => a.itemId - b.itemId),
    sealedWrits: sealedWrits.sort((a, b) => a.itemId - b.itemId),
    sealedCrates,
    items: Object.fromEntries([...names].sort((a, b) => a[0] - b[0]).map(([id, n]) => [String(id), n])),
    issues,
  };
  dataset.issues = [...issues, ...validate(dataset, input.tsmRegions)];
  dataset.issues.sort((a, b) =>
    severityRank(a.severity) - severityRank(b.severity) || a.code.localeCompare(b.code) || a.subject.localeCompare(b.subject, "en", { numeric: true }),
  );
  return dataset;
}

const severityRank = (s: Issue["severity"]) => (s === "error" ? 0 : s === "warning" ? 1 : 2);
const unique = (ids: number[]) => [...new Set(ids)].sort((a, b) => a - b);
const isEmptyOverride = (o: object | undefined): o is undefined => !o || Object.keys(o).length === 0;

/** Ein per Override aufgelöster Name ist keine Warnung mehr, nur noch ein Hinweis. */
function resolvedByOverride(refs: ItemRef[], subject: string, issues: Issue[]) {
  if (refs.some((r) => r.itemId === null)) return;
  for (const i of issues) {
    if (i.subject === subject && i.code === "name-unresolved") {
      i.severity = "info";
      i.code = "name-resolved-by-override";
      i.message += " – per Override zugeordnet";
    }
  }
}

/** Plausibilitäts- und Duplikatprüfung über den fertigen Datenbestand. */
export function validate(ds: CraftingDataset, tsmRegions?: Map<number, string[]>): Issue[] {
  const issues: Issue[] = [];
  const dup = (kind: string, ids: (number | null)[]) => {
    const seen = new Set<number>();
    for (const id of ids) {
      if (id === null) continue;
      if (seen.has(id)) issues.push({ severity: "error", code: "duplicate", subject: `${kind}:${id}`, message: `${kind} ${id} mehrfach vorhanden` });
      seen.add(id);
    }
  };
  dup("writ", ds.writs.map((w) => w.itemId));
  dup("quest", ds.writs.map((w) => w.questId));
  dup("crate", ds.crates.map((c) => c.itemId));
  for (const w of ds.writs) dup(`writ:${w.itemId}:item`, w.requiredItems.map((r) => r.itemId));
  for (const c of ds.crates) dup(`crate:${c.itemId}:fill`, c.fillOptions.map((r) => r.itemId));

  // Ruf je Stufe: Ausreißer gegenüber dem häufigsten Wert der Stufe melden.
  const byTier = new Map<string, Map<string, number>>();
  for (const w of ds.writs) {
    const key = JSON.stringify(w.reputation);
    const m = byTier.get(String(w.tier)) ?? new Map<string, number>();
    m.set(key, (m.get(key) ?? 0) + 1);
    byTier.set(String(w.tier), m);
  }
  for (const w of ds.writs) {
    const m = byTier.get(String(w.tier))!;
    const mode = [...m].sort((a, b) => b[1] - a[1])[0][0];
    if (JSON.stringify(w.reputation) !== mode) {
      issues.push({ severity: "warning", code: "reputation-outlier", subject: `writ:${w.itemId}`, message: `Ruf ${JSON.stringify(w.reputation)} weicht vom Üblichen der Stufe ${w.tier} ab (${mode})` });
    }
    const values = new Set(w.reputation.map((r) => r.value));
    if (values.size > 1) {
      issues.push({ severity: "info", code: "reputation-asymmetric", subject: `writ:${w.itemId}`, message: "Ruf unterscheidet sich je Fraktion" });
    }
  }
  for (const w of ds.writs) {
    for (const r of w.requiredItems) {
      if (r.quantity !== null && (!Number.isInteger(r.quantity) || r.quantity <= 0)) {
        issues.push({ severity: "error", code: "quantity-invalid", subject: `writ:${w.itemId}`, message: `Ungültige Menge ${r.quantity} für ${r.name}` });
      }
    }
  }
  for (const c of ds.crates) {
    for (const f of c.fillOptions) {
      if (f.quantity !== null && (!Number.isInteger(f.quantity) || f.quantity <= 0)) {
        issues.push({ severity: "error", code: "quantity-invalid", subject: `crate:${c.itemId}`, message: `Ungültige Menge ${f.quantity} für ${f.name}` });
      }
    }
  }
  if (tsmRegions) {
    for (const w of [...ds.writs, ...ds.crates]) {
      const regions = tsmRegions.get(w.itemId) ?? [];
      if (regions.length === 0) {
        issues.push({ severity: "info", code: "not-in-tsm", subject: `${"tier" in w && "questId" in w ? "writ" : "crate"}:${w.itemId}`, message: "Nicht in den TSM-Daten (bisher nie im Auktionshaus gehandelt?)" });
      }
    }
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Bericht

export interface CoverageSummary {
  writs: number;
  crates: number;
  sealedWrits: number;
  /** unconfirmed: davon nur durch eine Quelle bzw. unbestätigte Berichte belegt. */
  fields: Record<string, { known: number; unconfirmed: number; total: number }>;
  issues: Record<Issue["severity"], number>;
}

export function coverageSummary(ds: CraftingDataset): CoverageSummary {
  const fields: CoverageSummary["fields"] = {};
  const count = (key: string, list: { missing: string[]; unconfirmed: string[] }[], field: string) => {
    const known = list.filter((r) => !r.missing.includes(field));
    fields[key] = {
      known: known.length,
      unconfirmed: known.filter((r) => r.unconfirmed.includes(field)).length,
      total: list.length,
    };
  };
  for (const f of ["questId", "tier", "requiredItems.itemId", "requiredItems.quantity", "reputation", "goldReward", "turnIn", "repeatable"]) {
    count(`writs.${f}`, ds.writs, f);
  }
  for (const f of ["tier", "fillOptions", "fillOptions.itemId", "sealedCrateItemId", "merchantsFavor", "goldReward", "reputation", "turnIn", "repeatable"]) {
    count(`crates.${f}`, ds.crates, f);
  }
  const issues = { error: 0, warning: 0, info: 0 };
  for (const i of ds.issues) issues[i.severity]++;
  return { writs: ds.writs.length, crates: ds.crates.length, sealedWrits: ds.sealedWrits.length, fields, issues };
}

/** Kompakter Markdown-Bericht für docs/data-coverage.md. */
export function coverageMarkdown(ds: CraftingDataset): string {
  const s = coverageSummary(ds);
  const rows = Object.entries(s.fields).map(
    ([k, v]) => `| ${k} | ${v.known}/${v.total} | ${v.unconfirmed} | ${v.total ? Math.round((v.known / v.total) * 100) : 0} % |`,
  );
  const issueRows = ds.issues
    .filter((i) => i.severity !== "info")
    .map((i) => `| ${i.severity} | ${i.code} | ${i.subject} | ${i.message.replace(/\|/g, "\\|")} |`);
  const infoCounts = new Map<string, number>();
  for (const i of ds.issues.filter((x) => x.severity === "info")) infoCounts.set(i.code, (infoCounts.get(i.code) ?? 0) + 1);
  return [
    "# Data Coverage: Craftsman's Writs & Waylaid Crates",
    "",
    `Erzeugt von \`npm run import:crafting\` am ${ds.importedAt}. Nicht von Hand bearbeiten.`,
    "",
    `- Writs: ${s.writs}, Waylaid Crates: ${s.crates}, Sealed Writs: ${s.sealedWrits}, gefüllte Kisten: ${ds.sealedCrates.length}`,
    `- Meldungen: ${s.issues.error} Fehler, ${s.issues.warning} Warnungen, ${s.issues.info} Hinweise`,
    "",
    "## Feldabdeckung",
    "",
    "`davon unbestätigt`: nur eine Quelle oder unbestätigte Spielerberichte (Feld `unconfirmed` je Eintrag).",
    "",
    "| Feld | belegt | davon unbestätigt | Anteil |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    "## Fehler und Warnungen",
    "",
    ...(issueRows.length
      ? ["| Schwere | Code | Objekt | Meldung |", "| --- | --- | --- | --- |", ...issueRows]
      : ["Keine."]),
    "",
    "## Hinweise (Anzahl je Code)",
    "",
    ...[...infoCounts].map(([code, n]) => `- ${code}: ${n}`),
    "",
    "## Quellen",
    "",
    ...ds.sources.map((src) => `- **${src.name}** (${src.url}): ${src.usedFor}`),
    "",
  ].join("\n");
}
