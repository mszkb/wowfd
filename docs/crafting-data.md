# Craftsman's Writs & Waylaid Crates – Daten und KI-Zugriff

Die Website zeigt nur zwei Tabellen. Planung, Empfehlungen und Routen übernimmt der
KI-Assistent; die App liefert dafür verlässliche, gekennzeichnete Daten.

## Kurzanleitung für KI-Assistenten

- Spezifikation: [`/openapi.json`](../public/openapi.json), Überblick: [`/llms.txt`](../public/llms.txt)
- Alles in einer Anfrage: `GET /api/writs` (150 Writs inkl. Kosten), `GET /api/crates` (30 Kisten)
- Beispiel EU, PvE (Normal), Horde, Auktionshaus-Preise:
  `GET /api/writs?region=eu&ruleset=normal&faction=horde&fields=name,tier,netCostPer1000Rep,accuracy`
- Ohne `ruleset`/`house` rechnet die API mit der TSM-Regionsstatistik (alle Realms).
- Mehrere Items: `GET /api/items?ids=2447,765` oder `POST /api/items/batch` mit `{"ids":[…]}`
- Lücken und Datenqualität: `GET /api/coverage`
- MCP (nur lesend, gleiche Daten): `POST /api/mcp`, Tools `get_writs`, `get_crates`,
  `get_item_prices`, `get_coverage`. Einbinden z. B. `claude mcp add --transport http wowfd https://<host>/api/mcp`.

### So sind die Zahlen zu lesen

- Beträge in **Kupfer** (10000 = 1 Gold). `totalCost` = Writ-/Kisten-Preis + Material,
  `netCost` = `totalCost` − Goldbelohnung (negativ = Gewinn), `netCostPer1000Rep` = `netCost` / Ruf × 1000.
- Kisten: `fillOptions` sind Alternativen, `cheapestFill`/`fillCost` die günstigste bepreiste.
- `accuracy: "estimate"` + `assumptions`: Es wurde mit einer Annahme gerechnet (z. B. Menge 1,
  weil keine Quelle die Stückzahl belegt; Goldbelohnung 0, weil unbekannt). Nicht als Fakt ausgeben.
- `missing`: Felder ohne belegten Wert (`null`). Werte werden nie geraten.
- Preis-Status je Item: `ok`, `no_listings` (verfolgt, aber kein Angebot im Auktionshaus),
  `no_price_data` (Quelle hat keine Statistik), `not_in_snapshot`, `unresolved_item`.
- `meta.dataUpdatedAt`, `meta.ageSeconds`, `meta.stale`, `meta.warnings`: Alter und Zustand der Preise.

## Datenfluss

1. **Import** (`npm run import:crafting`, lokal/CI): TSM-CSV (EU+US) und Blizzard-Suche finden alle
   Writ- und Kisten-Items; die Blizzard Static API liefert Quest-ID, Stufe, Mindeststufe, Ruf,
   Geldbelohnung, Wiederholbarkeit, Kisten-Füllungen und gefüllte Kisten. Ergebnis:
   `src/data/crafting.json` (eingecheckt) und [`docs/data-coverage.md`](data-coverage.md).
   Wiederholbar ohne Duplikate (IDs dedupliziert, sortiert, deterministisch); Antworten liegen in
   `.cache/crafting-import/` (`-- --refresh` lädt neu). Gedrosselt (4 parallel, höchstens ~17 Anfragen/s),
   exponentielles Backoff bei 429/5xx, jede URL nur einmal.
2. **Preise**: Writs, Kisten, benötigte Items und Füllungen werden in den bestehenden Snapshots
   mitgespeichert (Cron täglich; TSM und – per `CRON_BLIZZARD_HOUSES` – Blizzard-Häuser). Sie
   erscheinen nicht in den Preistabellen und nicht in der Historie.
3. **Lesen**: `/api/writs` & Co. lesen nur `latest.json` aus Vercel Blob (60 s im Speicher,
   gleichzeitige Anfragen teilen sich einen Zugriff, bei Blob-Störung letzter Stand mit
   `snapshot.servedFrom = "stale-memory"`). Kein Leseaufruf erreicht Blizzard oder TSM.

## Ergänzen geprüfter Werte

Was keine API liefert (Abgabe-NPC, Koordinaten, Stückzahlen, Gold, Merchant's Favor), kommt in
`src/data/crafting-overrides.json`. Jeder Eintrag braucht `source` und `verifiedAt`; Overrides füllen
nur leere Felder, Widersprüche zur API landen als Warnung im Coverage-Report. Danach Import erneut
ausführen.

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
  "sealedCrates": { "248765": { "merchantsFavor": 0, "source": "…", "verifiedAt": "…" } }
}
```

## Verbleibende Datenlücken (Stand Import 2026-12-21)

Aktuelle Zahlen: [`docs/data-coverage.md`](data-coverage.md) bzw. `/api/coverage`.

| Lücke | Grund |
| --- | --- |
| Stückzahl der Writ-Items (0/150) | Die Quest-API liefert keine Ziele; der Questtext ist ein Platzhalter ohne Menge. Kosten sind deshalb Untergrenzen (`accuracy: "estimate"`). |
| Goldbelohnung der Writs (0/150) | Die Quest-API nennt bei diesen Quests kein Geld (bei anderen Quests schon); Guides erwähnen einen „Coin Pouch“ mit unbekanntem Inhalt. |
| Abgabe-NPC, Gebiet, Koordinaten | Nicht in der API. Community-Guides widersprechen sich (fester Ort vs. „je Auftrag“). |
| Merchant's Favor, Gold, Ruf und Abgabe der Kisten | Nicht in der API; Guides nennen widersprüchliche Werte (5/10/15/20 je Stufe vs. 5/10 je Qualität). Deshalb ist `costPerFavor` noch `null`. |
| „Gyromatic Micro-Adjuster“ | Schreibweise weicht vom Item „Gyromatic Micro-Adjustor“ (10498) ab; nur als Kandidat gemeldet, nicht zugeordnet. |
| Quest „Crate Return“ (93862, +50 Ruf, wiederholbar) | Zusammenhang mit der Kistenabgabe nicht belegt; deshalb nicht übernommen. |

Die Quellen (Wowhead, warcraft.wiki.gg, Icy Veins u. a.) waren aus der Build-Umgebung nicht
erreichbar; belegte Werte bitte über die Overrides eintragen.
