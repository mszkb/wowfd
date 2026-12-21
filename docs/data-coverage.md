# Data Coverage: Craftsman's Writs & Waylaid Crates

Erzeugt von `npm run import:crafting` am 2026-12-21. Nicht von Hand bearbeiten.

- Writs: 150, Waylaid Crates: 30, Sealed Writs: 6, gefüllte Kisten: 15
- Meldungen: 0 Fehler, 1 Warnungen, 3 Hinweise

## Feldabdeckung

| Feld | belegt | Anteil |
| --- | --- | --- |
| writs.questId | 150/150 | 100 % |
| writs.tier | 150/150 | 100 % |
| writs.requiredItems.itemId | 149/150 | 99 % |
| writs.requiredItems.quantity | 0/150 | 0 % |
| writs.reputation | 150/150 | 100 % |
| writs.goldReward | 0/150 | 0 % |
| writs.turnIn | 0/150 | 0 % |
| writs.repeatable | 150/150 | 100 % |
| crates.tier | 30/30 | 100 % |
| crates.fillOptions | 30/30 | 100 % |
| crates.fillOptions.itemId | 30/30 | 100 % |
| crates.sealedCrateItemId | 30/30 | 100 % |
| crates.merchantsFavor | 0/30 | 0 % |
| crates.goldReward | 0/30 | 0 % |
| crates.reputation | 0/30 | 0 % |
| crates.turnIn | 0/30 | 0 % |
| crates.repeatable | 0/30 | 0 % |

## Fehler und Warnungen

| Schwere | Code | Objekt | Meldung |
| --- | --- | --- | --- |
| warning | name-unresolved | writ:264089 | "Gyromatic Micro-Adjuster" keinem Item zuordenbar; ähnlich: Gyromatic Micro-Adjustor (10498) |

## Hinweise (Anzahl je Code)

- name-normalized: 3

## Quellen

- **TradeSkillMaster Public Data (WoW Forever, Region EU und US)** (https://public-data.tradeskillmaster.com/forever/{region}/region/items.csv): Erkennung der Writ- und Kisten-Items, Zuordnung von Namen zu Item-IDs
- **Blizzard Game Data API, Namespace static-forever-eu (Build 1.60.1_70399)** (https://eu.api.blizzard.com/data/wow/{item|quest|search/item}?namespace=static-forever-eu): Quest-IDs, Writ-Stufe, Mindeststufe, Rufbelohnung, Geldbelohnung, Wiederholbarkeit, Kisten-Füllungen, gefüllte Kisten
- **src/data/crafting-overrides.json** (src/data/crafting-overrides.json): Von Hand geprüfte Werte, die keine API liefert (je Eintrag mit source und verifiedAt)
