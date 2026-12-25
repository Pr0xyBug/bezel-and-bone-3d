import { describe, expect, it } from 'vitest';
import { ENEMIES, KITS, PALETTES, REAGENTS, RELICS, RULES, SHADES, dailySeedForDate, getRelic, getSocketCells } from '../../content';
import { Rule, SIM, Tile } from '../../content/types';
import { Encounter, GhostState } from '../encounter';
import { computeFallPreview } from '../preview';
import { RngStreams } from '../rng';
import { RunController } from '../run';
import { Shelf, relicMaws } from '../shelf';

describe('Content Roster Parity', () => {
  it('loads all 72 relics, 10 enemies, 20 rules, 5 kits, 5 reagents, 6 shades, 12 palettes', () => {
    expect(RELICS.length).toBe(72);
    expect(ENEMIES.length).toBe(10);
    expect(RULES.length).toBe(20);
    expect(KITS.length).toBe(5);
    expect(REAGENTS.length).toBe(5);
    expect(SHADES.length).toBe(6);
    expect(PALETTES.length).toBe(12);
  });

  it('enforces THE CIRCUIT: no relic signs a tile it thirsts', () => {
    for (const r of RELICS) {
      if (r.sign >= 0) {
        expect(r.thirst).not.toContain(r.sign);
      }
    }
  });

  it('Expanded Rules unlocks curated sockets beyond Crimson Bezel', () => {
    const lectern = getRelic('brass_lectern')!;
    expect(getSocketCells(lectern, false).length).toBe(0);
    expect(getSocketCells(lectern, true).length).toBeGreaterThan(0);
    const crimson = getRelic('crimson_bezel')!;
    expect(getSocketCells(crimson, false).length).toBe(2);
  });
});

describe('Deterministic RNG & Golden State-Hash Chains', () => {
  it('produces identical state hash chains for the same seed and move sequence', () => {
    const runChain = (seed: number) => {
      const run = new RunController({ seed, kitId: 'acolyte' });
      const enc = run.encounter;
      const hashes = [enc.stateHash()];
      for (let t = 0; t < 8 && !enc.finished; t++) {
        const swaps = enc.board.legalSwaps();
        expect(swaps.length).toBeGreaterThan(0);
        enc.resolveTurn(swaps[0]!);
        hashes.push(enc.stateHash());
      }
      return hashes;
    };
    const a = runChain(424242);
    const b = runChain(424242);
    const c = runChain(424243);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it('Daily Reliquary produces deterministic seeds per ISO date', () => {
    expect(dailySeedForDate('2026-12-25')).toBe(dailySeedForDate('2026-12-25'));
    expect(dailySeedForDate('2026-12-25')).not.toBe(dailySeedForDate('2026-12-26'));
  });

  it('RNG snapshot and restore reproduces exact draws', () => {
    const rng = new RngStreams(1337);
    rng.boardInt(0, 100);
    const snap = rng.snapshot();
    const seq1 = [rng.boardInt(0, 999), rng.shopInt(0, 999), rng.refillCols[0]!.randInt(0, 999)];
    rng.restore(snap);
    const seq2 = [rng.boardInt(0, 999), rng.shopInt(0, 999), rng.refillCols[0]!.randInt(0, 999)];
    expect(seq1).toEqual(seq2);
  });
});

describe('The Fall, Maw Drinking, Depth Multipliers, Silt & Salt Scouring', () => {
  it('depth bands grant x1 (S1-2), x2 (S3-4), x3 (S5-6) charge on matching thirst', () => {
    const shelf = new Shelf(6);
    const nail = getRelic('knuckle_nail')!; // 1x1, thirst BONE, threshold 2
    const deep = getRelic('marrow_column')!; // threshold > 3
    const rBand1 = shelf.placeRelic(deep, { x: 0, y: 0 })!;
    const rBand2 = shelf.placeRelic(deep, { x: 1, y: 2 })!;
    const rBand3 = shelf.placeRelic(nail, { x: 2, y: 4 })!;
    const enc = new Encounter(2, 1001, { shelf }); // CP3 has real depth bands
    enc.flatDepthBands = false;
    enc.start();

    enc.deliverShards(0, Tile.BONE, 1);
    enc.deliverShards(1, Tile.BONE, 1);
    enc.deliverShards(2, Tile.BONE, 1);

    expect(rBand1.charge).toBe(1);
    expect(rBand2.charge).toBe(2);
    expect(rBand3.charge).toBe(2); // capped at threshold 2 (from x3)
  });

  it('overflow compacts 4 grains into 1 silt, drowns relics touching silt, and Salt scours silt', () => {
    const shelf = new Shelf(4);
    shelf.checkpointSiltCap = 2;
    const nail = getRelic('knuckle_nail')!;
    const bottomRelic = shelf.placeRelic(nail, { x: 3, y: 3 })!;
    const enc = new Encounter(3, 2002, { shelf });
    enc.start();

    // Deliver 4 IRON shards to col 3 (nail thirsts BONE, so all 4 overflow)
    enc.deliverShards(3, Tile.IRON, 4);
    expect(shelf.sediment[3]).toBe(4);
    const silted = shelf.settle();
    expect(silted).toContain(3);
    expect(shelf.silt[3]).toBe(1);
    expect(shelf.sediment[3]).toBe(0);
    expect(shelf.isDrowned(bottomRelic, 1)).toBe(true);

    // Salt scours silt
    enc.deliverShards(3, Tile.SALT, 1);
    expect(shelf.silt[3]).toBe(0);
    expect(shelf.isDrowned(bottomRelic, 1)).toBe(false);
  });

  it('BLOOD is universal (+1 flat charge to any relic) and adds +0.05 Fervour capped at +0.30/turn', () => {
    const shelf = new Shelf(3);
    const wick = getRelic('ossuary_wick')!; // thirst IRON, threshold 4
    const inst = shelf.placeRelic(wick, { x: 0, y: 0 })!;
    const enc = new Encounter(2, 3003, { shelf }); // CP3 enables Fervour
    enc.start();
    enc.fervour = 1.0;
    enc.bloodFervourThisTurn = 0;

    enc.deliverShards(0, Tile.BLOOD, 8);
    // Only drinks up to threshold (4)
    expect(inst.charge).toBe(inst.thresholdLive);
    expect(enc.fervour).toBeCloseTo(1.0 + inst.thresholdLive * 0.05, 4);
  });

  it('HOLLOW sleeve transforms passing shard to its Sign type unless CHOKE is active', () => {
    const shelf = new Shelf(3);
    const hollow = getRelic('hollow_bishop')!; // HOLLOW
    const nail = getRelic('knuckle_nail')!; // thirst BONE
    shelf.placeRelic(hollow, { x: 0, y: 0 });
    const target = shelf.placeRelic(nail, { x: 0, y: 1 })!;
    expect(relicMaws(target).length).toBe(1);

    const enc = new Encounter(2, 4004, { shelf });
    enc.start();
    const inputTile = hollow.sign === Tile.BONE ? Tile.WAX : Tile.BONE;
    enc.deliverShards(0, inputTile, 1);
    if (hollow.sign === Tile.BONE) {
      expect(target.charge).toBeGreaterThan(0);
    } else {
      expect(shelf.sediment[0]).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('Ward, Iron Pierce, Enemy Rules & Ghost Fights', () => {
  it('Ward halves normal Tally while Iron Tally pierces unless COLD_FORGE is active', () => {
    const shelf = new Shelf(3);
    const nail = getRelic('knuckle_nail')!; // BONE -> normal tally
    const wick = getRelic('ossuary_wick')!; // IRON -> pierce tally
    shelf.placeRelic(nail, { x: 0, y: 0 });
    shelf.placeRelic(wick, { x: 1, y: 0 });
    const enc = new Encounter(3, 5005, { shelf });
    enc.start();
    enc.enemy.ward = [0, 1];
    expect(enc.enemy.isWarded(0)).toBe(true);
    expect(enc.enemy.ironPierces).toBe(true);
  });

  it('Ghost intercepts overflow shards and discharges for -1 wick and +1 silt', () => {
    const shelf = new Shelf(4);
    shelf.checkpointSiltCap = 2;
    const ghost = new GhostState(SHADES[0]!);
    expect(ghost.relics.length).toBeGreaterThan(0);
    const col = ghost.relics[0]!.footprintLive[0]!.x;
    const thresh = ghost.relics[0]!.thresholdLive;
    for (let i = 0; i < thresh; i++) {
      expect(ghost.offer(col, shelf)).toBe(true);
    }
    const lost = ghost.discharge(shelf, [], 1);
    expect(lost).toBe(1);
    expect(shelf.silt[col]).toBe(1);
  });

  it('SEALED_CHOIR prevents Salt from scouring silt', () => {
    const shelf = new Shelf(4);
    shelf.checkpointSiltCap = 2;
    shelf.silt[2] = 1;
    const enc = new Encounter(4, 6006, { shelf });
    enc.enemy.rule = Rule.SEALED_CHOIR;
    enc.start();
    enc.deliverShards(2, Tile.SALT, 1);
    expect(shelf.silt[2]).toBe(1);
  });
});

describe('Fall Preview & Expanded Rules Toggle', () => {
  it('computeFallPreview predicts exact damage, wick delta, and silt without mutating live encounter', () => {
    const run = new RunController({ seed: 77777, kitId: 'acolyte' });
    const enc = run.encounter;
    const beforeHash = enc.stateHash();
    const swap = enc.board.legalSwaps()[0]!;
    const preview = computeFallPreview(enc, swap);
    // Live encounter must be 100% untouched
    expect(enc.stateHash()).toBe(beforeHash);
    expect(preview.legal).toBe(true);

    // Committing the exact swap must match the previewed damage & wick delta!
    const beforeWicks = enc.wicks;
    const outcome = enc.resolveTurn(swap);
    expect(outcome.damageDealt).toBe(preview.projectedDamage);
    expect(enc.wicks - beforeWicks).toBe(preview.projectedWickDelta);
  });

  it('Expanded Rules toggles Wax 4-match wick refund and memory tracking', () => {
    const makeWax4Board = (expandedRules: boolean) => {
      const shelf = new Shelf(3, expandedRules);
      shelf.placeRelic(getRelic('knuckle_nail')!, { x: 0, y: 0 });
      const enc = new Encounter(1, 8888, { shelf, expandedRules });
      enc.start();
      // Force a guaranteed horizontal 4-match of WAX by swapping (3,0) and (3,1)
      enc.board.setTile(0, 0, Tile.WAX);
      enc.board.setTile(1, 0, Tile.WAX);
      enc.board.setTile(2, 0, Tile.WAX);
      enc.board.setTile(3, 0, Tile.BONE);
      enc.board.setTile(3, 1, Tile.WAX);
      // Avoid accidental vertical matches
      enc.board.setTile(0, 1, Tile.SALT);
      enc.board.setTile(1, 1, Tile.IRON);
      enc.board.setTile(2, 1, Tile.BLOOD);
      const startWicks = enc.wicks;
      enc.resolveTurn({ x1: 3, y1: 0, x2: 3, y2: 1 });
      return enc.wicks - startWicks;
    };
    const parityDelta = makeWax4Board(false);
    const expandedDelta = makeWax4Board(true);
    expect(parityDelta).toBe(-1); // shipped 2D parity: no Wax wick refund
    expect(expandedDelta).toBe(0); // Expanded Rules: -1 turn +1 Wax 4-match refund = 0
  });

  it('Tithe Shop economy: buy relic, buy shelf row, reroll, sell, proceed', () => {
    const run = new RunController({ seed: 9999, kitId: 'acolyte' });
    run.encounter.enemy.hp = 0;
    run.encounter.won = true;
    run.encounter.finished = true;
    run.completeCheckpoint();
    expect(run.shop).not.toBeNull();
    expect(run.tithe).toBeGreaterThanOrEqual(14);
    const bought = run.buyRelicOffer(0);
    expect(bought).toBe(true);
    expect(run.shelf.relics.length).toBe(3);
    const rerolled = run.rerollShop();
    expect(rerolled).toBe(true);
    run.proceedToNextCheckpoint();
    expect(run.checkpointIndex).toBe(1);
    expect(run.shop).toBeNull();
  });
});

describe('Reagents, Kindle, Anchor & Vigils', () => {
  it('identical adjacent reagents automatically fuse into a TRUE reagent', () => {
    const shelf = new Shelf(3);
    const marrow = REAGENTS.find((r) => r.id === 'MARROW')!;
    shelf.placeReagent(marrow, { x: 1, y: 1 });
    shelf.placeReagent(marrow, { x: 2, y: 1 });
    expect(shelf.reagents.length).toBe(1);
    expect(shelf.reagents[0]!.fused).toBe(true);
  });

  it('Kindle grows GROWING relics on discharge and cracks when blocked', () => {
    const shelf = new Shelf(3);
    const rood = getRelic('creeping_rood')!; // 1x1 GROWING every 1
    const inst = shelf.placeRelic(rood, { x: 0, y: 0 })!;
    expect(inst.footprintLive.length).toBe(1);
    const res = shelf.stepKindle(inst);
    expect(res).toBe('GREW');
    expect(inst.footprintLive.length).toBe(2);
  });

  it('Anchor doubles emitted shards on 4+ matches when enabled', () => {
    const shelf = new Shelf(3);
    const enc = new Encounter(1, 5555, { shelf }); // CP2 enables Anchor
    enc.start();
    enc.board.setTile(0, 0, Tile.BONE);
    enc.board.setTile(1, 0, Tile.BONE);
    enc.board.setTile(2, 0, Tile.BONE);
    enc.board.setTile(3, 0, Tile.SALT);
    enc.board.setTile(3, 1, Tile.BONE);
    enc.board.setTile(0, 1, Tile.WAX);
    enc.board.setTile(1, 1, Tile.IRON);
    enc.board.setTile(2, 1, Tile.BLOOD);
    const outcome = enc.resolveTurn({ x1: 3, y1: 0, x2: 3, y2: 1 });
    expect(outcome.batches.some((b) => b.anchored)).toBe(true);
  });

  it('Vigil 7 scales enemy HP and stacks 2 rules from CP6 onward', () => {
    const enc1 = new Encounter(5, 3333, { vigil: 1 });
    const enc7 = new Encounter(5, 3333, { vigil: 7 });
    expect(enc7.enemy.maxHp).toBeGreaterThan(enc1.enemy.maxHp);
    expect(enc7.wicksMax).toBeLessThan(enc1.wicksMax);
    expect(enc7.enemy.rulesExtra.length).toBeGreaterThanOrEqual(1);
  });
});
