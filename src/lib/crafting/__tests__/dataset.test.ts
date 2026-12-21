import { describe, expect, it } from "vitest";
import { CRAFTING_ITEM_IDS, DATASET } from "../dataset";
import { validate } from "../importer";

describe("importierter Datenbestand", () => {
  it("enthält 150 Writs und 30 Kisten ohne Duplikate", () => {
    expect(DATASET.writs).toHaveLength(150);
    expect(DATASET.crates).toHaveLength(30);
    expect(new Set(DATASET.writs.map((w) => w.itemId)).size).toBe(150);
    expect(new Set(DATASET.writs.map((w) => w.questId)).size).toBe(150);
    expect(new Set(DATASET.crates.map((c) => c.itemId)).size).toBe(30);
    expect(validate(DATASET).filter((i) => i.severity === "error")).toEqual([]);
    expect(new Set(CRAFTING_ITEM_IDS).size).toBe(CRAFTING_ITEM_IDS.length);
  });

  it("hat plausible Mengen, Stufen und Ruf", () => {
    const repByTier: Record<string, number> = { journeyman: 175, expert: 225, artisan: 300 };
    for (const w of DATASET.writs) {
      expect(w.tier).not.toBeNull();
      expect(w.requiredItems.length).toBeGreaterThan(0);
      for (const r of w.reputation) expect(r.value).toBe(repByTier[w.tier!]);
      for (const r of w.requiredItems) if (r.quantity !== null) expect(Number.isInteger(r.quantity) && r.quantity > 0).toBe(true);
    }
    for (const c of DATASET.crates) {
      expect(c.fillOptions.length).toBeGreaterThan(0);
      for (const f of c.fillOptions) expect(Number.isInteger(f.quantity) && f.quantity! > 0).toBe(true);
      expect(new Set(c.fillOptions.map((f) => f.itemId)).size).toBe(c.fillOptions.length);
    }
  });

  it("benennt jedes referenzierte Item und nennt Quelle und Prüfdatum", () => {
    for (const id of CRAFTING_ITEM_IDS) expect(DATASET.items[String(id)]).toBeTruthy();
    for (const r of [...DATASET.writs, ...DATASET.crates]) {
      expect(r.sources.length).toBeGreaterThan(0);
      expect(r.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
