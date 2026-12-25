// Maps a resolved turn (TurnOutcome + before/after snapshots) onto HomeAI Audio cues with cascade-timed scheduling.
import type { TurnOutcome } from '../sim/encounter';
import type { RelicInstance } from '../sim/shelf';
import type { CueId, ReliquaryAudio } from './manager';

export interface RelicSnap {
  uid: number;
  cells: number;
  cracked: boolean;
  drowned: boolean;
}

export interface TurnSnap {
  relics: RelicSnap[];
  ward: string;
  wicks: number;
  hp: number;
  logLen: number;
  reagentsFused: number;
}

export function snapshotRelics(relics: readonly RelicInstance[], turn: number, isDrowned: (r: RelicInstance, t: number) => boolean): RelicSnap[] {
  return relics.map((r) => ({ uid: r.uid, cells: r.footprintLive.length, cracked: r.cracked, drowned: isDrowned(r, turn) }));
}

const POP: CueId[] = ['tile_pop_bone', 'tile_pop_salt', 'tile_pop_wax', 'tile_pop_iron', 'tile_pop_blood'];
const DRINK: CueId[] = ['relic_drink_c', 'relic_drink_d', 'relic_drink_e', 'relic_drink_f', 'relic_drink_g'];

export function playTurnCues(
  audio: ReliquaryAudio,
  outcome: TurnOutcome,
  before: TurnSnap,
  after: TurnSnap,
  afterLog: readonly { text: string }[],
  relicRow: (uid: number) => number,
  ghost: boolean,
): void {
  audio.playCue('tile_swap');

  // Clears: 8-step rising harmonic cascade ladder, coloured by dominant tile & scaled by match size (3 vs 4 vs 5+).
  const steps = outcome.steps.filter((s) => s.cleared.length > 0);
  steps.forEach((s, i) => {
    const counts = [0, 0, 0, 0, 0];
    for (const c of s.cleared) if (c.tile >= 0 && c.tile < 5) counts[c.tile]!++;
    let best = 0;
    for (let t = 1; t < 5; t++) if (counts[t]! > counts[best]!) best = t;
    const delay = 0.06 + i * 0.13;
    audio.playCascadeStep(i, s.cleared.length, POP[best]!, { delay });
    if (i > 0) audio.playCue('tile_fall', { delay: delay + 0.05 });
  });
  const deepest = steps.reduce((m, s) => Math.max(m, s.step), 0);
  const cascadeEnd = 0.06 + steps.length * 0.13;
  if (deepest >= 6) audio.playCue('cascade_perfected', { delay: cascadeEnd });
  else if (deepest >= 4) audio.playCue('cascade_bound', { delay: cascadeEnd });
  else if (deepest >= 2) audio.playCue('cascade_severed', { delay: cascadeEnd });
  if (steps.length > 0) {
    audio.playCue('tile_refill', { delay: cascadeEnd + 0.05 });
    // Weight-tiered tile touchdown clack timed with gravity drop settle (Salt=light, Bone/Wax=med, Iron/Blood=heavy)
    const lastStep = steps[steps.length - 1]!;
    const lastTile = lastStep.cleared[0]?.tile ?? 0;
    const dropCue: CueId = lastTile === 1 ? 'tile_drop_light' : (lastTile === 3 || lastTile === 4) ? 'tile_drop_heavy' : 'tile_drop_med';
    audio.playCue(dropCue, { delay: cascadeEnd + 0.19 });
    // High cascade / big match combo flourish
    if (deepest >= 3 || steps.some((s) => s.cleared.length >= 5)) {
      audio.playCue('combo_flourish', { delay: cascadeEnd + 0.02 });
    }
  }

  // Shards through the brass lip and into the shelf.
  const shardStart = cascadeEnd + 0.1;
  if (outcome.batches.length > 0) audio.playCue('mote_spawn', { delay: shardStart - 0.06 });
  if (outcome.batches.some((b) => b.anchored)) audio.playCue('anchor_redirect', { delay: shardStart });
  let k = 0;
  for (const ev of outcome.moteEvents.slice(0, 14)) {
    const d = shardStart + k * 0.07;
    k++;
    audio.playCue('mote_fall_through_lip', { delay: d });
    if (ev.outcome === 'drunk') {
      const row = ev.targetRelicUid !== undefined ? relicRow(ev.targetRelicUid) : (ev.row ?? 0);
      const note = DRINK[Math.max(0, Math.min(4, row))]!;
      audio.playCue(note, { delay: d + 0.22 });
    } else if (ev.outcome === 'ghost') {
      audio.playCue('ghost_drink', { delay: d + 0.22 });
    } else if (ev.outcome === 'overflow') {
      audio.playCue('mote_bounce_overflow', { delay: d + 0.2 });
      audio.playCue('mote_land_sediment', { delay: d + 0.36 });
    } else if (ev.outcome === 'scour_silt' || ev.outcome === 'scour_grain') {
      audio.playCue('salt_scour', { delay: d + 0.22 });
    }
  }

  const settle = shardStart + Math.min(14, outcome.moteEvents.length) * 0.07 + 0.4;
  outcome.dischargedRelicUids.slice(0, 4).forEach((uid, i) => {
    audio.playCue('relic_full', { delay: settle + i * 0.08 });
    audio.playCue(ghost ? 'ghost_discharge' : 'relic_discharge', {
      delay: settle + 0.1 + i * 0.12,
      pitch: Math.pow(2, i / 12), // +1 semitone per discharge in the chain
    });
    void uid;
  });
  if (outcome.ghostDischarges > 0 && !ghost) audio.playCue('ghost_discharge', { delay: settle + 0.1 });
  if (outcome.ghostDischarges > 0 && ghost && outcome.dischargedRelicUids.length === 0) audio.playCue('ghost_discharge', { delay: settle + 0.1 });

  if (outcome.damageDealt > 0) {
    audio.playCue('enemy_hit', { delay: settle + 0.28, gain: Math.min(1.1, 0.85 + outcome.damageDealt / 70) });
    audio.playCue('damage_resolve', { delay: settle + 0.31, gain: Math.min(1.15, 0.8 + outcome.damageDealt / 60) });
    audio.playCue('enemy_crack', { delay: settle + 0.38 });
  }
  if (after.ward !== before.ward || (outcome.wardedLoss === 0 && outcome.damageDealt > 0 && before.ward.length > 0)) {
    audio.playCue('ward_shatter', { delay: settle + 0.26 });
  }
  if (outcome.siltAddedCols.length > 0) audio.playCue('silt_compact', { delay: settle + 0.3 });

  // Relic growth / waning / cracking / drowning from before-after snapshots.
  const prev = new Map(before.relics.map((r) => [r.uid, r]));
  let grew = false;
  let waned = false;
  let cracked = false;
  let drowned = false;
  let undrowned = false;
  for (const r of after.relics) {
    const p = prev.get(r.uid);
    if (!p) continue;
    if (r.cells > p.cells) grew = true;
    if (r.cells < p.cells) waned = true;
    if (r.cracked && !p.cracked) cracked = true;
    if (r.drowned && !p.drowned) drowned = true;
    if (!r.drowned && p.drowned) undrowned = true;
  }
  if (grew) audio.playCue('kindle_grow', { delay: settle + 0.45 });
  if (waned) audio.playCue('kindle_wane', { delay: settle + 0.45 });
  if (cracked) audio.playCue('kindle_crack', { delay: settle + 0.5 });
  if (drowned) audio.playCue('relic_drown', { delay: settle + 0.5 });
  if (undrowned) audio.playCue('relic_undrown', { delay: settle + 0.5 });
  if (after.reagentsFused > before.reagentsFused) audio.playCue('reagent_fuse', { delay: settle + 0.5 });
  if (after.ward !== before.ward) audio.playCue('ward_shift', { delay: settle + 0.55 });

  const newLog = afterLog.slice(before.logLen).map((l) => l.text);
  if (newLog.some((t) => t.startsWith('RESHUFFLE'))) audio.playCue('reshuffle', { delay: settle });
  if (newLog.some((t) => t.startsWith('WAX REFUND'))) audio.playCue('wick_refund', { delay: settle + 0.2 });
  if (newLog.some((t) => t.includes('hollow') || t.includes('HOLLOW'))) audio.playCue('hollow_transform', { delay: shardStart + 0.2 });

  // Candle wick burn.
  if (after.wicks < before.wicks && !outcome.lost) {
    audio.playCue(after.wicks <= 3 ? 'wick_tick_last' : 'wick_tick', { delay: settle + 0.6 });
  }

  if (outcome.won) {
    audio.playCue('enemy_defeat', { delay: settle + 0.7 });
    audio.playCue('checkpoint_clear', { delay: settle + 0.9 });
    audio.playCue('mus_victory_sting', { delay: settle + 0.9 });
  } else if (outcome.lost) {
    audio.playCue('candle_out', { delay: settle + 0.6 });
    audio.playCue('mus_defeat_sting', { delay: settle + 0.8 });
  }
}
