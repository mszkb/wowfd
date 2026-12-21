import { NextResponse } from "next/server";
import { REGIONS, type Region } from "@/lib/config";
import { saveSnapshotIfNew } from "@/lib/store";
import { getCurrentSnapshot } from "@/lib/snapshots";
import { DEFAULT_SELECTION, HOUSES, type SourceSelection } from "@/lib/sources";

export const maxDuration = 300;

/**
 * Blizzard-Häuser, die der Cron mit speichert, damit /api/writs & Co. auch für einzelne
 * Auktionshäuser einen Stand haben. CRON_BLIZZARD_HOUSES: "all" (Standard), "none" oder
 * eine Liste wie "eu:114,eu:111".
 */
function blizzardTargets(): { region: Region; sel: SourceSelection }[] {
  const raw = (process.env.CRON_BLIZZARD_HOUSES ?? "all").trim().toLowerCase();
  if (raw === "none" || raw === "") return [];
  const all = REGIONS.flatMap((region) =>
    HOUSES.map((h) => ({ region, sel: { source: "blizzard" as const, house: h.id } })),
  );
  if (raw === "all") return all;
  const wanted = new Set(raw.split(",").map((s) => s.trim()));
  return all.filter((t) => wanted.has(`${t.region}:${t.sel.house}`));
}

/** Führt Aufgaben mit begrenzter Parallelität aus (schont die Blizzard-API). */
async function pooled<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  const targets = [
    ...REGIONS.map((region) => ({ region, sel: DEFAULT_SELECTION })),
    ...blizzardTargets(),
  ];
  const results = await pooled(targets, 3, async ({ region, sel }) => {
    const label = sel.source === "tsm" ? "tsm" : `blizzard/${sel.house}`;
    try {
      const snapshot = await getCurrentSnapshot(region, sel);
      const stored = await saveSnapshotIfNew(snapshot);
      return { region, source: label, ok: true, tsmUpdatedAt: snapshot.tsmUpdatedAt, stored };
    } catch (err) {
      console.error(`Cron ${region} ${label}`, err);
      return { region, source: label, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  return NextResponse.json({ results }, { status: results.every((r) => r.ok) ? 200 : 500 });
}
