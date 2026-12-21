import { describe, expect, it } from "vitest";
import {
  communityWritOverrides,
  fillQuantitiesFromReagents,
  parseAidvirTurnins,
  parseAidvirWrits,
  parseTalentsWrits,
} from "../community";

const AIDVIR_JS = `export const WRIT_REP = {};
export const WRITS = [
  [264011, AL, J, 3391, 1, 175, "Alliance"], [264037, EN, J, 8069, 200, 125],
  [264050, BS, E, 7000, 1, 200],
].map(x => x);`;
const AIDVIR_JSON = JSON.stringify({
  npcs: [
    { n: "Sos'mol", zone: "Alterac Mountains", x: 38.3, y: 61.3 },
    { n: "Kixxle", zone: "Wetlands", x: 50.2, y: 37.8 },
  ],
  writs: { "264011": [0, "fc"], "264037": [1, "fc"], "264050": [1, "ch"] },
});
const TALENTS_HTML = `<ul>
<li class="tr-q1" data-p="Alchemy" data-r="Journeyman"><img data-tt="i3391" alt="Elixir of Ogre's Strength"><span><b>Elixir of Ogre's Strength</b><span class="wr-k">Journeyman</span><span class="wr-k wr-pc">+ Coin Pouch</span><small>Sos'mol &lt;Crushridge Runt&gt;, <a href="/zones/alterac">Alterac Mountains</a> <i class="wr-xy">38.4, 61.2</i></small></span><span class="wr-r">+175</span></li>
<li class="tr-q1" data-p="Engineering" data-r="Journeyman"><img data-tt="i8069" alt="Crafted Solid Shot"><span><b>200 Crafted Solid Shot</b><span class="wr-k">Journeyman</span><span class="wr-k wr-pc">+ Coin Pouch</span><small>Kixxle &lt;Potions &amp; Herbs&gt;, <a href="/zones/wetlands">Wetlands</a> <i class="wr-xy">50.2, 37.8</i></small></span><span class="wr-r">+175</span></li>
<li class="tr-q1" data-p="Blacksmithing" data-r="Expert"><img data-tt="i7000" alt="Iron Thing"><span><b>Iron Thing</b><span class="wr-k">Expert</span><small>Customer not found yet</small></span><span class="wr-r">+225</span></li>
<li class="nav"><a href="/">Home</a></li>
</ul><script>var x = "Fake Item Journeyman Foo, Bar 1.0, 2.0 +175";</script>`;

describe("Community-Parser", () => {
  it("liest Writs, Kunden und die Tabelle", () => {
    const w = parseAidvirWrits(AIDVIR_JS);
    expect(w.get(264037)).toEqual({ itemId: 264037, requiredItemId: 8069, quantity: 200, side: null });
    expect(w.get(264011)?.side).toBe("alliance");
    expect(parseAidvirTurnins(AIDVIR_JSON).get(264037)).toEqual({ npc: "Kixxle", zone: "Wetlands", x: 50.2, y: 37.8 });
    const t = parseTalentsWrits(TALENTS_HTML);
    expect(t).toHaveLength(3);
    expect(t[0]).toMatchObject({ target: "Elixir of Ogre's Strength", tier: "journeyman", quantity: 1, coinPouch: true });
    expect(t[0].turnIn).toEqual({ npc: "Sos'mol", zone: "Alterac Mountains", x: 38.4, y: 61.2 });
    expect(t[1]).toMatchObject({ itemId: 8069, quantity: 200, target: "Crafted Solid Shot" });
    expect(t[1].turnIn?.npc).toBe("Kixxle");
    expect(t[2].turnIn).toBeNull();
  });

  it("bestätigt übereinstimmende Werte, markiert Einzelquellen und meldet Widersprüche", () => {
    const aidvir = { writs: parseAidvirWrits(AIDVIR_JS), turnins: parseAidvirTurnins(AIDVIR_JSON) };
    const talents = parseTalentsWrits(TALENTS_HTML);
    talents[1] = { ...talents[1], quantity: 20 }; // Widerspruch bei der Stückzahl
    const { overrides, issues } = communityWritOverrides(
      [
        { itemId: 264011, target: "Elixir of Ogre Strength", tier: "journeyman", requiredItemId: null },
        { itemId: 264037, target: "Crafted Solid Shot", tier: "journeyman", requiredItemId: 8069 },
        { itemId: 264050, target: "Iron Thing", tier: "expert", requiredItemId: null },
      ],
      aidvir,
      talents,
      "2026-12-21",
    );
    // 264011: beide Quellen, gleicher Kunde → bestätigt; nur Allianz laut aidvir → Hinweis unbestätigt
    expect(overrides["264011"].requiredItems).toEqual([{ itemId: 3391, quantity: 1 }]);
    expect(Object.keys(overrides["264011"].turnIn!)).toEqual(["alliance"]);
    expect(overrides["264011"].unconfirmed).toEqual(["notes"]);
    // 264037: Stückzahl widersprüchlich → nicht übernommen, Kunde bestätigt
    expect(overrides["264037"].requiredItems).toBeUndefined();
    expect(overrides["264037"].turnIn?.horde?.npc).toBe("Kixxle");
    expect(issues.some((i) => i.code === "community-conflict" && i.subject === "writ:264037")).toBe(true);
    // 264050: Kunde nur bei aidvir → unbestätigt
    expect(overrides["264050"].unconfirmed).toEqual(["turnIn"]);
    expect(overrides["264050"].source).toEqual(["aidvir", "talentsforever"]);
  });
});

describe("fillQuantitiesFromReagents", () => {
  it("nimmt nur Zeilen mit Kiste plus einem Reagenz", () => {
    const rows: Record<string, string>[] = [
      { SpellID: "1316595", Reagent_0: "2592", ReagentCount_0: "40", Reagent_1: "248688", ReagentCount_1: "1" },
      { SpellID: "1", Reagent_0: "2592", ReagentCount_0: "5", Reagent_1: "999", ReagentCount_1: "1" },
      { SpellID: "2", Reagent_0: "2592", ReagentCount_0: "5", Reagent_1: "248688", ReagentCount_1: "1", Reagent_2: "7", ReagentCount_2: "1" },
    ];
    expect(fillQuantitiesFromReagents(rows, [248688])).toEqual(new Map([[248688, new Map([[2592, 40]])]]));
  });
});
