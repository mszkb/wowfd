/**
 * Minimaler, zustandsloser MCP-Server (Streamable HTTP, nur JSON-Antworten, nur lesend).
 * Die Tools rufen dieselben Abfragen wie die REST-Endpunkte auf und lesen damit ausschließlich
 * den lokalen Datenbestand und den gespeicherten Preis-Snapshot.
 */
import { QueryError, queryCoverage, queryCrates, queryEnchants, queryItems, queryWrits, type Params } from "./crafting/query";
import { ENCHANT_ROLES, ENCHANT_SLOTS } from "./crafting/types";

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const common = {
  region: { type: "string", enum: ["eu", "us"], description: "Region, Standard eu" },
  source: { type: "string", enum: ["tsm", "blizzard"], description: "tsm = Regionsstatistik (Standard), blizzard = einzelnes Auktionshaus" },
  house: { type: "integer", description: "Blizzard-Auktionshaus-ID, z. B. 114 = Normal Horde" },
  ruleset: { type: "string", enum: ["normal", "pvp", "roleplay", "roleplay-pvp"], description: "Mit faction statt house; normal = PvE" },
  faction: { type: "string", enum: ["horde", "alliance"], description: "Bestimmt Ruf-Fraktion und (mit ruleset) das Auktionshaus" },
  price: { type: "string", description: "Preisfeld: tsm marketValue|historical|avgSalePrice, blizzard minBuyout" },
  fields: { type: "array", items: { type: "string" }, description: "Nur diese Felder je Eintrag liefern (kompakt)" },
  sort: { type: "string", description: "Sortierfeld, '-' davor = absteigend" },
  limit: { type: "integer", minimum: 1 },
} as const;

const TOOLS = [
  {
    name: "get_writs",
    description:
      "Alle Craftsman's Writs (WoW Forever) mit benötigten Items, Ruf, Writ-Preis, Materialkosten, Gesamt- und Nettokosten sowie Nettokosten je 1000 Ruf in einer Antwort. Beträge in Kupfer. accuracy/assumptions nennen Annahmen, unconfirmed nur einfach belegte Felder.",
    inputSchema: {
      type: "object",
      properties: {
        ...common,
        tier: { type: "array", items: { type: "string", enum: ["journeyman", "expert", "artisan"] } },
        itemIds: { type: "array", items: { type: "integer" }, description: "Writ-, Quest- oder benötigte Item-IDs" },
      },
    },
    run: (a: Params) => queryWrits({ ...a, itemId: a.itemIds }),
  },
  {
    name: "get_crates",
    description:
      "Alle Waylaid Crates mit Füllungen (Alternativen), günstigster Füllung, Kisten-Preis, Gesamt- und Nettokosten, Merchant's Favor, Silber je Abgabe und Kosten je Favor (sort=costPerFavor). Beträge in Kupfer.",
    inputSchema: {
      type: "object",
      properties: {
        ...common,
        tier: { type: "array", items: { type: "string", enum: ["apprentice", "journeyman", "expert", "artisan"] } },
        quality: { type: "array", items: { type: "string", enum: ["common", "uncommon"] } },
        itemIds: { type: "array", items: { type: "integer" }, description: "Kisten-, Füll- oder gefüllte-Kisten-IDs" },
      },
    },
    run: (a: Params) => queryCrates({ ...a, itemId: a.itemIds }),
  },
  {
    name: "get_enchants",
    description:
      "Empfohlene Verzauberungen (WoW Forever, Stufe 60) je Rolle und Ausrüstungsplatz mit Effekt, Formelquelle (Händler, Drop, Ruf, Merchant's Favor), Formelpreis, Reagenzien und Materialkosten. Beträge in Kupfer. roles leer = keine Empfehlung, meist noch ohne bekannte Quelle; unconfirmed nennt unbestätigte Felder.",
    inputSchema: {
      type: "object",
      properties: {
        ...common,
        role: { type: "array", items: { type: "string", enum: ENCHANT_ROLES }, description: "rdps = Fernkampf/Caster, mdps = Nahkampf" },
        slot: { type: "array", items: { type: "string", enum: ENCHANT_SLOTS } },
        itemIds: { type: "array", items: { type: "integer" }, description: "Formel- oder Reagenzien-IDs" },
      },
    },
    run: (a: Params) => queryEnchants({ ...a, itemId: a.itemIds }),
  },
  {
    name: "get_item_prices",
    description:
      "Preise beliebig vieler Items in einem Aufruf (bis 500 IDs, dedupliziert). status unterscheidet ok, no_listings (kein Angebot), no_price_data (keine Statistik) und not_in_snapshot.",
    inputSchema: {
      type: "object",
      properties: { ...common, ids: { type: "array", items: { type: "integer" }, minItems: 1, maxItems: 500 } },
      required: ["ids"],
    },
    run: (a: Params) => queryItems(a),
  },
  {
    name: "get_coverage",
    description: "Data-Coverage-Report: welche Writ/Kisten-Felder belegt sind, Validierungsmeldungen, fehlende Preise.",
    inputSchema: {
      type: "object",
      properties: {
        region: common.region,
        source: common.source,
        house: common.house,
        severity: { type: "array", items: { type: "string", enum: ["error", "warning", "info"] } },
      },
    },
    run: (a: Params) => queryCoverage(a),
  },
];

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const ok = (id: RpcRequest["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const fail = (id: RpcRequest["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** Bearbeitet eine JSON-RPC-Nachricht; null bei Benachrichtigungen (ohne id). */
export async function handleRpc(msg: RpcRequest): Promise<object | null> {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return fail(msg?.id, -32600, "Invalid Request");
  }
  if (msg.id === undefined || msg.id === null) return null; // Notification, z. B. notifications/initialized
  const { id, method, params = {} } = msg;

  switch (method) {
    case "initialize": {
      const requested = String(params.protocolVersion ?? "");
      return ok(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "wowfd", title: "WoW-Forever-Preise (Writs, Waylaid Crates & Verzauberungen)", version: "1.0.0" },
        instructions:
          "Nur lesend. Daten zu Craftsman's Writs, Waylaid Crates, Verzauberungen und Auktionshauspreisen für WoW Forever. " +
          "Beträge in Kupfer (10000 = 1 Gold). meta.dataUpdatedAt/ageSeconds/stale nennen den Datenstand; " +
          "assumptions und missing kennzeichnen unbelegte Werte – nicht als Fakten behandeln.",
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === params.name);
      if (!tool) return fail(id, -32602, `Unbekanntes Tool: ${String(params.name)}`);
      try {
        const result = await tool.run((params.arguments ?? {}) as Params);
        return ok(id, { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result });
      } catch (err) {
        const text = err instanceof QueryError ? err.message : "Interner Fehler";
        if (!(err instanceof QueryError)) console.error(err);
        return ok(id, { content: [{ type: "text", text }], isError: true });
      }
    }
    default:
      return fail(id, -32601, `Methode nicht unterstützt: ${method}`);
  }
}
