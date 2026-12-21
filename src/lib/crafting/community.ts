/**
 * Parser für Writ-Daten aus Community-Quellen und für die Reagenzien der Füll-Zauber.
 * Rein und ohne Netzwerk: scripts/import-crafting.mts lädt die Rohdaten (gecacht) und gibt sie
 * hier hinein. Werte werden nur übernommen, wenn sie eindeutig zuordenbar sind; stimmen zwei
 * Quellen überein, gilt der Wert als bestätigt, sonst steht das Feld in `unconfirmed`.
 */
import { normalizeName, type OverrideFields } from "./importer.ts";
import type { Issue, Side, Tier, TurnIn } from "./types";

// ---------------------------------------------------------------------------
// aidvir.github.io/wow-forever-favor (data/writs.js und data/writ-turnins.json)

export interface AidvirWrit {
  itemId: number;
  requiredItemId: number;
  quantity: number;
  /** Nur für diese Fraktion (laut Quelle), sonst null. */
  side: Side | null;
}

/** Liest `[writItemId, prof, rank, requiredItemId, qty, skill, side?]` aus data/writs.js. */
export function parseAidvirWrits(js: string): Map<number, AidvirWrit> {
  const out = new Map<number, AidvirWrit>();
  const body = js.slice(Math.max(0, js.indexOf("export const WRITS")));
  const re = /\[(\d{6}), \w+, \w+, (\d+), (\d+), \d+(?:, "(Alliance|Horde)")?\]/g;
  for (const m of body.matchAll(re)) {
    out.set(Number(m[1]), {
      itemId: Number(m[1]),
      requiredItemId: Number(m[2]),
      quantity: Number(m[3]),
      side: m[4] ? (m[4].toLowerCase() as Side) : null,
    });
  }
  return out;
}

interface AidvirTurnins {
  npcs: { n: string; zone: string; x: number; y: number }[];
  writs: Record<string, [number, string]>;
}

/** Kunde je Writ aus data/writ-turnins.json. */
export function parseAidvirTurnins(json: string): Map<number, TurnIn> {
  const data = JSON.parse(json) as AidvirTurnins;
  const out = new Map<number, TurnIn>();
  for (const [id, [index]] of Object.entries(data.writs ?? {})) {
    const npc = data.npcs?.[index];
    if (npc) out.set(Number(id), { npc: npc.n, zone: npc.zone, x: npc.x, y: npc.y });
  }
  return out;
}

// ---------------------------------------------------------------------------
// talentsforever.com/craftsmans-writs (HTML-Tabelle, Daten aus AllTheThings)

export interface TalentsWrit {
  /** Item-ID des verlangten Items (aus dem Tooltip-Attribut), null wenn nicht lesbar. */
  itemId: number | null;
  target: string;
  tier: Tier;
  /** Ohne Zahl vor dem Namen: 1. */
  quantity: number;
  coinPouch: boolean;
  turnIn: TurnIn | null;
}

const decode = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;|&#x27;/g, "'").replace(/&amp;/g, "&");
const text = (html: string) => decode(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** Liest die Writ-Liste: je Writ ein <li> mit Item-Tooltip, Name, Stufe, Kunde und Ruf. */
export function parseTalentsWrits(html: string): TalentsWrit[] {
  const out: TalentsWrit[] = [];
  for (const [li] of html.matchAll(/<li\b[^>]*>(?:(?!<\/li>)[\s\S])*?class="wr-r"[\s\S]*?<\/li>/g)) {
    const name = /<b>([\s\S]*?)<\/b>/.exec(li);
    const tier = /class="wr-k">(Journeyman|Expert|Artisan)</.exec(li);
    if (!name || !tier) continue;
    const label = text(name[1]);
    const qty = /^(\d+) (.+)$/.exec(label);
    const small = /<small>([\s\S]*?)<\/small>/.exec(li);
    const npc = small ? /^(.+?)(?: <[^>]+>)?, (.+) (\d+(?:\.\d+)?), (\d+(?:\.\d+)?)$/.exec(text(small[1])) : null;
    const id = /data-tt="i(\d+)"/.exec(li);
    out.push({
      itemId: id ? Number(id[1]) : null,
      target: qty ? qty[2] : label,
      tier: tier[1].toLowerCase() as Tier,
      quantity: qty ? Number(qty[1]) : 1,
      coinPouch: li.includes("wr-pc"),
      turnIn: npc ? { npc: npc[1], zone: npc[2], x: Number(npc[3]), y: Number(npc[4]) } : null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Zusammenführen

export interface WritKey {
  itemId: number;
  /** Name des verlangten Items laut Writ-Name. */
  target: string;
  tier: Tier | null;
  /** Bereits zugeordnete Item-ID des verlangten Items, sonst null. */
  requiredItemId: number | null;
}

const SIDE_LABEL: Record<Side, string> = { horde: "Horde", alliance: "Allianz" };

/**
 * Baut je Writ einen Override-Eintrag aus beiden Quellen. Stimmen sie überein, ist der Wert
 * bestätigt; nennt nur eine Quelle einen Wert, steht er in `unconfirmed`; widersprechen sie sich,
 * wird nichts übernommen und der Widerspruch gemeldet.
 */
export function communityWritOverrides(
  writs: WritKey[],
  aidvir: { writs: Map<number, AidvirWrit>; turnins: Map<number, TurnIn> } | null,
  talents: TalentsWrit[] | null,
  verifiedAt: string,
): { overrides: Record<string, OverrideFields>; issues: Issue[] } {
  const overrides: Record<string, OverrideFields> = {};
  const issues: Issue[] = [];
  const byName = new Map<string, TalentsWrit[]>();
  for (const t of talents ?? []) {
    const key = normalizeName(t.target);
    byName.set(key, [...(byName.get(key) ?? []), t]);
  }

  for (const w of writs) {
    const subject = `writ:${w.itemId}`;
    const a = aidvir?.writs.get(w.itemId);
    const aTurnIn = aidvir?.turnins.get(w.itemId) ?? null;
    // Zuordnung über die Item-ID des verlangten Items, sonst über den Namen; jeweils mit Stufe.
    const itemId = w.requiredItemId ?? a?.requiredItemId ?? null;
    const byItem = itemId === null ? [] : (talents ?? []).filter((t) => t.itemId === itemId && t.tier === w.tier);
    const named = (byName.get(normalizeName(w.target)) ?? []).filter((t) => t.tier === w.tier);
    const t = byItem.length === 1 ? byItem[0] : named.length === 1 ? named[0] : undefined;
    if (a && t?.itemId != null && t.itemId !== a.requiredItemId) {
      issues.push({ severity: "warning", code: "community-conflict", subject, message: `Item: aidvir ${a.requiredItemId}, talentsforever ${t.itemId} – nicht übernommen` });
      continue;
    }
    const entry: OverrideFields = { verifiedAt, source: [], unconfirmed: [] };
    const used = new Set<string>();
    const unconfirmed = new Set<string>();

    // Stückzahl: aidvir nennt Item-ID und Menge, talentsforever die Menge zum Namen.
    if (a) {
      if (t && t.quantity !== a.quantity) {
        issues.push({ severity: "warning", code: "community-conflict", subject, message: `Stückzahl: aidvir ${a.quantity}, talentsforever ${t.quantity} – nicht übernommen` });
      } else {
        entry.requiredItems = [{ itemId: a.requiredItemId, quantity: a.quantity }];
        used.add("aidvir");
        if (t) used.add("talentsforever");
        else unconfirmed.add("requiredItems.quantity");
      }
    }

    // Kunde: gleicher NPC in beiden Quellen = bestätigt; Koordinaten aus aidvir.
    const tTurnIn = t?.turnIn ?? null;
    let turnIn: TurnIn | null = null;
    if (aTurnIn && tTurnIn) {
      if (aTurnIn.npc === tTurnIn.npc) {
        turnIn = aTurnIn;
        used.add("aidvir").add("talentsforever");
        const dist = Math.hypot((aTurnIn.x ?? 0) - (tTurnIn.x ?? 0), (aTurnIn.y ?? 0) - (tTurnIn.y ?? 0));
        if (dist > 1) {
          issues.push({ severity: "info", code: "community-coordinates", subject, message: `${aTurnIn.npc}: Koordinaten weichen ab (aidvir ${aTurnIn.x}, ${aTurnIn.y}; talentsforever ${tTurnIn.x}, ${tTurnIn.y})` });
        }
      } else {
        issues.push({ severity: "warning", code: "community-conflict", subject, message: `Kunde: aidvir ${aTurnIn.npc}, talentsforever ${tTurnIn.npc} – nicht übernommen` });
      }
    } else if (aTurnIn || tTurnIn) {
      turnIn = aTurnIn ?? tTurnIn;
      used.add(aTurnIn ? "aidvir" : "talentsforever");
      unconfirmed.add("turnIn");
    }
    if (turnIn) {
      // Writ-Kunden sind Welt-NPCs: derselbe Kunde für beide Fraktionen, außer die Quelle schränkt ein.
      const sides: Side[] = a?.side ? [a.side] : ["horde", "alliance"];
      entry.turnIn = Object.fromEntries(sides.map((s) => [s, turnIn]));
    }
    if (a?.side) {
      entry.notes = [`Nur ${SIDE_LABEL[a.side]} (laut aidvir; die Blizzard-API nennt keine Einschränkung)`];
      unconfirmed.add("notes");
    }

    if (used.size === 0) continue;
    entry.source = [...used];
    entry.unconfirmed = [...unconfirmed];
    overrides[String(w.itemId)] = entry;
  }
  return { overrides, issues };
}

// ---------------------------------------------------------------------------
// wago.tools DB2 SpellReagents (Client-Daten)

/**
 * Füllmengen aus den Reagenzien der "Stock Crate"-Zauber: Zeilen mit genau zwei Reagenzien,
 * davon eines eine Kiste. Ergebnis: Kisten-ID → Item-ID → Menge.
 */
export function fillQuantitiesFromReagents(rows: Record<string, string>[], crateIds: number[]): Map<number, Map<number, number>> {
  const crates = new Set(crateIds);
  const out = new Map<number, Map<number, number>>();
  for (const r of rows) {
    const reagents: [number, number][] = [];
    for (let i = 0; i < 8; i++) {
      const id = Number(r[`Reagent_${i}`]);
      if (id > 0) reagents.push([id, Number(r[`ReagentCount_${i}`])]);
    }
    if (reagents.length !== 2) continue;
    const crate = reagents.find(([id]) => crates.has(id));
    const other = reagents.find(([id]) => !crates.has(id));
    if (!crate || !other || !(other[1] > 0)) continue;
    const m = out.get(crate[0]) ?? new Map<number, number>();
    m.set(other[0], other[1]);
    out.set(crate[0], m);
  }
  return out;
}
