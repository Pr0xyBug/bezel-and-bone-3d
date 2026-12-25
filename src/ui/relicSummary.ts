// Concise, plain-English relic mechanics formatter (Balatro / Slay the Spire clarity).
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
  return t >= 0 && t < TILE_NAMES.length ? TILE_NAMES[t as TileType]! : 'Any';
}

function triggerLabel(tr: number, every: number): string {
  const base = (() => {
    switch (tr) {
      case Trigger.ON_DISCHARGE: return 'On fire';
      case Trigger.ON_DRINK: return 'On charge';
      case Trigger.ON_TURN_END: return 'End of turn';
      case Trigger.ON_SILT_IN_MY_COLUMN: return 'When Silt rises';
      case Trigger.ON_CASCADE_DEPTH: return 'On cascade ×2+';
      case Trigger.ON_CRACK: return 'When cracked';
      case Trigger.ON_UNDROWN: return 'When cleared of Silt';
      default: return 'Passive';
    }
  })();
  return every > 1 ? `${base} (every ${every})` : base;
}

function scalarLabel(sc: number, tileFrom: number): string {
  switch (sc) {
    case Scalar.CHARGE: return 'charge';
    case Scalar.TEMPER: return 'Temper';
    case Scalar.MEMORY: return 'streak';
    case Scalar.WEAR: return 'times fired';
    case Scalar.KINDLE: return 'growth';
    case Scalar.FOOTPRINT_SIZE: return 'relic size';
    case Scalar.DISTINCT_COLUMNS: return 'columns spanned';
    case Scalar.CASCADE_DEPTH: return 'cascade';
    case Scalar.TILES_OF_TYPE_IN_MY_COLUMNS: return `${tileName(tileFrom)} in col`;
    case Scalar.SILT_IN_MY_COLUMNS: return 'Silt in col';
    case Scalar.WICKS_REMAINING: return 'Candle turns';
    case Scalar.LIT_SOCKETS: return 'socketed reagents';
    default: return '';
  }
}

function condLabel(cond: number, val: number): string {
  switch (cond) {
    case Cond.ALL_MAWS_BAND_2_PLUS: return 'in Row S3+';
    case Cond.MY_COLUMN_HAD_SILT: return 'if col has Silt';
    case Cond.MY_COLUMN_SILT_ZERO: return 'if col has no Silt';
    case Cond.SHELF_SILT_ZERO: return 'if shelf has no Silt';
    case Cond.DEEPEST_CELL_BAND_3: return 'in Row S5+';
    case Cond.DISTINCT_COLUMNS_AT_LEAST: return `if ≥${val} cols`;
    case Cond.WICKS_BELOW: return `if Candle < ${val}`;
    case Cond.FOOTPRINT_SIZE_AT_MOST: return `if ≤${val} cells`;
    case Cond.CASCADE_DEPTH_AT_LEAST: return `if cascade ≥ ×${val}`;
    case Cond.LIT_SOCKETS_AT_LEAST: return `if ≥${val} reagents`;
    default: return '';
  }
}

function targetLabel(tgt: number): string {
  switch (tgt) {
    case Target.MY_COLUMNS_PM1: return 'neighbor cols';
    case Target.WARDED_COLUMNS: return 'Warded cols';
    case Target.ALL_COLUMNS: return 'all cols';
    case Target.COLUMN_WITH_MOST: return 'fullest col';
    case Target.MY_DEPTH_BAND: return 'same row band';
    case Target.DEEPEST_OCCUPIED_COLUMN: return 'deepest col';
    default: return '';
  }
}

function amountExpr(op: EffectOpDef): string {
  const sc = scalarLabel(op.scalar, op.tileFrom);
  const parts: string[] = [];
  if (op.base !== 0 || !sc) parts.push(`${op.base}`);
  if (sc) {
    const coeff = op.div > 1 ? `${op.mult}/${op.div} ` : (op.mult !== 1 ? `${op.mult}× ` : '');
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
      case Op.TALLY: return `Deal ${amt} damage${tgtSuffix}`;
      case Op.PIERCE:
        // BB-G17: a zero-base pierce with no scalar is the Ward-piercing keyword, not "+0".
        if (op.base === 0 && (op.scalar === Scalar.NONE || !scalarLabel(op.scalar, op.tileFrom))) {
          return `Pierces Ward${tgtSuffix}`;
        }
        return `Deal ${amt} damage (Pierces Ward)${tgtSuffix}`;
      case Op.FERVOUR: return `+${op.base > 2 ? (op.base / 100).toFixed(2) : amt} Fervour`;
      case Op.TEMPER: return `+${amt} Temper`;
      case Op.WICK: return `${op.base >= 0 ? '+' : ''}${amt} Candle`;
      case Op.SILT: return op.base < 0 ? `Clear ${Math.abs(op.base)} Silt${tgtSuffix}` : `+${amt} Silt${tgtSuffix}`;
      case Op.SEDIMENT: return op.base < 0 ? `Clear ${Math.abs(op.base)} Sediment${tgtSuffix}` : `+${amt} Sediment${tgtSuffix}`;
      case Op.SPAWN_MOTE: return `Drop ${op.count || amt} ${tileName(op.tileTo)} tile${tgtSuffix}`;
      case Op.CONVERT_TILE: return `Turn ${op.count || amt} tile into ${tileName(op.tileTo)}${tgtSuffix}`;
      case Op.RAISE_PILLAR: return `Expand col +1 row${tgtSuffix}`;
      case Op.GROW_SELF: return 'Grows +1 cell';
      case Op.WANE_SELF: return 'Shrinks -1 cell';
      case Op.RECHARGE: return `+${amt} charge to others${tgtSuffix}`;
      case Op.DESTROY_SHAPE: return `Clear ${op.count || amt} tile${tgtSuffix}`;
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
    if (def.sign >= 0) return `Hollow sleeve: turns falling tiles into ${tileName(def.sign)}.`;
    return 'Passive relic.';
  }
  return def.effects.map(formatEffectOp).join(' · ');
}
