// Deterministic Relic Shelf Simulation (ported from core/shelf.gd & core/relic_instance.gd)
// Top-anchored: row 0 = S1 (directly under brass lip), row increasing downward to S6.
import { deriveMaws, getSocketCells, rotateCells } from '../content';
import {
  KindleMode,
  SIM,
  TILE_COUNT,
  Tag,
  depthBand,
  siltCapForRows,
  type ReagentDef,
  type RelicDef,
  type Vec2i,
} from '../content/types';

export interface RelicInstance {
  uid: number;
  def: RelicDef;
  origin: Vec2i;
  rotation: number;
  footprintLive: Vec2i[];
  charge: number;
  thresholdLive: number;
  temper: number;
  memory: number;
  wear: number;
  kindle: number;
  dischargesTotal: number;
  dischargesThisTurn: number;
  drownedSinceTurn: number;
  cracked: boolean;
}

export type ReagentMode = 'SOCKETED' | 'BEDDED' | 'BRIDGING';

export interface ReagentInstance {
  uid: number;
  def: ReagentDef;
  cell: Vec2i;
  fused: boolean;
  mode: ReagentMode;
  hostRelicUid: number | null;
  bridgedRelicUids: number[];
}

export function createRelicInstance(
  uid: number,
  def: RelicDef,
  origin: Vec2i,
  rotation = 0,
): RelicInstance {
  const rotCells = rotateCells(def.footprint, rotation);
  const footprintLive = rotCells.map((c) => ({ x: origin.x + c.x, y: origin.y + c.y }));
  return {
    uid,
    def,
    origin: { ...origin },
    rotation: ((rotation % 4) + 4) % 4,
    footprintLive,
    charge: 0,
    thresholdLive: def.threshold,
    temper: 0,
    memory: 0,
    wear: 0,
    kindle: 0,
    dischargesTotal: 0,
    dischargesThisTurn: 0,
    drownedSinceTurn: -1,
    cracked: false,
  };
}

export function relicColumns(inst: RelicInstance): number[] {
  const set = new Set<number>();
  for (const c of inst.footprintLive) set.add(c.x);
  return [...set].sort((a, b) => a - b);
}

export function relicMaws(inst: RelicInstance): Vec2i[] {
  return deriveMaws(inst.footprintLive);
}

export function relicDeepestRow(inst: RelicInstance): number {
  let maxY = 0;
  for (const c of inst.footprintLive) if (c.y > maxY) maxY = c.y;
  return maxY;
}

export function relicIsHollow(inst: RelicInstance): boolean {
  return inst.def.tags.includes(Tag.HOLLOW);
}

export function relicIsPillar(inst: RelicInstance): boolean {
  return inst.def.tags.includes(Tag.PILLAR);
}

export function relicAllMawsBand2Plus(inst: RelicInstance): boolean {
  const maws = relicMaws(inst);
  return maws.length > 0 && maws.every((m) => depthBand(m.y) >= 2);
}

export function relicSocketCells(inst: RelicInstance, expandedRules: boolean): Vec2i[] {
  const raw = getSocketCells(inst.def, expandedRules);
  if (raw.length === 0) return [];
  const baseRot = rotateCells(inst.def.footprint, inst.rotation);
  void baseRot;
  // Rotate socket offsets using same quadrant rotation as footprint
  const rotRaw = raw.map((c) => {
    let x = c.x;
    let y = c.y;
    for (let i = 0; i < (inst.rotation & 3); i++) {
      const nx = -y;
      const ny = x;
      x = nx;
      y = ny;
    }
    return { x, y };
  });
  // Normalize with footprint min offset
  let fpMinX = Infinity;
  let fpMinY = Infinity;
  for (const c of inst.def.footprint) {
    let x = c.x;
    let y = c.y;
    for (let i = 0; i < (inst.rotation & 3); i++) {
      const nx = -y;
      const ny = x;
      x = nx;
      y = ny;
    }
    if (x < fpMinX) fpMinX = x;
    if (y < fpMinY) fpMinY = y;
  }
  return rotRaw.map((c) => ({
    x: inst.origin.x + (c.x - fpMinX),
    y: inst.origin.y + (c.y - fpMinY),
  }));
}

export class Shelf {
  rows: number;
  relics: RelicInstance[] = [];
  reagents: ReagentInstance[] = [];
  sediment: Int32Array;
  silt: Int32Array;
  siltAtTurnStart: Int32Array;
  grainsPerSilt: number = SIM.GRAINS_PER_SILT;
  checkpointSiltCap: number = 0;
  saltScoursSilt = true;
  band3CountsAs2 = false;
  band1GrantsZero = false;
  hollowTransforms = true;
  temperDecayPerTurn = 0;
  kindleReversed = false;
  thresholdDeltaLarge = 0;
  thresholdLargeFootprint = 0;
  expandedRules = false;

  private nextUid = 1;
  private occupancy = new Map<string, number>();

  constructor(rows: number = SIM.SHELF_START_ROWS, expandedRules = false) {
    this.rows = Math.max(SIM.SHELF_START_ROWS, Math.min(SIM.SHELF_MAX_ROWS, rows));
    this.expandedRules = expandedRules;
    this.sediment = new Int32Array(SIM.COLUMNS);
    this.silt = new Int32Array(SIM.COLUMNS);
    this.siltAtTurnStart = new Int32Array(SIM.COLUMNS);
  }

  allocUid(): number {
    return this.nextUid++;
  }

  /** BB-G28: preserve uid allocation across save/resume. */
  getNextUid(): number {
    return this.nextUid;
  }

  setNextUid(v: number): void {
    if (Number.isFinite(v) && v > 0) this.nextUid = Math.floor(v);
  }

  beginTurn(): void {
    this.siltAtTurnStart.set(this.silt);
    for (const r of this.relics) {
      r.dischargesThisTurn = 0;
    }
  }

  reindex(): void {
    this.occupancy.clear();
    for (let i = 0; i < this.relics.length; i++) {
      for (const c of this.relics[i]!.footprintLive) {
        this.occupancy.set(`${c.x},${c.y}`, i);
      }
    }
    this.resolveReagents();
  }

  /** BB-G28: rebuild the occupancy index without re-deriving reagent modes (used by save restore). */
  reindexOccupancyOnly(): void {
    this.occupancy.clear();
    for (let i = 0; i < this.relics.length; i++) {
      for (const c of this.relics[i]!.footprintLive) {
        this.occupancy.set(c.x + ',' + c.y, i);
      }
    }
  }

  relicAt(col: number, row: number): RelicInstance | null {
    const idx = this.occupancy.get(`${col},${row}`);
    return idx !== undefined ? (this.relics[idx] ?? null) : null;
  }

  reagentAt(col: number, row: number): ReagentInstance | null {
    return this.reagents.find((r) => r.cell.x === col && r.cell.y === row) ?? null;
  }

  canPlaceRelic(def: RelicDef, origin: Vec2i, rotation = 0, ignoreUid = -1): boolean {
    const cells = rotateCells(def.footprint, rotation).map((c) => ({ x: origin.x + c.x, y: origin.y + c.y }));
    for (const c of cells) {
      if (c.x < 0 || c.x >= SIM.COLUMNS || c.y < 0 || c.y >= this.rows) return false;
      const existing = this.relicAt(c.x, c.y);
      if (existing && existing.uid !== ignoreUid) return false;
    }
    return true;
  }

  placeRelic(def: RelicDef, origin: Vec2i, rotation = 0): RelicInstance | null {
    if (!this.canPlaceRelic(def, origin, rotation)) return null;
    const inst = createRelicInstance(this.allocUid(), def, origin, rotation);
    this.relics.push(inst);
    this.reindex();
    return inst;
  }

  moveRelic(uid: number, newOrigin: Vec2i, newRotation: number): boolean {
    const inst = this.relics.find((r) => r.uid === uid);
    if (!inst) return false;
    if (!this.canPlaceRelic(inst.def, newOrigin, newRotation, uid)) return false;
    inst.origin = { ...newOrigin };
    inst.rotation = ((newRotation % 4) + 4) % 4;
    inst.footprintLive = rotateCells(inst.def.footprint, inst.rotation).map((c) => ({
      x: newOrigin.x + c.x,
      y: newOrigin.y + c.y,
    }));
    this.reindex();
    return true;
  }

  removeRelic(uid: number): RelicInstance | null {
    const idx = this.relics.findIndex((r) => r.uid === uid);
    if (idx < 0) return null;
    const [removed] = this.relics.splice(idx, 1);
    this.reindex();
    return removed ?? null;
  }

  canPlaceReagent(cell: Vec2i, ignoreUid = -1): boolean {
    if (cell.x < 0 || cell.x >= SIM.COLUMNS || cell.y < 0 || cell.y >= this.rows) return false;
    const existing = this.reagentAt(cell.x, cell.y);
    if (existing && existing.uid !== ignoreUid) return false;
    const host = this.relicAt(cell.x, cell.y);
    if (host) {
      const sockets = relicSocketCells(host, this.expandedRules);
      return sockets.some((s) => s.x === cell.x && s.y === cell.y);
    }
    return true;
  }

  placeReagent(def: ReagentDef, cell: Vec2i, fused = false): ReagentInstance | null {
    if (!this.canPlaceReagent(cell)) return null;
    const host = this.relicAt(cell.x, cell.y);
    const inst: ReagentInstance = {
      uid: this.allocUid(),
      def,
      cell: { ...cell },
      fused,
      mode: host ? 'SOCKETED' : 'BEDDED',
      hostRelicUid: host ? host.uid : null,
      bridgedRelicUids: [],
    };
    this.reagents.push(inst);
    this.tryFuseReagents();
    this.resolveReagents();
    return inst;
  }

  moveReagent(uid: number, newCell: Vec2i): boolean {
    const inst = this.reagents.find((r) => r.uid === uid);
    if (!inst) return false;
    if (!this.canPlaceReagent(newCell, uid)) return false;
    inst.cell = { ...newCell };
    this.tryFuseReagents();
    this.resolveReagents();
    return true;
  }

  removeReagent(uid: number): ReagentInstance | null {
    const idx = this.reagents.findIndex((r) => r.uid === uid);
    if (idx < 0) return null;
    const [removed] = this.reagents.splice(idx, 1);
    this.resolveReagents();
    return removed ?? null;
  }

  private tryFuseReagents(): void {
    const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    let merged = true;
    while (merged) {
      merged = false;
      const ordered = [...this.reagents].sort((a, b) => (a.cell.y !== b.cell.y ? a.cell.y - b.cell.y : a.cell.x - b.cell.x));
      for (const a of ordered) {
        if (a.fused) continue;
        for (const d of dirs) {
          const b = this.reagentAt(a.cell.x + d.x, a.cell.y + d.y);
          if (b && b.uid !== a.uid && !b.fused && b.def.id === a.def.id) {
            const idx = this.reagents.findIndex((r) => r.uid === b.uid);
            if (idx >= 0) this.reagents.splice(idx, 1);
            a.fused = true;
            merged = true;
            break;
          }
        }
        if (merged) break;
      }
    }
  }

  resolveReagents(): void {
    const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    for (const r of this.reagents) {
      const host = this.relicAt(r.cell.x, r.cell.y);
      if (host) {
        r.mode = 'SOCKETED';
        r.hostRelicUid = host.uid;
        r.bridgedRelicUids = [];
        continue;
      }
      r.hostRelicUid = null;
      const adjacent = new Set<number>();
      for (const d of dirs) {
        const adj = this.relicAt(r.cell.x + d.x, r.cell.y + d.y);
        if (adj) adjacent.add(adj.uid);
      }
      if (adjacent.size >= 2) {
        r.mode = 'BRIDGING';
        r.bridgedRelicUids = [...adjacent];
      } else {
        r.mode = 'BEDDED';
        r.bridgedRelicUids = [];
      }
    }
    // Recompute socket threshold adjustments on relics
    for (const inst of this.relics) {
      let thresh = inst.def.threshold;
      if (this.thresholdLargeFootprint > 0 && inst.footprintLive.length >= this.thresholdLargeFootprint) {
        thresh += this.thresholdDeltaLarge;
      }
      for (const rg of this.reagents) {
        if (rg.mode === 'SOCKETED' && rg.hostRelicUid === inst.uid) {
          const mult = rg.fused ? 2 : 1;
          thresh += rg.def.socketThresholdDelta * mult;
        }
      }
      inst.thresholdLive = inst.def.threshold > 0 ? Math.max(1, thresh) : 0;
    }
  }

  relicsInOrder(): RelicInstance[] {
    return [...this.relics].sort((a, b) => {
      const ac = a.footprintLive[0] ?? a.origin;
      const bc = b.footprintLive[0] ?? b.origin;
      if (ac.y !== bc.y) return ac.y - bc.y;
      if (ac.x !== bc.x) return ac.x - bc.x;
      return a.def.id.localeCompare(b.def.id);
    });
  }

  effectiveSiltCap(): number {
    return Math.min(this.checkpointSiltCap, siltCapForRows(this.rows));
  }

  addGrain(col: number, count = 1): void {
    if (col < 0 || col >= SIM.COLUMNS) return;
    this.sediment[col] = Math.max(0, this.sediment[col]! + count);
  }

  removeGrains(col: number, count = 1): number {
    if (col < 0 || col >= SIM.COLUMNS) return 0;
    const removed = Math.min(this.sediment[col]!, count);
    this.sediment[col] = this.sediment[col]! - removed;
    return removed;
  }

  addSilt(col: number, count = 1): number {
    if (col < 0 || col >= SIM.COLUMNS) return 0;
    const cap = this.effectiveSiltCap();
    const before = this.silt[col]!;
    const after = Math.min(cap, before + count);
    this.silt[col] = after;
    return after - before;
  }

  scourSilt(col: number, count = 1): number {
    if (col < 0 || col >= SIM.COLUMNS) return 0;
    const removed = Math.min(this.silt[col]!, count);
    this.silt[col] = this.silt[col]! - removed;
    return removed;
  }

  totalSilt(): number {
    let n = 0;
    for (let c = 0; c < SIM.COLUMNS; c++) n += this.silt[c]!;
    return n;
  }

  settle(): number[] {
    const siltedCols: number[] = [];
    const cap = this.effectiveSiltCap();
    for (let c = 0; c < SIM.COLUMNS; c++) {
      while (this.sediment[c]! >= this.grainsPerSilt && this.silt[c]! < cap) {
        this.sediment[c] = this.sediment[c]! - this.grainsPerSilt;
        this.silt[c] = this.silt[c]! + 1;
        if (!siltedCols.includes(c)) siltedCols.push(c);
      }
    }
    return siltedCols;
  }

  drownGrace(inst: RelicInstance): number {
    let grace = 0;
    for (const rg of this.reagents) {
      if (rg.mode === 'SOCKETED' && rg.hostRelicUid === inst.uid) {
        grace += rg.def.socketDrownGrace * (rg.fused ? 2 : 1);
      }
    }
    return grace;
  }

  isDrowned(inst: RelicInstance, turn: number): boolean {
    let touchesSilt = false;
    for (const c of inst.footprintLive) {
      const s = this.silt[c.x] ?? 0;
      if (s > 0 && c.y >= this.rows - s) {
        touchesSilt = true;
        break;
      }
    }
    if (!touchesSilt) {
      inst.drownedSinceTurn = -1;
      return false;
    }
    const grace = this.drownGrace(inst);
    if (grace <= 0) return true;
    if (inst.drownedSinceTurn < 0) inst.drownedSinceTurn = turn;
    return turn - inst.drownedSinceTurn >= grace;
  }

  signCounts(turn: number): Int32Array {
    const out = new Int32Array(SIM.COLUMNS * TILE_COUNT);
    for (const inst of this.relics) {
      if (inst.def.sign < 0 || this.isDrowned(inst, turn)) continue;
      for (const col of relicColumns(inst)) {
        out[col * TILE_COUNT + inst.def.sign] = (out[col * TILE_COUNT + inst.def.sign] ?? 0) + 1;
      }
    }
    return out;
  }

  bedWeights(): Int32Array {
    const out = new Int32Array(SIM.COLUMNS * TILE_COUNT);
    for (const rg of this.reagents) {
      if (rg.mode !== 'BEDDED') continue;
      const mult = rg.fused ? 2 : 1;
      out[rg.cell.x * TILE_COUNT + rg.def.tile] =
        (out[rg.cell.x * TILE_COUNT + rg.def.tile] ?? 0) + rg.def.bedWeight * mult;
    }
    return out;
  }

  thirstMask(turn: number): Uint8Array {
    const out = new Uint8Array(SIM.COLUMNS * TILE_COUNT);
    for (const inst of this.relics) {
      if (this.isDrowned(inst, turn)) continue;
      for (const col of relicColumns(inst)) {
        for (const t of inst.def.thirst) {
          out[col * TILE_COUNT + t] = 1;
        }
      }
    }
    return out;
  }

  pillarColumns(turn: number): number[] {
    const cols = new Set<number>();
    for (const inst of this.relics) {
      if (relicIsPillar(inst) && !this.isDrowned(inst, turn)) {
        for (const c of relicColumns(inst)) cols.add(c);
      }
    }
    return [...cols].sort((a, b) => a - b);
  }

  tryGrowRelic(inst: RelicInstance): boolean {
    const dirs = inst.def.kindleCells.length > 0 ? inst.def.kindleCells : [{ x: 0, y: 1 }];
    for (const d of dirs) {
      for (const baseCell of inst.footprintLive) {
        const cand = { x: baseCell.x + d.x, y: baseCell.y + d.y };
        if (cand.x < 0 || cand.x >= SIM.COLUMNS || cand.y < 0 || cand.y >= this.rows) continue;
        if (inst.footprintLive.some((c) => c.x === cand.x && c.y === cand.y)) continue;
        if (this.relicAt(cand.x, cand.y)) continue;
        inst.footprintLive.push(cand);
        this.reindex();
        return true;
      }
    }
    inst.cracked = true;
    return false;
  }

  tryShrinkRelic(inst: RelicInstance): boolean {
    if (inst.footprintLive.length <= 1) return false;
    inst.footprintLive.pop();
    if (inst.def.kindleThresholdDelta !== 0) {
      inst.thresholdLive = Math.max(1, inst.thresholdLive + inst.def.kindleThresholdDelta);
    }
    this.reindex();
    return true;
  }

  stepKindle(inst: RelicInstance): 'GREW' | 'SHRANK' | 'CRACKED' | 'NONE' {
    if (inst.def.kindleMode === KindleMode.NONE) return 'NONE';
    inst.kindle += 1;
    if (inst.kindle % Math.max(1, inst.def.kindleEvery) !== 0) return 'NONE';
    const effectiveMode = this.kindleReversed
      ? (inst.def.kindleMode === KindleMode.GROW ? KindleMode.SHRINK : KindleMode.GROW)
      : inst.def.kindleMode;
    if (effectiveMode === KindleMode.GROW) {
      return this.tryGrowRelic(inst) ? 'GREW' : 'CRACKED';
    }
    return this.tryShrinkRelic(inst) ? 'SHRANK' : 'NONE';
  }

  clone(): Shelf {
    const out = new Shelf(this.rows, this.expandedRules);
    out.relics = this.relics.map((r) => ({
      ...r,
      origin: { ...r.origin },
      footprintLive: r.footprintLive.map((c) => ({ ...c })),
    }));
    out.reagents = this.reagents.map((rg) => ({
      ...rg,
      cell: { ...rg.cell },
      bridgedRelicUids: [...rg.bridgedRelicUids],
    }));
    out.sediment.set(this.sediment);
    out.silt.set(this.silt);
    out.siltAtTurnStart.set(this.siltAtTurnStart);
    out.grainsPerSilt = this.grainsPerSilt;
    out.checkpointSiltCap = this.checkpointSiltCap;
    out.saltScoursSilt = this.saltScoursSilt;
    out.band3CountsAs2 = this.band3CountsAs2;
    out.band1GrantsZero = this.band1GrantsZero;
    out.hollowTransforms = this.hollowTransforms;
    out.temperDecayPerTurn = this.temperDecayPerTurn;
    out.kindleReversed = this.kindleReversed;
    out.thresholdDeltaLarge = this.thresholdDeltaLarge;
    out.thresholdLargeFootprint = this.thresholdLargeFootprint;
    out.nextUid = this.nextUid;
    out.reindex();
    return out;
  }
}
