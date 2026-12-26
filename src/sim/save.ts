// BB-G28: Full run resume snapshots (Tithe Shop + mid-battle encounter) for exact Continue Saved Run.
import { REAGENTS, getRelic } from '../content';
import type { ReagentDef } from '../content/types';
import type { BoardSnapshot } from './board';
import { Encounter, GhostState, type WhyEntry } from './encounter';
import type { RngSnapshot } from './rng';
import type { ReagentInstance, RelicInstance } from './shelf';
import type { ShopState } from './run';

export type ResumeScreen = 'battle' | 'shop' | 'summary';

interface RelicSnap {
  uid: number;
  id: string;
  origin: { x: number; y: number };
  rotation: number;
  footprintLive: { x: number; y: number }[];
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

interface ReagentSnap {
  uid: number;
  id: string;
  cell: { x: number; y: number };
  fused: boolean;
  mode: ReagentInstance['mode'];
  hostRelicUid: number | null;
  bridgedRelicUids: number[];
}

export interface ShelfSnapshot {
  rows: number;
  relics: RelicSnap[];
  reagents: ReagentSnap[];
  sediment: number[];
  silt: number[];
  siltAtTurnStart: number[];
  grainsPerSilt: number;
  checkpointSiltCap: number;
  saltScoursSilt: boolean;
  band3CountsAs2: boolean;
  band1GrantsZero: boolean;
  hollowTransforms: boolean;
  temperDecayPerTurn: number;
  kindleReversed: boolean;
  thresholdDeltaLarge: number;
  thresholdLargeFootprint: number;
  expandedRules: boolean;
  nextUid: number;
}

export interface EncounterSnapshot {
  checkpointIndex: number;
  board: BoardSnapshot;
  shelf: ShelfSnapshot;
  enemy: {
    hp: number;
    maxHp: number;
    wardColumns: number;
    ward: number[];
    wardNext: number[];
    wardPeriod: number;
    rule: number;
    rulesExtra: number[];
    ironPierces: boolean;
    fervourCap: number;
    tallyTax: number;
    waxRefundScale: number;
  };
  ghost: null | {
    name: string;
    dominantTag: string;
    fed: number;
    discharges: number;
    wicksDrainedTotal: number;
    relics: RelicSnap[];
  };
  rng: RngSnapshot & { cosmeticState: number };
  rulesConfig: { expandedRules: boolean };
  log: WhyEntry[];
  turn: number;
  wicks: number;
  wicksMax: number;
  tallyNormal: number[];
  tallyPierce: number[];
  fervour: number;
  bloodFervourThisTurn: number;
  damageLastTurn: number;
  damageTotal: number;
  finished: boolean;
  won: boolean;
  fervourEnabled: boolean;
  kindleEnabled: boolean;
  flatDepthBands: boolean;
  bloodGrantsFervour: boolean;
  lastCascadeDepth: number;
}

function snapRelic(r: RelicInstance): RelicSnap {
  return {
    uid: r.uid,
    id: r.def.id,
    origin: { ...r.origin },
    rotation: r.rotation,
    footprintLive: r.footprintLive.map((c) => ({ ...c })),
    charge: r.charge,
    thresholdLive: r.thresholdLive,
    temper: r.temper,
    memory: r.memory,
    wear: r.wear,
    kindle: r.kindle,
    dischargesTotal: r.dischargesTotal,
    dischargesThisTurn: r.dischargesThisTurn,
    drownedSinceTurn: r.drownedSinceTurn,
    cracked: r.cracked,
  };
}

function restoreRelic(s: RelicSnap): RelicInstance | null {
  const def = getRelic(s.id);
  if (!def) return null;
  const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  return {
    uid: num(s.uid, 0),
    def,
    origin: { x: num(s.origin?.x, 0), y: num(s.origin?.y, 0) },
    rotation: num(s.rotation, 0),
    footprintLive: Array.isArray(s.footprintLive) ? s.footprintLive.map((c) => ({ x: c.x, y: c.y })) : [],
    charge: num(s.charge, 0),
    thresholdLive: num(s.thresholdLive, def.threshold),
    temper: num(s.temper, 0),
    memory: num(s.memory, 0),
    wear: num(s.wear, 0),
    kindle: num(s.kindle, 0),
    dischargesTotal: num(s.dischargesTotal, 0),
    dischargesThisTurn: num(s.dischargesThisTurn, 0),
    drownedSinceTurn: num(s.drownedSinceTurn, -1),
    cracked: Boolean(s.cracked),
  };
}

export function snapshotShelf(shelf: Encounter['shelf']): ShelfSnapshot {
  return {
    rows: shelf.rows,
    relics: shelf.relics.map(snapRelic),
    reagents: shelf.reagents.map((rg) => ({
      uid: rg.uid,
      id: rg.def.id,
      cell: { ...rg.cell },
      fused: rg.fused,
      mode: rg.mode,
      hostRelicUid: rg.hostRelicUid,
      bridgedRelicUids: [...rg.bridgedRelicUids],
    })),
    sediment: Array.from(shelf.sediment),
    silt: Array.from(shelf.silt),
    siltAtTurnStart: Array.from(shelf.siltAtTurnStart),
    grainsPerSilt: shelf.grainsPerSilt,
    checkpointSiltCap: shelf.checkpointSiltCap,
    saltScoursSilt: shelf.saltScoursSilt,
    band3CountsAs2: shelf.band3CountsAs2,
    band1GrantsZero: shelf.band1GrantsZero,
    hollowTransforms: shelf.hollowTransforms,
    temperDecayPerTurn: shelf.temperDecayPerTurn,
    kindleReversed: shelf.kindleReversed,
    thresholdDeltaLarge: shelf.thresholdDeltaLarge,
    thresholdLargeFootprint: shelf.thresholdLargeFootprint,
    expandedRules: shelf.expandedRules,
    nextUid: shelf.getNextUid(),
  };
}

/** Restores shelf contents in place. Returns false if the snapshot is unusable. */
export function restoreShelf(shelf: Encounter['shelf'], s: ShelfSnapshot): boolean {
  if (!s || !Array.isArray(s.relics)) return false;
  const relics: RelicInstance[] = [];
  for (const r of s.relics) {
    const inst = restoreRelic(r);
    if (!inst || inst.footprintLive.length === 0) return false;
    relics.push(inst);
  }
  const reagents: ReagentInstance[] = [];
  for (const rg of s.reagents ?? []) {
    const def = REAGENTS.find((x) => x.id === rg.id) as ReagentDef | undefined;
    if (!def) continue;
    reagents.push({
      uid: rg.uid,
      def,
      cell: { ...rg.cell },
      fused: Boolean(rg.fused),
      mode: rg.mode ?? 'BEDDED',
      hostRelicUid: rg.hostRelicUid ?? null,
      bridgedRelicUids: [...(rg.bridgedRelicUids ?? [])],
    });
  }
  if (typeof s.rows === 'number') shelf.rows = s.rows;
  shelf.relics = relics;
  shelf.reagents = reagents;
  const setArr = (dst: Int32Array, src: number[] | undefined): void => {
    if (!Array.isArray(src)) return;
    for (let i = 0; i < Math.min(dst.length, src.length); i++) dst[i] = src[i]!;
  };
  setArr(shelf.sediment, s.sediment);
  setArr(shelf.silt, s.silt);
  setArr(shelf.siltAtTurnStart, s.siltAtTurnStart);
  if (typeof s.grainsPerSilt === 'number') shelf.grainsPerSilt = s.grainsPerSilt;
  if (typeof s.checkpointSiltCap === 'number') shelf.checkpointSiltCap = s.checkpointSiltCap;
  if (typeof s.saltScoursSilt === 'boolean') shelf.saltScoursSilt = s.saltScoursSilt;
  if (typeof s.band3CountsAs2 === 'boolean') shelf.band3CountsAs2 = s.band3CountsAs2;
  if (typeof s.band1GrantsZero === 'boolean') shelf.band1GrantsZero = s.band1GrantsZero;
  if (typeof s.hollowTransforms === 'boolean') shelf.hollowTransforms = s.hollowTransforms;
  if (typeof s.temperDecayPerTurn === 'number') shelf.temperDecayPerTurn = s.temperDecayPerTurn;
  if (typeof s.kindleReversed === 'boolean') shelf.kindleReversed = s.kindleReversed;
  if (typeof s.thresholdDeltaLarge === 'number') shelf.thresholdDeltaLarge = s.thresholdDeltaLarge;
  if (typeof s.thresholdLargeFootprint === 'number') shelf.thresholdLargeFootprint = s.thresholdLargeFootprint;
  if (typeof s.expandedRules === 'boolean') shelf.expandedRules = s.expandedRules;
  const maxUid = Math.max(0, ...relics.map((r) => r.uid), ...reagents.map((r) => r.uid));
  shelf.setNextUid(typeof s.nextUid === 'number' ? Math.max(s.nextUid, maxUid + 1) : maxUid + 1);
  // Rebuild occupancy only; keep the saved reagent mode/host/bridge data exactly as it was.
  shelf.reindexOccupancyOnly();
  return true;
}

export function snapshotEncounter(enc: Encounter): EncounterSnapshot {
  const e = enc.enemy;
  return {
    checkpointIndex: enc.checkpointIndex,
    board: enc.board.snapshot(),
    shelf: snapshotShelf(enc.shelf),
    enemy: {
      hp: e.hp,
      maxHp: e.maxHp,
      wardColumns: e.wardColumns,
      ward: [...e.ward],
      wardNext: [...e.wardNext],
      wardPeriod: e.wardPeriod,
      rule: e.rule,
      rulesExtra: [...e.rulesExtra],
      ironPierces: e.ironPierces,
      fervourCap: e.fervourCap,
      tallyTax: e.tallyTax,
      waxRefundScale: e.waxRefundScale,
    },
    ghost: enc.ghost
      ? {
          name: enc.ghost.name,
          dominantTag: enc.ghost.dominantTag,
          fed: enc.ghost.fed,
          discharges: enc.ghost.discharges,
          wicksDrainedTotal: enc.ghost.wicksDrainedTotal,
          relics: enc.ghost.relics.map(snapRelic),
        }
      : null,
    rng: { ...enc.rng.snapshot(), cosmeticState: enc.rng.cosmetic.state },
    rulesConfig: { ...enc.rulesConfig },
    log: enc.log.map((l) => ({ ...l })),
    turn: enc.turn,
    wicks: enc.wicks,
    wicksMax: enc.wicksMax,
    tallyNormal: Array.from(enc.tallyNormal),
    tallyPierce: Array.from(enc.tallyPierce),
    fervour: enc.fervour,
    bloodFervourThisTurn: enc.bloodFervourThisTurn,
    damageLastTurn: enc.damageLastTurn,
    damageTotal: enc.damageTotal,
    finished: enc.finished,
    won: enc.won,
    fervourEnabled: enc.fervourEnabled,
    kindleEnabled: enc.kindleEnabled,
    flatDepthBands: enc.flatDepthBands,
    bloodGrantsFervour: enc.bloodGrantsFervour,
    lastCascadeDepth: enc.getLastCascadeDepth(),
  };
}

/**
 * Restores a mid-battle encounter in place. enc.shelf must be the run shelf (shared reference).
 * Returns false if the snapshot is unusable (caller keeps the freshly started encounter).
 */
export function restoreEncounter(enc: Encounter, s: EncounterSnapshot): boolean {
  if (!s || !s.board || !s.shelf || !s.enemy || !s.rng) return false;
  if (!restoreShelf(enc.shelf, s.shelf)) return false;
  enc.board.restoreSnapshot(s.board);
  const e = enc.enemy;
  const en = s.enemy;
  if (typeof en.hp !== 'number' || typeof en.maxHp !== 'number') return false;
  e.hp = en.hp;
  e.maxHp = en.maxHp;
  e.wardColumns = en.wardColumns ?? e.wardColumns;
  e.ward = [...(en.ward ?? [])];
  e.wardNext = [...(en.wardNext ?? [])];
  if (typeof en.wardPeriod === 'number') e.wardPeriod = en.wardPeriod;
  if (typeof en.rule === 'number') e.rule = en.rule as typeof e.rule;
  e.rulesExtra = [...(en.rulesExtra ?? [])] as typeof e.rulesExtra;
  if (typeof en.ironPierces === 'boolean') e.ironPierces = en.ironPierces;
  if (typeof en.fervourCap === 'number') e.fervourCap = en.fervourCap;
  if (typeof en.tallyTax === 'number') e.tallyTax = en.tallyTax;
  if (typeof en.waxRefundScale === 'number') e.waxRefundScale = en.waxRefundScale;

  if (s.ghost) {
    const g = Object.create(GhostState.prototype) as GhostState;
    g.name = s.ghost.name;
    g.dominantTag = s.ghost.dominantTag;
    g.fed = s.ghost.fed ?? 0;
    g.discharges = s.ghost.discharges ?? 0;
    g.wicksDrainedTotal = s.ghost.wicksDrainedTotal ?? 0;
    g.relics = (s.ghost.relics ?? []).map(restoreRelic).filter((r): r is RelicInstance => r !== null);
    enc.ghost = g;
  } else {
    enc.ghost = null;
  }

  enc.rng.restore(s.rng);
  if (typeof s.rng.cosmeticState === 'number') enc.rng.cosmetic.state = s.rng.cosmeticState >>> 0;
  if (s.rulesConfig) enc.rulesConfig = { ...s.rulesConfig };
  enc.log = Array.isArray(s.log) ? s.log.map((l) => ({ ...l })) : [];
  enc.turn = s.turn ?? 0;
  enc.wicks = s.wicks ?? enc.wicks;
  enc.wicksMax = s.wicksMax ?? enc.wicksMax;
  if (Array.isArray(s.tallyNormal)) enc.tallyNormal = Int32Array.from(s.tallyNormal);
  if (Array.isArray(s.tallyPierce)) enc.tallyPierce = Int32Array.from(s.tallyPierce);
  if (typeof s.fervour === 'number') enc.fervour = s.fervour;
  enc.bloodFervourThisTurn = s.bloodFervourThisTurn ?? 0;
  enc.damageLastTurn = s.damageLastTurn ?? 0;
  enc.damageTotal = s.damageTotal ?? 0;
  enc.finished = Boolean(s.finished);
  enc.won = Boolean(s.won);
  if (typeof s.fervourEnabled === 'boolean') enc.fervourEnabled = s.fervourEnabled;
  if (typeof s.kindleEnabled === 'boolean') enc.kindleEnabled = s.kindleEnabled;
  if (typeof s.flatDepthBands === 'boolean') enc.flatDepthBands = s.flatDepthBands;
  if (typeof s.bloodGrantsFervour === 'boolean') enc.bloodGrantsFervour = s.bloodGrantsFervour;
  enc.setLastCascadeDepth(s.lastCascadeDepth ?? 0);
  if (typeof s.checkpointIndex === 'number') enc.checkpointIndex = s.checkpointIndex;
  return true;
}

export function cloneShopState(shop: ShopState): ShopState {
  return {
    shopIndex: shop.shopIndex,
    relicOffers: shop.relicOffers.map((o) => ({ ...o })),
    reagentOffers: shop.reagentOffers.map((o) => ({ ...o })),
    rerollsDone: shop.rerollsDone,
    banishesDone: shop.banishesDone,
    banishedIds: [...shop.banishedIds],
  };
}

export function sanitizeShopState(raw: unknown): ShopState | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<ShopState>;
  if (!Array.isArray(s.relicOffers) || !Array.isArray(s.reagentOffers)) return null;
  const clean = (list: ShopState['relicOffers'], kind: 'relic' | 'reagent') =>
    list
      .filter((o) => o && typeof o.id === 'string' && typeof o.cost === 'number')
      .map((o) => ({ kind, id: o.id, cost: o.cost, locked: Boolean(o.locked), sold: Boolean(o.sold) }));
  return {
    shopIndex: typeof s.shopIndex === 'number' ? s.shopIndex : 0,
    relicOffers: clean(s.relicOffers, 'relic'),
    reagentOffers: clean(s.reagentOffers, 'reagent'),
    rerollsDone: typeof s.rerollsDone === 'number' ? s.rerollsDone : 0,
    banishesDone: typeof s.banishesDone === 'number' ? s.banishesDone : 0,
    banishedIds: Array.isArray(s.banishedIds) ? s.banishedIds.filter((x) => typeof x === 'string') : [],
  };
}
