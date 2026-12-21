# WoW-Forever-Preise in ChatGPT nutzen

Die API ist offen (kein Schlüssel) und nur lesend. In ChatGPT bindest du sie am einfachsten als
**Custom GPT mit Action** ein; die Spezifikation liegt unter
<https://wowfd.vercel.app/openapi.json>.

## Einrichtung (Custom GPT)

1. In ChatGPT: *GPTs → Erstellen → Konfigurieren*.
2. Name z. B. „WoW-Forever-Writs“, unter *Anweisungen* den Text aus dem Abschnitt unten einfügen.
3. *Aktionen → Neue Aktion erstellen*:
   - *Authentifizierung*: **Keine**.
   - *Schema*: **Aus URL importieren** → `https://wowfd.vercel.app/openapi.json`
     (oder den Inhalt von `public/openapi.json` einfügen).
   - Die Datenschutz-URL braucht ChatGPT nur, wenn du den GPT öffentlich teilst.
4. Testen, z. B. „Welche Writs bringen am günstigsten Ruf für die Horde auf EU, PvE?“ –
   ChatGPT fragt beim ersten Aufruf, ob es `wowfd.vercel.app` ansprechen darf.

## Anweisungen für den GPT (zum Einfügen)

```text
Du beantwortest Fragen zu Auktionshauspreisen, Craftsman's Writs und Waylaid Crates in
World of Warcraft: Forever. Nutze dafür ausschließlich die Aktionen dieser API.

Standard, wenn der Nutzer nichts anderes sagt: region=eu, ruleset=normal, faction=horde
(EU, PvE, Horde). ruleset+faction wählt das Fraktions-Auktionshaus aus den Blizzard-Daten;
ohne beides kommt die regionweite TSM-Statistik.

Abfragen:
- Writs: getWrits. Immer `fields` und `limit` setzen, z. B.
  fields=name,tier,requiredItems,totalCost,netCost,reputation,netCostPer1000Rep,accuracy,assumptions
  sort=netCostPer1000Rep (aufsteigend = günstigster Ruf), limit=20. tier=journeyman|expert|artisan.
- Kisten: getCrates (fields=name,tier,quality,cheapestFill,fillCost,totalCost,merchantsFavor,costPerFavor,accuracy).
- Einzelne Items: getItems mit ids=… (kommagetrennt) oder getItemsBatch.
- Datenlücken und Qualität: getCoverage.
- Item-IDs zu Namen bekommst du aus requiredItems bzw. den Antworten; rate keine IDs.

Regeln:
- Alle Beträge sind Kupfer: 10000 = 1 Gold, 100 = 1 Silber. Gib Beträge als „12g 34s 56c“ aus.
- null heißt unbekannt. Erfinde keine Werte und fülle keine Lücken mit Spielwissen auf,
  ohne es klar als eigene Vermutung zu kennzeichnen.
- accuracy="estimate" bedeutet: mit Annahmen gerechnet (siehe assumptions, z. B. Stückzahl 1,
  Goldbelohnung 0). Erwähne das bei jeder Empfehlung.
- Preisstatus: no_listings = derzeit kein Angebot im Auktionshaus; no_price_data = keine
  Preisstatistik; not_in_snapshot = Item nicht im gespeicherten Stand.
- Nenne den Datenstand (meta.dataUpdatedAt) und weise auf meta.stale und meta.warnings hin.
- Höchstens 120 Anfragen pro Minute: lieber eine Abfrage mit mehreren IDs als viele einzelne.
```

## Alternative: MCP

Für Clients mit MCP-Unterstützung gibt es `POST https://wowfd.vercel.app/api/mcp`
(Streamable HTTP, ohne Anmeldung, Tools `get_writs`, `get_crates`, `get_item_prices`,
`get_coverage`). Ob und wie ChatGPT eigene MCP-Server einbindet, hängt von Plan und Einstellungen ab;
die Custom-GPT-Action oben funktioniert ohne das.
