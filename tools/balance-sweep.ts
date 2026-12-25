import { KITS } from '../src/content';
import { SIM } from '../src/content/types';
import { RunController } from '../src/sim/run';
import { computeFallPreview } from '../src/sim/preview';
import { writeFileSync, mkdirSync } from 'node:fs';

function playEncounterGreedy(run: RunController): { won: boolean; turns: number } {
  const enc = run.encounter;
  let turns = 0;
  while (!enc.finished && turns < 40) {
    const swaps = enc.board.legalSwaps();
    if (swaps.length === 0) break;
    let bestSwap = swaps[0]!;
    let bestScore = -1e9;
    // Evaluate up to 20 legal swaps using exact Fall Preview
    const limit = swaps.length;
    for (let i = 0; i < limit; i++) {
      const s = swaps[i]!;
      const p = computeFallPreview(enc, s);
      if (!p.legal) continue;
      let score = p.projectedDamage * 4.0 + p.mawDrinks.length * 2.5;
      if (p.projectedDamage >= enc.enemy.hp) score += 10000;
      score += p.projectedWickDelta * 4.0;
      for (const c of p.columns) {
        score -= c.overflowGrains * 0.4;
        score -= c.ghostFed * 2.5;
      }
      if (score > bestScore) {
        bestScore = score;
        bestSwap = s;
      }
    }
    enc.resolveTurn(bestSwap);
    turns++;
  }
  return { won: enc.won, turns };
}

function smartShop(run: RunController): void {
  if (!run.shop) return;
  // Buy shelf row if affordable and rows < 5
  if (run.shelf.rows < 5 && run.tithe >= (run.nextShelfRowCost() ?? 999)) {
    run.buyShelfRow();
  }
  // Try to buy best affordable relics placed as deep as possible (x2/x3 bands!)
  for (let pass = 0; pass < 3; pass++) {
    let boughtAny = false;
    for (let i = 0; i < run.shop.relicOffers.length; i++) {
      const off = run.shop.relicOffers[i]!;
      if (off.sold || run.tithe < off.cost) continue;
      // Place deepest row first for x2/x3 depth bands
      let placed = false;
      for (let y = run.shelf.rows - 1; y >= 0 && !placed; y--) {
        for (let x = 0; x < SIM.COLUMNS && !placed; x++) {
          for (let rot = 0; rot < 4 && !placed; rot++) {
            if (run.buyRelicOffer(i, { x, y }, rot)) {
              placed = true;
              boughtAny = true;
            }
          }
        }
      }
    }
    if (!boughtAny) break;
  }
  // Buy a reagent if affordable
  for (let i = 0; i < run.shop.reagentOffers.length; i++) {
    const off = run.shop.reagentOffers[i]!;
    if (!off.sold && run.tithe >= off.cost) {
      run.buyReagentOffer(i);
    }
  }
}

const cpStats: Record<number, { attempts: number; wins: number; turns: number }> = {};
for (let c = 0; c < 10; c++) cpStats[c] = { attempts: 0, wins: 0, turns: 0 };

const vigilWins: Record<number, { runs: number; wins: number }> = {};
for (let v = 1; v <= 7; v++) vigilWins[v] = { runs: 0, wins: 0 };

const kitWins: Record<string, { runs: number; wins: number }> = {};
for (const k of KITS) kitWins[k.id] = { runs: 0, wins: 0 };

let totalWins = 0;
let totalRuns = 0;

for (const kit of KITS) {
  for (let vigil = 1; vigil <= 7; vigil++) {
    for (let s = 0; s < 10; s++) {
      const seed = 100000 + vigil * 1000 + s * 37 + KITS.indexOf(kit) * 7919;
      const run = new RunController({ mode: 'standard', seed, vigil, kitId: kit.id });
      totalRuns++;
      vigilWins[vigil]!.runs++;
      kitWins[kit.id]!.runs++;
      let alive = true;
      for (let cp = 0; cp < 10 && alive; cp++) {
        const res = playEncounterGreedy(run);
        cpStats[cp]!.attempts++;
        cpStats[cp]!.turns += res.turns;
        if (res.won) {
          cpStats[cp]!.wins++;
          run.completeCheckpoint();
          if (cp < 9) {
            smartShop(run);
            run.proceedToNextCheckpoint();
          }
        } else {
          alive = false;
        }
      }
      if (alive) {
        totalWins++;
        vigilWins[vigil]!.wins++;
        kitWins[kit.id]!.wins++;
      }
    }
  }
}

// Also test 500 CP1 Vigil 1 runs (100 seeds x 5 kits)
const cp1V1: Record<string, { wins: number; runs: number }> = {};
for (const kit of KITS) {
  cp1V1[kit.id] = { wins: 0, runs: 0 };
  for (let s = 0; s < 100; s++) {
    const run = new RunController({ mode: 'standard', seed: 50000 + s * 131, vigil: 1, kitId: kit.id });
    const res = playEncounterGreedy(run);
    cp1V1[kit.id]!.runs++;
    if (res.won) cp1V1[kit.id]!.wins++;
  }
}

const report = {
  totalRuns,
  totalWins,
  overallWinRate: +(totalWins / totalRuns * 100).toFixed(1),
  byVigil: vigilWins,
  byKit: kitWins,
  byCheckpoint: Object.fromEntries(
    Object.entries(cpStats).map(([k, v]) => [
      `CP${Number(k) + 1}`,
      { attempts: v.attempts, wins: v.wins, winRate: v.attempts ? +(v.wins / v.attempts * 100).toFixed(1) : 0, avgTurns: v.attempts ? +(v.turns / v.attempts).toFixed(1) : 0 },
    ]),
  ),
  cp1Vigil1_500: cp1V1,
};

mkdirSync('/workspace/bb3d-r2-verify', { recursive: true });
writeFileSync('/workspace/bb3d-r2-verify/balance-sweep.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
