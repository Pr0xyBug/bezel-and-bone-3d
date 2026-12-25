// Deterministic Fall Preview Engine (BZL-16)
// Pure non-mutating simulation of a candidate swap before the player commits it.
import { SIM, type SwapMove, type TileType } from '../content/types';
import type { Encounter } from './encounter';

export interface ColumnPreview {
  readonly col: number;
  readonly shards: readonly { tile: TileType; count: number }[];
  readonly totalShards: number;
  readonly overflowGrains: number;
  readonly ghostFed: number;
  readonly siltDelta: number;
}

export interface MawDrinkPreview {
  readonly relicUid: number;
  readonly relicName: string;
  readonly col: number;
  readonly row: number;
  readonly drinks: number;
  readonly willDischarge: boolean;
}

export interface FallPreview {
  readonly legal: boolean;
  readonly swap: SwapMove;
  readonly columns: readonly ColumnPreview[];
  readonly mawDrinks: readonly MawDrinkPreview[];
  readonly projectedDamage: number;
  readonly projectedFervour: number;
  readonly projectedWickDelta: number;
  readonly projectedSiltAdded: number;
  readonly ghostDischarges: number;
  readonly willWin: boolean;
  readonly warnings: readonly string[];
}

export function computeFallPreview(enc: Encounter, swap: SwapMove): FallPreview {
  if (enc.finished || !enc.isLegalSwap(swap)) {
    return {
      legal: false,
      swap,
      columns: [],
      mawDrinks: [],
      projectedDamage: 0,
      projectedFervour: enc.fervour,
      projectedWickDelta: 0,
      projectedSiltAdded: 0,
      ghostDischarges: 0,
      willWin: false,
      warnings: [],
    };
  }

  const beforeSilt = Array.from(enc.shelf.silt);
  const beforeWicks = enc.wicks;
  const sim = enc.clone();
  const outcome = sim.resolveTurn(swap);

  // Aggregate per-column shards, overflow, ghost feed, silt delta
  const colTileMap: Map<TileType, number>[] = Array.from({ length: SIM.COLUMNS }, () => new Map());
  const overflowByCol = new Int32Array(SIM.COLUMNS);
  const ghostByCol = new Int32Array(SIM.COLUMNS);
  const drinkMap = new Map<string, { relicUid: number; relicName: string; col: number; row: number; drinks: number }>();

  for (const b of outcome.batches) {
    const m = colTileMap[b.col]!;
    m.set(b.tile, (m.get(b.tile) ?? 0) + b.count);
  }
  for (const ev of outcome.moteEvents) {
    if (ev.outcome === 'overflow') overflowByCol[ev.col] = overflowByCol[ev.col]! + 1;
    if (ev.outcome === 'ghost') ghostByCol[ev.col] = ghostByCol[ev.col]! + 1;
    if (ev.outcome === 'drunk' && ev.targetRelicUid !== undefined) {
      const key = `${ev.targetRelicUid}:${ev.col},${ev.row ?? 0}`;
      const prev = drinkMap.get(key);
      if (prev) {
        prev.drinks += 1;
      } else {
        const rel = enc.shelf.relics.find((r) => r.uid === ev.targetRelicUid);
        drinkMap.set(key, {
          relicUid: ev.targetRelicUid,
          relicName: rel?.def.name ?? 'Relic',
          col: ev.col,
          row: ev.row ?? 0,
          drinks: 1,
        });
      }
    }
  }

  const dischargedSet = new Set(outcome.dischargedRelicUids);
  const columns: ColumnPreview[] = [];
  let totalSiltAdded = 0;
  for (let c = 0; c < SIM.COLUMNS; c++) {
    const shards = [...colTileMap[c]!.entries()].map(([tile, count]) => ({ tile, count }));
    const totalShards = shards.reduce((a, s) => a + s.count, 0);
    const siltDelta = Math.max(0, (sim.shelf.silt[c] ?? 0) - (beforeSilt[c] ?? 0));
    totalSiltAdded += siltDelta;
    if (totalShards > 0 || overflowByCol[c]! > 0 || ghostByCol[c]! > 0 || siltDelta > 0) {
      columns.push({
        col: c,
        shards,
        totalShards,
        overflowGrains: overflowByCol[c]!,
        ghostFed: ghostByCol[c]!,
        siltDelta,
      });
    }
  }

  const mawDrinks: MawDrinkPreview[] = [...drinkMap.values()].map((d) => ({
    ...d,
    willDischarge: dischargedSet.has(d.relicUid),
  }));

  const warnings: string[] = [];
  if (totalSiltAdded > 0) warnings.push(`+${totalSiltAdded} Silt`);
  if (outcome.ghostDischarges > 0) warnings.push(`Ghost Fires (-${outcome.ghostDischarges} Wick)`);
  if (outcome.wardedLoss > 0) warnings.push(`-${outcome.wardedLoss} Warded`);
  if (outcome.lost) warnings.push('Final Wick!');

  return {
    legal: true,
    swap,
    columns,
    mawDrinks,
    projectedDamage: outcome.damageDealt,
    projectedFervour: outcome.fervourUsed,
    projectedWickDelta: sim.wicks - beforeWicks,
    projectedSiltAdded: totalSiltAdded,
    ghostDischarges: outcome.ghostDischarges,
    willWin: outcome.won,
    warnings,
  };
}
