# Data Coverage: Craftsman's Writs & Waylaid Crates

Erzeugt von `npm run import:crafting` am 2026-12-21. Nicht von Hand bearbeiten.

- Writs: 150, Waylaid Crates: 30, Sealed Writs: 6, gefüllte Kisten: 15
- Meldungen: 0 Fehler, 0 Warnungen, 7 Hinweise

## Feldabdeckung

`davon unbestätigt`: nur eine Quelle oder unbestätigte Spielerberichte (Feld `unconfirmed` je Eintrag).

| Feld | belegt | davon unbestätigt | Anteil |
| --- | --- | --- | --- |
| writs.questId | 150/150 | 0 | 100 % |
| writs.tier | 150/150 | 0 | 100 % |
| writs.requiredItems.itemId | 150/150 | 0 | 100 % |
| writs.requiredItems.quantity | 150/150 | 0 | 100 % |
| writs.reputation | 150/150 | 0 | 100 % |
| writs.goldReward | 0/150 | 0 | 0 % |
| writs.turnIn | 141/150 | 4 | 94 % |
| writs.repeatable | 150/150 | 0 | 100 % |
| crates.tier | 30/30 | 0 | 100 % |
| crates.fillOptions | 30/30 | 0 | 100 % |
| crates.fillOptions.itemId | 30/30 | 0 | 100 % |
| crates.sealedCrateItemId | 30/30 | 0 | 100 % |
| crates.merchantsFavor | 30/30 | 8 | 100 % |
| crates.goldReward | 22/30 | 22 | 73 % |
| crates.reputation | 30/30 | 30 | 100 % |
| crates.turnIn | 30/30 | 0 | 100 % |
| crates.repeatable | 30/30 | 0 | 100 % |

## Fehler und Warnungen

Keine.

## Hinweise (Anzahl je Code)

- community-coordinates: 2
- fill-quantity-from-client: 1
- name-normalized: 3
- name-resolved-by-override: 1

## Quellen

- **TradeSkillMaster Public Data (WoW Forever, Region EU und US)** (https://public-data.tradeskillmaster.com/forever/{region}/region/items.csv): Erkennung der Writ- und Kisten-Items, Zuordnung von Namen zu Item-IDs
- **Blizzard Game Data API, Namespace static-forever-eu (Build 1.60.1_70399)** (https://eu.api.blizzard.com/data/wow/{item|quest|search/item}?namespace=static-forever-eu): Quest-IDs, Writ-Stufe, Mindeststufe, Rufbelohnung, Geldbelohnung, Wiederholbarkeit, Kisten-Füllungen, gefüllte Kisten
- **WoW Forever Market Tools (aidvir.github.io): data/writs.js und data/writ-turnins.json; nach eigener Angabe aus dem Live-Client über foreverchanges.pro und craftmanshelper** (https://aidvir.github.io/wow-forever-favor/writs.html): Writs: Stückzahl und Item-ID des verlangten Items, Kunde mit Zone und Koordinaten, Fraktionseinschränkung
- **Talents Forever: Craftsman's Writs, Daten aus der AllTheThings-Datenbank** (https://talentsforever.com/craftsmans-writs): Writs: unabhängige Gegenprobe für Stückzahl und Kunde
- **wago.tools DB2 SpellReagents (Client-Build 1.60.1.71542)** (https://wago.tools/db2/SpellReagents?build=1.60.1.71542): Kisten: tatsächlich verbrauchte Füllmengen, wenn das Etikett abweicht
- **src/data/crafting-overrides.json** (src/data/crafting-overrides.json): Von Hand geprüfte Werte und Regeln, die keine API liefert (je Eintrag mit source und verifiedAt)
- **METAMMO: WoW Forever Waylaid Crates (Fakten geprüft 26.11.2026, gegen method.gg, wowhandbook, conquestcapped, games.gg)** (https://metammo.com/wow-forever/waylaid-crates): Kisten: Merchant's Favor, Silber je Abgabe, Abgabe-NPCs, Wiederholbarkeit, Bindung
- **METAMMO: Merchant's Favor** (https://metammo.com/wow-forever/merchants-favor): Kisten geben Favor, keinen Ruf; Writs seit dem Hotfix vom 8.12.2026 einmalig
- **Talents Forever: Waylaid Crates and Merchant's Favor** (https://talentsforever.com/waylaid-crates): Kisten: Merchant's Favor je Stufe (auch Artisan), Abgabe-NPCs mit Koordinaten, Rufquellen
- **WoW Forever Market Tools: data/crates.js (Favor nach zockify, forevermastery, wowforeverbuilds; Artisan als Schätzung markiert)** (https://aidvir.github.io/wow-forever-favor/data/crates.js): Kisten: Gegenprobe Merchant's Favor
- **Out of Games: Waylaid Crates (Artisan als 'expected' markiert)** (https://outof.games/realms/forever/auctions/waylaid-crates/): Kisten: Gegenprobe Artisan-Favor
- **Blizzard-Itemsuche (static-forever-eu) und wago.tools DB2 ItemSparse (Build 1.60.1.71542)** (https://eu.api.blizzard.com/data/wow/search/item?namespace=static-forever-eu&name.en_US=Micro-Adjust): Writ 264089: einziges passendes Item ist 10498 Gyromatic Micro-Adjustor
- **Blizzard Quest-API (static-forever-eu): „A Sealed Crate“, Quests 91899–91908** (https://eu.api.blizzard.com/data/wow/quest/91899?namespace=static-forever-eu): Kisten: Abgabe-Quest wiederholbar (is_repeatable), keine Voraussetzungen; die API nennt keine Belohnungen (auch keinen Favor) und belegt deshalb Ruf nicht
