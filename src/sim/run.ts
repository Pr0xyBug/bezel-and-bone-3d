// Full Run Controller: Standard Run (10 CPs, 7 Vigils, 5 Kits), Daily Reliquary, Endless Vigil, Tithe Shop, Collection & Save/Load.
import { KITS, REAGENTS, RELICS, dailySeedForDate, getRelic } from '../content';
import {
  SIM,
  banishCost,
  rerollCost,
  shopRarityWeight,
  type RarityType,
  type ReagentDef,
  type RelicDef,
} from '../content/types';
import { Encounter } from './encounter';
import { RngStreams, type RngSnapshot } from './rng';
import { Shelf } from './shelf';
import {
  cloneShopState,
  restoreEncounter,
  restoreShelf,
  sanitizeShopState,
  snapshotEncounter,
  snapshotShelf,
  type EncounterSnapshot,
  type ResumeScreen,
  type ShelfSnapshot,
} from './save';

export type GameMode = 'standard' | 'daily' | 'endless';

export interface ShopOffer {
  readonly kind: 'relic' | 'reagent';
  readonly id: string;
  readonly cost: number;
  locked: boolean;
  sold: boolean;
}

export interface ShopState {
  readonly shopIndex: number;
  relicOffers: ShopOffer[];
  reagentOffers: ShopOffer[];
  rerollsDone: number;
  banishesDone: number;
  banishedIds: string[];
}

export interface CollectionProgress {
  discoveredRelics: string[];
  defeatedEnemies: string[];
  highestVigilCleared: number;
  bestEndlessCheckpoint: number;
  dailyCompletedDates: string[];
  selectedPaletteId: string;
}

export class RunController {
  mode: GameMode;
  seed: number;
  vigil: number;
  kitId: string;
  expandedRules: boolean;
  checkpointIndex = 0; // 0..9 in standard/daily, can go 10+ in endless
  tithe = 0;
  shelf: Shelf;
  rng: RngStreams;
  encounter: Encounter;
  shop: ShopState | null = null;
  pendingRelic: RelicDef | null = null;
  pendingReagent: ReagentDef | null = null;
  runOver = false;
  runWon = false;
  /** BB-G28: which screen the run was last saved on, so Continue Saved Run resumes there. */
  resumeScreen: ResumeScreen = 'battle';
  /** BB-G28: checkpoints whose Tithe reward has already been paid (a cleared checkpoint never pays twice). */
  paidCheckpoints: number[] = [];

  constructor(opts?: {
    mode?: GameMode;
    seed?: number;
    vigil?: number;
    kitId?: string;
    expandedRules?: boolean;
  }) {
    this.mode = opts?.mode ?? 'standard';
    this.seed = opts?.seed ?? (this.mode === 'daily' ? dailySeedForDate() : Math.floor(Date.now() % 1_000_000_000));
    this.vigil = Math.max(1, Math.min(SIM.VIGILS, opts?.vigil ?? 1));
    this.kitId = opts?.kitId ?? KITS[0]!.id;
    this.expandedRules = opts?.expandedRules ?? false;
    this.rng = new RngStreams(this.seed);
    this.shelf = new Shelf(SIM.SHELF_START_ROWS, this.expandedRules);
    this.loadKit(this.kitId);
    this.encounter = this.createCheckpointEncounter(0);
  }

  private loadKit(kitId: string): void {
    const kit = KITS.find((k) => k.id === kitId) ?? KITS[0]!;
    this.shelf = new Shelf(kit.shelfRows, this.expandedRules);
    for (const item of kit.relics) {
      const def = getRelic(item.id);
      if (!def) continue;
      // kits.json uses 1-based [col, row]
      const origin = { x: item.origin[0] - 1, y: item.origin[1] - 1 };
      this.shelf.placeRelic(def, origin, item.rotation);
    }
  }

  private createCheckpointEncounter(cpIndex: number): Encounter {
    const capped = Math.min(cpIndex, SIM.CHECKPOINTS - 1);
    const endlessScale = cpIndex >= SIM.CHECKPOINTS ? Math.pow(1.32, cpIndex - SIM.CHECKPOINTS + 1) : 1.0;
    // Reset per-fight sediment & silt, keep shelf relics
    this.shelf.sediment.fill(0);
    this.shelf.silt.fill(0);
    this.shelf.siltAtTurnStart.fill(0);
    for (const r of this.shelf.relics) {
      r.charge = 0;
      r.dischargesThisTurn = 0;
      r.drownedSinceTurn = -1;
    }
    const enc = new Encounter(capped, (this.seed + cpIndex * 7919) >>> 0, {
      shelf: this.shelf,
      vigil: this.vigil,
      expandedRules: this.expandedRules,
      endlessScale,
    });
    enc.start();
    // BB-G18: Acolyte and Verger open each checkpoint one charge closer to discharge.
    if (this.kitId === 'acolyte' || this.kitId === 'verger') {
      for (const r of this.shelf.relics) {
        if (r.thresholdLive > 1) r.charge = Math.max(r.charge, 1);
      }
    }
    return enc;
  }

  completeCheckpoint(): void {
    if (!this.encounter.won) return;
    // BB-G28: this checkpoint's Tithe was already paid (e.g. resumed in the shop, or re-entered) — never pay twice.
    if (this.paidCheckpoints.includes(this.checkpointIndex)) {
      if (!this.shop && !(this.mode !== 'endless' && this.checkpointIndex >= SIM.CHECKPOINTS - 1)) {
        this.shop = this.rollShop(this.checkpointIndex);
      }
      return;
    }
    if (this.mode !== 'endless' && this.checkpointIndex >= SIM.CHECKPOINTS - 1) {
      this.runOver = true;
      this.runWon = true;
      return;
    }
    const cp = Math.min(this.checkpointIndex, SIM.TITHE_AFTER_CHECKPOINT.length - 1);
    const baseTithe = SIM.TITHE_AFTER_CHECKPOINT[cp]!;
    const overkill = Math.min(SIM.OVERKILL_TITHE_CAP, this.encounter.wicks * SIM.OVERKILL_TITHE_PER_WICK);
    const ghostBonus = this.encounter.ghost ? SIM.GHOST_CLEAR_TITHE : 0;
    this.tithe += baseTithe + overkill + ghostBonus;
    this.paidCheckpoints.push(this.checkpointIndex);
    this.shop = this.rollShop(this.checkpointIndex);
  }

  rollShop(shopIndex: number, keepLocked?: ShopState): ShopState {
    const ownedIds = new Set(this.shelf.relics.map((r) => r.def.id));
    const banished = new Set(keepLocked?.banishedIds ?? []);
    const relicOffers: ShopOffer[] = [];
    const seen = new Set<string>();

    for (let i = 0; i < SIM.SHOP_RELIC_SLOTS; i++) {
      const prev = keepLocked?.relicOffers[i];
      if (prev && prev.locked && !prev.sold) {
        relicOffers.push({ ...prev });
        seen.add(prev.id);
        continue;
      }
      const weights = [0, 1, 2, 3].map((r) => shopRarityWeight(shopIndex, r as RarityType));
      const rolledRarity = Math.max(0, RngStreams.weightedPick(weights, this.rng.shop)) as RarityType;
      let pool = RELICS.filter((r) => r.rarity === rolledRarity && !ownedIds.has(r.id) && !banished.has(r.id) && !seen.has(r.id));
      if (pool.length === 0) {
        pool = RELICS.filter((r) => !ownedIds.has(r.id) && !banished.has(r.id) && !seen.has(r.id));
      }
      const pick = pool[this.rng.shopInt(0, Math.max(0, pool.length - 1))] ?? RELICS[0]!;
      seen.add(pick.id);
      relicOffers.push({ kind: 'relic', id: pick.id, cost: pick.cost, locked: false, sold: false });
    }

    const reagentOffers: ShopOffer[] = [];
    for (let i = 0; i < SIM.SHOP_REAGENT_SLOTS; i++) {
      const prev = keepLocked?.reagentOffers[i];
      if (prev && prev.locked && !prev.sold) {
        reagentOffers.push({ ...prev });
        continue;
      }
      const pick = REAGENTS[this.rng.shopInt(0, REAGENTS.length - 1)]!;
      reagentOffers.push({ kind: 'reagent', id: pick.id, cost: SIM.REAGENT_COST, locked: false, sold: false });
    }

    return {
      shopIndex,
      relicOffers,
      reagentOffers,
      rerollsDone: keepLocked?.rerollsDone ?? 0,
      banishesDone: keepLocked?.banishesDone ?? 0,
      banishedIds: [...banished],
    };
  }

  hasSpaceForRelic(def: RelicDef): boolean {
    for (let rot = 0; rot < 4; rot++) {
      for (let y = 0; y < this.shelf.rows; y++) {
        for (let x = 0; x < SIM.COLUMNS; x++) {
          if (this.shelf.canPlaceRelic(def, { x, y }, rot)) return true;
        }
      }
    }
    return false;
  }

  hasSpaceForReagent(): boolean {
    for (let y = 0; y < this.shelf.rows; y++) {
      for (let x = 0; x < SIM.COLUMNS; x++) {
        if (this.shelf.canPlaceReagent({ x, y })) return true;
      }
    }
    return false;
  }

  toggleOfferLock(kind: 'relic' | 'reagent', slotIndex: number): boolean {
    if (!this.shop) return false;
    const list = kind === 'relic' ? this.shop.relicOffers : this.shop.reagentOffers;
    const offer = list[slotIndex];
    if (!offer || offer.sold) return false;
    offer.locked = !offer.locked;
    return true;
  }

  buyRelicOffer(slotIndex: number, origin?: { x: number; y: number }, rotation = 0): boolean {
    if (!this.shop) return false;
    const offer = this.shop.relicOffers[slotIndex];
    if (!offer || offer.sold || this.tithe < offer.cost) return false;
    const def = getRelic(offer.id);
    if (!def) return false;

    if (origin) {
      if (!this.shelf.canPlaceRelic(def, origin, rotation)) return false;
      this.tithe -= offer.cost;
      offer.sold = true;
      this.shelf.placeRelic(def, origin, rotation);
      return true;
    }

    // Auto-place into first open shelf spot (trying all rotations); NEVER deduct Tithe if shelf is full!
    for (let rot = 0; rot < 4; rot++) {
      for (let y = 0; y < this.shelf.rows; y++) {
        for (let x = 0; x < SIM.COLUMNS; x++) {
          if (this.shelf.canPlaceRelic(def, { x, y }, rot)) {
            this.tithe -= offer.cost;
            offer.sold = true;
            this.shelf.placeRelic(def, { x, y }, rot);
            return true;
          }
        }
      }
    }
    return false;
  }

  buyReagentOffer(slotIndex: number, cell?: { x: number; y: number }): boolean {
    if (!this.shop) return false;
    const offer = this.shop.reagentOffers[slotIndex];
    if (!offer || offer.sold || this.tithe < offer.cost) return false;
    const def = REAGENTS.find((r) => r.id === offer.id);
    if (!def) return false;

    if (cell) {
      if (!this.shelf.canPlaceReagent(cell)) return false;
      this.tithe -= offer.cost;
      offer.sold = true;
      this.shelf.placeReagent(def, cell);
      return true;
    }

    // Prefer open socket cell, then any open shelf cell; NEVER deduct Tithe if none available!
    for (let y = 0; y < this.shelf.rows; y++) {
      for (let x = 0; x < SIM.COLUMNS; x++) {
        if (this.shelf.relicAt(x, y) && this.shelf.canPlaceReagent({ x, y })) {
          this.tithe -= offer.cost;
          offer.sold = true;
          this.shelf.placeReagent(def, { x, y });
          return true;
        }
      }
    }
    for (let y = 0; y < this.shelf.rows; y++) {
      for (let x = 0; x < SIM.COLUMNS; x++) {
        if (this.shelf.canPlaceReagent({ x, y })) {
          this.tithe -= offer.cost;
          offer.sold = true;
          this.shelf.placeReagent(def, { x, y });
          return true;
        }
      }
    }
    return false;
  }

  nextShelfRowCost(): number | null {
    const idx = this.shelf.rows - SIM.SHELF_START_ROWS;
    if (idx < 0 || idx >= SIM.SHELF_ROW_COST.length) return null;
    return SIM.SHELF_ROW_COST[idx]!;
  }

  buyShelfRow(): boolean {
    const cost = this.nextShelfRowCost();
    if (cost === null || this.tithe < cost) return false;
    this.tithe -= cost;
    this.shelf.rows += 1;
    return true;
  }

  sellRelic(uid: number): boolean {
    if (this.shelf.relics.length <= 1) return false;
    const removed = this.shelf.removeRelic(uid);
    if (!removed) return false;
    this.tithe += SIM.SELL_BACK_TITHE;
    return true;
  }

  rerollShop(): boolean {
    if (!this.shop) return false;
    const cost = rerollCost(this.shop.rerollsDone);
    if (this.tithe < cost) return false;
    this.tithe -= cost;
    this.shop.rerollsDone += 1;
    this.shop = this.rollShop(this.shop.shopIndex, this.shop);
    return true;
  }

  banishOffer(slotIndex: number): boolean {
    if (!this.shop) return false;
    const offer = this.shop.relicOffers[slotIndex];
    if (!offer || offer.sold) return false;
    const cost = banishCost(this.shop.banishesDone);
    if (this.tithe < cost) return false;
    this.tithe -= cost;
    this.shop.banishesDone += 1;
    this.shop.banishedIds.push(offer.id);
    offer.sold = true;
    return true;
  }

  proceedToNextCheckpoint(): void {
    this.shop = null;
    this.pendingRelic = null;
    this.pendingReagent = null;
    this.checkpointIndex += 1;
    this.encounter = this.createCheckpointEncounter(this.checkpointIndex);
  }
}

const SAVE_KEY = 'bezel_bone_3d_save_v1';
const COLLECTION_KEY = 'bezel_bone_3d_collection_v1';

export function loadCollection(): CollectionProgress {
  try {
    const raw = localStorage.getItem(COLLECTION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CollectionProgress>;
      return {
        discoveredRelics: parsed.discoveredRelics ?? ['knuckle_nail', 'ossuary_wick'],
        defeatedEnemies: parsed.defeatedEnemies ?? [],
        highestVigilCleared: parsed.highestVigilCleared ?? 0,
        bestEndlessCheckpoint: parsed.bestEndlessCheckpoint ?? 0,
        dailyCompletedDates: parsed.dailyCompletedDates ?? [],
        selectedPaletteId: parsed.selectedPaletteId === 'reliquary_brass' ? 'reliquary' : (parsed.selectedPaletteId ?? 'reliquary'),
      };
    }
  } catch { /* ignore */ }
  return {
    discoveredRelics: ['knuckle_nail', 'ossuary_wick'],
    defeatedEnemies: [],
    highestVigilCleared: 0,
    bestEndlessCheckpoint: 0,
    dailyCompletedDates: [],
    selectedPaletteId: 'reliquary',
  };
}

export function saveCollection(col: CollectionProgress): void {
  try {
    localStorage.setItem(COLLECTION_KEY, JSON.stringify(col));
  } catch { /* ignore */ }
}

export function recordCollectionProgress(col: CollectionProgress, run: RunController, todayIso?: string): CollectionProgress {
  let changed = false;
  for (const r of run.shelf.relics) {
    if (!col.discoveredRelics.includes(r.def.id)) {
      col.discoveredRelics.push(r.def.id);
      changed = true;
    }
  }
  if (run.encounter.won) {
    if (!col.defeatedEnemies.includes(run.encounter.enemy.def.id)) {
      col.defeatedEnemies.push(run.encounter.enemy.def.id);
      changed = true;
    }
    if (run.mode === 'endless' && run.checkpointIndex + 1 > col.bestEndlessCheckpoint) {
      col.bestEndlessCheckpoint = run.checkpointIndex + 1;
      changed = true;
    }
    if (run.mode !== 'endless' && run.checkpointIndex >= SIM.CHECKPOINTS - 1) {
      if (run.vigil > col.highestVigilCleared) {
        col.highestVigilCleared = run.vigil;
        changed = true;
      }
      if (run.mode === 'daily' && todayIso && !col.dailyCompletedDates.includes(todayIso)) {
        col.dailyCompletedDates.push(todayIso);
        changed = true;
      }
    }
  }
  if (changed) saveCollection(col);
  return col;
}

export const SAVE_VERSION = 2;

interface SavePayloadV2 {
  version: number;
  screen: ResumeScreen;
  mode: GameMode; seed: number; vigil: number; kitId: string; expandedRules: boolean;
  checkpointIndex: number; tithe: number; shelfRows: number;
  relics: { id: string; x: number; y: number; rot: number }[];
  reagents?: { id: string; x: number; y: number; fused?: boolean }[];
  paidCheckpoints?: number[];
  runRng?: RngSnapshot & { cosmeticState?: number };
  shelfState?: ShelfSnapshot;
  shop?: ShopState | null;
  encounter?: EncounterSnapshot | null;
  runOver?: boolean;
  runWon?: boolean;
}

export function saveRunSummary(run: RunController, screen?: ResumeScreen): void {
  try {
    if (screen) run.resumeScreen = screen;
    // The shop being open is authoritative: a run saved with a shop always resumes in the shop.
    let resumeScreen: ResumeScreen = run.shop ? 'shop' : run.resumeScreen === 'shop' ? 'battle' : run.resumeScreen;
    // BB-G29: a lost run is never continuable — drop the active save so there is no free retry.
    if (!run.shop && run.encounter.finished && !run.encounter.won) {
      try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
      return;
    }
    // BB-G29: a won fight that has not entered the Tithe Shop resumes on the Victory Summary.
    if (!run.shop && run.encounter.finished && run.encounter.won && resumeScreen !== 'summary') resumeScreen = 'summary';
    if (resumeScreen === 'summary' && !(run.encounter.finished && run.encounter.won)) resumeScreen = 'battle';
    const payload: SavePayloadV2 = {
      version: SAVE_VERSION,
      screen: resumeScreen,
      mode: run.mode,
      seed: run.seed,
      vigil: run.vigil,
      kitId: run.kitId,
      expandedRules: run.expandedRules,
      checkpointIndex: run.checkpointIndex,
      tithe: run.tithe,
      shelfRows: run.shelf.rows,
      relics: run.shelf.relics.map((r) => ({ id: r.def.id, x: r.origin.x, y: r.origin.y, rot: r.rotation })),
      reagents: run.shelf.reagents.map((rg) => ({ id: rg.def.id, x: rg.cell.x, y: rg.cell.y, fused: rg.fused })),
      paidCheckpoints: [...run.paidCheckpoints],
      runRng: { ...run.rng.snapshot(), cosmeticState: run.rng.cosmetic.state },
      shelfState: snapshotShelf(run.shelf),
      shop: run.shop ? cloneShopState(run.shop) : null,
      encounter: snapshotEncounter(run.encounter),
      runOver: run.runOver,
      runWon: run.runWon,
    };
    localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
  } catch { /* ignore */ }
}

/** BB-G29: remove the active run save (used when a run is lost). */
export function clearSavedRun(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch { /* ignore */ }
}

export function hasSavedRun(): boolean {
  try {
    return Boolean(localStorage.getItem(SAVE_KEY));
  } catch {
    return false;
  }
}

export function loadSavedRun(): RunController | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<SavePayloadV2> & {
      mode: GameMode; seed: number; vigil: number; kitId: string; expandedRules: boolean;
      checkpointIndex: number; tithe: number; shelfRows: number;
      relics: { id: string; x: number; y: number; rot: number }[];
      reagents?: { id: string; x: number; y: number; fused?: boolean }[];
    };
    if (!data || typeof data !== 'object' || !Array.isArray(data.relics)) return null;
    const run = new RunController({
      mode: data.mode,
      seed: data.seed,
      vigil: data.vigil,
      kitId: data.kitId,
      expandedRules: data.expandedRules,
    });
    run.checkpointIndex = data.checkpointIndex;
    run.tithe = data.tithe;
    run.shelf = new Shelf(data.shelfRows, data.expandedRules);
    for (const r of data.relics) {
      const def = getRelic(r.id);
      if (def) run.shelf.placeRelic(def, { x: r.x, y: r.y }, r.rot);
    }
    for (const rg of data.reagents ?? []) {
      const def = REAGENTS.find((x) => x.id === rg.id);
      if (def) run.shelf.placeReagent(def, { x: rg.x, y: rg.y }, Boolean(rg.fused));
    }
    const endlessScale = run.checkpointIndex >= SIM.CHECKPOINTS
      ? Math.pow(1.32, run.checkpointIndex - SIM.CHECKPOINTS + 1)
      : 1.0;
    run.encounter = new Encounter(Math.min(run.checkpointIndex, SIM.CHECKPOINTS - 1), (run.seed + run.checkpointIndex * 7919) >>> 0, {
      shelf: run.shelf,
      vigil: run.vigil,
      expandedRules: run.expandedRules,
      endlessScale,
    });
    run.encounter.start();

    // Legacy (v1) saves stop here: fresh encounter at the saved checkpoint, battle screen.
    if (data.version !== SAVE_VERSION) return run;

    if (Array.isArray(data.paidCheckpoints)) {
      run.paidCheckpoints = data.paidCheckpoints.filter((n) => typeof n === 'number');
    }
    if (data.runRng && typeof data.runRng.runSeed === 'number') {
      try {
        run.rng.restore(data.runRng);
        if (typeof data.runRng.cosmeticState === 'number') run.rng.cosmetic.state = data.runRng.cosmeticState >>> 0;
      } catch { /* keep fresh streams */ }
    }

    const shop = sanitizeShopState(data.shop);
    if (data.screen === 'shop' && shop) {
      // Resume directly in the exact Tithe Shop: shelf as left in the shop, identical offers & counters.
      if (data.shelfState) restoreShelf(run.shelf, data.shelfState);
      run.shop = shop;
      run.resumeScreen = 'shop';
      if (!run.paidCheckpoints.includes(run.checkpointIndex)) run.paidCheckpoints.push(run.checkpointIndex);
      // Keep the cleared encounter behind the shop consistent if it was saved.
      if (data.encounter) {
        try { restoreEncounter(run.encounter, data.encounter); } catch { /* ignore */ }
        run.encounter.shelf = run.shelf;
      }
      return run;
    }

    // Only trust the encounter snapshot if it belongs to the saved checkpoint (guards inconsistent/legacy data).
    const snapshotMatchesCheckpoint =
      !!data.encounter && data.encounter.checkpointIndex === Math.min(run.checkpointIndex, SIM.CHECKPOINTS - 1);
    if (data.encounter && snapshotMatchesCheckpoint && data.encounter.finished && !data.encounter.won) {
      // BB-G29: a lost run cannot be continued or retried.
      clearSavedRun();
      return null;
    }
    if (data.encounter && snapshotMatchesCheckpoint && !data.encounter.finished) {
      try {
        if (restoreEncounter(run.encounter, data.encounter)) {
          run.shelf = run.encounter.shelf;
        }
      } catch { /* fall back to the fresh encounter */ }
    } else if (data.encounter && snapshotMatchesCheckpoint && data.encounter.finished && data.encounter.won) {
      // BB-G29: restore the exact won encounter so the Victory Summary shows the real result.
      try {
        if (restoreEncounter(run.encounter, data.encounter)) {
          run.shelf = run.encounter.shelf;
          run.encounter.finished = true;
          run.encounter.won = true;
          run.resumeScreen = 'summary';
          run.runOver = Boolean(data.runOver);
          run.runWon = Boolean(data.runWon);
          run.shop = null;
          return run;
        }
      } catch { /* fall back to the fresh encounter */ }
    }
    run.shop = null;
    run.resumeScreen = 'battle';
    return run;
  } catch {
    return null;
  }
}
