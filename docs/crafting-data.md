# Craftsman's Writs & Waylaid Crates – Daten und KI-Zugriff

Die Website zeigt nur drei Tabellen. Planung, Empfehlungen und Routen übernimmt der
KI-Assistent; die App liefert dafür verlässliche, gekennzeichnete Daten.

## Kurzanleitung für KI-Assistenten

- Spezifikation: [`/openapi.json`](../public/openapi.json), Überblick: [`/llms.txt`](../public/llms.txt)
- Alles in einer Anfrage: `GET /api/writs` (150 Writs inkl. Kosten), `GET /api/crates` (30 Kisten)
- Verzauberungen je Rolle: `GET /api/enchants?role=healer|tank|rdps|mdps`
- Beispiel EU, PvE (Normal), Horde, Auktionshaus-Preise:
  `GET /api/writs?region=eu&ruleset=normal&faction=horde&fields=name,tier,netCostPer1000Rep,accuracy`
- Ohne `ruleset`/`house` rechnet die API mit der TSM-Regionsstatistik (alle Realms).
- Mehrere Items: `GET /api/items?ids=2447,765` oder `POST /api/items/batch` mit `{"ids":[…]}`
- Lücken und Datenqualität: `GET /api/coverage`
- MCP (nur lesend, gleiche Daten): `POST /api/mcp`, Tools `get_writs`, `get_crates`,
  `get_enchants`, `get_item_prices`, `get_coverage`. Einbinden z. B. `claude mcp add --transport http wowfd https://<host>/api/mcp`.

### So sind die Zahlen zu lesen

- Beträge in **Kupfer** (10000 = 1 Gold). `totalCost` = Writ-/Kisten-Preis + Material,
  `netCost` = `totalCost` − Goldbelohnung (negativ = Gewinn), `netCostPer1000Rep` = `netCost` / Ruf × 1000.
- Kisten: `fillOptions` sind Alternativen, `cheapestFill`/`fillCost` die günstigste bepreiste.
- `accuracy: "estimate"` + `assumptions`: Es wurde mit einer Annahme gerechnet (z. B. Goldbelohnung 0,
  weil unbekannt; Wert nur von einer Quelle belegt; mehrere Stück zum günstigsten Angebotspreis).
  Nicht als Fakt ausgeben.
- `missing`: Felder ohne belegten Wert (`null`). Werte werden nie geraten.
- `unconfirmed`: Felder, deren Wert nur eine Quelle oder unbestätigte Spielerberichte belegen
  (z. B. Artisan-Favor, Silber je Kistenabgabe). Sie fließen in die Kosten ein, machen sie aber zur
  Schätzung.
- Mengen: Blizzard liefert je Item nur den günstigsten Stückpreis und die Gesamtmenge über **alle**
  Preisstufen (`available`); eine Preisstaffel gibt es nicht. Kosten für mehrere Stück sind deshalb
  Untergrenzen.
- Preis-Status je Item: `ok`, `no_listings` (verfolgt, aber kein Angebot im Auktionshaus),
  `no_price_data` (Quelle hat keine Statistik), `not_in_snapshot`, `unresolved_item`.
- `meta.dataUpdatedAt`, `meta.ageSeconds`, `meta.stale`, `meta.warnings`: Alter und Zustand der Preise.

## Datenfluss

1. **Import** (`npm run import:crafting`, lokal/CI): TSM-CSV (EU+US) und Blizzard-Suche finden alle
   Writ- und Kisten-Items; die Blizzard Static API liefert Quest-ID, Stufe, Mindeststufe, Ruf,
   Geldbelohnung, Wiederholbarkeit, Kisten-Füllungen und gefüllte Kisten. Danach (je eine Datei, kein
   Abruf je Item) Writ-Stückzahlen und -Kunden von aidvir (`data/writs.js`, `data/writ-turnins.json`)
   mit Gegenprobe gegen talentsforever (`/craftsmans-writs`) sowie die tatsächlich verbrauchten
   Füllmengen aus wago.tools DB2 `SpellReagents`. Ergebnis:
   `src/data/crafting.json` (eingecheckt) und [`docs/data-coverage.md`](data-coverage.md).
   Wiederholbar ohne Duplikate (IDs dedupliziert, sortiert, deterministisch); Antworten liegen in
   `.cache/crafting-import/` (`-- --refresh` lädt neu). Gedrosselt (4 parallel, höchstens ~17 Anfragen/s),
   exponentielles Backoff bei 429/5xx, jede URL nur einmal.
2. **Preise**: Writs, Kisten, benötigte Items, Füllungen, handelbare Formeln und Reagenzien werden in den bestehenden Snapshots
   mitgespeichert (Cron täglich; TSM und – per `CRON_BLIZZARD_HOUSES` – Blizzard-Häuser). Sie
   erscheinen nicht in den Preistabellen und nicht in der Historie.
3. **Lesen**: `/api/writs` & Co. lesen nur `latest.json` aus Vercel Blob (60 s im Speicher,
   gleichzeitige Anfragen teilen sich einen Zugriff, bei Blob-Störung letzter Stand mit
   `snapshot.servedFrom = "stale-memory"`). Kein Leseaufruf erreicht Blizzard oder TSM.

## Verzauberungen

`src/data/enchants.json` ist von Hand gepflegt (kein Import): 51 Formeln und vier fertige Items
(Rüstungssets, Zielfernrohr), die denselben Platz belegen. Effekt, Fertigkeit, Bindung und Reagenzien
stammen aus den Client-Daten, Favor-Preise von METAMMO, Drops und Händler von Out of Games und Talents
Forever; die Rollen-Empfehlungen aus den Klassenlisten von Talents Forever (Wowhead, Icy Veins, Method).
`sources` und `verifiedAt` stehen in der Datei.

- `unconfirmed: ["formula.text"]`: Die Quelle steht in einer Forever-Datenbank, ein Beleg aus dem
  Spiel fehlt (sie kann aus Classic übernommen sein). `["effect"]`: Quellen widersprechen sich, siehe `notes`.
- `missing: ["formula.text"]`: noch keine Quelle bekannt; diese Formeln haben keine Empfehlung (`roles: []`).
- `materialCost` zählt nur handelbare Reagenzien; seelengebundene (z. B. Blood of Heroes) stehen in `assumptions`.
- Für Paladin-Tank und -Heiler gab es am 24.12.2026 keine lesbare Guide-Liste.

## Ergänzen geprüfter Werte

Was keine API und kein Community-Import liefert, kommt in `src/data/crafting-overrides.json`.
Jeder Eintrag braucht `source` (ID aus `sources` oder eigene Liste) und `verifiedAt`; Felder aus
nur einer Quelle stehen in `unconfirmed`. Reihenfolge: Override je Writ/Kiste → Community-Import →
Regel je gefüllter Kiste (`sealedCrates`) → Standard (`writDefaults`/`crateDefaults`). Jede Stufe
füllt nur leere Felder; Widersprüche landen als Warnung im Coverage-Report, der vorhandene Wert
bleibt. Danach Import erneut ausführen.

```json
{
  "writs": {
    "264015": {
      "requiredItems": [{ "itemId": 5634, "quantity": 1 }],
      "goldReward": 0,
      "turnIn": { "horde": { "npc": "…", "zone": "…", "x": 0.0, "y": 0.0 } },
      "source": "in-game",
      "verifiedAt": "2026-12-21"
    }
  },
  "crateDefaults": { "turnIn": { "horde": { "npc": "…", "zone": "…", "x": null, "y": null } }, "source": "…", "verifiedAt": "…" },
  "sealedCrates": { "248765": { "merchantsFavor": 5, "goldReward": 250, "unconfirmed": ["goldReward"], "source": "metammo-crates", "verifiedAt": "…" } }
}
```

## Belohnungsregeln der Kisten (geprüft 2026-12-21)

Die Belohnung hängt nur von Stufe und Qualität ab (common = Rohstoffe, uncommon = verarbeitete Waren)
und steht deshalb einmal je gefüllter Kiste in `sealedCrates`, nicht je Kiste.

| Stufe | Favor common | Favor uncommon | Silber common | Silber uncommon | Beleg |
| --- | --- | --- | --- | --- | --- |
| Apprentice | 5 | 10 | 2s 50c | 5s | Favor: metammo („confirmed“), talentsforever, aidvir, outof; Silber: nur metammo |
| Journeyman | 10 | 20 | 5s | 10s | wie oben |
| Expert | 15 | 30 | 7s 50c | 15s | wie oben |
| Artisan | 20 | 40 | unbekannt | unbekannt | Favor nur „reported“/„expected“/geschätzt → `unconfirmed` |

- Abgabe: Dokimi, The Barrens 50.1, 29.4 (Horde) und Marcy Baker, Redridge Mountains 9.8, 71.0
  (Allianz), Quest „A Sealed Crate“ (Blizzard 91899–91908, `is_repeatable: true`, keine Voraussetzungen),
  kein Limit bekannt. Kein Ruf für die Abgabe (metammo: „Filled crates pay Favor, not reputation“). Die
  Quest-API nennt für diese Quests gar keine Belohnung, auch keinen Favor; Ruf bleibt deshalb `unconfirmed`.
- Gefüllte Kisten binden beim Aufheben (Blizzard `binding: ON_ACQUIRE`), nur leere Kisten sind handelbar.
- Journeyman Textiles: Das Etikett nennt 20 Wool Cloth, der Füll-Zauber 1316595 verbraucht 40
  (wago.tools SpellReagents); übernommen sind 40.

## Verbleibende Datenlücken (Stand Import 2026-12-21)

Aktuelle Zahlen: [`docs/data-coverage.md`](data-coverage.md) bzw. `/api/coverage`.

| Lücke | Grund |
| --- | --- |
| Goldbelohnung der Writs (0/150) | Die Quest-API nennt kein Geld; talentsforever nennt bei 20 Journeyman-Writs einen „Coin Pouch“ (Items 284583–284586 ohne Inhaltsdaten), metammo nur „bis zu 1g / 2g 50s / 6g“. Kein belegter Einzelwert, deshalb `null`; eine Umrechnung auf Stufe 60 gibt es mangels Geldbelohnung nicht. |
| Kunde von 9 Writs (264130, 264131, 264132, 264142, 264143, 264144, 264145, 264149, 264157) | In keiner Quelle gefunden („Customer not found yet“). |
| Kunde von 4 Writs nur aus einer Quelle | Nur aidvir/craftmanshelper → `unconfirmed`. |
| Fraktion von 20 Writs | aidvir nennt 8 als nur Allianz und 12 als nur Horde, die Blizzard-API keine Einschränkung; als unbestätigter Hinweis in `prerequisites.notes`, Abgabe nur für die genannte Seite. |
| Silber der Artisan-Kisten, Artisan-Favor bestätigt | Artisan-Kisten sind kaum gemeldet. |
| Preisstaffel im Auktionshaus | Snapshots speichern je Item nur Mindestpreis und Gesamtmenge. |

Zockify (403) und Wowhead wurden nicht genutzt; GitHub-Repositories Dritter wurden nicht gelesen.
