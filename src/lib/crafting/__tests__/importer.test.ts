import { describe, expect, it } from "vitest";
import {
  buildDataset,
  crateParts,
  normalizeName,
  parseFillOptions,
  resolveName,
  tierFromText,
  validate,
  type BlizzardItem,
  type BlizzardQuest,
  type ImportInput,
} from "../importer";

describe("Parser", () => {
  it("liest Füllungen mit Stückzahlen aus dem Zaubertext", () => {
    const text = "Use: Fill the crate with any bundle from the following list:\n- 20 Peacebloom\n- 10 Khadgar's Whisker\n- 45 Gold Power Core";
    expect(parseFillOptions(text)).toEqual([
      { quantity: 20, name: "Peacebloom" },
      { quantity: 10, name: "Khadgar's Whisker" },
      { quantity: 45, name: "Gold Power Core" },
    ]);
    expect(parseFillOptions("Use: something else")).toEqual([]);
  });

  it("erkennt Stufe und Kategorie", () => {
    expect(tierFromText("Journeyman")).toBe("journeyman");
    expect(tierFromText("Sealed Artisan's Writ")).toBe("artisan");
    expect(tierFromText("Elite")).toBeNull();
    expect(crateParts("Waylaid Crate: Earthly Expert Herbs")).toEqual({ tier: "expert", category: "Earthly Herbs" });
  });

  it("normalisiert Schreibweisen", () => {
    expect(normalizeName("Elixir of Ogre's Strength")).toBe(normalizeName("Elixir of Ogre Strength"));
    expect(normalizeName("Potion of Demonslaying")).toBe(normalizeName("Potion of Demon Slaying"));
  });
});

describe("resolveName", () => {
  const pool = [
    { id: 1, name: "Pearl-handled Dagger" },
    { id: 2, name: "Gyromatic Micro-Adjustor" },
    { id: 3, name: "Twin" },
    { id: 4, name: "Twin" },
    { id: 5, name: "Craftsman's Writ: Twin" },
    { id: 6, name: "Recipe: Pearl-handled Dagger" },
  ];
  it("ordnet exakte und normalisierte Namen zu", () => {
    expect(resolveName("Pearl-Handled Dagger", pool)).toEqual({ status: "normalized", item: pool[0] });
  });
  it("übernimmt ähnliche Namen nie, sondern meldet Kandidaten", () => {
    const m = resolveName("Gyromatic Micro-Adjuster", pool);
    expect(m.status).toBe("unresolved");
    expect(m.status === "unresolved" && m.candidates.map((c) => c.id)).toEqual([2]);
  });
  it("meldet mehrdeutige Namen", () => {
    expect(resolveName("Twin", pool).status).toBe("ambiguous");
  });
});

function fixture(overrides: ImportInput["overrides"] = {}): ImportInput {
  const items = new Map<number, BlizzardItem>([
    [100, { id: 100, name: "Craftsman's Writ: Iron Thing", required_level: 20, preview_item: { name_description: { display_string: "Expert" }, item_starts_quest: { quest: { id: 900 } } } }],
    [101, { id: 101, name: "Craftsman's Writ: Iron Thing 2", required_level: 20, preview_item: { name_description: { display_string: "Expert" }, item_starts_quest: { quest: { id: 901 } } } }],
    [200, { id: 200, name: "Waylaid Crate: Apprentice Herbs", quality: { type: "COMMON" }, required_level: 10, preview_item: { spells: [{ description: "Use: Fill the crate with any bundle from the following list:\n- 20 Peacebloom\n- 10 Earthroot" }] } }],
  ]);
  const rep = (v: number): BlizzardQuest["rewards"] => ({ reputations: [{ reward: { id: 2587 }, value: v }, { reward: { id: 2586 }, value: v }] });
  const quests = new Map<number, BlizzardQuest>([
    [900, { id: 900, title: "Craftsman's Writ: Iron Thing", rewards: rep(225) }],
    [901, { id: 901, title: "Craftsman's Writ: Iron Thing 2", rewards: rep(225) }],
  ]);
  return {
    importedAt: "2026-12-21",
    sources: [],
    writIds: [101, 100, 100],
    crateIds: [200, 200],
    sealedWritIds: [],
    items,
    quests,
    sealedCrates: [{ id: 300, name: "Sealed Apprentice Crate", quality: { type: "COMMON" } }, { id: 301, name: "Sealed Apprentice Crate", quality: { type: "UNCOMMON" } }],
    namePool: [{ id: 10, name: "Iron Thing" }, { id: 11, name: "Iron Thing 2" }, { id: 2447, name: "Peacebloom" }, { id: 2449, name: "Earthroot" }],
    tsmRegions: new Map([[100, ["eu"]], [200, ["eu", "us"]]]),
    overrides,
  };
}

describe("buildDataset", () => {
  it("dedupliziert IDs und ist deterministisch", () => {
    const a = buildDataset(fixture());
    const b = buildDataset(fixture());
    expect(a).toEqual(b);
    expect(a.writs.map((w) => w.itemId)).toEqual([100, 101]);
    expect(a.crates).toHaveLength(1);
    expect(validate(a).filter((i) => i.code === "duplicate")).toEqual([]);
  });

  it("übernimmt API-Werte und lässt Unbelegtes null", () => {
    const ds = buildDataset(fixture());
    const w = ds.writs[0];
    expect(w).toMatchObject({ questId: 900, tier: "expert", requiredLevel: 20, goldReward: null, repeatable: false });
    expect(w.requiredItems).toEqual([{ itemId: 10, name: "Iron Thing", quantity: null }]);
    expect(w.reputation).toEqual([{ factionId: 2586, value: 225 }, { factionId: 2587, value: 225 }]);
    expect(w.missing).toEqual(expect.arrayContaining(["goldReward", "turnIn", "requiredItems.quantity"]));
    const c = ds.crates[0];
    expect(c.sealedCrateItemId).toBe(300);
    expect(c.fillOptions).toEqual([
      { itemId: 2447, name: "Peacebloom", quantity: 20 },
      { itemId: 2449, name: "Earthroot", quantity: 10 },
    ]);
    expect(c.merchantsFavor).toBeNull();
    expect(ds.issues.find((i) => i.code === "not-in-tsm" && i.subject === "writ:101")).toBeTruthy();
  });

  it("füllt Lücken aus Overrides, meldet Widersprüche und ignoriert unbelegte Einträge", () => {
    const ds = buildDataset(
      fixture({
        writs: {
          "100": { requiredItems: [{ itemId: 10, quantity: 3 }], goldReward: 5000, reputation: [{ factionId: 2587, value: 999 }], source: "in-game", verifiedAt: "2026-12-20" },
          "101": { goldReward: 1 },
        },
        sealedCrates: { "300": { merchantsFavor: 5, source: "in-game", verifiedAt: "2026-12-20" } },
      }),
    );
    const w = ds.writs[0];
    expect(w.requiredItems[0].quantity).toBe(3);
    expect(w.goldReward).toBe(5000);
    expect(w.reputation[1].value).toBe(225); // API gewinnt
    expect(w.sources).toContain("in-game");
    expect(w.verifiedAt).toBe("2026-12-20");
    expect(ds.issues.some((i) => i.code === "override-conflict" && i.subject === "writ:100")).toBe(true);
    expect(ds.writs[1].goldReward).toBeNull();
    expect(ds.issues.some((i) => i.code === "override-unsourced" && i.subject === "writ:101")).toBe(true);
    expect(ds.crates[0].merchantsFavor).toBe(5);
  });

  it("wendet Kisten-Regeln je gefüllter Kiste und Vorgaben nacheinander an und merkt Unbestätigtes", () => {
    const input = fixture({
      crateDefaults: {
        turnIn: { horde: { npc: "Dokimi", zone: "The Barrens", x: 50.1, y: 29.4 } },
        repeatable: true,
        reputation: [],
        notes: ["Hinweis"],
        unconfirmed: ["reputation"],
        source: ["guide-a", "guide-b"],
        verifiedAt: "2026-12-19",
      },
      sealedCrates: { "300": { merchantsFavor: 5, goldReward: 250, unconfirmed: ["goldReward"], source: "guide-a", verifiedAt: "2026-12-20" } },
    });
    input.sealedCrates[0].preview_item = { binding: { type: "ON_ACQUIRE" } };
    const c = buildDataset(input).crates[0];
    expect(c).toMatchObject({ merchantsFavor: 5, goldReward: 250, repeatable: true, reputation: [] });
    expect(c.turnIn?.horde?.npc).toBe("Dokimi");
    expect(c.unconfirmed.sort()).toEqual(["goldReward", "reputation"]);
    expect(c.sources).toEqual(expect.arrayContaining(["guide-a", "guide-b"]));
    expect(c.verifiedAt).toBe("2026-12-19");
    expect(c.missing).not.toContain("reputation"); // [] = belegt: kein Ruf
    expect(c.notes[0]).toMatch(/bindet beim Aufheben/);
    expect(c.notes).toContain("Hinweis");
  });

  it("übernimmt abweichende Füllmengen aus den Reagenzien des Füll-Zaubers", () => {
    const input = fixture();
    input.fillQuantities = new Map([[200, new Map([[2449, 40]])]]);
    const ds = buildDataset(input);
    expect(ds.crates[0].fillOptions[1]).toEqual({ itemId: 2449, name: "Earthroot", quantity: 40 });
    expect(ds.crates[0].sources).toContain("wago-db2");
    expect(ds.issues.some((i) => i.code === "fill-quantity-from-client" && i.subject === "crate:200")).toBe(true);
  });

  it("lässt Overrides vor Community-Daten gelten und meldet Widersprüche", () => {
    const input = fixture({ writs: { "100": { requiredItems: [{ itemId: 10, quantity: 2 }], source: "in-game", verifiedAt: "2026-12-20" } } });
    input.community = {
      writs: { "100": { requiredItems: [{ itemId: 10, quantity: 1 }], source: ["aidvir"], verifiedAt: "2026-12-21", unconfirmed: ["requiredItems.quantity"] } },
      issues: [],
    };
    const ds = buildDataset(input);
    expect(ds.writs[0].requiredItems[0].quantity).toBe(2);
    expect(ds.writs[0].unconfirmed).toEqual([]);
    expect(ds.issues.some((i) => i.code === "override-conflict" && i.message.includes("aidvir"))).toBe(true);
  });
});
