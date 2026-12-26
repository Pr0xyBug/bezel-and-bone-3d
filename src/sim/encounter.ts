const LATE_HP_EASE: Record<number, number> = { 4: 0.88, 5: 0.86, 6: 0.84, 7: 0.76, 8: 0.74, 9: 0.86 };
// Deterministic Encounter Resolution Engine (ported from core/encounter.gd, core/resolution.gd, core/effects.gd, core/rules.gd, core/ghost.gd)
import { ENEMIES, getRelic, SHADES } from '../content';
import {
  Cond,
  Op,
  Rule,
  SIM,
  Scalar,
  Tag,
  Target,
  Tile,
  Trigger,
  colLabel,
  depthBand,
  mercyPForCheckpoint,
  type EffectOpDef,
  type EnemyDef,
  type RulesConfig,
  type RuleType,
  type ShadeDef,
  type SwapMove,
  type TileType,
} from '../content/types';
import { Board, type BoardStepRecord, type EmittedBatch } from './board';
import { RngStreams } from './rng';
import {
  Shelf,
  createRelicInstance,
  relicAllMawsBand2Plus,
  relicColumns,
  relicDeepestRow,
  relicIsHollow,
  relicMaws,
  type RelicInstance,
} from './shelf';

export interface WhyEntry {
  readonly turn: number;
  readonly text: string;
  readonly kind: 'info' | 'drink' | 'discharge' | 'silt' | 'damage' | 'rule' | 'ghost' | 'end';
}

export interface MoteEvent {
  readonly col: number;
  readonly tile: TileType;
  readonly outcome: 'drunk' | 'scour_silt' | 'scour_grain' | 'overflow' | 'ghost';
  readonly targetRelicUid?: number;
  readonly row?: number;
}

export interface TurnOutcome {
  readonly legal: boolean;
  readonly turn: number;
  readonly batches: readonly EmittedBatch[];
  readonly steps: readonly BoardStepRecord[];
  readonly moteEvents: readonly MoteEvent[];
  readonly dischargedRelicUids: readonly number[];
  readonly damageDealt: number;
  readonly fervourUsed: number;
  readonly wardedLoss: number;
  readonly wicksRemaining: number;
  readonly siltAddedCols: readonly number[];
  readonly ghostDischarges: number;
  readonly won: boolean;
  readonly lost: boolean;
}

export class EnemyState {
  def: EnemyDef;
  hp: number;
  maxHp: number;
  wardColumns: number;
  ward: number[] = [];
  wardNext: number[] = [];
  wardPeriod: number;
  rule: RuleType;
  rulesExtra: RuleType[] = [];
  ironPierces = true;
  fervourCap = 0;
  tallyTax = 0;
  waxRefundScale = 1.0;

  constructor(def: EnemyDef, hpScale = 1.0, extraWardCols = 0) {
    this.def = def;
    this.maxHp = Math.max(10, Math.round(def.hp * hpScale));
    this.hp = this.maxHp;
    this.wardColumns = Math.min(SIM.COLUMNS - 1, def.wardColumns + extraWardCols);
    this.wardPeriod = def.wardPeriod;
    this.rule = def.rule;
    this.ward = [...def.wardOpening].slice(0, this.wardColumns);
  }

  isWarded(col: number): boolean {
    return this.ward.includes(col);
  }

  rollWard(rng: RngStreams): number[] {
    if (this.wardColumns <= 0) return [];
    const cols = [0, 1, 2, 3, 4, 5, 6];
    RngStreams.shuffle(cols, rng.board);
    return cols.slice(0, this.wardColumns).sort((a, b) => a - b);
  }

  initWard(rng: RngStreams): void {
    if (this.ward.length < this.wardColumns) {
      this.ward = this.rollWard(rng);
    }
    this.wardNext = this.rollWard(rng);
  }

  advance(turn: number, rng: RngStreams): void {
    if (this.wardColumns <= 0) return;
    if (this.wardPeriod > 0 && turn % this.wardPeriod === 0) {
      this.ward = this.wardNext.length > 0 ? [...this.wardNext] : this.rollWard(rng);
      this.wardNext = this.rollWard(rng);
    }
  }

  takeDamage(amount: number): void {
    this.hp = Math.max(0, this.hp - Math.max(0, amount));
  }

  isDead(): boolean {
    return this.hp <= 0;
  }

  clone(): EnemyState {
    const out = new EnemyState(this.def, 1, 0);
    out.hp = this.hp;
    out.maxHp = this.maxHp;
    out.wardColumns = this.wardColumns;
    out.ward = [...this.ward];
    out.wardNext = [...this.wardNext];
    out.wardPeriod = this.wardPeriod;
    out.rule = this.rule;
    out.rulesExtra = [...this.rulesExtra];
    out.ironPierces = this.ironPierces;
    out.fervourCap = this.fervourCap;
    out.tallyTax = this.tallyTax;
    out.waxRefundScale = this.waxRefundScale;
    return out;
  }
}

export class GhostState {
  name: string;
  dominantTag: string;
  relics: RelicInstance[] = [];
  fed = 0;
  discharges = 0;
  wicksDrainedTotal = 0;

  constructor(shade: ShadeDef) {
    this.name = shade.name;
    this.dominantTag = shade.dominantTag;
    let uid = 9000;
    for (const item of shade.shelf) {
      const def = getRelic(item.id);
      if (!def || item.cells.length === 0) continue;
      const origin = { x: item.cells[0]![0], y: item.cells[0]![1] };
      const inst = createRelicInstance(uid++, def, origin, item.rot);
      inst.footprintLive = item.cells.map(([x, y]) => ({ x, y }));
      const baseThresh = item.threshold ?? def.threshold;
      inst.thresholdLive = Math.max(2, baseThresh);
      inst.temper = item.temper ?? 0;
      this.relics.push(inst);
    }
  }

  relicFor(col: number, playerShelf: Shelf, tile?: TileType): RelicInstance | null {
    let best: RelicInstance | null = null;
    let bestRow = 1 << 20;
    for (const inst of this.relics) {
      if (!relicColumns(inst).includes(col)) continue;
      if (inst.thresholdLive > 0 && inst.charge >= inst.thresholdLive) continue;
      if (tile !== undefined && inst.def.thirst.length > 0 && tile !== Tile.BLOOD && !inst.def.thirst.includes(tile)) {
        continue;
      }
      let top = 1 << 20;
      for (const c of inst.footprintLive) {
        if (c.x === col && c.y < top) top = c.y;
      }
      const s = playerShelf.silt[col] ?? 0;
      if (s > 0 && top >= playerShelf.rows - s) continue;
      if (top < bestRow) {
        bestRow = top;
        best = inst;
      }
    }
    return best;
  }

  offer(col: number, playerShelf: Shelf, tile?: TileType): boolean {
    const inst = this.relicFor(col, playerShelf, tile);
    if (!inst) return false;
    inst.charge += 1;
    this.fed += 1;
    return true;
  }

  discharge(shelf: Shelf, log: WhyEntry[], turn: number): number {
    let fired = 0;
    for (const inst of this.relics) {
      if (inst.thresholdLive <= 0 || inst.charge < inst.thresholdLive) continue;
      inst.charge = 0;
      this.discharges += 1;
      fired += 1;
      for (const col of relicColumns(inst)) {
        shelf.addSilt(col, 1);
      }
      log.push({
        turn,
        text: `GHOST ${inst.def.name} discharges: +1 silt${fired === 1 ? ', -1 wick' : ' (wick cap)'}`,
        kind: 'ghost',
      });
    }
    // Cap Ghost wick drain to at most 1 wick per turn and at most 2 wicks per encounter
    const canDrain = Math.max(0, 2 - this.wicksDrainedTotal);
    const wicksLost = Math.min(1, fired, canDrain);
    this.wicksDrainedTotal += wicksLost;
    return wicksLost;
  }

  derivedRule(): RuleType {
    if (this.dominantTag === 'IRON') return Rule.GRINDING_MILL;
    if (this.dominantTag === 'BLOOD') return Rule.FEVER;
    if (this.dominantTag === 'SALT') return Rule.SEALED_CHOIR;
    return Rule.NONE;
  }

  clone(): GhostState {
    const out = Object.create(GhostState.prototype) as GhostState;
    out.name = this.name;
    out.dominantTag = this.dominantTag;
    out.fed = this.fed;
    out.discharges = this.discharges;
    out.wicksDrainedTotal = this.wicksDrainedTotal;
    out.relics = this.relics.map((r) => ({
      ...r,
      origin: { ...r.origin },
      footprintLive: r.footprintLive.map((c) => ({ ...c })),
    }));
    return out;
  }
}

export class Encounter {
  checkpointIndex: number;
  board: Board;
  shelf: Shelf;
  enemy: EnemyState;
  ghost: GhostState | null = null;
  rng: RngStreams;
  rulesConfig: RulesConfig;
  log: WhyEntry[] = [];

  turn = 0;
  wicks: number;
  wicksMax: number;
  tallyNormal: Int32Array;
  tallyPierce: Int32Array;
  fervour = 1.0;
  bloodFervourThisTurn = 0;
  damageLastTurn = 0;
  damageTotal = 0;
  finished = false;
  won = false;

  fervourEnabled = true;
  kindleEnabled = true;
  flatDepthBands = false;
  bloodGrantsFervour = true;

  private lastCascadeDepth = 0;
  private dischargedThisTurnUids: number[] = [];
  private moteEventsThisTurn: MoteEvent[] = [];

  constructor(
    checkpointIndex = 0,
    seed = 424242,
    options?: {
      shelf?: Shelf;
      vigil?: number;
      expandedRules?: boolean;
      endlessScale?: number;
      shadeIndex?: number;
    },
  ) {
    this.checkpointIndex = Math.max(0, Math.min(SIM.CHECKPOINTS - 1, checkpointIndex));
    const vigil = Math.max(1, Math.min(SIM.VIGILS, options?.vigil ?? 1));
    this.rulesConfig = { expandedRules: options?.expandedRules ?? false };
    this.rng = new RngStreams(seed);

    const enemyDef = ENEMIES[this.checkpointIndex] ?? ENEMIES[0]!;
    const vigilHpScale = vigil >= 6 ? 1.25 : vigil >= 3 ? 1.15 : 1.0;
    // BB-G18: ease the late-campaign HP wall (CP5+) so every starting kit can finish Vigil 1.
    const lateEase = LATE_HP_EASE[this.checkpointIndex] ?? 1.0;
    const endlessScale = options?.endlessScale ?? 1.0;
    const extraWard = vigil >= 4 && this.checkpointIndex >= SIM.VIGIL4_WARD_FROM_CP ? 1 : 0;

    this.board = new Board(enemyDef.boardRows);
    this.board.mercyP = this.checkpointIndex === 0 && vigil === 1 ? 0.45 : mercyPForCheckpoint(this.checkpointIndex);
    this.board.anchorEnabled = SIM.CHECKPOINT_ANCHOR[this.checkpointIndex] ?? true;
    this.board.queueLength = SIM.CHECKPOINT_QUEUE_LENGTH[this.checkpointIndex] ?? SIM.QUEUE_LENGTH;

    this.shelf = options?.shelf ?? new Shelf(SIM.SHELF_START_ROWS, this.rulesConfig.expandedRules);
    this.shelf.expandedRules = this.rulesConfig.expandedRules;
    this.shelf.checkpointSiltCap = enemyDef.siltCap;

    this.enemy = new EnemyState(enemyDef, vigilHpScale * endlessScale * lateEase, extraWard);
    if (vigil >= 2 && this.checkpointIndex >= SIM.VIGIL2_RULE_FIRST_CP && this.enemy.rule === Rule.NONE) {
      this.enemy.rule = enemyDef.ruleVigil2 !== Rule.NONE ? enemyDef.ruleVigil2 : (enemyDef.rulePool[0] ?? Rule.ANTIPHON);
    }
    if (vigil >= 7 && this.checkpointIndex >= SIM.VIGIL7_STACK_FROM_CP && enemyDef.rulePool.length > 0) {
      const extra = enemyDef.rulePool.find((r) => r !== this.enemy.rule);
      if (extra !== undefined) this.enemy.rulesExtra.push(extra);
    }

    if (enemyDef.ghostSlot && SHADES.length > 0) {
      const idx = options?.shadeIndex !== undefined
        ? options.shadeIndex % SHADES.length
        : this.rng.wake.randInt(0, SHADES.length - 1);
      this.ghost = new GhostState(SHADES[idx]!);
      const gr = this.ghost.derivedRule();
      if (gr !== Rule.NONE && gr !== this.enemy.rule) {
        this.enemy.rulesExtra.push(gr);
      }
    }

    const wickPenalty = vigil >= 5 ? 1 : 0;
    const cp1Grace = this.checkpointIndex === 0 && vigil === 1 ? 4 : 0;
    const lateWickGrace = this.checkpointIndex >= 4 ? 4 : 0;
    this.wicksMax = Math.max(8, enemyDef.wicks - wickPenalty + cp1Grace + lateWickGrace);
    this.wicks = this.wicksMax;
    this.tallyNormal = new Int32Array(SIM.COLUMNS);
    this.tallyPierce = new Int32Array(SIM.COLUMNS);

    this.fervourEnabled = SIM.CHECKPOINT_FERVOUR[this.checkpointIndex] ?? true;
    this.kindleEnabled = SIM.CHECKPOINT_KINDLE[this.checkpointIndex] ?? true;
    this.flatDepthBands = SIM.CHECKPOINT_FLAT_BANDS[this.checkpointIndex] ?? false;

    if (this.checkpointIndex === 0) {
      this.applyOnboardingProfile();
    }
  }

  private applyOnboardingProfile(): void {
    this.board.anchorEnabled = false;
    this.board.queueLength = SIM.QUEUE_LENGTH_ONBOARDING;
    this.shelf.checkpointSiltCap = 0;
    this.fervourEnabled = false;
    this.kindleEnabled = false;
    this.flatDepthBands = true;
    this.enemy.wardColumns = 0;
    this.enemy.ward = [];
    this.enemy.wardNext = [];
  }

  start(): void {
    this.applyRule(this.enemy.rule);
    for (const extra of this.enemy.rulesExtra) this.applyRule(extra);
    this.enemy.initWard(this.rng);
    this.applyBreath();
    this.board.fillInitial(this.rng);
    this.ensurePlayable();
  }

  private applyRule(rule: RuleType): void {
    switch (rule) {
      case Rule.SEALED_CHOIR: this.shelf.saltScoursSilt = false; break;
      case Rule.DRY_FONT: this.enemy.waxRefundScale = 0.5; break;
      case Rule.NARROW_GATE:
        this.board.mutedColumns[0] = 1;
        this.board.mutedColumns[6] = 1;
        break;
      case Rule.GRINDING_MILL: this.shelf.grainsPerSilt = 3; break;
      case Rule.COLD_FORGE: this.enemy.ironPierces = false; break;
      case Rule.SHALLOW_BED: this.shelf.band3CountsAs2 = true; break;
      case Rule.FEVER: this.enemy.fervourCap = 0.20; break;
      case Rule.WEIGHT:
        this.shelf.thresholdDeltaLarge = 2;
        this.shelf.thresholdLargeFootprint = 3;
        this.shelf.resolveReagents();
        break;
      case Rule.CHOKE: this.shelf.hollowTransforms = false; break;
      case Rule.EVEN_HAND: this.board.anchorEnabled = false; break;
      case Rule.RUST: this.shelf.temperDecayPerTurn = 1; break;
      case Rule.THIN_AIR: this.board.cascadeCap = 3; break;
      case Rule.LONG_FAST: this.bloodGrantsFervour = false; break;
      case Rule.STONE_MOUTH: this.shelf.band1GrantsZero = true; break;
      case Rule.REVERSAL: this.shelf.kindleReversed = true; break;
      case Rule.TALLY_TAX: this.enemy.tallyTax = 4; break;
      case Rule.SIGHTLESS: this.board.queueLength = 1; break;
      case Rule.MIRROR: this.enemy.wardPeriod = 1; break;
      default: break;
    }
  }

  private onRuleTurnStart(rule: RuleType): void {
    if (rule === Rule.ANTIPHON) {
      if (this.turn >= 3 && (this.turn - 3) % 2 === 0) {
        let best = 0;
        for (let c = 1; c < SIM.COLUMNS; c++) {
          if (this.shelf.sediment[c]! > this.shelf.sediment[best]!) best = c;
        }
        this.shelf.addGrain(best, 1);
        this.log.push({ turn: this.turn, text: `THE ANTIPHON: +1 grain in ${colLabel(best)}`, kind: 'rule' });
      }
    } else if (rule === Rule.BLIGHT) {
      if (this.turn >= 6 && (this.turn - 6) % 4 === 0) {
        let bestCol = -1;
        let bestRow = -1;
        for (const r of this.shelf.relics) {
          for (const c of r.footprintLive) {
            if (c.y > bestRow || (c.y === bestRow && c.x < bestCol)) {
              bestRow = c.y;
              bestCol = c.x;
            }
          }
        }
        if (bestCol >= 0 && this.shelf.addSilt(bestCol, 1) > 0) {
          this.log.push({ turn: this.turn, text: `THE BLIGHT: +1 silt in ${colLabel(bestCol)}`, kind: 'rule' });
        }
      }
    } else if (rule === Rule.RUST) {
      for (const r of this.shelf.relics) {
        r.temper = Math.max(0, r.temper - this.shelf.temperDecayPerTurn);
      }
    }
  }

  applyBreath(): void {
    this.board.applySignWeights(this.shelf.signCounts(this.turn));
    this.board.addReagentWeights(this.shelf.bedWeights());
    this.board.thirsted = this.shelf.thirstMask(this.turn);
    const pillars = this.shelf.pillarColumns(this.turn);
    const baseRows = this.enemy.def.boardRows;
    for (let c = 0; c < SIM.COLUMNS; c++) {
      const want = baseRows + (pillars.includes(c) ? SIM.PILLAR_EXTRA_ROWS : 0) + (this.board.opExtraRows[c] ?? 0);
      if (this.board.columnHeight(c) !== want) {
        this.board.setColumnHeight(c, want, this.rng);
      }
    }
  }

  ensurePlayable(): void {
    if (!this.board.hasLegalSwap()) {
      this.board.reshuffle(this.rng);
      this.log.push({ turn: this.turn, text: 'RESHUFFLE: no legal swap (0 wick cost)', kind: 'info' });
    }
  }

  isLegalSwap(swap: SwapMove): boolean {
    return this.board.swapMatches(swap.x1, swap.y1, swap.x2, swap.y2);
  }

  private bandCharge(row: number): number {
    if (this.flatDepthBands) return 1;
    const b = depthBand(row);
    if (b === 1 && this.shelf.band1GrantsZero) return 0;
    if (b >= 3 && this.shelf.band3CountsAs2) return 2;
    return b;
  }

  resolveTurn(swap: SwapMove): TurnOutcome {
    if (this.finished || !this.isLegalSwap(swap)) {
      return {
        legal: false,
        turn: this.turn,
        batches: [],
        steps: [],
        moteEvents: [],
        dischargedRelicUids: [],
        damageDealt: 0,
        fervourUsed: this.fervour,
        wardedLoss: 0,
        wicksRemaining: this.wicks,
        siltAddedCols: [],
        ghostDischarges: 0,
        won: this.won,
        lost: this.finished && !this.won,
      };
    }

    this.turn += 1;
    this.shelf.beginTurn();
    this.tallyNormal.fill(0);
    this.tallyPierce.fill(0);
    this.fervour = 1.0;
    this.bloodFervourThisTurn = 0;
    this.dischargedThisTurnUids = [];
    this.moteEventsThisTurn = [];
    this.rng.resetCounters();

    this.applyBreath();
    this.wicks = Math.max(0, this.wicks - 1);

    this.onRuleTurnStart(this.enemy.rule);
    for (const extra of this.enemy.rulesExtra) this.onRuleTurnStart(extra);

    const res = this.board.resolveSwap(swap, this.rng);
    this.lastCascadeDepth = res.deepestCascade;

    // Expanded Rules (BZL-29..36): Wax 4-match (+1 wick) / 5-match (+2 wick) refund
    if (this.rulesConfig.expandedRules && (res.wax4Matches > 0 || res.wax5Matches > 0)) {
      const rawRefund = res.wax4Matches * 1 + res.wax5Matches * 2;
      const scaled = Math.floor(rawRefund * this.enemy.waxRefundScale);
      if (scaled > 0) {
        this.wicks = Math.min(SIM.WICK_CAP, this.wicks + scaled);
        this.log.push({ turn: this.turn, text: `WAX REFUND: +${scaled} wick(s)`, kind: 'info' });
      }
    }

    // Expanded Rules: ON_CASCADE_DEPTH triggers (unblocks dead-payoff relics)
    if (this.rulesConfig.expandedRules && res.deepestCascade >= 2) {
      for (const inst of this.shelf.relicsInOrder()) {
        if (!this.shelf.isDrowned(inst, this.turn)) {
          this.fireTrigger(inst, Trigger.ON_CASCADE_DEPTH, -1);
        }
      }
    }

    // Deliver falling shards column by column
    for (let col = 0; col < SIM.COLUMNS; col++) {
      for (const b of res.batches) {
        if (b.col === col) {
          this.deliverShards(col, b.tile, b.count);
        }
      }
    }

    // Ghost discharges
    let ghostDischarges = 0;
    if (this.ghost) {
      const wLoss = this.ghost.discharge(this.shelf, this.log, this.turn);
      ghostDischarges = wLoss;
      this.wicks = Math.max(0, this.wicks - wLoss);
    }

    // Discharge ready relics
    this.runDischarges();

    // Bridging Tallowdrop (+wick when 2+ touched relics fire) & Cabochon (+fervour per touched firer)
    const firedSet = new Set(this.dischargedThisTurnUids);
    for (const rg of this.shelf.reagents) {
      if (rg.mode !== 'BRIDGING') continue;
      const firers = rg.bridgedRelicUids.filter((uid) => firedSet.has(uid)).length;
      if (rg.def.bridgeWickOnMultiFire > 0 && firers >= 2) {
        const gain = rg.def.bridgeWickOnMultiFire * (rg.fused ? 2 : 1);
        this.wicks = Math.min(SIM.WICK_CAP, this.wicks + gain);
        this.log.push({ turn: this.turn, text: `BRIDGING ${rg.def.name}: +${gain} wick (${firers} fired)`, kind: 'info' });
      }
      if (rg.def.bridgeFervourPerFirer > 0 && firers > 0) {
        const gain = firers * rg.def.bridgeFervourPerFirer * (rg.fused ? 1.5 : 1);
        this.fervour += gain;
        this.log.push({ turn: this.turn, text: `BRIDGING ${rg.def.name}: +${gain.toFixed(2)} Fervour`, kind: 'info' });
      }
    }

    // Settle sediment -> silt
    const siltAddedCols = this.shelf.settle();

    // Bridging Rime: silt in my column recedes per turn
    for (const rg of this.shelf.reagents) {
      if (rg.mode === 'BRIDGING' && rg.def.bridgeSiltRecede > 0) {
        const amt = rg.def.bridgeSiltRecede * (rg.fused ? 2 : 1);
        const beforeDrowned = new Set(
          this.shelf.relics.filter((r) => this.shelf.isDrowned(r, this.turn)).map((r) => r.uid),
        );
        const removed = this.shelf.scourSilt(rg.cell.x, amt);
        if (removed > 0) {
          this.log.push({ turn: this.turn, text: `BRIDGING ${rg.def.name}: silt recedes -${removed} in ${colLabel(rg.cell.x)}`, kind: 'silt' });
          for (const inst of this.shelf.relicsInOrder()) {
            if (beforeDrowned.has(inst.uid) && !this.shelf.isDrowned(inst, this.turn)) {
              this.fireTrigger(inst, Trigger.ON_UNDROWN, -1);
            }
          }
        }
      }
    }
    for (const col of siltAddedCols) {
      this.log.push({ turn: this.turn, text: `SILT rises in ${colLabel(col)} -> ${this.shelf.silt[col]}`, kind: 'silt' });
      for (const inst of this.shelf.relicsInOrder()) {
        if (relicColumns(inst).includes(col)) {
          this.fireTrigger(inst, Trigger.ON_SILT_IN_MY_COLUMN, -1);
        }
      }
    }

    // ON_TURN_END
    for (const inst of this.shelf.relicsInOrder()) {
      if (!this.shelf.isDrowned(inst, this.turn)) {
        this.fireTrigger(inst, Trigger.ON_TURN_END, -1);
      }
    }

    // Damage resolution
    let total = 0;
    let wardedLoss = 0;
    for (let col = 0; col < SIM.COLUMNS; col++) {
      let normal = this.tallyNormal[col]!;
      const pierce = this.tallyPierce[col]!;
      if (this.enemy.isWarded(col)) {
        const reduced = Math.floor(normal / 2);
        wardedLoss += normal - reduced;
        normal = reduced;
        if (!this.enemy.ironPierces) {
          total += normal + Math.floor(pierce / 2);
          continue;
        }
      }
      total += normal + pierce;
    }
    total = Math.max(0, total - this.enemy.tallyTax);
    let effectiveFervour = this.fervourEnabled ? this.fervour : 1.0;
    if (this.enemy.fervourCap > 0) {
      effectiveFervour = Math.min(effectiveFervour, 1.0 + this.enemy.fervourCap);
    }
    this.damageLastTurn = Math.floor(total * effectiveFervour);
    this.damageTotal += this.damageLastTurn;
    this.enemy.takeDamage(this.damageLastTurn);
    this.log.push({
      turn: this.turn,
      text: `TALLY ${total} × ${effectiveFervour.toFixed(2)} = ${this.damageLastTurn} dmg (HP ${this.enemy.hp}/${this.enemy.maxHp})`,
      kind: 'damage',
    });

    this.enemy.advance(this.turn, this.rng);
    this.ensurePlayable();

    if (this.enemy.isDead()) {
      this.finished = true;
      this.won = true;
      this.log.push({ turn: this.turn, text: `VICTORY with ${this.wicks} wick(s) remaining!`, kind: 'end' });
    } else if (this.wicks <= 0) {
      this.finished = true;
      this.won = false;
      this.log.push({ turn: this.turn, text: 'DEFEAT: the candle burned out.', kind: 'end' });
    }

    return {
      legal: true,
      turn: this.turn,
      batches: res.batches,
      steps: res.steps,
      moteEvents: [...this.moteEventsThisTurn],
      dischargedRelicUids: [...this.dischargedThisTurnUids],
      damageDealt: this.damageLastTurn,
      fervourUsed: effectiveFervour,
      wardedLoss,
      wicksRemaining: this.wicks,
      siltAddedCols,
      ghostDischarges,
      won: this.won,
      lost: this.finished && !this.won,
    };
  }

  deliverShards(col: number, tile: TileType, count: number, fromRow = 0): void {
    const flight: { tile: TileType; fromRow: number }[] = [];
    for (let i = 0; i < count; i++) flight.push({ tile, fromRow });
    let guard = 0;
    while (flight.length > 0 && guard < 2048) {
      guard += 1;
      const item = flight.pop()!;
      this.descendShard(col, item.tile, item.fromRow, flight);
    }
  }

  private descendShard(col: number, tile: TileType, fromRow: number, flight: { tile: TileType; fromRow: number }[]): void {
    let t = tile;
    let row = fromRow;
    while (row < this.shelf.rows) {
      if (this.shelf.silt[col]! > 0 && row >= this.shelf.rows - this.shelf.silt[col]!) {
        if (t === Tile.SALT && this.shelf.saltScoursSilt) {
          this.shelf.scourSilt(col, 1);
          this.moteEventsThisTurn.push({ col, tile: t, outcome: 'scour_silt', row });
          this.log.push({ turn: this.turn, text: `${colLabel(col)} SALT scours silt -> ${this.shelf.silt[col]}`, kind: 'silt' });
        } else if (t === Tile.SALT && this.shelf.removeGrains(col, 1) > 0) {
          this.moteEventsThisTurn.push({ col, tile: t, outcome: 'scour_grain', row });
        } else {
          this.settleOrFeed(col, t);
        }
        return;
      }

      const inst = this.shelf.relicAt(col, row);
      if (!inst || this.shelf.isDrowned(inst, this.turn)) {
        row += 1;
        continue;
      }

      const isMaw = relicMaws(inst).some((m) => m.x === col && m.y === row);
      if (!isMaw) {
        row += 1;
        continue;
      }

      if (relicIsHollow(inst)) {
        if (this.shelf.hollowTransforms && inst.def.sign !== -1) {
          t = inst.def.sign;
        }
        this.fireTrigger(inst, Trigger.ON_OVERFLOW_THROUGH_ME, t);
        row += 1;
        continue;
      }

      if (inst.thresholdLive <= 0) {
        row += 1;
        continue;
      }

      // Salt prioritizes scouring silt if silt exists in column
      if (t === Tile.SALT && this.shelf.silt[col]! > 0 && this.shelf.saltScoursSilt) {
        row += 1;
        continue;
      }

      if (inst.charge >= inst.thresholdLive) {
        inst.wear += 1;
        row += 1;
        continue;
      }

      if (t === Tile.BLOOD) {
        this.drink(inst, SIM.BLOOD_FLAT_CHARGE, col, row, t);
        if (this.fervourEnabled && this.bloodGrantsFervour && this.bloodFervourThisTurn < SIM.BLOOD_FERVOUR_CAP_PER_TURN) {
          const add = Math.min(SIM.BLOOD_FERVOUR_PER_MOTE, SIM.BLOOD_FERVOUR_CAP_PER_TURN - this.bloodFervourThisTurn);
          this.bloodFervourThisTurn += add;
          this.fervour += add;
        }
        return;
      }

      if (inst.def.thirst.includes(t)) {
        const gain = this.bandCharge(row);
        this.drink(inst, gain, col, row, t);
        return;
      }

      row += 1;
    }

    // Reached floor
    if (t === Tile.SALT && this.shelf.removeGrains(col, 1) > 0) {
      this.moteEventsThisTurn.push({ col, tile: t, outcome: 'scour_grain' });
    } else {
      this.settleOrFeed(col, t);
    }
    void flight;
  }

  private drink(inst: RelicInstance, amount: number, col: number, row: number, tile: TileType): void {
    inst.charge = Math.min(inst.thresholdLive, inst.charge + Math.max(0, amount));
    this.moteEventsThisTurn.push({ col, tile, outcome: 'drunk', targetRelicUid: inst.uid, row });
    this.fireTrigger(inst, Trigger.ON_DRINK, tile);

    // Bridging Marrow reagent: +1 charge to bridged neighbors
    for (const rg of this.shelf.reagents) {
      if (rg.mode === 'BRIDGING' && rg.def.bridgeChargeOnDrink > 0 && rg.bridgedRelicUids.includes(inst.uid)) {
        const bonus = rg.def.bridgeChargeOnDrink * (rg.fused ? 2 : 1);
        for (const otherUid of rg.bridgedRelicUids) {
          if (otherUid === inst.uid) continue;
          const other = this.shelf.relics.find((r) => r.uid === otherUid);
          if (other && other.thresholdLive > 0 && other.charge < other.thresholdLive) {
            other.charge = Math.min(other.thresholdLive, other.charge + bonus);
          }
        }
      }
    }
  }

  private settleOrFeed(col: number, tile: TileType): void {
    if (this.ghost && this.ghost.offer(col, this.shelf, tile)) {
      this.moteEventsThisTurn.push({ col, tile, outcome: 'ghost' });
      return;
    }
    this.shelf.addGrain(col, 1);
    this.moteEventsThisTurn.push({ col, tile, outcome: 'overflow' });
  }

  private runDischarges(): void {
    let any = true;
    let guard = 0;
    while (any && guard < 32) {
      any = false;
      guard += 1;
      for (const inst of this.shelf.relicsInOrder()) {
        if (inst.thresholdLive <= 0 || inst.charge < inst.thresholdLive) continue;
        if (this.shelf.isDrowned(inst, this.turn)) continue;
        inst.charge = 0;
        inst.dischargesTotal += 1;
        inst.dischargesThisTurn += 1;
        if (this.rulesConfig.expandedRules) {
          inst.memory += 1;
        }
        this.dischargedThisTurnUids.push(inst.uid);
        any = true;

        // Socketed reagent bonuses on discharge
        for (const rg of this.shelf.reagents) {
          if (rg.mode === 'SOCKETED' && rg.hostRelicUid === inst.uid) {
            const m = rg.fused ? 2 : 1;
            if (rg.def.socketTemperPerDischarge > 0) inst.temper += rg.def.socketTemperPerDischarge * m;
            if (rg.def.socketFervourPerDischarge > 0) this.fervour += rg.def.socketFervourPerDischarge * m;
            if (rg.def.socketWickPerDischarges > 0 && inst.dischargesTotal % rg.def.socketWickPerDischarges === 0) {
              this.wicks = Math.min(SIM.WICK_CAP, this.wicks + m);
            }
          }
        }

        this.fireTrigger(inst, Trigger.ON_DISCHARGE, -1);

        if (this.kindleEnabled) {
          const kRes = this.shelf.stepKindle(inst);
          if (kRes === 'CRACKED') {
            for (const op of inst.def.kindleCrack) this.execOp(inst, op);
            this.fireTrigger(inst, Trigger.ON_CRACK, -1);
          }
        }
      }
    }
  }

  private fireTrigger(inst: RelicInstance, trigger: number, incomingTile: number): void {
    for (const op of inst.def.effects) {
      if (op.trigger !== trigger) continue;
      if (op.every > 1 && inst.dischargesTotal % op.every !== 0) continue;
      this.execOp(inst, op, incomingTile);
    }
  }

  private litSocketsFor(inst: RelicInstance): number {
    return this.shelf.reagents.filter((rg) => rg.mode === 'SOCKETED' && rg.hostRelicUid === inst.uid).length;
  }

  private evalScalar(op: EffectOpDef, inst: RelicInstance): number {
    switch (op.scalar) {
      case Scalar.NONE: return 0;
      case Scalar.CHARGE: return inst.charge;
      case Scalar.TEMPER: return inst.temper;
      case Scalar.MEMORY: return inst.memory;
      case Scalar.WEAR: return inst.wear;
      case Scalar.KINDLE: return inst.kindle;
      case Scalar.FOOTPRINT_SIZE: return inst.footprintLive.length;
      case Scalar.DISTINCT_COLUMNS: return relicColumns(inst).length;
      case Scalar.CASCADE_DEPTH: return this.lastCascadeDepth;
      case Scalar.TILES_OF_TYPE_IN_MY_COLUMNS: {
        const tile = (op.tileFrom >= 0 ? op.tileFrom : Tile.BONE) as TileType;
        return this.board.tilesOfTypeInColumns(relicColumns(inst), tile);
      }
      case Scalar.SILT_IN_MY_COLUMNS:
        return relicColumns(inst).reduce((acc, c) => acc + (this.shelf.silt[c] ?? 0), 0);
      case Scalar.WICKS_REMAINING: return this.wicks;
      case Scalar.LIT_SOCKETS: return this.litSocketsFor(inst);
      default: return 0;
    }
  }

  private condHolds(cond: number, val: number, inst: RelicInstance): boolean {
    switch (cond) {
      case Cond.ALWAYS: return true;
      case Cond.NEVER: return false;
      case Cond.ALL_MAWS_BAND_2_PLUS: return relicAllMawsBand2Plus(inst);
      case Cond.MY_COLUMN_HAD_SILT: return relicColumns(inst).some((c) => (this.shelf.siltAtTurnStart[c] ?? 0) > 0);
      case Cond.MY_COLUMN_SILT_ZERO: return relicColumns(inst).every((c) => (this.shelf.silt[c] ?? 0) === 0);
      case Cond.SHELF_SILT_ZERO: return this.shelf.totalSilt() === 0;
      case Cond.DEEPEST_CELL_BAND_3: return depthBand(relicDeepestRow(inst)) >= 3;
      case Cond.DISTINCT_COLUMNS_AT_LEAST: return relicColumns(inst).length >= val;
      case Cond.WICKS_BELOW: return this.wicks < val;
      case Cond.FOOTPRINT_SIZE_AT_MOST: return inst.footprintLive.length <= val;
      case Cond.CASCADE_DEPTH_AT_LEAST: return this.lastCascadeDepth >= val;
      case Cond.LIT_SOCKETS_AT_LEAST: return this.litSocketsFor(inst) >= val;
      default: return false;
    }
  }

  private targetCols(op: EffectOpDef, inst: RelicInstance): number[] {
    const mine = relicColumns(inst);
    switch (op.target) {
      case Target.MY_COLUMNS: return mine;
      case Target.MY_COLUMNS_PM1: {
        const s = new Set<number>();
        for (const c of mine) {
          for (const d of [-1, 0, 1]) if (c + d >= 0 && c + d < SIM.COLUMNS) s.add(c + d);
        }
        return [...s].sort((a, b) => a - b);
      }
      case Target.WARDED_COLUMNS: return [...this.enemy.ward];
      case Target.COLUMN_WITH_MOST: {
        let bestCol = mine[0] ?? 0;
        let bestVal = -1;
        for (let c = 0; c < SIM.COLUMNS; c++) {
          const v = op.tileFrom >= 0
            ? this.board.tilesOfTypeInColumns([c], op.tileFrom as TileType)
            : (this.shelf.silt[c] ?? 0);
          if (v > bestVal) {
            bestVal = v;
            bestCol = c;
          }
        }
        return [bestCol];
      }
      case Target.MY_DEPTH_BAND: {
        const myBand = depthBand(relicDeepestRow(inst));
        const colsSet = new Set<number>(mine);
        for (const other of this.shelf.relics) {
          if (depthBand(relicDeepestRow(other)) === myBand) {
            for (const c of relicColumns(other)) colsSet.add(c);
          }
        }
        return [...colsSet].sort((a, b) => a - b);
      }
      case Target.DEEPEST_OCCUPIED_COLUMN: {
        let bestCol = mine[0] ?? 0;
        let bestRow = -1;
        for (const other of this.shelf.relics) {
          for (const cell of other.footprintLive) {
            if (cell.y > bestRow) {
              bestRow = cell.y;
              bestCol = cell.x;
            }
          }
        }
        return [bestCol];
      }
      case Target.ALL_COLUMNS:
      case Target.BOARD_ROW_FROM_BOTTOM: return [0, 1, 2, 3, 4, 5, 6];
      default: return mine;
    }
  }

  private execOp(inst: RelicInstance, op: EffectOpDef, _incomingTile = -1): void {
    if (!this.condHolds(op.cond, op.condValue, inst)) return;
    let raw = op.base + (this.evalScalar(op, inst) * op.mult) / Math.max(1, op.div);
    if (op.cap > 0) raw = Math.min(raw, op.cap);
    if (this.condHolds(op.doubleWhen, op.condValue, inst)) raw *= 2;
    const cols = this.targetCols(op, inst);
    const primaryCol = cols[0] ?? inst.origin.x;

    const isIronRelic = inst.def.tags.includes(Tag.IRON) || inst.def.thirst.includes(Tile.IRON);
    const bridgedPierce = this.shelf.reagents.some(
      (rg) => rg.mode === 'BRIDGING' && rg.def.bridgeGrantsPierce && rg.bridgedRelicUids.includes(inst.uid),
    );

    switch (op.op) {
      case Op.TALLY: {
        const amount = Math.max(0, Math.floor(raw));
        if (isIronRelic || bridgedPierce) {
          this.tallyPierce[primaryCol] = (this.tallyPierce[primaryCol] ?? 0) + amount;
        } else {
          this.tallyNormal[primaryCol] = (this.tallyNormal[primaryCol] ?? 0) + amount;
        }
        this.log.push({ turn: this.turn, text: `${inst.def.name} fires: +${amount} Tally`, kind: 'discharge' });
        break;
      }
      case Op.PIERCE: {
        const amount = Math.max(0, Math.floor(raw));
        this.tallyPierce[primaryCol] = (this.tallyPierce[primaryCol] ?? 0) + amount;
        this.log.push({ turn: this.turn, text: `${inst.def.name} pierces: +${amount} Iron Tally`, kind: 'discharge' });
        break;
      }
      case Op.FERVOUR: {
        const delta = raw > 2 ? raw / 100 : raw;
        this.fervour += Math.max(0, delta);
        break;
      }
      case Op.TEMPER:
        inst.temper += Math.max(1, Math.floor(raw));
        break;
      case Op.WICK:
        this.wicks = Math.min(SIM.WICK_CAP, Math.max(0, this.wicks + Math.round(raw)));
        break;
      case Op.SILT: {
        const beforeDrowned = raw < 0
          ? new Set(this.shelf.relics.filter((r) => this.shelf.isDrowned(r, this.turn)).map((r) => r.uid))
          : null;
        for (const c of cols) {
          if (raw < 0) this.shelf.scourSilt(c, Math.abs(Math.round(raw)));
          else this.shelf.addSilt(c, Math.round(raw));
        }
        if (beforeDrowned) {
          for (const other of this.shelf.relicsInOrder()) {
            if (beforeDrowned.has(other.uid) && !this.shelf.isDrowned(other, this.turn)) {
              this.fireTrigger(other, Trigger.ON_UNDROWN, -1);
            }
          }
        }
        break;
      }
      case Op.SEDIMENT:
        for (const c of cols) {
          if (raw < 0) this.shelf.removeGrains(c, Math.abs(Math.round(raw)));
          else this.shelf.addGrain(c, Math.round(raw));
        }
        break;
      case Op.SPAWN_MOTE: {
        const tile = (op.tileTo >= 0 ? op.tileTo : (inst.def.sign >= 0 ? inst.def.sign : Tile.BONE)) as TileType;
        const cnt = Math.max(1, Math.floor(raw || op.count));
        const startRow = relicDeepestRow(inst) + 1;
        for (const c of cols) this.deliverShards(c, tile, cnt, startRow);
        break;
      }
      case Op.CONVERT_TILE: {
        const fromT = op.tileFrom >= 0 ? op.tileFrom : -1;
        const toT = (op.tileTo >= 0 ? op.tileTo : Tile.BONE) as TileType;
        let left = Math.max(1, Math.floor(raw || op.count));
        for (const c of cols) {
          for (let r = 0; r < this.board.columnHeight(c) && left > 0; r++) {
            const cur = this.board.getTile(c, r);
            if (cur !== toT && (fromT < 0 || cur === fromT)) {
              this.board.setTile(c, r, toT);
              left -= 1;
            }
          }
        }
        break;
      }
      case Op.RAISE_PILLAR:
        for (const c of cols) {
          this.board.opExtraRows[c] = Math.min(2, (this.board.opExtraRows[c] ?? 0) + 1);
        }
        break;
      case Op.GROW_SELF:
        this.shelf.tryGrowRelic(inst);
        break;
      case Op.WANE_SELF:
        this.shelf.tryShrinkRelic(inst);
        break;
      case Op.RECHARGE: {
        const amt = Math.max(1, Math.floor(raw));
        for (const other of this.shelf.relics) {
          if (other.uid !== inst.uid && relicColumns(other).some((c) => cols.includes(c)) && other.thresholdLive > 0) {
            other.charge = Math.min(other.thresholdLive, other.charge + amt);
          }
        }
        break;
      }
      case Op.DESTROY_SHAPE: {
        let left = Math.max(1, Math.floor(raw || op.count));
        for (const c of cols) {
          const h = this.board.columnHeight(c);
          for (let r = 0; r < h && left > 0; r++) {
            const tile = this.board.getTile(c, r);
            if (tile >= 0) {
              this.deliverShards(c, tile as TileType, 1, 0);
              const nextT = this.rng.refillCols[c]!.randInt(0, 4) as TileType;
              this.board.setTile(c, r, nextT);
              left -= 1;
            }
          }
        }
        break;
      }
      case Op.REWRITE_QUEUE: {
        const toT = (op.tileTo >= 0 ? op.tileTo : (inst.def.sign >= 0 ? inst.def.sign : Tile.BONE)) as TileType;
        let left = Math.max(1, Math.floor(raw || op.count));
        for (const c of cols) {
          const h = this.board.columnHeight(c);
          for (let r = h - 1; r >= 0 && left > 0; r--) {
            this.board.setTile(c, r, toT);
            left -= 1;
          }
        }
        break;
      }
      default:
        break;
    }
  }

  /** Canonical deterministic hash string of the full encounter state (for golden parity chains). */
  canonicalStateString(): string {
    const boardStr = Array.from(this.board.cells).join(',');
    const heightsStr = Array.from(this.board.heights).join(',');
    const relicsStr = this.shelf.relicsInOrder()
      .map((r) => `${r.def.id}@${r.origin.x},${r.origin.y}:${r.charge}/${r.thresholdLive}:t${r.temper}:m${r.memory}:k${r.kindle}`)
      .join('|');
    const siltStr = Array.from(this.shelf.silt).join(',');
    const sedStr = Array.from(this.shelf.sediment).join(',');
    const wardStr = this.enemy.ward.join(',');
    return [
      `cp=${this.checkpointIndex}`,
      `t=${this.turn}`,
      `w=${this.wicks}/${this.wicksMax}`,
      `hp=${this.enemy.hp}/${this.enemy.maxHp}`,
      `f=${this.fervour.toFixed(4)}`,
      `dmg=${this.damageTotal}`,
      `fin=${this.finished ? 1 : 0}:${this.won ? 1 : 0}`,
      `ward=${wardStr}`,
      `silt=${siltStr}`,
      `sed=${sedStr}`,
      `h=${heightsStr}`,
      `r=${relicsStr}`,
      `b=${boardStr}`,
    ].join(';');
  }

  stateHash(): string {
    // Fast deterministic 64-bit hex digest (2× FNV-1a) — works identically in Node and Browser without async crypto.
    const s = this.canonicalStateString();
    let h1 = 0x811c9dc5 >>> 0;
    let h2 = 0x9e3779b9 >>> 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i);
      h1 ^= ch;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= ch + (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }

  /** BB-G28: save/resume access to the private last-cascade depth (read by CASCADE_DEPTH ops). */
  getLastCascadeDepth(): number {
    return this.lastCascadeDepth;
  }

  setLastCascadeDepth(v: number): void {
    if (Number.isFinite(v)) this.lastCascadeDepth = v;
  }

  clone(): Encounter {
    const out = Object.create(Encounter.prototype) as Encounter;
    out.checkpointIndex = this.checkpointIndex;
    out.board = this.board.clone();
    out.shelf = this.shelf.clone();
    out.enemy = this.enemy.clone();
    out.ghost = this.ghost ? this.ghost.clone() : null;
    out.rng = this.rng.clone();
    out.rulesConfig = { ...this.rulesConfig };
    out.log = [];
    out.turn = this.turn;
    out.wicks = this.wicks;
    out.wicksMax = this.wicksMax;
    out.tallyNormal = new Int32Array(this.tallyNormal);
    out.tallyPierce = new Int32Array(this.tallyPierce);
    out.fervour = this.fervour;
    out.bloodFervourThisTurn = this.bloodFervourThisTurn;
    out.damageLastTurn = this.damageLastTurn;
    out.damageTotal = this.damageTotal;
    out.finished = this.finished;
    out.won = this.won;
    out.fervourEnabled = this.fervourEnabled;
    out.kindleEnabled = this.kindleEnabled;
    out.flatDepthBands = this.flatDepthBands;
    out.bloodGrantsFervour = this.bloodGrantsFervour;
    out.lastCascadeDepth = this.lastCascadeDepth;
    out.dischargedThisTurnUids = [];
    out.moteEventsThisTurn = [];
    return out;
  }
}
