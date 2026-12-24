import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CRAFTING_ITEM_IDS, DATASET, ENCHANTS } from "@/lib/crafting/dataset";

// Blob-Speicher: liefert gespeicherte Snapshots und zählt die Lesezugriffe.
const blob = vi.hoisted(() => ({ get: vi.fn(), snapshots: new Map<string, unknown>() }));
vi.mock("@vercel/blob", () => ({
  BlobNotFoundError: class BlobNotFoundError extends Error {},
  get: blob.get,
  head: vi.fn(),
  list: vi.fn(),
  put: vi.fn(),
}));

const fetchSpy = vi.fn(() => Promise.reject(new Error("Externe Anfrage verboten")));

function snapshot(region: string, scope: string, field: string) {
  const ids = CRAFTING_ITEM_IDS.filter((id) => id % 7 !== 0); // ein Teil ohne Angebot
  return {
    region,
    ...(scope ? { scope } : {}),
    tsmUpdatedAt: new Date(Date.now() - 3600_000).toISOString(),
    fetchedAt: new Date().toISOString(),
    trackedItemIds: [...CRAFTING_ITEM_IDS],
    items: ids.map((itemId) => ({ itemId, values: { [field]: 100 + (itemId % 1000), quantity: 50 } })),
  };
}

async function routes() {
  vi.resetModules();
  const api = await import("@/lib/api");
  api.resetRateLimit();
  return {
    writs: (await import("../writs/route")).GET,
    crates: (await import("../crates/route")).GET,
    enchants: (await import("../enchants/route")).GET,
    items: (await import("../items/route")).GET,
    batch: (await import("../items/batch/route")).POST,
    coverage: (await import("../coverage/route")).GET,
    mcp: (await import("../mcp/route")).POST,
  };
}

const req = (path: string, init?: RequestInit) => new Request(`http://localhost${path}`, init);

beforeEach(() => {
  blob.snapshots.clear();
  blob.snapshots.set("snapshots/eu/latest.json", snapshot("eu", "", "marketValue"));
  blob.snapshots.set("blizzard/114/snapshots/eu/latest.json", snapshot("eu", "blizzard/114", "minBuyout"));
  blob.get.mockReset();
  blob.get.mockImplementation(async (path: string) => {
    const data = blob.snapshots.get(path);
    if (!data) return null;
    return { statusCode: 200, stream: new Response(JSON.stringify(data)).body };
  });
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /api/writs", () => {
  it("liefert alle 150 Writs mit Preisen in einer Anfrage – ein Blob-Zugriff, kein externer Aufruf", async () => {
    const r = await routes();
    const res = await r.writs(req("/api/writs?region=eu"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.count).toBe(150);
    expect(body.writs).toHaveLength(150);
    expect(body.writs.filter((w: { totalCost: number | null }) => w.totalCost !== null).length).toBeGreaterThan(100);
    expect(body.meta).toMatchObject({ region: "eu", source: "tsm", priceField: "marketValue", stale: false });
    expect(body.meta.dataUpdatedAt).toBeTruthy();
    expect(blob.get).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res.headers.get("cache-control")).toContain("s-maxage");
  });

  it("teilt den Snapshot zwischen gleichzeitigen und folgenden Anfragen", async () => {
    const r = await routes();
    await Promise.all(Array.from({ length: 20 }, () => r.writs(req("/api/writs"))));
    await r.crates(req("/api/crates"));
    await r.items(req("/api/items?ids=2447,765"));
    expect(blob.get).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("filtert nach Stufe, Item-ID und Feldern und leitet das Haus aus ruleset + faction ab", async () => {
    const r = await routes();
    const body = await (await r.writs(req("/api/writs?ruleset=normal&faction=horde&tier=artisan&fields=name,netCostPer1000Rep&sort=-netCostPer1000Rep"))).json();
    expect(body.meta).toMatchObject({ source: "blizzard", house: 114, faction: "horde", priceField: "minBuyout" });
    expect(body.count).toBe(DATASET.writs.filter((w) => w.tier === "artisan").length);
    expect(Object.keys(body.writs[0]).sort()).toEqual(["itemId", "name", "netCostPer1000Rep"]);
    const target = DATASET.writs[0];
    const one = await (await r.writs(req(`/api/writs?itemId=${target.requiredItems[0].itemId}`))).json();
    expect(one.writs.map((w: { itemId: number }) => w.itemId)).toContain(target.itemId);
  });

  it("antwortet bei fehlendem Snapshot mit Stammdaten und Kennzeichnung statt externem Abruf", async () => {
    blob.snapshots.clear();
    const r = await routes();
    const body = await (await r.writs(req("/api/writs?region=us"))).json();
    expect(body.count).toBe(150);
    expect(body.writs[0].writPrice).toBeNull();
    expect(body.meta.warnings[0]).toMatch(/Kein gespeicherter/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("liefert bei Speicher-Ausfall den letzten Stand gekennzeichnet", async () => {
    const r = await routes();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await r.writs(req("/api/writs"));
      vi.setSystemTime(Date.now() + 120_000);
      blob.get.mockRejectedValueOnce(new Error("Blob down"));
      const body = await (await r.writs(req("/api/writs"))).json();
      expect(body.meta.snapshot).toMatchObject({ servedFrom: "stale-memory", error: "Blob down" });
      expect(body.writs.some((w: { totalCost: number | null }) => w.totalCost !== null)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lehnt ungültige Parameter mit 400 ab", async () => {
    const r = await routes();
    for (const q of ["region=cn", "tier=legendary", "itemId=abc", "source=tsm&price=minBuyout", "sort=nope", "house=999"]) {
      expect((await r.writs(req(`/api/writs?${q}`))).status).toBe(400);
    }
  });

  it("begrenzt Anfragen je Client", async () => {
    const r = await routes();
    const { RATE_LIMIT } = await import("@/lib/api");
    const headers = { "x-forwarded-for": "203.0.113.9" };
    for (let i = 0; i < RATE_LIMIT.max; i++) await r.writs(req("/api/writs?fields=name", { headers }));
    const res = await r.writs(req("/api/writs", { headers }));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await r.writs(req("/api/writs?fields=name", { headers: { "x-forwarded-for": "203.0.113.10" } }))).status).toBe(200);
  });
});

describe("Crates, Items, Coverage", () => {
  it("liefert alle Kisten mit günstigster Füllung", async () => {
    const r = await routes();
    const body = await (await r.crates(req("/api/crates?quality=uncommon"))).json();
    expect(body.count).toBe(DATASET.crates.filter((c) => c.quality === "uncommon").length);
    const c = body.crates[0];
    expect(c.fillCost).toBe(Math.min(...c.fillOptions.filter((o: { cost: number | null }) => o.cost !== null).map((o: { cost: number }) => o.cost)));
    const source = DATASET.crates.find((x) => x.itemId === c.itemId)!;
    expect(c.merchantsFavor).toBe(source.merchantsFavor);
    expect(c.netCost).toBe(c.totalCost === null ? null : c.totalCost - (source.goldReward ?? 0));
    expect(c.costPerFavor).toBe(c.netCost === null ? null : Math.round(c.netCost / source.merchantsFavor!));
  });

  it("sortiert Kisten nach costPerFavor und Writs nach netCostPer1000Rep, null am Ende", async () => {
    const r = await routes();
    const ascending = (xs: (number | null)[]) => {
      const n = xs.filter((x): x is number => x !== null);
      expect(xs.slice(0, n.length)).toEqual(n);
      expect(n).toEqual([...n].sort((a, b) => a - b));
    };
    const crates = await (await r.crates(req("/api/crates?sort=costPerFavor"))).json();
    ascending(crates.crates.map((c: { costPerFavor: number | null }) => c.costPerFavor));
    const writs = await (await r.writs(req("/api/writs?sort=netCostPer1000Rep"))).json();
    ascending(writs.writs.map((w: { netCostPer1000Rep: number | null }) => w.netCostPer1000Rep));
  });

  it("POST /api/items/batch dedupliziert IDs und unterscheidet Status", async () => {
    const r = await routes();
    const missing = CRAFTING_ITEM_IDS.find((id) => id % 7 === 0)!;
    const priced = CRAFTING_ITEM_IDS.find((id) => id % 7 !== 0)!;
    const res = await r.batch(req("/api/items/batch", { method: "POST", body: JSON.stringify({ ids: [priced, priced, missing, 1], source: "blizzard", house: 114 }) }));
    const body = await res.json();
    expect(body.count).toBe(3);
    expect(body.items.map((i: { status: string }) => i.status)).toEqual(["ok", "no_listings", "not_in_snapshot"]);
    expect(fetchSpy).not.toHaveBeenCalled();
    const tooMany = Array.from({ length: 501 }, (_, i) => i + 1);
    expect((await r.batch(req("/api/items/batch", { method: "POST", body: JSON.stringify({ ids: tooMany }) }))).status).toBe(400);
    expect((await r.batch(req("/api/items/batch", { method: "POST", body: "[1]" }))).status).toBe(400);
  });

  it("GET /api/coverage nennt Lücken und fehlende Preise", async () => {
    const r = await routes();
    const body = await (await r.coverage(req("/api/coverage"))).json();
    expect(body.dataset.writs).toBe(150);
    expect(body.dataset.fields["writs.goldReward"].total).toBe(150);
    expect(body.prices.noPriceData.length).toBeGreaterThan(0);
    expect(body.issues.every((i: { severity: string }) => i.severity !== "info")).toBe(true);
  });
});

describe("GET /api/enchants", () => {
  it("filtert nach Rolle und Platz und rechnet Reagenzien aus dem gespeicherten Snapshot", async () => {
    const r = await routes();
    const all = await (await r.enchants(req("/api/enchants"))).json();
    expect(all.count).toBe(ENCHANTS.enchants.length);
    for (const role of ["healer", "tank", "rdps", "mdps"]) {
      const body = await (await r.enchants(req(`/api/enchants?role=${role}`))).json();
      expect(body.count).toBeGreaterThan(8);
      for (const e of body.enchants) {
        expect(e.roles.map((x: { role: string }) => x.role)).toContain(role);
        expect(e.formula.text).toBeTruthy();
      }
    }
    for (const e of all.enchants) {
      const costs = e.materials.filter((m: { priceStatus: string }) => m.priceStatus !== "binds_on_pickup").map((m: { cost: number | null }) => m.cost);
      expect(e.materialCost).toBe(costs.includes(null) ? null : costs.reduce((a: number, b: number) => a + b, 0));
    }
    expect(blob.get).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("weist seelengebundene Reagenzien aus statt sie zu bepreisen", async () => {
    const r = await routes();
    const body = await (await r.enchants(req("/api/enchants?itemId=274394"))).json();
    const [e] = body.enchants;
    expect(e).toMatchObject({ name: "Enchant 2H Weapon - Spellblasting", accuracy: "estimate", formulaPrice: null, formulaPriceStatus: null });
    expect(e.assumptions[0]).toContain("1× Blood of Heroes");
    expect(e.materials.find((m: { name: string }) => m.name === "Blood of Heroes")).toMatchObject({ priceStatus: "binds_on_pickup", cost: null });
  });

  it("lehnt unbekannte Rollen und Plätze mit 400 ab", async () => {
    const r = await routes();
    for (const q of ["role=dps", "slot=head", "sort=nope"]) expect((await r.enchants(req(`/api/enchants?${q}`))).status).toBe(400);
  });
});

describe("MCP", () => {
  const rpc = (r: Awaited<ReturnType<typeof routes>>, body: unknown) =>
    r.mcp(req("/api/mcp", { method: "POST", body: JSON.stringify(body) }));

  it("initialisiert, listet Tools und beantwortet Batch-Abfragen lokal", async () => {
    const r = await routes();
    const init = await (await rpc(r, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect((await rpc(r, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    const list = await (await rpc(r, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(["get_writs", "get_crates", "get_enchants", "get_item_prices", "get_coverage"]);
    const call = await (await rpc(r, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_writs", arguments: { fields: ["name", "netCost"] } } })).json();
    expect(call.result.structuredContent.count).toBe(150);
    const tank = await (await rpc(r, { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "get_enchants", arguments: { role: ["tank"], slot: ["neck"] } } })).json();
    expect(tank.result.structuredContent.enchants.map((e: { name: string }) => e.name)).toEqual(["Enchant Necklace - Deflection"]);
    const ids = DATASET.crates.slice(0, 3).map((c) => c.itemId);
    const items = await (await rpc(r, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_item_prices", arguments: { ids } } })).json();
    expect(items.result.structuredContent.items).toHaveLength(3);
    const bad = await (await rpc(r, { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "get_writs", arguments: { region: "cn" } } })).json();
    expect(bad.result.isError).toBe(true);
    expect(blob.get).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
