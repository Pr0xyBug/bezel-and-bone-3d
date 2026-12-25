// Deterministic named RNG streams (exact architecture of core/rng.gd).
// Separate streams for board, refill, shop, wake, cosmetic, and per-column refillCols[0..6].
import { SIM } from '../content/types';

function fnv1a32(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export class SeededStream {
  state: number;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 0x9e3779b9;
  }

  /** Mulberry32 deterministic 32-bit unsigned integer */
  nextU32(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  nextFloat(): number {
    return this.nextU32() / 4294967296;
  }

  randInt(from: number, to: number): number {
    if (to <= from) return from;
    const span = to - from + 1;
    return from + (this.nextU32() % span);
  }

  clone(): SeededStream {
    const s = new SeededStream(1);
    s.state = this.state;
    return s;
  }
}

export interface RngSnapshot {
  runSeed: number;
  boardState: number;
  refillState: number;
  shopState: number;
  wakeState: number;
  refillColStates: number[];
  refillDraws: number;
  mercyRolls: number;
  mercyRerolls: number;
  growthDraws: number;
  boardDraws: number;
  shopDraws: number;
}

export class RngStreams {
  runSeed = 0;
  board!: SeededStream;
  refill!: SeededStream;
  shop!: SeededStream;
  wake!: SeededStream;
  cosmetic!: SeededStream;
  refillCols: SeededStream[] = [];

  refillDraws = 0;
  mercyRolls = 0;
  mercyRerolls = 0;
  growthDraws = 0;
  boardDraws = 0;
  shopDraws = 0;

  constructor(seed = 0) {
    this.reseed(seed);
  }

  reseed(seed: number): void {
    this.runSeed = seed >>> 0;
    this.board = this.makeStream('board');
    this.refill = this.makeStream('refill');
    this.shop = this.makeStream('shop');
    this.wake = this.makeStream('wake');
    this.cosmetic = this.makeStream('cosmetic');
    this.refillCols = [];
    for (let c = 0; c < SIM.COLUMNS; c++) {
      this.refillCols.push(this.makeStream(`refill/c${c}`));
    }
    this.resetCounters();
  }

  private makeStream(name: string): SeededStream {
    return new SeededStream(fnv1a32(`${this.runSeed}/${name}`));
  }

  resetCounters(): void {
    this.refillDraws = 0;
    this.mercyRolls = 0;
    this.mercyRerolls = 0;
    this.growthDraws = 0;
    this.boardDraws = 0;
    this.shopDraws = 0;
  }

  boardInt(from: number, to: number): number {
    this.boardDraws += 1;
    return this.board.randInt(from, to);
  }

  shopInt(from: number, to: number): number {
    this.shopDraws += 1;
    return this.shop.randInt(from, to);
  }

  static shuffle<T>(arr: T[], stream: SeededStream): void {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = stream.randInt(0, i);
      const tmp = arr[i]!;
      arr[i] = arr[j]!;
      arr[j] = tmp;
    }
  }

  static weightedPick(weights: readonly number[], stream: SeededStream): number {
    let total = 0;
    for (const w of weights) total += Math.max(0, w);
    if (total <= 0) return -1;
    let roll = stream.randInt(0, total - 1);
    for (let i = 0; i < weights.length; i++) {
      roll -= Math.max(0, weights[i]!);
      if (roll < 0) return i;
    }
    return weights.length - 1;
  }

  snapshot(): RngSnapshot {
    return {
      runSeed: this.runSeed,
      boardState: this.board.state,
      refillState: this.refill.state,
      shopState: this.shop.state,
      wakeState: this.wake.state,
      refillColStates: this.refillCols.map((s) => s.state),
      refillDraws: this.refillDraws,
      mercyRolls: this.mercyRolls,
      mercyRerolls: this.mercyRerolls,
      growthDraws: this.growthDraws,
      boardDraws: this.boardDraws,
      shopDraws: this.shopDraws,
    };
  }

  restore(snap: RngSnapshot): void {
    this.reseed(snap.runSeed);
    this.board.state = snap.boardState >>> 0;
    this.refill.state = snap.refillState >>> 0;
    this.shop.state = snap.shopState >>> 0;
    this.wake.state = snap.wakeState >>> 0;
    for (let c = 0; c < Math.min(snap.refillColStates.length, this.refillCols.length); c++) {
      this.refillCols[c]!.state = snap.refillColStates[c]! >>> 0;
    }
    this.refillDraws = snap.refillDraws;
    this.mercyRolls = snap.mercyRolls;
    this.mercyRerolls = snap.mercyRerolls;
    this.growthDraws = snap.growthDraws;
    this.boardDraws = snap.boardDraws;
    this.shopDraws = snap.shopDraws;
  }

  clone(): RngStreams {
    const out = new RngStreams(this.runSeed);
    out.restore(this.snapshot());
    return out;
  }
}
