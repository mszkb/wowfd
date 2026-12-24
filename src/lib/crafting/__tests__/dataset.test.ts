import { describe, expect, it } from "vitest";
import { CRAFTING_ITEM_IDS, DATASET, ENCHANTS, craftingItemName } from "../dataset";
import { validate } from "../importer";
import { ENCHANT_ROLES, ENCHANT_SLOTS } from "../types";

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
    for (const id of CRAFTING_ITEM_IDS) expect(craftingItemName(id)).toBeTruthy();
    for (const r of [...DATASET.writs, ...DATASET.crates]) {
      expect(r.sources.length).toBeGreaterThan(0);
      expect(r.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("Verzauberungen", () => {
  it("sind eindeutig, vollständig belegt oder als fehlend gekennzeichnet", () => {
    const sourceIds = new Set(ENCHANTS.sources.map((s) => s.id));
    expect(new Set(ENCHANTS.enchants.map((e) => e.itemId)).size).toBe(ENCHANTS.enchants.length);
    for (const e of ENCHANTS.enchants) {
      expect(e.slots.length).toBeGreaterThan(0);
      for (const s of e.slots) expect(ENCHANT_SLOTS).toContain(s);
      for (const r of e.roles) expect(ENCHANT_ROLES).toContain(r.role);
      expect(new Set(e.roles.map((r) => r.role)).size).toBe(e.roles.length);
      expect(e.sources.length).toBeGreaterThan(0);
      for (const s of e.sources) expect(sourceIds).toContain(s);
      expect(e.materials.length).toBeGreaterThan(0);
      for (const m of e.materials) expect(Number.isInteger(m.quantity) && m.quantity > 0).toBe(true);
      // Ohne bekannte Quelle: null, als fehlend markiert und nicht empfohlen.
      const unknown = e.formula.kind === "unknown";
      expect(e.formula.text === null).toBe(unknown);
      expect(e.missing.includes("formula.text")).toBe(unknown);
      if (unknown) expect(e.roles).toEqual([]);
      expect(e.formula.merchantsFavor !== null).toBe(e.formula.kind === "favor-vendor");
    }
  });

  it("verfolgt Preise nur für handelbare Formeln und Reagenzien", () => {
    const tracked = new Set(CRAFTING_ITEM_IDS);
    for (const e of ENCHANTS.enchants) {
      if (e.type === "enchant") expect(tracked.has(e.itemId)).toBe(e.formula.bindsOnPickup === false);
      for (const m of e.materials) expect(tracked.has(m.itemId)).toBe(!m.bindsOnPickup);
    }
  });
});
