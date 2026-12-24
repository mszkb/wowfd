# wowfd

WoW-Forever-Preise aus der TSM-CSV, mit Verlauf. Next.js (App Router) auf Vercel,
Persistenz ausschließlich in Vercel Blob.

## Endpunkte

| Route | Zweck |
| --- | --- |
| `GET /api/prices?region=eu` | Holt die CSV serverseitig (10 Min gecacht), filtert die Items, speichert bei neuem TSM-Datenstand einen Snapshot. Antwort: `items` (mit `category`, `rank`), `categories`, `tsmUpdatedAt`, `fetchedAt`, `stored`. Mit `&refresh=1` am Cache vorbei (max. 1x pro Minute je Region). |
| `GET /api/history?itemId=…&region=…&days=30` | Verlauf eines Items für die Charts. |
| `GET /api/cron` | Speichert EU und US (TSM und die Blizzard-Häuser aus `CRON_BLIZZARD_HOUSES`, Standard alle). Nur mit `Authorization: Bearer $CRON_SECRET`. |
| `GET /api/writs`, `/api/crates` | Alle Craftsman's Writs bzw. Waylaid Crates mit Preisen und berechneten Kosten, in einer Anfrage. |
| `GET /api/enchants?role=…` | Beste Verzauberungen je Rolle mit Formelquelle, Reagenzien und Materialkosten. |
| `GET /api/items?ids=…`, `POST /api/items/batch` | Preise von bis zu 500 Items. |
| `GET /api/coverage` | Data-Coverage-Report. |
| `POST /api/mcp` | Read-only MCP-Server mit denselben Daten. |

Die neuen Endpunkte lesen nur gespeicherte Daten (`latest.json` aus Blob) und rufen nie TSM oder
Blizzard auf; sie sind auf 120 Anfragen/Minute je IP begrenzt und 5 Minuten CDN-gecacht.
Spezifikation: `public/openapi.json`, Details und Datenlücken: [`docs/crafting-data.md`](docs/crafting-data.md).

## Writs und Waylaid Crates

Der Datenbestand `src/data/crafting.json` entsteht mit `npm run import:crafting` (TSM-CSV +
Blizzard Static API, braucht `BLIZZARD_CLIENT_ID`/`BLIZZARD_CLIENT_SECRET`; hinter einem Proxy
zusätzlich `NODE_USE_ENV_PROXY=1`). Der Import ist wiederholbar, schreibt
`docs/data-coverage.md` und übernimmt geprüfte Ergänzungen aus `src/data/crafting-overrides.json`.
Tests: `npm test`.

Die Verzauberungen (`src/data/enchants.json`) sind von Hand gepflegt, siehe
[`docs/crafting-data.md`](docs/crafting-data.md#verzauberungen).

## Seiten und Auffindbarkeit

- `/` (EU) und `/us` werden mit den Preisen vorgerendert (alle 10 Minuten erneuert), die
  Tabellen stehen also im HTML und sind ohne JavaScript lesbar.
- Je Seite: Titel, Beschreibung, Canonical, Open Graph und ein schema.org-`Dataset` (JSON-LD).
- `robots.txt`, `sitemap.xml` und `llms.txt` (Beschreibung der Seiten und der JSON-API für Agents).
- Die öffentliche Adresse kommt aus `NEXT_PUBLIC_SITE_URL`, sonst aus Vercels Production-Domain.

## Preisquellen

In der Oberfläche per Dropdown wählbar; die letzte Auswahl bleibt im LocalStorage
(`wowfd.source`).

- **TSM** (Standard): regionsweite Statistik, etwa täglich aktualisiert.
- **Blizzard-API**: Angebote eines Auktionshauses (Regelwerk und Fraktion), etwa stündlich.
  Gelesen werden Handelsware und normale Auktionen (z. B. Ruten).
  Braucht `BLIZZARD_CLIENT_ID` und `BLIZZARD_CLIENT_SECRET`. Die Zuordnung der Haus-IDs zu
  den Regelwerken steht in `src/lib/sources.ts`; die API nennt nur die Fraktion, das Regelwerk
  ist aus dem Abgleich mit TSM abgeleitet.

Die Watchlist (Stern vor einem Item) liegt ebenfalls im LocalStorage (`wowfd.favorites`),
also pro Browser und ohne Konto.

API: `/api/prices` und `/api/history` nehmen zusätzlich `source=blizzard&house=<id>`.

## Blob-Layout

TSM-Daten liegen auf den folgenden Pfaden, Blizzard-Daten unter `blizzard/{house}/…` mit
demselben Aufbau.

- `snapshots/{region}/{tsmUpdatedAt}.json` – ein Snapshot je Datenstand (wird nie überschrieben; `:` im Zeitstempel ist durch `-` ersetzt)
- `snapshots/{region}/latest.json` – letzter Snapshot
- `history-{region}.json` – aggregierte Historie (max. 1 Jahr); fehlt sie, wird sie per `list()` aus den Snapshots neu aufgebaut

## Geplanter Abruf

Vercel Cron Jobs (`crons`) gelten inzwischen als Legacy; `vercel.json` nutzt
deshalb den Nachfolger `schedules` mit `path`-Ziel. Der Aufruf ist identisch
(GET, `Authorization: Bearer <CRON_SECRET>`), läuft 1x täglich um 05:00 UTC.

## Einrichtung

```bash
vercel link
vercel blob create-store wowfd-snapshots --access private --yes   # legt den Store an und verbindet ihn
vercel env add CRON_SECRET
vercel env pull .env.local                 # holt BLOB_READ_WRITE_TOKEN
npm run dev
```

Variablen siehe `.env.example`. `BLOB_ACCESS` muss zum Typ des Stores passen
(`private` ist Standard).

## Deployment

Jeder Push auf `main` deployt per GitHub Action (`.github/workflows/deploy.yml`)
nach Production. Dafür braucht das Repository drei Secrets: `VERCEL_TOKEN`,
`VERCEL_ORG_ID` und `VERCEL_PROJECT_ID` (die beiden IDs stehen nach `vercel link`
in `.vercel/project.json`).

## Konfiguration

- Quelle: `https://public-data.tradeskillmaster.com/forever/{region}/region/items.csv`
  (öffentlich, ohne Key; Spalten `itemId,name,marketValue,historical,avgSalePrice,saleRate,soldPerDay,updatedAt`,
  Preise in Kupfer, regionsweite Statistik über alle Regelwerke und Fraktionen). Per `TSM_CSV_URL_EU` /
  `TSM_CSV_URL_US` überschreibbar, z. B. mit einer Realm-Datei
  `…/forever/{region}/realm/normal-alliance/items.csv`, die auch `minBuyout` enthält.
- Welche Items übernommen werden und in welcher Kategorie sie erscheinen:
  `CATEGORIES` in `src/lib/config.ts`. Icons liegen unter `public/icons/{itemId}.jpg`.
  `TSM_ITEM_IDS` (kommagetrennt) überschreibt die Liste.
- Der Datenstand kommt aus der Spalte `updatedAt`; fehlt sie, zählt der
  `Last-Modified`-Header, sonst die Abrufzeit.
