/**
 * Importiert Craftsman's Writs und Waylaid Crates nach src/data/crafting.json und schreibt
 * docs/data-coverage.md. Wiederholbar: gleiche Eingaben ergeben dieselben Dateien, IDs werden
 * dedupliziert, Blizzard-Antworten liegen in .cache/crafting-import/ (mit --refresh neu laden).
 *
 *   npm run import:crafting [-- --refresh] [-- --region us]
 *
 * Braucht BLIZZARD_CLIENT_ID und BLIZZARD_CLIENT_SECRET (z. B. aus .env.local).
 * Läuft nur lokal oder in CI, nie bei Leseanfragen der App.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CRATE_PREFIX,
  WRIT_PREFIX,
  buildDataset,
  coverageMarkdown,
  coverageSummary,
  writTarget,
  parseFillOptions,
  resolveName,
  tierFromText,
  type BlizzardItem,
  type BlizzardQuest,
  type NamedItem,
  type Overrides,
} from "../src/lib/crafting/importer.ts";
import { parseCsv } from "../src/lib/csv.ts";
import {
  communityWritOverrides,
  fillQuantitiesFromReagents,
  parseAidvirTurnins,
  parseAidvirWrits,
  parseTalentsWrits,
} from "../src/lib/crafting/community.ts";
import type { Issue } from "../src/lib/crafting/types.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_DIR = join(ROOT, ".cache", "crafting-import");
const args = process.argv.slice(2);
const REFRESH = args.includes("--refresh");
const REGION = args.includes("--region") ? args[args.indexOf("--region") + 1] : "eu";
const NAMESPACE = `static-forever-${REGION}`;
const API = `https://${REGION}.api.blizzard.com`;

// Blizzard erlaubt 100 Anfragen/s und 36.000/h; wir bleiben weit darunter.
const CONCURRENCY = 4;
const MIN_INTERVAL_MS = 60;
const MAX_RETRIES = 5;

let requests = 0;
let cacheHits = 0;

// ---------------------------------------------------------------------------
// HTTP: Token, Drosselung, Backoff, Deduplizierung, Dateicache

let token: string | null = null;
async function accessToken(): Promise<string> {
  if (token) return token;
  const id = process.env.BLIZZARD_CLIENT_ID;
  const secret = process.env.BLIZZARD_CLIENT_SECRET;
  if (!id || !secret) throw new Error("BLIZZARD_CLIENT_ID / BLIZZARD_CLIENT_SECRET fehlen");
  const res = await fetch("https://oauth.battle.net/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) throw new Error(`Blizzard-Token: HTTP ${res.status}`);
  token = ((await res.json()) as { access_token: string }).access_token;
  return token;
}

let nextSlot = 0;
async function throttle() {
  const now = Date.now();
  const wait = Math.max(0, nextSlot - now);
  nextSlot = Math.max(now, nextSlot) + MIN_INTERVAL_MS;
  if (wait) await new Promise((r) => setTimeout(r, wait));
}

let active = 0;
const queue: (() => void)[] = [];
async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= CONCURRENCY) await new Promise<void>((r) => queue.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    queue.shift()?.();
  }
}

const inflight = new Map<string, Promise<unknown>>();

/** GET gegen die Blizzard-API; 404 ergibt null. Gleiche Pfade werden nur einmal geladen. */
function blizzard<T>(path: string, params: Record<string, string> = {}): Promise<T | null> {
  const query = new URLSearchParams({ namespace: NAMESPACE, locale: "en_US", ...params });
  const key = `${path}?${query}`;
  if (!inflight.has(key)) inflight.set(key, load<T>(key));
  return inflight.get(key) as Promise<T | null>;
}

async function load<T>(key: string): Promise<T | null> {
  const file = join(CACHE_DIR, `${key.replace(/[^a-z0-9]+/gi, "_").slice(0, 180)}.json`);
  if (!REFRESH) {
    try {
      const cached = JSON.parse(await readFile(file, "utf8"));
      cacheHits++;
      return cached.notFound ? null : (cached as T);
    } catch {
      // nicht im Cache
    }
  }
  return withSlot(async () => {
    for (let attempt = 0; ; attempt++) {
      await throttle();
      requests++;
      const res = await fetch(`${API}${key}`, {
        headers: { Authorization: `Bearer ${await accessToken()}` },
      });
      if (res.status === 404) {
        await writeFile(file, JSON.stringify({ notFound: true }));
        return null;
      }
      if (res.ok) {
        const body = (await res.json()) as T;
        await writeFile(file, JSON.stringify(body));
        return body;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
        const retryAfter = Number(res.headers.get("retry-after"));
        const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      throw new Error(`Blizzard ${key}: HTTP ${res.status}`);
    }
  });
}

interface SearchPage {
  pageCount: number;
  results: { data: { id: number; name: Record<string, string> } }[];
}

/** Blizzard-Itemsuche (unscharf); liefert alle Treffer über alle Seiten. */
async function searchItems(name: string, maxPages = 10): Promise<NamedItem[]> {
  const out: NamedItem[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await blizzard<SearchPage>("/data/wow/search/item", {
      "name.en_US": name,
      orderby: "id",
      _pageSize: "100",
      _page: String(page),
    });
    if (!res) break;
    for (const r of res.results) {
      const n = r.data.name.en_US;
      if (n) out.push({ id: r.data.id, name: n });
    }
    if (page >= res.pageCount) break;
  }
  return out;
}

/** GET einer öffentlichen Seite oder Datei, gecacht wie die Blizzard-Antworten; Fehler ergeben null. */
async function cachedText(url: string): Promise<string | null> {
  const file = join(CACHE_DIR, `${url.replace(/[^a-z0-9]+/gi, "_").slice(0, 180)}.txt`);
  if (!REFRESH) {
    try {
      const text = await readFile(file, "utf8");
      cacheHits++;
      return text;
    } catch {
      // nicht im Cache
    }
  }
  for (let attempt = 0; attempt <= 3; attempt++) {
    try {
      requests++;
      const res = await fetch(url, { headers: { "User-Agent": "wowfd-import (+https://wowfd.vercel.app)" } });
      if (res.ok) {
        const text = await res.text();
        await writeFile(file, text);
        return text;
      }
      if (res.status !== 429 && res.status < 500) break;
    } catch {
      // Netzwerkfehler: erneut versuchen
    }
    await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
  }
  console.warn(`Nicht abrufbar: ${url}`);
  return null;
}

const AIDVIR = "https://aidvir.github.io/wow-forever-favor";
const TALENTS = "https://talentsforever.com/craftsmans-writs";

async function tsmCsv(region: string): Promise<Record<string, string>[]> {
  const url = `https://public-data.tradeskillmaster.com/forever/${region}/region/items.csv`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`TSM-CSV ${region}: HTTP ${res.status}`);
  return parseCsv(await res.text());
}

// ---------------------------------------------------------------------------

async function main() {
  await mkdir(CACHE_DIR, { recursive: true });
  const importedAt = new Date().toISOString().slice(0, 10);

  // 1. Erkennen: TSM-CSV beider Regionen (öffentlich) plus Blizzard-Suche für nie gehandelte Items.
  const namePool: NamedItem[] = [];
  const tsmRegions = new Map<number, string[]>();
  for (const region of ["eu", "us"]) {
    for (const row of await tsmCsv(region)) {
      const id = Number(row.itemId);
      if (!Number.isInteger(id) || !row.name) continue;
      namePool.push({ id, name: row.name });
      tsmRegions.set(id, [...new Set([...(tsmRegions.get(id) ?? []), region])]);
    }
  }
  const searched = [
    ...(await searchItems("Craftsman's Writ", 20)),
    ...(await searchItems("Waylaid Crate", 5)),
  ];
  namePool.push(...searched);

  const ids = (test: (n: string) => boolean) => [
    ...new Set(namePool.filter((i) => test(i.name)).map((i) => i.id)),
  ];
  const writIds = ids((n) => n.startsWith(WRIT_PREFIX));
  const crateIds = ids((n) => n.startsWith(CRATE_PREFIX));
  const sealedWritIds = ids((n) => /^Sealed \w+'s Writ$/.test(n));
  console.log(`Erkannt: ${writIds.length} Writs, ${crateIds.length} Kisten, ${sealedWritIds.length} Sealed Writs`);

  // 2. Details aus der Blizzard-API (gebündelt, gedrosselt, gecacht).
  const items = new Map<number, BlizzardItem>();
  await Promise.all(
    [...writIds, ...crateIds, ...sealedWritIds].map(async (id) => {
      const item = await blizzard<BlizzardItem>(`/data/wow/item/${id}`);
      if (item) items.set(id, item);
    }),
  );
  const quests = new Map<number, BlizzardQuest>();
  await Promise.all(
    [...items.values()].map(async (item) => {
      const questId = item.preview_item?.item_starts_quest?.quest?.id;
      if (!questId) return;
      const quest = await blizzard<BlizzardQuest>(`/data/wow/quest/${questId}`);
      if (quest) quests.set(questId, quest);
    }),
  );

  // 3. Gefüllte Kisten über die Suche finden (eine je Stufe und Qualität).
  const sealedCrates: BlizzardItem[] = [];
  for (const tier of ["Apprentice", "Journeyman", "Expert", "Artisan", "Elite"]) {
    for (const hit of await searchItems(`Sealed ${tier} Crate`, 2)) {
      if (hit.name !== `Sealed ${tier} Crate`) continue;
      const item = await blizzard<BlizzardItem>(`/data/wow/item/${hit.id}`);
      if (item) sealedCrates.push(item);
    }
  }

  // 4. Namen ohne Treffer in der CSV per Blizzard-Suche nachschlagen.
  const wanted = new Set<string>();
  for (const id of writIds) {
    const target = writTarget(items.get(id)?.name ?? "");
    if (target) wanted.add(target);
  }
  for (const id of crateIds) {
    const text = (items.get(id)?.preview_item?.spells ?? []).map((s) => s.description ?? "").join("\n");
    for (const f of parseFillOptions(text)) wanted.add(f.name);
  }
  for (const name of wanted) {
    const match = resolveName(name, namePool);
    if (match.status === "exact" || match.status === "normalized") continue;
    namePool.push(...(await searchItems(name, 3)));
  }

  // 5. Community-Daten für Writs (Stückzahl, Kunde) und Reagenzien der Füll-Zauber (Client-DB2).
  const sourceIssues: Issue[] = [];
  const unavailable = (id: string, url: string) =>
    sourceIssues.push({ severity: "warning", code: "source-unavailable", subject: `source:${id}`, message: `${url} nicht abrufbar oder nicht lesbar – Werte fehlen` });
  const [aWrits, aTurnins, tHtml] = await Promise.all([
    cachedText(`${AIDVIR}/data/writs.js`),
    cachedText(`${AIDVIR}/data/writ-turnins.json`),
    cachedText(TALENTS),
  ]);
  let aidvir = null;
  try {
    if (aWrits && aTurnins) aidvir = { writs: parseAidvirWrits(aWrits), turnins: parseAidvirTurnins(aTurnins) };
  } catch {
    // unten gemeldet
  }
  if (!aidvir?.writs.size) unavailable("aidvir", AIDVIR);
  const talents = tHtml ? parseTalentsWrits(tHtml) : null;
  if (!talents?.length) unavailable("talentsforever", TALENTS);
  const writKeys = writIds.flatMap((itemId) => {
    const item = items.get(itemId);
    const target = writTarget(item?.name ?? "");
    return target ? [{ itemId, target, tier: tierFromText(item?.preview_item?.name_description?.display_string), requiredItemId: null }] : [];
  });
  const community = communityWritOverrides(writKeys, aidvir?.writs.size ? aidvir : null, talents?.length ? talents : null, importedAt);
  community.issues.unshift(...sourceIssues);

  const builds = JSON.parse((await cachedText("https://wago.tools/api/builds")) ?? "{}") as Record<string, { version: string }[]>;
  const wagoBuild = builds.wowf?.[0]?.version;
  const reagentsCsv = wagoBuild ? await cachedText(`https://wago.tools/db2/SpellReagents/csv?build=${wagoBuild}`) : null;
  const fillQuantities = reagentsCsv ? fillQuantitiesFromReagents(parseCsv(reagentsCsv), crateIds) : undefined;
  if (!fillQuantities) unavailable("wago-db2", "https://wago.tools/db2/SpellReagents");

  // 6. Aufbauen, validieren, schreiben.
  const overridesPath = join(ROOT, "src", "data", "crafting-overrides.json");
  const overrides = JSON.parse(await readFile(overridesPath, "utf8")) as Overrides;
  const build = (await blizzard<{ _links?: { self?: { href?: string } } }>(`/data/wow/item/${writIds[0]}`))?._links?.self?.href;
  const buildVersion = /namespace=static-([^-]+)-/.exec(build ?? "")?.[1];

  const dataset = buildDataset({
    importedAt,
    sources: [
      {
        id: "tsm-csv",
        name: "TradeSkillMaster Public Data (WoW Forever, Region EU und US)",
        url: "https://public-data.tradeskillmaster.com/forever/{region}/region/items.csv",
        usedFor: "Erkennung der Writ- und Kisten-Items, Zuordnung von Namen zu Item-IDs",
      },
      {
        id: "blizzard-static",
        name: `Blizzard Game Data API, Namespace ${NAMESPACE}${buildVersion ? ` (Build ${buildVersion})` : ""}`,
        url: `${API}/data/wow/{item|quest|search/item}?namespace=${NAMESPACE}`,
        usedFor: "Quest-IDs, Writ-Stufe, Mindeststufe, Rufbelohnung, Geldbelohnung, Wiederholbarkeit, Kisten-Füllungen, gefüllte Kisten",
      },
      {
        id: "aidvir",
        name: "WoW Forever Market Tools (aidvir.github.io): data/writs.js und data/writ-turnins.json; nach eigener Angabe aus dem Live-Client über foreverchanges.pro und craftmanshelper",
        url: `${AIDVIR}/writs.html`,
        usedFor: "Writs: Stückzahl und Item-ID des verlangten Items, Kunde mit Zone und Koordinaten, Fraktionseinschränkung",
      },
      {
        id: "talentsforever",
        name: "Talents Forever: Craftsman's Writs, Daten aus der AllTheThings-Datenbank",
        url: TALENTS,
        usedFor: "Writs: unabhängige Gegenprobe für Stückzahl und Kunde",
      },
      {
        id: "wago-db2",
        name: `wago.tools DB2 SpellReagents${wagoBuild ? ` (Client-Build ${wagoBuild})` : ""}`,
        url: `https://wago.tools/db2/SpellReagents?build=${wagoBuild ?? ""}`,
        usedFor: "Kisten: tatsächlich verbrauchte Füllmengen, wenn das Etikett abweicht",
      },
      {
        id: "override",
        name: "src/data/crafting-overrides.json",
        url: "src/data/crafting-overrides.json",
        usedFor: "Von Hand geprüfte Werte und Regeln, die keine API liefert (je Eintrag mit source und verifiedAt)",
      },
    ],
    writIds,
    crateIds,
    sealedWritIds,
    items,
    quests,
    sealedCrates,
    namePool,
    tsmRegions,
    overrides,
    community: { writs: community.overrides, issues: community.issues },
    fillQuantities,
  });

  await writeFile(join(ROOT, "src", "data", "crafting.json"), `${JSON.stringify(dataset, null, 1)}\n`);
  await mkdir(join(ROOT, "docs"), { recursive: true });
  await writeFile(join(ROOT, "docs", "data-coverage.md"), coverageMarkdown(dataset));

  const s = coverageSummary(dataset);
  console.log(
    `Geschrieben: ${s.writs} Writs, ${s.crates} Kisten · ${s.issues.error} Fehler, ${s.issues.warning} Warnungen, ` +
      `${s.issues.info} Hinweise · ${requests} API-Anfragen, ${cacheHits} aus dem Cache`,
  );
  if (s.issues.error > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
