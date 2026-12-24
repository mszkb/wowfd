import type { Region } from "./config";
import { storageScope, type SourceSelection } from "./sources";
import { readLatestSnapshot } from "./store";
import type { Snapshot } from "./tsm";

/**
 * Lesepfad für /api/writs, /api/crates, /api/enchants, /api/items, /api/coverage und MCP: liest nur den zuletzt
 * gespeicherten Snapshot aus Vercel Blob – nie TSM oder Blizzard. Aktualisiert wird getrennt davon
 * (Cron, /api/prices). Pro Function-Instanz kurz im Speicher gehalten; gleichzeitige Anfragen
 * teilen sich einen Blob-Lesezugriff. Ist Blob gestört, wird der letzte bekannte Stand mit
 * Kennzeichnung geliefert.
 */
export interface StoredSnapshot {
  snapshot: Snapshot | null;
  /** memory: aus dem Speicher; blob: frisch gelesen; stale-memory: Blob gestört, alter Stand. */
  servedFrom: "memory" | "blob" | "stale-memory";
  /** Zeitpunkt des Blob-Lesezugriffs (ISO 8601). */
  loadedAt: string;
  error?: string;
}

type Loader = (region: Region, scope: string) => Promise<Snapshot | null>;

export function createStoredReader(load: Loader, ttlMs = 60_000, now: () => number = () => Date.now()) {
  const memo = new Map<string, { snapshot: Snapshot | null; loadedAt: number }>();
  const inflight = new Map<string, Promise<StoredSnapshot>>();

  return function getStoredSnapshot(region: Region, sel: SourceSelection): Promise<StoredSnapshot> {
    const scope = storageScope(sel);
    const key = `${scope}|${region}`;
    const hit = memo.get(key);
    if (hit && now() - hit.loadedAt < ttlMs) {
      return Promise.resolve({ snapshot: hit.snapshot, servedFrom: "memory", loadedAt: new Date(hit.loadedAt).toISOString() });
    }
    const pending = inflight.get(key);
    if (pending) return pending;

    const p = (async (): Promise<StoredSnapshot> => {
      try {
        const snapshot = await load(region, scope);
        const loadedAt = now();
        memo.set(key, { snapshot, loadedAt });
        return { snapshot, servedFrom: "blob", loadedAt: new Date(loadedAt).toISOString() };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        if (hit) {
          return { snapshot: hit.snapshot, servedFrom: "stale-memory", loadedAt: new Date(hit.loadedAt).toISOString(), error };
        }
        throw err;
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, p);
    return p;
  };
}

export const getStoredSnapshot = createStoredReader(readLatestSnapshot);
