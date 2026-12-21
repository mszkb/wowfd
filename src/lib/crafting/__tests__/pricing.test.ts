import { describe, expect, it } from "vitest";
import type { Snapshot } from "../../tsm";
import { priceCrate, priceLookup, priceWrit, reputationFor } from "../pricing";
import type { Crate, CraftingDataset, Writ } from "../types";

const factions: CraftingDataset["factions"] = [
  { id: 2587, name: "Durotar Supply and Logistics", side: "horde" },
  { id: 2586, name: "Azeroth Commerce Authority", side: "alliance" },
];

const snap = (items: [number, Record<string, number>][], tracked: number[]): Snapshot => ({
  region: "eu",
  tsmUpdatedAt: "2026-12-20T00:00:00.000Z",
  fetchedAt: "2026-12-20T00:10:00.000Z",
  trackedItemIds: tracked,
  items: items.map(([itemId, values]) => ({ itemId, values })),
});

const writ = (over: Partial<Writ> = {}): Writ => ({
  itemId: 100,
  questId: 900,
  name: "Craftsman's Writ: Thing",
  tier: "journeyman",
  requiredLevel: 10,
  requiredItems: [{ itemId: 10, name: "Thing", quantity: null }],
  reputation: [{ factionId: 2586, value: 175 }, { factionId: 2587, value: 175 }],
  goldReward: null,
  turnIn: null,
  repeatable: false,
  prerequisites: { minLevel: 10, notes: [] },
  sources: ["blizzard-static"],
  verifiedAt: "2026-12-21",
  missing: [],
  ...over,
});

describe("priceLookup", () => {
  const s = snap([[1, { minBuyout: 500, quantity: 3 }], [2, { marketValue: 0 }]], [1, 2, 3]);
  it("unterscheidet fehlende Angebote von fehlenden Preisdaten", () => {
    const blizz = priceLookup(s, "blizzard", "minBuyout");
    expect(blizz(1)).toEqual({ itemId: 1, price: 500, status: "ok", available: 3 });
    expect(blizz(3).status).toBe("no_listings");
    expect(blizz(4).status).toBe("not_in_snapshot");
    const tsm = priceLookup(s, "tsm", "marketValue");
    expect(tsm(2).status).toBe("no_price_data");
    expect(tsm(3).status).toBe("no_price_data");
    expect(priceLookup(null, "tsm", "marketValue")(1).status).toBe("not_in_snapshot");
  });
  it("kennzeichnet alte Snapshots ohne trackedItemIds nicht als 'kein Angebot'", () => {
    const old = { ...s, trackedItemIds: undefined };
    expect(priceLookup(old, "blizzard", "minBuyout")(3).status).toBe("not_in_snapshot");
  });
});

describe("priceWrit", () => {
  const s = snap([[100, { marketValue: 12_345 }], [10, { marketValue: 7_000 }]], [100, 10]);
  const prices = priceLookup(s, "tsm", "marketValue");

  it("rechnet Writ-Preis, Material, Gesamt, Netto und je 1000 Ruf (in Kupfer)", () => {
    const v = priceWrit(writ({ requiredItems: [{ itemId: 10, name: "Thing", quantity: 3 }], goldReward: 5_000 }), prices, factions, "horde");
    expect(v.writPrice).toBe(12_345);
    expect(v.itemsCost).toBe(21_000);
    expect(v.totalCost).toBe(33_345);
    expect(v.netCost).toBe(28_345);
    expect(v.reputation).toBe(175);
    expect(v.netCostPer1000Rep).toBe(Math.round((28_345 / 175) * 1000)); // 161971
    expect(v.accuracy).toBe("exact");
  });

  it("rechnet bei unbelegter Menge mit 1 und kennzeichnet das als Schätzung", () => {
    const v = priceWrit(writ(), prices, factions);
    expect(v.requiredItems[0]).toMatchObject({ quantity: null, quantityUsed: 1, cost: 7_000 });
    expect(v.totalCost).toBe(19_345);
    expect(v.netCost).toBe(19_345);
    expect(v.accuracy).toBe("estimate");
    expect(v.assumptions).toHaveLength(2);
  });

  it("liefert null statt falscher Summen, wenn Preise fehlen", () => {
    const v = priceWrit(writ({ requiredItems: [{ itemId: 99, name: "X", quantity: 1 }] }), prices, factions);
    expect(v.itemsCost).toBeNull();
    expect(v.totalCost).toBeNull();
    expect(v.netCostPer1000Rep).toBeNull();
    expect(v.warnings).toEqual(["X: not_in_snapshot"]);
  });

  it("wählt den Ruf je Fraktion", () => {
    const rewards = [{ factionId: 2586, value: 100 }, { factionId: 2587, value: 200 }];
    expect(reputationFor(rewards, factions, "horde")).toBe(200);
    expect(reputationFor(rewards, factions, "alliance")).toBe(100);
    expect(reputationFor(rewards, factions)).toBeNull();
  });
});

describe("priceCrate", () => {
  const crate: Crate = {
    itemId: 200, name: "Waylaid Crate: Apprentice Herbs", tier: "apprentice", category: "Herbs", quality: "common",
    requiredLevel: 10, sealedCrateItemId: 300,
    fillOptions: [
      { itemId: 1, name: "A", quantity: 20 },
      { itemId: 2, name: "B", quantity: 10 },
      { itemId: 3, name: "C", quantity: 10 },
    ],
    merchantsFavor: 5, goldReward: null, reputation: [], turnIn: null, repeatable: null,
    sources: ["blizzard-static"], verifiedAt: "2026-12-21", missing: [],
  };
  it("wählt die günstigste Füllung und rechnet Kosten je Favor", () => {
    const s = snap([[200, { minBuyout: 1_000, quantity: 1 }], [1, { minBuyout: 30, quantity: 100 }], [2, { minBuyout: 50, quantity: 5 }]], [200, 1, 2, 3]);
    const v = priceCrate(crate, priceLookup(s, "blizzard", "minBuyout"), factions);
    expect(v.fillOptions.map((o) => o.cost)).toEqual([600, 500, null]);
    expect(v.cheapestFill?.name).toBe("B");
    expect(v.fillCost).toBe(500);
    expect(v.totalCost).toBe(1_500);
    expect(v.costPerFavor).toBe(300);
    expect(v.warnings).toEqual(["B: nur 5 angeboten, 10 benötigt"]);
    expect(v.assumptions.length).toBe(2);
    expect(v.crateAvailable).toBe(1);
    expect(v.fillOptions[0].available).toBe(100);
  });

  it("nennt die angebotene Menge des Writs selbst nur bei Blizzard", () => {
    const s = snap([[100, { minBuyout: 2_000, marketValue: 2_000, quantity: 7 }], [10, { minBuyout: 10, marketValue: 10, quantity: 40 }]], [100, 10]);
    const blizz = priceWrit(writ(), priceLookup(s, "blizzard", "minBuyout"), factions);
    expect(blizz.writAvailable).toBe(7);
    expect(blizz.requiredItems[0].available).toBe(40);
    const tsm = priceWrit(writ(), priceLookup(s, "tsm", "marketValue"), factions);
    expect("writAvailable" in tsm).toBe(false);
  });
});
