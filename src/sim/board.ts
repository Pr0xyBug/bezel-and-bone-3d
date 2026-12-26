// Deterministic Match-3 Board Simulation (ported from core/board.gd)
// Bottom-anchored: row 0 = bottom (above brass lip), row increasing upward.
import { SIM, TILE_COUNT, Tile, type SwapMove, type TileType, type Vec2i } from '../content/types';
import { RngStreams } from './rng';

export interface EmittedBatch {
  readonly col: number;
  readonly tile: TileType;
  readonly count: number;
  readonly cascadeDepth: number;
  readonly anchored: boolean;
}

export interface BoardStepRecord {
  readonly step: number;
  readonly cleared: readonly { x: number; y: number; tile: TileType }[];
}

export interface BoardResolveResult {
  readonly batches: readonly EmittedBatch[];
  readonly steps: readonly BoardStepRecord[];
  readonly cleared: number;
  readonly emitted: number;
  readonly lost: number;
  readonly deepestCascade: number;
  readonly wax4Matches: number;
  readonly wax5Matches: number;
}

export interface BoardSnapshot {
  cells: number[];
  heights: number[];
  queue: number[][];
  queueLength: number;
  weights: number[];
  thirsted: number[];
  mercyP: number;
  mutedColumns: number[];
  opExtraRows: number[];
  anchorEnabled: boolean;
  cascadeCap: number;
  reshuffles: number;
  bags: number[][];
  bagCursor: number[];
}

export class Board {
  cells: Int8Array;
  heights: Uint8Array;
  queue: TileType[][];
  queueLength: number = SIM.QUEUE_LENGTH;
  weights: Int32Array;
  thirsted: Uint8Array;
  mercyP: number = SIM.MERCY_P_EARLY;
  mutedColumns: Uint8Array;
  opExtraRows: Uint8Array;
  anchorEnabled = true;
  cascadeCap: number = SIM.CASCADE_MOTE_CAP;
  reshuffles = 0;

  private bags: TileType[][];
  private bagCursor: Int32Array;

  constructor(rows: number = SIM.BOARD_DEFAULT_ROWS) {
    this.cells = new Int8Array(SIM.BOARD_MAX_ROWS * SIM.COLUMNS).fill(-1);
    this.heights = new Uint8Array(SIM.COLUMNS).fill(rows);
    this.weights = new Int32Array(SIM.COLUMNS * TILE_COUNT);
    this.thirsted = new Uint8Array(SIM.COLUMNS * TILE_COUNT);
    this.mutedColumns = new Uint8Array(SIM.COLUMNS);
    this.opExtraRows = new Uint8Array(SIM.COLUMNS);
    this.queue = [];
    this.bags = [];
    this.bagCursor = new Int32Array(SIM.COLUMNS);
    for (let c = 0; c < SIM.COLUMNS; c++) {
      this.queue.push([]);
      this.bags.push([]);
    }
    this.setUniformWeights();
  }

  getTile(col: number, row: number): TileType | -1 {
    if (!this.isPlayable(col, row)) return -1;
    return this.cells[row * SIM.COLUMNS + col] as TileType | -1;
  }

  setTile(col: number, row: number, tile: TileType | -1): void {
    if (col < 0 || col >= SIM.COLUMNS || row < 0 || row >= SIM.BOARD_MAX_ROWS) return;
    this.cells[row * SIM.COLUMNS + col] = tile;
  }

  isPlayable(col: number, row: number): boolean {
    return col >= 0 && col < SIM.COLUMNS && row >= 0 && row < this.heights[col]!;
  }

  columnHeight(col: number): number {
    return this.heights[col] ?? 0;
  }

  setColumnHeight(col: number, rows: number, rng: RngStreams | null = null): void {
    const before = this.heights[col]!;
    const after = Math.max(0, Math.min(SIM.BOARD_MAX_ROWS, rows));
    this.heights[col] = after;
    if (!rng || after <= before) return;
    for (let r = before; r < after; r++) {
      this.setTile(col, r, this.popQueue(col, rng));
      rng.growthDraws += 1;
    }
    this.topUpQueue(col, rng);
  }

  setUniformWeights(): void {
    this.weights.fill(SIM.REFILL_BASE_WEIGHT);
  }

  applySignWeights(signCounts: Int32Array): void {
    for (let i = 0; i < this.weights.length; i++) {
      this.weights[i] = SIM.REFILL_BASE_WEIGHT + SIM.SIGN_WEIGHT * (signCounts[i] ?? 0);
    }
  }

  addReagentWeights(bed: Int32Array): void {
    for (let i = 0; i < this.weights.length; i++) {
      this.weights[i] = (this.weights[i] ?? 0) + (bed[i] ?? 0);
    }
  }

  tilesOfTypeInColumns(cols: readonly number[], tile: TileType): number {
    let total = 0;
    for (const col of cols) {
      const h = this.heights[col] ?? 0;
      for (let r = 0; r < h; r++) {
        if (this.getTile(col, r) === tile) total += 1;
      }
    }
    return total;
  }

  private refillBag(col: number, rng: RngStreams): void {
    let total = 0;
    for (let t = 0; t < TILE_COUNT; t++) {
      total += Math.max(0, this.weights[col * TILE_COUNT + t] ?? 0);
    }
    const tickets: TileType[] = [];
    if (total <= 0) {
      tickets.push(Tile.BONE);
    } else {
      for (let t = 0; t < TILE_COUNT; t++) {
        const n = Math.max(0, this.weights[col * TILE_COUNT + t] ?? 0);
        for (let i = 0; i < n; i++) tickets.push(t as TileType);
      }
    }
    RngStreams.shuffle(tickets, rng.refillCols[col]!);
    this.bags[col] = tickets;
    this.bagCursor[col] = 0;
  }

  private drawRaw(col: number, rng: RngStreams): TileType {
    if (this.bagCursor[col]! >= this.bags[col]!.length) {
      this.refillBag(col, rng);
    }
    const t = this.bags[col]![this.bagCursor[col]!]!;
    this.bagCursor[col] = this.bagCursor[col]! + 1;
    return t;
  }

  private hasThirstInCol(col: number): boolean {
    for (let t = 0; t < TILE_COUNT; t++) {
      if (this.thirsted[col * TILE_COUNT + t]) return true;
    }
    return false;
  }

  private drawWithMercy(col: number, rng: RngStreams): TileType {
    let t = this.drawRaw(col, rng);
    rng.refillDraws += 1;
    rng.mercyRolls += 1;
    if (this.mercyP > 0 && this.hasThirstInCol(col) && !this.thirsted[col * TILE_COUNT + t]) {
      if (rng.refillCols[col]!.nextFloat() < this.mercyP) {
        t = this.drawRaw(col, rng);
        rng.mercyRerolls += 1;
      }
    }
    return t;
  }

  private popQueue(col: number, rng: RngStreams): TileType {
    const q = this.queue[col]!;
    if (q.length > 0) {
      const t = q.shift()!;
      this.topUpQueue(col, rng);
      return t;
    }
    return this.drawWithMercy(col, rng);
  }

  topUpQueue(col: number, rng: RngStreams): void {
    const q = this.queue[col]!;
    while (q.length < this.queueLength) {
      q.push(this.drawWithMercy(col, rng));
    }
  }

  fillInitial(rng: RngStreams): void {
    for (let c = 0; c < SIM.COLUMNS; c++) {
      this.bags[c] = [];
      this.bagCursor[c] = 0;
      this.queue[c] = [];
      const h = this.heights[c]!;
      for (let r = 0; r < h; r++) {
        // Pick a tile that does not immediately form a 3-match
        let chosen = this.drawRaw(c, rng);
        for (let tries = 0; tries < 10; tries++) {
          const left2 = c >= 2 && this.getTile(c - 1, r) === chosen && this.getTile(c - 2, r) === chosen;
          const down2 = r >= 2 && this.getTile(c, r - 1) === chosen && this.getTile(c, r - 2) === chosen;
          if (!left2 && !down2) break;
          chosen = ((chosen + 1) % TILE_COUNT) as TileType;
        }
        this.setTile(c, r, chosen);
      }
      this.topUpQueue(c, rng);
    }
  }

  swapMatches(x1: number, y1: number, x2: number, y2: number): boolean {
    if (!this.isPlayable(x1, y1) || !this.isPlayable(x2, y2)) return false;
    if (Math.abs(x2 - x1) + Math.abs(y2 - y1) !== 1) return false;
    const t1 = this.getTile(x1, y1);
    const t2 = this.getTile(x2, y2);
    if (t1 < 0 || t2 < 0 || t1 === t2) return false;
    this.setTile(x1, y1, t2);
    this.setTile(x2, y2, t1);
    const matches = this.findMatchRuns().length > 0;
    this.setTile(x1, y1, t1);
    this.setTile(x2, y2, t2);
    return matches;
  }

  legalSwaps(): SwapMove[] {
    const out: SwapMove[] = [];
    for (let c = 0; c < SIM.COLUMNS; c++) {
      const h = this.heights[c]!;
      for (let r = 0; r < h; r++) {
        if (c + 1 < SIM.COLUMNS && r < this.heights[c + 1]! && this.swapMatches(c, r, c + 1, r)) {
          out.push({ x1: c, y1: r, x2: c + 1, y2: r });
        }
        if (r + 1 < h && this.swapMatches(c, r, c, r + 1)) {
          out.push({ x1: c, y1: r, x2: c, y2: r + 1 });
        }
      }
    }
    return out;
  }

  hasLegalSwap(): boolean {
    return this.legalSwaps().length > 0;
  }

  reshuffle(rng: RngStreams): void {
    this.reshuffles += 1;
    const coords: Vec2i[] = [];
    const tiles: TileType[] = [];
    for (let c = 0; c < SIM.COLUMNS; c++) {
      for (let r = 0; r < this.heights[c]!; r++) {
        const t = this.getTile(c, r);
        if (t !== -1) {
          coords.push({ x: c, y: r });
          tiles.push(t);
        }
      }
    }
    for (let attempt = 0; attempt < 25; attempt++) {
      RngStreams.shuffle(tiles, rng.board);
      for (let i = 0; i < coords.length; i++) {
        this.setTile(coords[i]!.x, coords[i]!.y, tiles[i]!);
      }
      if (this.findMatchRuns().length === 0 && this.hasLegalSwap()) return;
    }
    // Guaranteed fallback: create a legal swap in bottom-left
    if (coords.length >= 6) {
      this.setTile(0, 0, Tile.BONE);
      this.setTile(1, 0, Tile.BONE);
      this.setTile(2, 0, Tile.SALT);
      this.setTile(2, 1, Tile.BONE);
    }
  }

  findMatchRuns(): { cells: Vec2i[]; tile: TileType; length: number; horizontal: boolean }[] {
    const runs: { cells: Vec2i[]; tile: TileType; length: number; horizontal: boolean }[] = [];
    let maxH = 0;
    for (let c = 0; c < SIM.COLUMNS; c++) maxH = Math.max(maxH, this.heights[c]!);

    // Horizontal runs
    for (let r = 0; r < maxH; r++) {
      let c = 0;
      while (c < SIM.COLUMNS) {
        const t = this.getTile(c, r);
        if (t === -1) { c++; continue; }
        let end = c + 1;
        while (end < SIM.COLUMNS && this.getTile(end, r) === t) end++;
        const len = end - c;
        if (len >= SIM.MATCH_MIN) {
          const cells: Vec2i[] = [];
          for (let k = c; k < end; k++) cells.push({ x: k, y: r });
          runs.push({ cells, tile: t, length: len, horizontal: true });
        }
        c = end;
      }
    }

    // Vertical runs
    for (let c = 0; c < SIM.COLUMNS; c++) {
      const h = this.heights[c]!;
      let r = 0;
      while (r < h) {
        const t = this.getTile(c, r);
        if (t === -1) { r++; continue; }
        let end = r + 1;
        while (end < h && this.getTile(c, end) === t) end++;
        const len = end - r;
        if (len >= SIM.MATCH_MIN) {
          const cells: Vec2i[] = [];
          for (let k = r; k < end; k++) cells.push({ x: c, y: k });
          runs.push({ cells, tile: t, length: len, horizontal: false });
        }
        r = end;
      }
    }
    return runs;
  }

  resolveSwap(swap: SwapMove, rng: RngStreams): BoardResolveResult {
    const t1 = this.getTile(swap.x1, swap.y1);
    const t2 = this.getTile(swap.x2, swap.y2);
    this.setTile(swap.x1, swap.y1, t2);
    this.setTile(swap.x2, swap.y2, t1);

    const batches: EmittedBatch[] = [];
    const steps: BoardStepRecord[] = [];
    let cleared = 0;
    let emitted = 0;
    let lost = 0;
    let deepestCascade = 0;
    let wax4Matches = 0;
    let wax5Matches = 0;

    for (let step = 1; step <= SIM.CASCADE_ITERATION_CAP; step++) {
      const runs = this.findMatchRuns();
      if (runs.length === 0) break;
      deepestCascade = step;
      const mult = Math.min(step, this.cascadeCap);

      // Determine Anchor runs (4+ length on step 1 or cascades when anchorEnabled)
      const anchorRunCells = new Set<string>();
      for (const run of runs) {
        if (run.tile === Tile.WAX) {
          if (run.length >= 5) wax5Matches += 1;
          else if (run.length === 4) wax4Matches += 1;
        }
        if (this.anchorEnabled && run.length >= SIM.ANCHOR_MIN_LENGTH) {
          for (const cell of run.cells) anchorRunCells.add(`${cell.x},${cell.y}`);
        }
      }

      // Deduplicate cleared cells
      const clearedMap = new Map<string, { x: number; y: number; tile: TileType; anchored: boolean }>();
      for (const run of runs) {
        for (const cell of run.cells) {
          const key = `${cell.x},${cell.y}`;
          if (!clearedMap.has(key)) {
            clearedMap.set(key, { x: cell.x, y: cell.y, tile: run.tile, anchored: anchorRunCells.has(key) });
          }
        }
      }

      const stepCleared: { x: number; y: number; tile: TileType }[] = [];
      // Group emissions by (col, tile)
      const colTileCounts = new Map<string, { col: number; tile: TileType; count: number; anchored: boolean }>();

      for (const item of clearedMap.values()) {
        stepCleared.push({ x: item.x, y: item.y, tile: item.tile });
        this.setTile(item.x, item.y, -1);
        cleared += 1;

        if (this.mutedColumns[item.x]) {
          lost += mult;
          continue;
        }

        // Anchor bonus: 4+ match cells double their emitted shard count (capped by cascadeCap)
        const targetCol = item.anchored && step === 1 ? swap.x2 : item.x;
        const count = item.anchored ? Math.min(this.cascadeCap, mult * 2) : mult;
        const k = `${targetCol},${item.tile}`;
        const prev = colTileCounts.get(k);
        if (prev) {
          prev.count += count;
          prev.anchored = prev.anchored || item.anchored;
        } else {
          colTileCounts.set(k, { col: targetCol, tile: item.tile, count, anchored: item.anchored });
        }
        emitted += count;
      }

      steps.push({ step, cleared: stepCleared });

      // Deterministic column order
      const sorted = [...colTileCounts.values()].sort((a, b) => (a.col !== b.col ? a.col - b.col : a.tile - b.tile));
      for (const b of sorted) {
        batches.push({
          col: b.col,
          tile: b.tile,
          count: b.count,
          cascadeDepth: step,
          anchored: b.anchored,
        });
      }

      // Collapse & refill columns
      for (let c = 0; c < SIM.COLUMNS; c++) {
        const h = this.heights[c]!;
        let writeRow = 0;
        for (let r = 0; r < h; r++) {
          const t = this.getTile(c, r);
          if (t >= 0) {
            this.setTile(c, writeRow, t);
            writeRow += 1;
          }
        }
        for (let r = writeRow; r < h; r++) {
          this.setTile(c, r, this.popQueue(c, rng));
        }
      }
    }

    return { batches, steps, cleared, emitted, lost, deepestCascade, wax4Matches, wax5Matches };
  }

  clone(): Board {
    const out = new Board(SIM.BOARD_DEFAULT_ROWS);
    out.cells.set(this.cells);
    out.heights.set(this.heights);
    out.queue = this.queue.map((q) => [...q]);
    out.queueLength = this.queueLength;
    out.weights.set(this.weights);
    out.thirsted.set(this.thirsted);
    out.mercyP = this.mercyP;
    out.mutedColumns.set(this.mutedColumns);
    out.opExtraRows.set(this.opExtraRows);
    out.anchorEnabled = this.anchorEnabled;
    out.cascadeCap = this.cascadeCap;
    out.reshuffles = this.reshuffles;
    out.bags = this.bags.map((b) => [...b]);
    out.bagCursor.set(this.bagCursor);
    return out;
  }

  /** BB-G28: JSON-safe snapshot of every board field, including the private refill bags. */
  snapshot(): BoardSnapshot {
    return {
      cells: Array.from(this.cells),
      heights: Array.from(this.heights),
      queue: this.queue.map((q) => [...q]),
      queueLength: this.queueLength,
      weights: Array.from(this.weights),
      thirsted: Array.from(this.thirsted),
      mercyP: this.mercyP,
      mutedColumns: Array.from(this.mutedColumns),
      opExtraRows: Array.from(this.opExtraRows),
      anchorEnabled: this.anchorEnabled,
      cascadeCap: this.cascadeCap,
      reshuffles: this.reshuffles,
      bags: this.bags.map((b) => [...b]),
      bagCursor: Array.from(this.bagCursor),
    };
  }

  restoreSnapshot(s: BoardSnapshot): void {
    const copy = (dst: Int8Array | Uint8Array | Int32Array, src: readonly number[] | undefined): void => {
      if (!Array.isArray(src)) return;
      for (let i = 0; i < Math.min(dst.length, src.length); i++) dst[i] = src[i]!;
    };
    copy(this.cells, s.cells);
    copy(this.heights, s.heights);
    copy(this.weights, s.weights);
    copy(this.thirsted, s.thirsted);
    copy(this.mutedColumns, s.mutedColumns);
    copy(this.opExtraRows, s.opExtraRows);
    copy(this.bagCursor, s.bagCursor);
    if (Array.isArray(s.queue)) this.queue = s.queue.map((q) => [...q] as TileType[]);
    if (Array.isArray(s.bags)) this.bags = s.bags.map((b) => [...b] as TileType[]);
    if (typeof s.queueLength === 'number') this.queueLength = s.queueLength;
    if (typeof s.mercyP === 'number') this.mercyP = s.mercyP;
    if (typeof s.anchorEnabled === 'boolean') this.anchorEnabled = s.anchorEnabled;
    if (typeof s.cascadeCap === 'number') this.cascadeCap = s.cascadeCap;
    if (typeof s.reshuffles === 'number') this.reshuffles = s.reshuffles;
  }
}
