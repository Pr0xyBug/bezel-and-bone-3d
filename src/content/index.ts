// Bezel & Bone: The Reliquary Engine — Content Registry
// Loads all 72 relics, 10 enemies, 20 rules, 5 kits, 5 reagents, 6 shades, and 12 palettes.
import relicsJson from './data/relics.json';
import enemiesJson from './data/enemies.json';
import rulesJson from './data/rules.json';
import kitsJson from './data/kits.json';
import reagentsJson from './data/reagents.json';
import palettesJson from './data/palettes.json';
import shadesJson from './data/shades.json';
import {
  Cond,
  KindleMode,
  Op,
  Rarity,
  Rule,
  SIM,
  Scalar,
  Tag,
  Target,
  Tile,
  Trigger,
  type CondType,
  type EffectOpDef,
  type EnemyDef,
  type KindleModeType,
  type KitDef,
  type OpType,
  type PaletteDef,
  type RarityType,
  type ReagentDef,
  type RelicDef,
  type RuleDef,
  type RuleType,
  type ScalarType,
  type ShadeDef,
  type TagType,
  type TargetType,
  type TileType,
  type TriggerType,
  type Vec2i,
} from './types';

export * from './types';

export const FOOTPRINT_SHAPES: Record<string, readonly Vec2i[]> = {
  '1x1': [{ x: 0, y: 0 }],
  '1x2': [{ x: 0, y: 0 }, { x: 0, y: 1 }],
  '2x1': [{ x: 0, y: 0 }, { x: 1, y: 0 }],
  '1x3': [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 2 }],
  '3x1': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }],
  '1x4': [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 2 }, { x: 0, y: 3 }],
  '4x1': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }],
  '2x2': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }],
  'L3': [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }],
  'J4': [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }, { x: 0, y: 2 }],
  'L4': [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 2 }, { x: 1, y: 2 }],
  'T4': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }],
  'S4': [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }],
  'Z4': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
  'P5': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 0, y: 2 }],
  'T5': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }],
  'L5': [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 2 }, { x: 0, y: 3 }, { x: 1, y: 3 }],
};

const DIR_VECS: Record<string, Vec2i> = {
  DOWN: { x: 0, y: 1 },
  UP: { x: 0, y: -1 },
  RIGHT: { x: 1, y: 0 },
  LEFT: { x: -1, y: 0 },
};

function parseTile(name: string | null | undefined): TileType | -1 {
  if (!name) return -1;
  const v = (Tile as Record<string, TileType>)[name.toUpperCase()];
  return v !== undefined ? v : -1;
}

function parseRule(name: string | null | undefined): RuleType {
  if (!name) return Rule.NONE;
  const v = (Rule as Record<string, RuleType>)[name.toUpperCase()];
  return v !== undefined ? v : Rule.NONE;
}

function parseEffectOp(raw: Record<string, unknown>, defaultTrigger: TriggerType = Trigger.ON_DISCHARGE): EffectOpDef {
  const opName = String(raw.op ?? 'TALLY').toUpperCase();
  const trigName = String(raw.trigger ?? '').toUpperCase();
  const scalarName = String(raw.scalar ?? 'NONE').toUpperCase();
  const targetName = String(raw.target ?? 'MY_COLUMNS').toUpperCase();
  const condName = String(raw.cond ?? 'ALWAYS').toUpperCase();
  const doubleName = String(raw.double_when ?? 'NEVER').toUpperCase();
  return {
    op: ((Op as Record<string, OpType>)[opName] ?? Op.TALLY),
    trigger: trigName ? ((Trigger as Record<string, TriggerType>)[trigName] ?? defaultTrigger) : defaultTrigger,
    base: Number(raw.base ?? 0),
    scalar: ((Scalar as Record<string, ScalarType>)[scalarName] ?? Scalar.NONE),
    mult: Number(raw.mult ?? 1),
    div: Number(raw.div ?? 1),
    cap: Number(raw.cap ?? 0),
    capPerTurn: Number(raw.cap_per_turn ?? 0),
    every: Number(raw.every ?? 1),
    target: ((Target as Record<string, TargetType>)[targetName] ?? Target.MY_COLUMNS),
    cond: ((Cond as Record<string, CondType>)[condName] ?? Cond.ALWAYS),
    condValue: Number(raw.cond_value ?? 0),
    doubleWhen: ((Cond as Record<string, CondType>)[doubleName] ?? Cond.NEVER),
    tileFrom: typeof raw.tile_from === 'string' ? parseTile(raw.tile_from) : -1,
    tileTo: typeof raw.tile_to === 'string' ? parseTile(raw.tile_to) : -1,
    count: Number(raw.count ?? 1),
  };
}

/** Curated additional socket cells enabled when Expanded Rules (BZL-29..36) is toggled ON. */
export const EXPANDED_SOCKETS: Record<string, readonly Vec2i[]> = {
  brass_lectern: [{ x: 0, y: 0 }],
  stacked_choir: [{ x: 0, y: 1 }],
  iron_transept: [{ x: 1, y: 0 }],
  rood_screen: [{ x: 1, y: 0 }],
  seven_lamps: [{ x: 0, y: 0 }, { x: 2, y: 0 }],
  cabochon_censer: [{ x: 0, y: 0 }],
  the_red_bezel: [{ x: 0, y: 0 }],
  rime_cathedral: [{ x: 0, y: 1 }],
  sevenfold_candle: [{ x: 0, y: 1 }],
  the_paschal_stand: [{ x: 0, y: 0 }],
};

export function normalizeCells(cells: readonly Vec2i[]): Vec2i[] {
  if (cells.length === 0) return [];
  let minX = cells[0]!.x;
  let minY = cells[0]!.y;
  for (const c of cells) {
    if (c.x < minX) minX = c.x;
    if (c.y < minY) minY = c.y;
  }
  const out = cells.map((c) => ({ x: c.x - minX, y: c.y - minY }));
  out.sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
  return out;
}

export function rotateCells(cells: readonly Vec2i[], steps: number): Vec2i[] {
  const n = ((steps % 4) + 4) % 4;
  let cur = normalizeCells(cells);
  for (let i = 0; i < n; i++) {
    cur = normalizeCells(cur.map((c) => ({ x: -c.y, y: c.x })));
  }
  return cur;
}

export function deriveMaws(cells: readonly Vec2i[]): Vec2i[] {
  const set = new Set(cells.map((c) => `${c.x},${c.y}`));
  return cells.filter((c) => !set.has(`${c.x},${c.y - 1}`));
}

export function getSocketCells(def: RelicDef, expandedRules: boolean): readonly Vec2i[] {
  if (def.socketCells.length > 0) return def.socketCells;
  if (expandedRules && EXPANDED_SOCKETS[def.id]) return EXPANDED_SOCKETS[def.id]!;
  return [];
}

// Parse all 72 relics
export const RELICS: readonly RelicDef[] = (relicsJson as { relics: Array<Record<string, unknown>> }).relics.map((r) => {
  const fpId = String(r.footprint ?? '1x1');
  const footprint = FOOTPRINT_SHAPES[fpId] ?? FOOTPRINT_SHAPES['1x1']!;
  const rarity = Math.max(0, Math.min(3, Number(r.rarity ?? 0))) as RarityType;
  const tags = ((r.tags as string[] | undefined) ?? [])
    .map((t) => (Tag as Record<string, TagType>)[t.toUpperCase()])
    .filter((t): t is TagType => t !== undefined);
  const thirst = ((r.thirst as string[] | undefined) ?? [])
    .map((t) => parseTile(t))
    .filter((t): t is TileType => t >= 0);
  const effects = ((r.effects as Array<Record<string, unknown>> | undefined) ?? []).map((e) => parseEffectOp(e));
  const rawSockets = (r.socket_cells as Array<[number, number]> | undefined) ?? [];
  const socketCells: Vec2i[] = rawSockets.map(([x, y]) => ({ x, y }));

  const kindle = (r.kindle as Record<string, unknown> | undefined) ?? null;
  let kindleMode: KindleModeType = KindleMode.NONE;
  let kindleEvery = 1;
  let kindleCells: Vec2i[] = [];
  let kindleThresholdDelta = 0;
  let kindleCrack: EffectOpDef[] = [];
  let kindleTerminal: EffectOpDef[] = [];
  if (kindle) {
    const modeStr = String(kindle.mode ?? 'NONE').toUpperCase();
    kindleMode = modeStr === 'GROW' ? KindleMode.GROW : modeStr === 'SHRINK' ? KindleMode.SHRINK : KindleMode.NONE;
    kindleEvery = Number(kindle.every ?? 1);
    kindleThresholdDelta = Number(kindle.threshold_delta ?? 0);
    const rawDirs = (kindle.cells as string[] | undefined) ?? [];
    kindleCells = rawDirs.map((d) => DIR_VECS[d.toUpperCase()] ?? { x: 0, y: 1 });
    kindleCrack = ((kindle.crack as Array<Record<string, unknown>> | undefined) ?? []).map((e) => parseEffectOp(e, Trigger.ON_CRACK));
    kindleTerminal = ((kindle.terminal as Array<Record<string, unknown>> | undefined) ?? []).map((e) => parseEffectOp(e, Trigger.ON_DISCHARGE));
  }

  return {
    id: String(r.id),
    name: String(r.name),
    footprintId: fpId,
    footprint,
    socketCells,
    tags,
    sign: parseTile(r.sign as string | null),
    thirst,
    threshold: Number(r.threshold ?? 0),
    rarity,
    cost: SIM.RARITY_COST[rarity]!,
    inRunOnePool: Boolean(r.pool ?? true),
    text: String(r.text ?? ''),
    effects,
    kindleMode,
    kindleEvery,
    kindleCells,
    kindleThresholdDelta,
    kindleCrack,
    kindleTerminal,
  };
});

export const RELIC_BY_ID: ReadonlyMap<string, RelicDef> = new Map(RELICS.map((r) => [r.id, r]));

export function getRelic(id: string): RelicDef | undefined {
  return RELIC_BY_ID.get(id);
}

// Parse all 10 enemies
export const ENEMIES: readonly EnemyDef[] = (enemiesJson as { enemies: Array<Record<string, unknown>> }).enemies.map((e) => ({
  id: String(e.id),
  checkpoint: Number(e.checkpoint ?? 0),
  name: String(e.name),
  hp: Number(e.hp ?? 45),
  wicks: Number(e.wicks ?? 14),
  wardColumns: Number(e.ward_columns ?? 0),
  wardOpening: ((e.ward_opening as number[] | undefined) ?? []).map(Number),
  wardPeriod: Number(e.ward_period ?? SIM.WARD_SHIFT_PERIOD),
  siltCap: Number(e.silt_cap ?? 0),
  boardRows: Number(e.board_rows ?? SIM.BOARD_DEFAULT_ROWS),
  ghostSlot: Boolean(e.ghost_slot ?? false),
  rule: parseRule(e.rule as string | null),
  ruleVigil2: parseRule(e.rule_vigil2 as string | null),
  rulePool: ((e.rule_pool as string[] | undefined) ?? []).map(parseRule).filter((r) => r !== Rule.NONE),
  text: String(e.text ?? ''),
  opening: String(e.opening ?? ''),
}));

// Parse all 20 rules
export const RULES: readonly RuleDef[] = (rulesJson as { rules: Array<Record<string, unknown>> }).rules.map((r) => ({
  id: String(r.id),
  rule: parseRule(r.enum as string),
  name: String(r.name),
  text: String(r.text ?? ''),
  counter: String(r.counter ?? ''),
  earliestCheckpoint: Number(r.earliest_checkpoint ?? 4),
}));

export const RULE_BY_ENUM: ReadonlyMap<RuleType, RuleDef> = new Map(RULES.map((r) => [r.rule, r]));

// Parse all 5 kits
export const KITS: readonly KitDef[] = (kitsJson as { kits: Array<Record<string, unknown>> }).kits.map((k) => {
  const unlock = (k.unlock as Record<string, unknown> | undefined) ?? {};
  return {
    id: String(k.id),
    name: String(k.name),
    shelfRows: Number(k.shelf_rows ?? SIM.SHELF_START_ROWS),
    relics: ((k.relics as Array<Record<string, unknown>> | undefined) ?? []).map((rs) => ({
      id: String(rs.id),
      origin: (rs.origin as [number, number]) ?? [1, 1],
      rotation: Number(rs.rotation ?? 0),
    })),
    unlockText: String(unlock.text ?? 'Available'),
    circuit: String(k._circuit ?? ''),
  };
});

// Parse all 5 reagents
export const REAGENTS: readonly ReagentDef[] = (reagentsJson as { reagents: Array<Record<string, unknown>> }).reagents.map((r) => ({
  id: String(r.id),
  slug: String(r.slug),
  name: String(r.display_name),
  tile: Math.max(0, parseTile(String(r.tile))) as TileType,
  textSocketed: String(r.text_socketed ?? ''),
  textBedded: String(r.text_bedded ?? ''),
  textBridging: String(r.text_bridging ?? ''),
  socketThresholdDelta: Number(r.socket_threshold_delta ?? 0),
  socketTemperPerDischarge: Number(r.socket_temper_per_discharge ?? 0),
  socketDrownGrace: Number(r.socket_drown_grace ?? 0),
  socketWickPerDischarges: Number(r.socket_wick_per_discharges ?? 0),
  socketFervourPerDischarge: Number(r.socket_fervour_per_discharge ?? 0),
  bedWeight: Number(r.bed_weight ?? 4),
  bridgeChargeOnDrink: Number(r.bridge_charge_on_drink ?? 0),
  bridgeGrantsPierce: Boolean(r.bridge_grants_pierce ?? false),
  bridgeSiltRecede: Number(r.bridge_silt_recede ?? 0),
  bridgeWickOnMultiFire: Number(r.bridge_wick_on_multi_fire ?? 0),
  bridgeFervourPerFirer: Number(r.bridge_fervour_per_firer ?? 0),
}));

export const REAGENT_BY_ID: ReadonlyMap<string, ReagentDef> = new Map(REAGENTS.map((r) => [r.id, r]));

// Parse 6 shades (built-in ghost wakes for CP3/6/9)
export const SHADES: readonly ShadeDef[] = (shadesJson as { shades: Array<Record<string, unknown>> }).shades.map((s) => ({
  id: String(s.id ?? s.name ?? 'shade'),
  name: String(s.name ?? 'The Nameless Shade'),
  dominantTag: String(s.dominant_tag ?? 'BONE'),
  shelf: ((s.shelf as Array<Record<string, unknown>> | undefined) ?? []).map((item) => ({
    id: String(item.id),
    cells: ((item.cells as Array<[number, number]> | undefined) ?? []),
    rot: Number(item.rot ?? 0),
    threshold: item.threshold !== undefined ? Number(item.threshold) : undefined,
    temper: item.temper !== undefined ? Number(item.temper) : undefined,
  })),
}));

// Parse 12 cabinet palettes
export const PALETTES: readonly PaletteDef[] = (palettesJson as { palettes: Array<Record<string, unknown>> }).palettes.map((p, idx) => {
  const tilesArr = (p.tiles as string[] | undefined) ?? ['#E8E0CE', '#DCD2F0', '#F2B33D', '#7C93A8', '#8E2233'];
  return {
    id: String(p.id ?? `palette_${idx}`),
    name: String(p.name ?? `Finish ${idx + 1}`),
    tiles: {
      [Tile.BONE]: tilesArr[0] ?? '#E8E0CE',
      [Tile.SALT]: tilesArr[1] ?? '#DCD2F0',
      [Tile.WAX]: tilesArr[2] ?? '#F2B33D',
      [Tile.IRON]: tilesArr[3] ?? '#7C93A8',
      [Tile.BLOOD]: tilesArr[4] ?? '#8E2233',
    },
    accent: String(p.accent ?? p.brass ?? '#D6A854'),
    velvet: String(p.velvet ?? p.bg ?? '#1C2E24'),
  };
});

export function dailySeedForDate(dateStr?: string): number {
  const iso = dateStr ?? new Date().toISOString().slice(0, 10);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < iso.length; i++) {
    h ^= iso.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
