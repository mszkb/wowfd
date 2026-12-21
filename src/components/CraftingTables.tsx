"use client";

import { useState, type ReactNode } from "react";
import type { CraftingRows, CrateRow, WritRow } from "@/lib/crafting/rows";
import Money from "./Money";

interface Column<T> {
  key: string;
  label: string;
  title?: string;
  sortValue: (row: T) => number | string | null;
  render: (row: T) => ReactNode;
  left?: boolean;
}

/** Schlichte sortierbare Tabelle im Stil der Preistabellen; null-Werte stehen immer unten. */
function SortTable<T extends { itemId: number; name: string }>({
  label,
  caption,
  rows,
  columns,
  defaultSort,
  note,
}: {
  label: string;
  caption: string;
  rows: T[];
  columns: Column<T>[];
  defaultSort: string;
  note: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState({ key: defaultSort, desc: false });
  const column = columns.find((c) => c.key === sort.key) ?? columns[0];
  const needle = query.trim().toLowerCase();
  const shown = rows
    .filter((r) => r.name.toLowerCase().includes(needle))
    .sort((a, b) => {
      const x = column.sortValue(a);
      const y = column.sortValue(b);
      if (x === y) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return sort.desc ? -cmp : cmp;
    });

  return (
    <section className="category full">
      <div className="bar">
        <h2>{label}</h2>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder={`${label} durchsuchen`} aria-label={`${label} durchsuchen`} />
        <span className="muted">{shown.length} Einträge</span>
      </div>
      <div className="scroll">
        <table>
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {columns.map((c) => {
                const active = c.key === column.key;
                return (
                  <th key={c.key} scope="col" className={c.left ? "left" : undefined} title={c.title}
                    aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}>
                    <button className="sort" onClick={() => setSort({ key: c.key, desc: active ? !sort.desc : false })}>
                      {c.label}
                      <span aria-hidden="true">{active ? (sort.desc ? " ▼" : " ▲") : ""}</span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.itemId} className="static">
                {columns.map((c) => (
                  <td key={c.key} className={c.left ? "left wrap" : undefined}>{c.render(row)}</td>
                ))}
              </tr>
            ))}
            {shown.length === 0 && (
              <tr className="empty"><td colSpan={columns.length}>Keine Treffer</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="muted note">{note}</p>
    </section>
  );
}

const TIER_LABEL: Record<string, string> = { apprentice: "Apprentice", journeyman: "Journeyman", expert: "Expert", artisan: "Artisan" };
const TIER_ORDER: Record<string, number> = { apprentice: 1, journeyman: 2, expert: 3, artisan: 4 };
const tier = (t: string | null) => (t ? TIER_LABEL[t] ?? t : "–");

/** Betrag mit „≈“, wenn er auf Annahmen beruht (z. B. Menge 1 statt unbelegter Menge). */
function Est({ copper, estimate, title }: { copper: number | null; estimate: boolean; title?: string }) {
  if (copper === null) return <>–</>;
  return (
    <span title={estimate ? title : undefined}>
      {estimate && "≈ "}
      <Money copper={copper} />
    </span>
  );
}

const writColumns: Column<WritRow>[] = [
  { key: "name", label: "Writ", left: true, sortValue: (r) => r.name,
    render: (r) => {
      const target = r.name.replace(/^Craftsman's Writ: /, "");
      // Meist verlangt der Writ genau das namensgleiche Item; dann nur die Menge zeigen.
      const items = r.requiredItems.map((i) =>
        i.name === target && r.requiredItems.length === 1 ? `Menge ${i.quantity ?? "?"}` : `${i.quantity ?? "?"}× ${i.name}`,
      );
      return (
        <>
          {target}
          <span className="muted"> · {items.join(", ")}</span>
        </>
      );
    } },
  { key: "tier", label: "Stufe", left: true, sortValue: (r) => (r.tier ? TIER_ORDER[r.tier] : null), render: (r) => tier(r.tier) },
  { key: "writPrice", label: "Writ", title: "Kaufpreis des Writs", sortValue: (r) => r.writPrice, render: (r) => <Money copper={r.writPrice} /> },
  { key: "itemsCost", label: "Material", sortValue: (r) => r.itemsCost,
    render: (r) => <Est copper={r.itemsCost} estimate={r.requiredItems.some((i) => i.quantity === null)} title="Menge unbelegt – mit 1 gerechnet" /> },
  { key: "totalCost", label: "Gesamt", sortValue: (r) => r.totalCost,
    render: (r) => <Est copper={r.totalCost} estimate={r.accuracy === "estimate"} title={r.assumptions.join("\n")} /> },
  { key: "goldReward", label: "Gold", title: "Goldbelohnung der Quest", sortValue: (r) => r.goldReward, render: (r) => (r.goldReward === null ? "?" : <Money copper={r.goldReward} />) },
  { key: "netCost", label: "Netto", sortValue: (r) => r.netCost,
    render: (r) => <Est copper={r.netCost} estimate={r.accuracy === "estimate"} title={r.assumptions.join("\n")} /> },
  { key: "reputation", label: "Ruf", sortValue: (r) => r.reputation, render: (r) => r.reputation ?? "–" },
  { key: "netCostPer1000Rep", label: "Netto / 1000 Ruf", sortValue: (r) => r.netCostPer1000Rep,
    render: (r) => <Est copper={r.netCostPer1000Rep} estimate={r.accuracy === "estimate"} title={r.assumptions.join("\n")} /> },
];

const crateColumns: Column<CrateRow>[] = [
  { key: "name", label: "Kiste", left: true, sortValue: (r) => r.name, render: (r) => r.name.replace(/^Waylaid Crate: /, "") },
  { key: "tier", label: "Stufe", left: true, sortValue: (r) => (r.tier ? TIER_ORDER[r.tier] : null), render: (r) => tier(r.tier) },
  { key: "quality", label: "Qualität", left: true, sortValue: (r) => r.quality, render: (r) => r.quality ?? "–" },
  { key: "cratePrice", label: "Kiste", title: "Kaufpreis der Kiste", sortValue: (r) => r.cratePrice, render: (r) => <Money copper={r.cratePrice} /> },
  { key: "cheapestFill", label: "Günstigste Füllung", left: true, sortValue: (r) => r.cheapestFill?.name ?? null,
    render: (r) => (r.cheapestFill ? `${r.cheapestFill.quantityUsed}× ${r.cheapestFill.name}` : "–") },
  { key: "fillCost", label: "Füllung", sortValue: (r) => r.fillCost, render: (r) => <Money copper={r.fillCost} /> },
  { key: "totalCost", label: "Gesamt", sortValue: (r) => r.totalCost, render: (r) => <Money copper={r.totalCost} /> },
  { key: "merchantsFavor", label: "Favor", title: "Merchant's Favor", sortValue: (r) => r.merchantsFavor, render: (r) => r.merchantsFavor ?? "?" },
  { key: "costPerFavor", label: "Kosten / Favor", sortValue: (r) => r.costPerFavor,
    render: (r) => <Est copper={r.costPerFavor} estimate={r.accuracy === "estimate"} title={r.assumptions.join("\n")} /> },
];

export default function CraftingTables({ data, region }: { data: CraftingRows; region: string }) {
  const r = region.toUpperCase();
  return (
    <div className="categories">
      <SortTable label="Craftsman's Writs" caption={`Craftsman's Writs: Kosten und Ruf in WoW Forever, Region ${r}`}
        rows={data.writs} columns={writColumns} defaultSort="netCostPer1000Rep"
        note={<>≈ geschätzt: Stückzahl und Goldbelohnung sind noch unbelegt (Menge 1, Gold 0 angenommen) –
          Details in <a href={`/api/writs?region=${region}`}>/api/writs</a> und <a href="/api/coverage">/api/coverage</a>.</>} />
      <SortTable label="Waylaid Crates" caption={`Waylaid Crates: Kosten in WoW Forever, Region ${r}`}
        rows={data.crates} columns={crateColumns} defaultSort="totalCost"
        note={<>Gesamt = Kistenpreis + günstigste Füllung. Merchant&apos;s Favor ist noch unbelegt (?) –
          siehe <a href={`/api/crates?region=${region}`}>/api/crates</a>.</>} />
    </div>
  );
}
