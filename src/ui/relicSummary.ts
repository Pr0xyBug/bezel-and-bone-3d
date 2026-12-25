// Deterministic mechanical rule formatter for Relics & Reagents (BB-G04)
import {
  Cond,
  Op,
  Scalar,
  TILE_NAMES,
  Target,
  Trigger,
  type EffectOpDef,
  type RelicDef,
  type TileType,
} from '../content/types';

function tileName(t: number): string {
  return t >= 0 && t < TILE_NAMES.length ? TILE_NAMES[t as TileType]! : 'ANY';
}

function triggerLabel(tr: number, every: number): string {
  const base = (() => {
    switch (tr) {
      case Trigger.ON_DISCHARGE: return 'On Discharge';
      case Trigger.ON_DRINK: return 'On Drink';
      case Trigger.ON_TURN_END: return 'Turn End';
      case Trigger.ON_SILT_IN_MY_COLUMN: return 'On Silt';
      case Trigger.ON_CASCADE_DEPTH: return 'On Cascade 2+';
      case Trigger.ON_CRACK: return 'On Crack';
      case Trigger.ON_UNDROWN: return 'On Undrown';
      default: return 'Passive';
    }
  })();
  return every > 1 ? `${base} (every ${every})` : base;
}

function scalarLabel(sc: number, tileFrom: number): string {
  switch (sc) {
    case Scalar.CHARGE: return 'Charge';
    case Scalar.TEMPER: return 'Temper';
    case Scalar.MEMORY: return 'Memory';
    case Scalar.WEAR: return 'Wear';
    case Scalar.KINDLE: return 'Kindle';
    case Scalar.FOOTPRINT_SIZE: return 'Cells';
    case Scalar.DISTINCT_COLUMNS: return 'Cols';
    case Scalar.CASCADE_DEPTH: return 'Cascade';
    case Scalar.TILES_OF_TYPE_IN_MY_COLUMNS: return `${tileName(tileFrom)} in col`;
    case Scalar.SILT_IN_MY_COLUMNS: return 'Silt in col';
    case Scalar.WICKS_REMAINING: return 'Wicks';
    case Scalar.LIT_SOCKETS: return 'Lit Sockets';
    default: return '';
  }
}

function condLabel(cond: number, val: number): string {
  switch (cond) {
    case Cond.ALL_MAWS_BAND_2_PLUS: return 'if Band ≥ ×2';
    case Cond.MY_COLUMN_HAD_SILT: return 'if col had Silt';
    case Cond.MY_COLUMN_SILT_ZERO: return 'if col Silt = 0';
    case Cond.SHELF_SILT_ZERO: return 'if Shelf Silt = 0';
    case Cond.DEEPEST_CELL_BAND_3: return 'if in Band ×3';
    case Cond.DISTINCT_COLUMNS_AT_LEAST: return `if ≥${val} cols`;
    case Cond.WICKS_BELOW: return `if Wicks < ${val}`;
    case Cond.FOOTPRINT_SIZE_AT_MOST: return `if ≤${val} cells`;
    case Cond.CASCADE_DEPTH_AT_LEAST: return `if Cascade ≥${val}`;
    case Cond.LIT_SOCKETS_AT_LEAST: return `if ≥${val} sockets`;
    default: return '';
  }
}

function targetLabel(tgt: number): string {
  switch (tgt) {
    case Target.MY_COLUMNS_PM1: return 'adj cols';
    case Target.WARDED_COLUMNS: return 'Warded cols';
    case Target.ALL_COLUMNS: return 'all cols';
    case Target.COLUMN_WITH_MOST: return 'richest col';
    case Target.MY_DEPTH_BAND: return 'same band';
    case Target.DEEPEST_OCCUPIED_COLUMN: return 'deepest col';
    default: return '';
  }
}

function amountExpr(op: EffectOpDef): string {
  const sc = scalarLabel(op.scalar, op.tileFrom);
  const parts: string[] = [];
  if (op.base !== 0 || !sc) parts.push(`${op.base}`);
  if (sc) {
    const coeff = op.div > 1 ? `${op.mult}/${op.div}` : (op.mult !== 1 ? `${op.mult}×` : '');
    parts.push(`${coeff}${sc}`);
  }
  let expr = parts.join(' + ');
  if (op.cap > 0) expr += ` (max ${op.cap})`;
  return expr;
}

export function formatEffectOp(op: EffectOpDef): string {
  const trig = triggerLabel(op.trigger, op.every);
  const amt = amountExpr(op);
  const tgt = targetLabel(op.target);
  const tgtSuffix = tgt ? ` (${tgt})` : '';
  const body = (() => {
    switch (op.op) {
      case Op.TALLY: return `+${amt} Tally${tgtSuffix}`;
      case Op.PIERCE:
        // BB-G17: a zero-base pierce with no scalar is the Ward-piercing keyword, not "+0".
        if (op.base === 0 && (op.scalar === Scalar.NONE || !scalarLabel(op.scalar, op.tileFrom))) {
          return `Pierces Ward${tgtSuffix}`;
        }
        return `+${amt} Piercing Tally${tgtSuffix}`;
      case Op.FERVOUR: return `+${op.base > 2 ? (op.base / 100).toFixed(2) : amt} Fervour`;
      case Op.TEMPER: return `+${amt} Temper`;
      case Op.WICK: return `${op.base >= 0 ? '+' : ''}${amt} Wick`;
      case Op.SILT: return op.base < 0 ? `Scour ${Math.abs(op.base)} Silt${tgtSuffix}` : `+${amt} Silt${tgtSuffix}`;
      case Op.SEDIMENT: return op.base < 0 ? `Clear ${Math.abs(op.base)} Grains${tgtSuffix}` : `+${amt} Grains${tgtSuffix}`;
      case Op.SPAWN_MOTE: return `Spawn ${op.count || amt} ${tileName(op.tileTo)} shard${tgtSuffix}`;
      case Op.CONVERT_TILE: return `Convert ${op.count || amt} tile to ${tileName(op.tileTo)}${tgtSuffix}`;
      case Op.RAISE_PILLAR: return `Raise col +1 row${tgtSuffix}`;
      case Op.GROW_SELF: return 'Grow +1 cell';
      case Op.WANE_SELF: return 'Shrink -1 cell';
      case Op.RECHARGE: return `+${amt} Charge to others${tgtSuffix}`;
      case Op.DESTROY_SHAPE: return `Shatter ${op.count || amt} tile${tgtSuffix}`;
      case Op.REWRITE_QUEUE: return `Queue ${op.count || amt} ${tileName(op.tileTo)}${tgtSuffix}`;
      default: return `Effect ${amt}`;
    }
  })();
  const cond = condLabel(op.cond, op.condValue);
  const dbl = condLabel(op.doubleWhen, op.condValue);
  const extras = [cond, dbl ? `2× ${dbl}` : ''].filter(Boolean).join('; ');
  return `${trig}: ${body}${extras ? ` [${extras}]` : ''}`;
}

export function formatRelicMechanics(def: RelicDef): string {
  if (def.effects.length === 0) {
    if (def.sign >= 0) return `Hollow sleeve: converts falling shards into ${tileName(def.sign)}.`;
    return 'Passive reliquary artifact.';
  }
  return def.effects.map(formatEffectOp).join(' · ');
}
