// Bezel & Bone: The Reliquary Engine — Core Vocabulary & Content Types
// Ported faithfully from Pr0xyBug/puzzle core/constants.gd (shipped 2D parity + optional Expanded Rules).

export const Tile = {
  BONE: 0,
  SALT: 1,
  WAX: 2,
  IRON: 3,
  BLOOD: 4,
} as const;
export type TileType = (typeof Tile)[keyof typeof Tile];
export const TILE_COUNT = 5;
export const TILE_NAMES = ['BONE', 'SALT', 'WAX', 'IRON', 'BLOOD'] as const;
export const TILE_COLORS: Record<TileType, string> = {
  [Tile.BONE]: '#E8E0CE',
  [Tile.SALT]: '#DCD2F0',
  [Tile.WAX]: '#F2B33D',
  [Tile.IRON]: '#7C93A8',
  [Tile.BLOOD]: '#8E2233',
};

export const Rarity = {
  COMMON: 0,
  UNCOMMON: 1,
  RARE: 2,
  RELIQUARY: 3,
} as const;
export type RarityType = (typeof Rarity)[keyof typeof Rarity];
export const RARITY_NAMES = ['COMMON', 'UNCOMMON', 'RARE', 'RELIQUARY'] as const;

export const Tag = {
  BONE: 0,
  WAX: 1,
  IRON: 2,
  SALT: 3,
  BLOOD: 4,
  PILLAR: 5,
  DEEP: 6,
  WIDE: 7,
  TALL: 8,
  HOLLOW: 9,
  GROWING: 10,
  WANING: 11,
} as const;
export type TagType = (typeof Tag)[keyof typeof Tag];
export const TAG_NAMES = [
  'BONE', 'WAX', 'IRON', 'SALT', 'BLOOD',
  'PILLAR', 'DEEP', 'WIDE', 'TALL', 'HOLLOW', 'GROWING', 'WANING',
] as const;

export const Trigger = {
  ON_DISCHARGE: 0,
  ON_DRINK: 1,
  ON_TURN_END: 2,
  ON_SILT_IN_MY_COLUMN: 3,
  ON_CASCADE_DEPTH: 4,
  ON_OVERFLOW_THROUGH_ME: 5,
  ON_CRACK: 6,
  ON_UNDROWN: 7,
} as const;
export type TriggerType = (typeof Trigger)[keyof typeof Trigger];

export const Op = {
  TALLY: 0,
  FERVOUR: 1,
  TEMPER: 2,
  WICK: 3,
  SILT: 4,
  SEDIMENT: 5,
  SPAWN_MOTE: 6,
  CONVERT_TILE: 7,
  DESTROY_SHAPE: 8,
  RAISE_PILLAR: 9,
  REWRITE_QUEUE: 10,
  GROW_SELF: 11,
  WANE_SELF: 12,
  RECHARGE: 13,
  PIERCE: 14,
} as const;
export type OpType = (typeof Op)[keyof typeof Op];

export const Target = {
  MY_COLUMNS: 0,
  MY_COLUMNS_PM1: 1,
  COLUMN_WITH_MOST: 2,
  WARDED_COLUMNS: 3,
  MY_DEPTH_BAND: 4,
  BOARD_ROW_FROM_BOTTOM: 5,
  DEEPEST_OCCUPIED_COLUMN: 6,
  ALL_COLUMNS: 7,
} as const;
export type TargetType = (typeof Target)[keyof typeof Target];

export const Scalar = {
  NONE: 0,
  CHARGE: 1,
  TEMPER: 2,
  MEMORY: 3,
  WEAR: 4,
  KINDLE: 5,
  FOOTPRINT_SIZE: 6,
  DISTINCT_COLUMNS: 7,
  CASCADE_DEPTH: 8,
  TILES_OF_TYPE_IN_MY_COLUMNS: 9,
  SILT_IN_MY_COLUMNS: 10,
  WICKS_REMAINING: 11,
  LIT_SOCKETS: 12,
} as const;
export type ScalarType = (typeof Scalar)[keyof typeof Scalar];

export const Cond = {
  ALWAYS: 0,
  NEVER: 1,
  ALL_MAWS_BAND_2_PLUS: 2,
  MY_COLUMN_HAD_SILT: 3,
  MY_COLUMN_SILT_ZERO: 4,
  SHELF_SILT_ZERO: 5,
  DEEPEST_CELL_BAND_3: 6,
  DISTINCT_COLUMNS_AT_LEAST: 7,
  WICKS_BELOW: 8,
  FOOTPRINT_SIZE_AT_MOST: 9,
  CASCADE_DEPTH_AT_LEAST: 10,
  LIT_SOCKETS_AT_LEAST: 11,
} as const;
export type CondType = (typeof Cond)[keyof typeof Cond];

export const Rule = {
  NONE: -1,
  ANTIPHON: 0,
  SEALED_CHOIR: 1,
  DRY_FONT: 2,
  NARROW_GATE: 3,
  GRINDING_MILL: 4,
  COLD_FORGE: 5,
  SHALLOW_BED: 6,
  FEVER: 7,
  WEIGHT: 8,
  BLIGHT: 9,
  CHOKE: 10,
  EVEN_HAND: 11,
  RUST: 12,
  THIN_AIR: 13,
  LONG_FAST: 14,
  STONE_MOUTH: 15,
  REVERSAL: 16,
  TALLY_TAX: 17,
  SIGHTLESS: 18,
  MIRROR: 19,
} as const;
export type RuleType = (typeof Rule)[keyof typeof Rule];
export const RULE_NAMES = [
  'ANTIPHON', 'SEALED_CHOIR', 'DRY_FONT', 'NARROW_GATE', 'GRINDING_MILL',
  'COLD_FORGE', 'SHALLOW_BED', 'FEVER', 'WEIGHT', 'BLIGHT',
  'CHOKE', 'EVEN_HAND', 'RUST', 'THIN_AIR', 'LONG_FAST',
  'STONE_MOUTH', 'REVERSAL', 'TALLY_TAX', 'SIGHTLESS', 'MIRROR',
] as const;

export const KindleMode = {
  NONE: 0,
  GROW: 1,
  SHRINK: 2,
} as const;
export type KindleModeType = (typeof KindleMode)[keyof typeof KindleMode];

// Authored simulation constants (exact parity with core/constants.gd)
export const SIM = {
  COLUMNS: 7,
  BOARD_MAX_ROWS: 10,
  BOARD_DEFAULT_ROWS: 8,
  BOARD_ONBOARDING_ROWS: 6,
  PILLAR_EXTRA_ROWS: 2,
  SHELF_START_ROWS: 3,
  SHELF_MAX_ROWS: 6,
  MATCH_MIN: 3,
  ANCHOR_MIN_LENGTH: 4,
  GRAINS_PER_SILT: 4,
  BLOOD_FLAT_CHARGE: 1,
  BLOOD_FERVOUR_PER_MOTE: 0.05,
  BLOOD_FERVOUR_CAP_PER_TURN: 0.30,
  CASCADE_MOTE_CAP: 6,
  CASCADE_ITERATION_CAP: 10,
  REFILL_BASE_WEIGHT: 10,
  SIGN_WEIGHT: 6,
  QUEUE_LENGTH: 3,
  QUEUE_LENGTH_ONBOARDING: 1,
  WICK_CAP: 24,
  LAST_WICKS: 3,
  CHECKPOINTS: 10,
  CHECKPOINT_WICKS: [14, 14, 16, 16, 16, 18, 18, 18, 18, 18] as const,
  CHECKPOINT_HP: [45, 85, 150, 260, 430, 670, 990, 1400, 1940, 2600] as const,
  CHECKPOINT_WARD_COLUMNS: [0, 0, 1, 2, 2, 2, 3, 3, 3, 3] as const,
  CHECKPOINT_SILT_CAP: [0, 0, 1, 1, 2, 2, 3, 3, 4, 4] as const,
  CHECKPOINT_BOARD_ROWS: [6, 8, 8, 8, 8, 8, 8, 8, 8, 8] as const,
  CHECKPOINT_ANCHOR: [false, true, true, true, true, true, true, true, true, true] as const,
  CHECKPOINT_FERVOUR: [false, false, true, true, true, true, true, true, true, true] as const,
  CHECKPOINT_KINDLE: [false, false, false, true, true, true, true, true, true, true] as const,
  CHECKPOINT_QUEUE_LENGTH: [1, 3, 3, 3, 3, 3, 3, 3, 3, 3] as const,
  CHECKPOINT_FLAT_BANDS: [true, false, false, false, false, false, false, false, false, false] as const,
  WARD_SHIFT_PERIOD: 3,
  MERCY_P_EARLY: 0.30,
  MERCY_P_MID: 0.20,
  MERCY_P_LATE: 0.12,
  TITHE_AFTER_CHECKPOINT: [14, 14, 16, 12, 13, 14, 24, 15, 17] as const,
  OVERKILL_TITHE_PER_WICK: 1,
  OVERKILL_TITHE_CAP: 6,
  SELL_BACK_TITHE: 2,
  GHOST_CLEAR_TITHE: 4,
  REAGENT_COST: 3,
  RARITY_COST: [4, 7, 12, 18] as const,
  SHELF_ROW_COST: [12, 20, 32] as const,
  SHOP_RELIC_SLOTS: 5,
  SHOP_REAGENT_SLOTS: 2,
  REROLL_COST_EARLY: 1,
  REROLL_COST_LATE: 2,
  REROLL_ESCALATES_AFTER: 3,
  BANISH_COST_FIRST: 0,
  BANISH_COST_LATER: 2,
  SHOP_RARITY_WEIGHTS: [
    80, 20, 0, 0,
    80, 20, 0, 0,
    60, 33, 7, 0,
    60, 33, 7, 0,
    42, 38, 18, 2,
    42, 38, 18, 2,
    28, 38, 28, 6,
    28, 38, 28, 6,
    15, 35, 38, 12,
  ] as const,
  VIGILS: 7,
  VIGIL2_RULE_FIRST_CP: 2,
  VIGIL4_WARD_FROM_CP: 3,
  VIGIL7_STACK_FROM_CP: 5,
} as const;

export interface Vec2i {
  readonly x: number;
  readonly y: number;
}

export interface SwapMove {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface EffectOpDef {
  readonly op: OpType;
  readonly trigger: TriggerType;
  readonly base: number;
  readonly scalar: ScalarType;
  readonly mult: number;
  readonly div: number;
  readonly cap: number;
  readonly capPerTurn: number;
  readonly every: number;
  readonly target: TargetType;
  readonly cond: CondType;
  readonly condValue: number;
  readonly doubleWhen: CondType;
  readonly tileFrom: number;
  readonly tileTo: number;
  readonly count: number;
}

export interface RelicDef {
  readonly id: string;
  readonly name: string;
  readonly footprintId: string;
  readonly footprint: readonly Vec2i[];
  readonly socketCells: readonly Vec2i[];
  readonly tags: readonly TagType[];
  readonly sign: TileType | -1;
  readonly thirst: readonly TileType[];
  readonly threshold: number;
  readonly rarity: RarityType;
  readonly cost: number;
  readonly inRunOnePool: boolean;
  readonly text: string;
  readonly effects: readonly EffectOpDef[];
  readonly kindleMode: KindleModeType;
  readonly kindleEvery: number;
  readonly kindleCells: readonly Vec2i[];
  readonly kindleThresholdDelta: number;
  readonly kindleCrack: readonly EffectOpDef[];
  readonly kindleTerminal: readonly EffectOpDef[];
}

export interface EnemyDef {
  readonly id: string;
  readonly checkpoint: number;
  readonly name: string;
  readonly hp: number;
  readonly wicks: number;
  readonly wardColumns: number;
  readonly wardOpening: readonly number[];
  readonly wardPeriod: number;
  readonly siltCap: number;
  readonly boardRows: number;
  readonly ghostSlot: boolean;
  readonly rule: RuleType;
  readonly ruleVigil2: RuleType;
  readonly rulePool: readonly RuleType[];
  readonly text: string;
  readonly opening: string;
}

export interface RuleDef {
  readonly id: string;
  readonly rule: RuleType;
  readonly name: string;
  readonly text: string;
  readonly counter: string;
  readonly earliestCheckpoint: number;
}

export interface KitRelicSpec {
  readonly id: string;
  readonly origin: readonly [number, number]; // 1-based [col, row] in kits.json
  readonly rotation: number;
}

export interface KitDef {
  readonly id: string;
  readonly name: string;
  readonly shelfRows: number;
  readonly relics: readonly KitRelicSpec[];
  readonly unlockText: string;
  readonly circuit: string;
}

export interface ReagentDef {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly tile: TileType;
  readonly textSocketed: string;
  readonly textBedded: string;
  readonly textBridging: string;
  readonly socketThresholdDelta: number;
  readonly socketTemperPerDischarge: number;
  readonly socketDrownGrace: number;
  readonly socketWickPerDischarges: number;
  readonly socketFervourPerDischarge: number;
  readonly bedWeight: number;
  readonly bridgeChargeOnDrink: number;
  readonly bridgeGrantsPierce: boolean;
  readonly bridgeSiltRecede: number;
  readonly bridgeWickOnMultiFire: number;
  readonly bridgeFervourPerFirer: number;
}

export interface ShadeRelicSpec {
  readonly id: string;
  readonly cells: readonly (readonly [number, number])[];
  readonly rot: number;
  readonly threshold?: number;
  readonly temper?: number;
}

export interface ShadeDef {
  readonly id: string;
  readonly name: string;
  readonly dominantTag: string;
  readonly shelf: readonly ShadeRelicSpec[];
}

export interface PaletteDef {
  readonly id: string;
  readonly name: string;
  readonly tiles: Record<TileType, string>;
  readonly accent: string;
  readonly velvet: string;
}

export interface RulesConfig {
  /** Default false = shipped 2D parity (BZL-29..36). True enables Wax 4/5 wick refund, expanded sockets, and memory/cascade payoffs. */
  readonly expandedRules: boolean;
}

export function depthBand(shelfRow: number): number {
  return Math.floor(shelfRow / 2) + 1;
}

export function siltCapForRows(shelfRows: number): number {
  return Math.max(0, shelfRows - 2);
}

export function mercyPForCheckpoint(cpIndex: number): number {
  if (cpIndex < 3) return SIM.MERCY_P_EARLY;
  if (cpIndex < 7) return SIM.MERCY_P_MID;
  return SIM.MERCY_P_LATE;
}

export function shopRarityWeight(shopIndex: number, rarity: RarityType): number {
  const s = Math.max(0, Math.min(SIM.CHECKPOINTS - 2, shopIndex));
  return SIM.SHOP_RARITY_WEIGHTS[s * 4 + rarity]!;
}

export function rerollCost(rerollsDone: number): number {
  return rerollsDone < SIM.REROLL_ESCALATES_AFTER ? SIM.REROLL_COST_EARLY : SIM.REROLL_COST_LATE;
}

export function banishCost(banishesDone: number): number {
  return banishesDone <= 0 ? SIM.BANISH_COST_FIRST : SIM.BANISH_COST_LATER;
}

export function colLabel(col: number): string {
  return `c${col + 1}`;
}

export function shelfLabel(row: number): string {
  return `S${row + 1}`;
}
