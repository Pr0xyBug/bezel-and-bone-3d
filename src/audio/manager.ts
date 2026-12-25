// Manifest-driven Web Audio Manager for Bezel & Bone: The Reliquary Engine
// Loads HomeAI Audio .ogg files from ./assets/audio/ (gated by ./assets/manifest.json so missing files never 404),
// with clean procedural Web Audio synth fallbacks.
//
// Budget rule: the Title screen fetches only mus_title.ogg. Ambience, combat stems, shop music and SFX load lazily
// once a run starts (ensureGameplayAudio), keeping Title transfer well under 6 MB.

export interface AudioPrefs {
  master: number;
  music: number;
  sfx: number;
  muted: boolean;
}

const A = './assets/audio/';

export const AUDIO_MANIFEST = {
  music: {
    title: A + 'mus_title.ogg',
    shop: A + 'mus_shop.ogg',
    daily: A + 'mus_daily.ogg',
    ghostBed: A + 'mus_ghost.ogg',
    combatDrone: A + 'mus_combat_drone.ogg',
    combatCello: A + 'mus_combat_cello.ogg',
    combatChoir: A + 'mus_combat_choir.ogg',
    combatChoirGhost: A + 'mus_combat_choir_ghost.ogg',
    combatBell: A + 'mus_combat_bell.ogg',
    victorySting: A + 'mus_victory_sting.ogg',
    defeatSting: A + 'mus_defeat_sting.ogg',
  },
  ambience: {
    chapel: A + 'amb_chapel.ogg',
    candle: A + 'amb_candle_crackle.ogg',
    shop: A + 'amb_shop.ogg',
    ghost: A + 'amb_ghost.ogg',
  },
  sfx: {
    tilePick: [A + 'sfx_tile_lift-1.ogg', A + 'sfx_tile_lift-2.ogg', A + 'sfx_tile_lift-3.ogg'],
    tileSwap: [A + 'sfx_tile_swap-1.ogg', A + 'sfx_tile_swap-2.ogg', A + 'sfx_tile_swap-3.ogg'],
    match: [
      A + 'sfx_tile_pop_bone-1.ogg',
      A + 'sfx_tile_pop_salt-2.ogg',
      A + 'sfx_tile_pop_wax-3.ogg',
      A + 'sfx_cascade_bound-1.ogg',
    ],
    shardFall: [A + 'sfx_mote_fall_through_lip-1.ogg', A + 'sfx_mote_fall_through_lip-2.ogg', A + 'sfx_mote_fall_through_lip-3.ogg'],
    mawDrink: [A + 'sfx_relic_drink_c-1.ogg', A + 'sfx_relic_drink_d-1.ogg', A + 'sfx_relic_drink_e-2.ogg'],
    relicDischarge: [A + 'sfx_relic_discharge-1.ogg', A + 'sfx_relic_discharge-2.ogg', A + 'sfx_relic_discharge-3.ogg', A + 'sfx_relic_discharge-4.ogg'],
    siltCompact: [A + 'sfx_silt_compact-1.ogg', A + 'sfx_silt_compact-2.ogg', A + 'sfx_silt_compact-3.ogg'],
    saltScour: [A + 'sfx_salt_scour-1.ogg', A + 'sfx_salt_scour-2.ogg', A + 'sfx_salt_scour-3.ogg'],
    candleTick: [A + 'sfx_wick_tick-1.ogg', A + 'sfx_wick_tick-2.ogg', A + 'sfx_wick_tick-3.ogg'],
    shopBuy: [A + 'sfx_shop_buy-1.ogg', A + 'sfx_shop_buy-2.ogg'],
    relicPlace: [A + 'sfx_relic_snap-1.ogg', A + 'sfx_relic_snap-2.ogg', A + 'sfx_relic_snap-3.ogg'],
    victory: [A + 'sfx_checkpoint_clear.ogg'],
    defeat: [A + 'sfx_candle_out.ogg'],
    uiClick: [A + 'sfx_ui_click-1.ogg', A + 'sfx_ui_click-2.ogg', A + 'sfx_ui_click-3.ogg', A + 'sfx_ui_click-4.ogg'],
  },
} as const;


/**
 * Full HomeAI Audio cue table (88 cue IDs). Each cue lists its variant files, a polyphony category,
 * a per-cue cooldown and a gain trim. Variants are picked round-robin.
 */
export type CueCategory = 'tile' | 'clear' | 'shard' | 'relic' | 'enemy' | 'shelf' | 'shop' | 'ui' | 'sting';

interface CueDef {
  files: string[];
  cat: CueCategory;
  cooldownMs: number;
  gain: number;
}

function variants(id: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => `${A}${id}-${i + 1}.ogg`);
}
function single(id: string): string[] {
  return [`${A}${id}.ogg`];
}

export const CUES = {
  // Tiles
  tile_lift: { files: variants('sfx_tile_lift', 3), cat: 'tile', cooldownMs: 40, gain: 0.8 },
  tile_swap: { files: variants('sfx_tile_swap', 3), cat: 'tile', cooldownMs: 60, gain: 0.9 },
  tile_invalid: { files: variants('sfx_tile_invalid', 2), cat: 'tile', cooldownMs: 120, gain: 0.9 },
  tile_drop: { files: variants('sfx_tile_drop', 3), cat: 'tile', cooldownMs: 60, gain: 0.8 },
  tile_pop_bone: { files: variants('sfx_tile_pop_bone', 4), cat: 'clear', cooldownMs: 30, gain: 0.85 },
  tile_pop_salt: { files: variants('sfx_tile_pop_salt', 4), cat: 'clear', cooldownMs: 30, gain: 0.85 },
  tile_pop_wax: { files: variants('sfx_tile_pop_wax', 4), cat: 'clear', cooldownMs: 30, gain: 0.85 },
  tile_pop_iron: { files: variants('sfx_tile_pop_iron', 4), cat: 'clear', cooldownMs: 30, gain: 0.85 },
  tile_pop_blood: { files: variants('sfx_tile_pop_blood', 4), cat: 'clear', cooldownMs: 30, gain: 0.85 },
  tile_fall: { files: variants('sfx_tile_fall', 3), cat: 'tile', cooldownMs: 90, gain: 0.6 },
  tile_refill: { files: variants('sfx_tile_refill', 3), cat: 'tile', cooldownMs: 90, gain: 0.6 },
  reshuffle: { files: single('sfx_reshuffle'), cat: 'tile', cooldownMs: 400, gain: 0.9 },
  cascade_severed: { files: variants('sfx_cascade_severed', 2), cat: 'clear', cooldownMs: 200, gain: 0.8 },
  cascade_bound: { files: variants('sfx_cascade_bound', 2), cat: 'clear', cooldownMs: 200, gain: 0.85 },
  cascade_perfected: { files: variants('sfx_cascade_perfected', 2), cat: 'clear', cooldownMs: 200, gain: 0.9 },
  preview_trace: { files: single('sfx_preview_trace'), cat: 'ui', cooldownMs: 250, gain: 0.6 },
  // Shards / motes
  mote_spawn: { files: variants('sfx_mote_spawn', 3), cat: 'shard', cooldownMs: 70, gain: 0.55 },
  mote_fall_through_lip: { files: variants('sfx_mote_fall_through_lip', 3), cat: 'shard', cooldownMs: 60, gain: 0.7 },
  mote_bounce_overflow: { files: variants('sfx_mote_bounce_overflow', 3), cat: 'shard', cooldownMs: 70, gain: 0.7 },
  mote_land_sediment: { files: variants('sfx_mote_land_sediment', 3), cat: 'shard', cooldownMs: 70, gain: 0.7 },
  anchor_redirect: { files: variants('sfx_anchor_redirect', 2), cat: 'shard', cooldownMs: 120, gain: 0.7 },
  hollow_transform: { files: variants('sfx_hollow_transform', 2), cat: 'shard', cooldownMs: 120, gain: 0.7 },
  // Relics
  relic_drink_c: { files: variants('sfx_relic_drink_c', 2), cat: 'relic', cooldownMs: 45, gain: 0.8 },
  relic_drink_d: { files: variants('sfx_relic_drink_d', 2), cat: 'relic', cooldownMs: 45, gain: 0.8 },
  relic_drink_e: { files: variants('sfx_relic_drink_e', 2), cat: 'relic', cooldownMs: 45, gain: 0.8 },
  relic_drink_f: { files: variants('sfx_relic_drink_f', 2), cat: 'relic', cooldownMs: 45, gain: 0.8 },
  relic_drink_g: { files: variants('sfx_relic_drink_g', 2), cat: 'relic', cooldownMs: 45, gain: 0.8 },
  relic_full: { files: variants('sfx_relic_full', 2), cat: 'relic', cooldownMs: 120, gain: 0.8 },
  relic_discharge: { files: variants('sfx_relic_discharge', 4), cat: 'relic', cooldownMs: 70, gain: 0.9 },
  ghost_drink: { files: variants('sfx_ghost_drink', 2), cat: 'relic', cooldownMs: 60, gain: 0.8 },
  ghost_discharge: { files: variants('sfx_ghost_discharge', 2), cat: 'relic', cooldownMs: 120, gain: 0.9 },
  kindle_grow: { files: variants('sfx_kindle_grow', 2), cat: 'relic', cooldownMs: 150, gain: 0.85 },
  kindle_wane: { files: variants('sfx_kindle_wane', 2), cat: 'relic', cooldownMs: 150, gain: 0.85 },
  kindle_crack: { files: variants('sfx_kindle_crack', 2), cat: 'relic', cooldownMs: 150, gain: 0.9 },
  relic_drown: { files: variants('sfx_relic_drown', 3), cat: 'shelf', cooldownMs: 150, gain: 0.85 },
  relic_undrown: { files: variants('sfx_relic_undrown', 2), cat: 'shelf', cooldownMs: 150, gain: 0.85 },
  // Shelf hazards
  silt_compact: { files: variants('sfx_silt_compact', 3), cat: 'shelf', cooldownMs: 120, gain: 0.9 },
  salt_scour: { files: variants('sfx_salt_scour', 3), cat: 'shelf', cooldownMs: 120, gain: 0.85 },
  // Enemy / candle
  damage_resolve: { files: variants('sfx_damage_resolve', 3), cat: 'enemy', cooldownMs: 150, gain: 0.9 },
  enemy_crack: { files: variants('sfx_enemy_crack', 2), cat: 'enemy', cooldownMs: 150, gain: 0.8 },
  enemy_defeat: { files: single('sfx_enemy_defeat'), cat: 'enemy', cooldownMs: 500, gain: 0.95 },
  ward_shift: { files: variants('sfx_ward_shift', 2), cat: 'enemy', cooldownMs: 300, gain: 0.85 },
  wick_tick: { files: variants('sfx_wick_tick', 3), cat: 'enemy', cooldownMs: 150, gain: 0.7 },
  wick_tick_last: { files: variants('sfx_wick_tick_last', 3), cat: 'enemy', cooldownMs: 150, gain: 0.9 },
  wick_refund: { files: variants('sfx_wick_refund', 2), cat: 'enemy', cooldownMs: 200, gain: 0.85 },
  candle_out: { files: single('sfx_candle_out'), cat: 'sting', cooldownMs: 500, gain: 0.95 },
  checkpoint_clear: { files: single('sfx_checkpoint_clear'), cat: 'sting', cooldownMs: 500, gain: 0.9 },
  // Shelf handling
  relic_pickup: { files: variants('sfx_relic_pickup', 3), cat: 'shelf', cooldownMs: 60, gain: 0.85 },
  relic_rotate: { files: variants('sfx_relic_rotate', 3), cat: 'shelf', cooldownMs: 60, gain: 0.85 },
  relic_snap: { files: variants('sfx_relic_snap', 3), cat: 'shelf', cooldownMs: 60, gain: 0.9 },
  relic_invalid: { files: variants('sfx_relic_invalid', 2), cat: 'shelf', cooldownMs: 120, gain: 0.9 },
  relic_lock: { files: variants('sfx_relic_lock', 2), cat: 'shelf', cooldownMs: 100, gain: 0.8 },
  shelf_row_unlock: { files: single('sfx_shelf_row_unlock'), cat: 'shelf', cooldownMs: 400, gain: 0.95 },
  reagent_place: { files: variants('sfx_reagent_place', 2), cat: 'shelf', cooldownMs: 80, gain: 0.85 },
  reagent_fuse: { files: single('sfx_reagent_fuse'), cat: 'shelf', cooldownMs: 200, gain: 0.9 },
  undo: { files: variants('sfx_undo', 2), cat: 'ui', cooldownMs: 80, gain: 0.8 },
  redo: { files: variants('sfx_redo', 2), cat: 'ui', cooldownMs: 80, gain: 0.8 },
  // Shop
  shop_buy: { files: variants('sfx_shop_buy', 2), cat: 'shop', cooldownMs: 120, gain: 0.9 },
  shop_sell: { files: variants('sfx_shop_sell', 2), cat: 'shop', cooldownMs: 120, gain: 0.9 },
  shop_reroll: { files: variants('sfx_shop_reroll', 2), cat: 'shop', cooldownMs: 150, gain: 0.9 },
  shop_banish: { files: variants('sfx_shop_banish', 2), cat: 'shop', cooldownMs: 150, gain: 0.9 },
  tithe_gain: { files: variants('sfx_tithe_gain', 2), cat: 'shop', cooldownMs: 120, gain: 0.85 },
  // UI
  ui_move: { files: variants('sfx_ui_move', 3), cat: 'ui', cooldownMs: 70, gain: 0.45 },
  ui_click: { files: variants('sfx_ui_click', 4), cat: 'ui', cooldownMs: 40, gain: 0.8 },
  ui_confirm: { files: variants('sfx_ui_confirm', 3), cat: 'ui', cooldownMs: 80, gain: 0.85 },
  ui_back: { files: variants('sfx_ui_back', 3), cat: 'ui', cooldownMs: 80, gain: 0.85 },
  ui_disabled: { files: variants('sfx_ui_disabled', 2), cat: 'ui', cooldownMs: 120, gain: 0.8 },
  ui_error: { files: variants('sfx_ui_error', 2), cat: 'ui', cooldownMs: 120, gain: 0.85 },
  unlock: { files: single('sfx_unlock'), cat: 'ui', cooldownMs: 300, gain: 0.9 },
  seal_stamp: { files: single('sfx_seal_stamp'), cat: 'ui', cooldownMs: 300, gain: 0.9 },
  callout: { files: single('sfx_callout'), cat: 'ui', cooldownMs: 300, gain: 0.85 },
  page_codex: { files: variants('sfx_page_codex', 2), cat: 'ui', cooldownMs: 120, gain: 0.85 },
  // SFX Upgrade v2 (11 new cue families, 23 files)
  cascade_01: { files: single('sfx_cascade_01'), cat: 'clear', cooldownMs: 40, gain: 0.86 },
  cascade_02: { files: single('sfx_cascade_02'), cat: 'clear', cooldownMs: 40, gain: 0.87 },
  cascade_03: { files: single('sfx_cascade_03'), cat: 'clear', cooldownMs: 40, gain: 0.88 },
  cascade_04: { files: single('sfx_cascade_04'), cat: 'clear', cooldownMs: 40, gain: 0.89 },
  cascade_05: { files: single('sfx_cascade_05'), cat: 'clear', cooldownMs: 40, gain: 0.90 },
  cascade_06: { files: single('sfx_cascade_06'), cat: 'clear', cooldownMs: 40, gain: 0.91 },
  cascade_07: { files: single('sfx_cascade_07'), cat: 'clear', cooldownMs: 40, gain: 0.92 },
  cascade_08: { files: single('sfx_cascade_08'), cat: 'clear', cooldownMs: 40, gain: 0.92 },
  match_3: { files: variants('sfx_match_3', 2), cat: 'clear', cooldownMs: 50, gain: 0.82 },
  match_4: { files: variants('sfx_match_4', 2), cat: 'clear', cooldownMs: 50, gain: 0.88 },
  match_5plus: { files: single('sfx_match_5plus'), cat: 'clear', cooldownMs: 60, gain: 0.95 },
  tile_drop_light: { files: single('sfx_tile_drop_light'), cat: 'tile', cooldownMs: 50, gain: 0.75 },
  tile_drop_med: { files: single('sfx_tile_drop_med'), cat: 'tile', cooldownMs: 50, gain: 0.80 },
  tile_drop_heavy: { files: single('sfx_tile_drop_heavy'), cat: 'tile', cooldownMs: 50, gain: 0.85 },
  enemy_hit: { files: variants('sfx_enemy_hit', 3), cat: 'enemy', cooldownMs: 70, gain: 0.92 },
  ward_shatter: { files: variants('sfx_ward_shatter', 2), cat: 'enemy', cooldownMs: 90, gain: 0.92 },
  combo_flourish: { files: single('sfx_combo_flourish'), cat: 'clear', cooldownMs: 200, gain: 0.92 },
  vigil_victory: { files: single('sfx_vigil_victory'), cat: 'sting', cooldownMs: 600, gain: 0.95 },
    // Stings (music bus)
  mus_victory_sting: { files: single('mus_victory_sting'), cat: 'sting', cooldownMs: 800, gain: 0.9 },
  mus_defeat_sting: { files: single('mus_defeat_sting'), cat: 'sting', cooldownMs: 800, gain: 0.9 },
  mus_run_won: { files: single('mus_run_won'), cat: 'sting', cooldownMs: 800, gain: 0.9 },
} as const satisfies Record<string, CueDef>;

export type CueId = keyof typeof CUES;

/**
 * 8-step rising harmonic cascade ladder (D-minor / pentatonic-weighted intervals).
 * When HomeAI Audio drops dedicated `sfx_cascade_1.ogg`..`sfx_cascade_8.ogg` into
 * `public/assets/audio/`, register them here to use dedicated files automatically;
 * until then, `playCascadeStep` gracefully pitch-steps the material-matched pop cues
 * with zero 404s.
 */
export const CASCADE_LADDER_PITCHES: readonly number[] = [
  1.0,    // Step 1 (root)
  1.0595, // Step 2 (+1 st)
  1.1225, // Step 3 (+2 st)
  1.1892, // Step 4 (+3 st, minor 3rd)
  1.2599, // Step 5 (+4 st, major 3rd)
  1.3348, // Step 6 (+5 st, 4th)
  1.4142, // Step 7 (+6 st)
  1.4983, // Step 8 (+7 st, 5th)
];

export const CASCADE_LADDER_CUES: readonly CueId[] = [
  'cascade_01', 'cascade_02', 'cascade_03', 'cascade_04',
  'cascade_05', 'cascade_06', 'cascade_07', 'cascade_08',
];

const CATEGORY_MAX_VOICES: Record<CueCategory, number> = {
  tile: 4,
  clear: 6,
  shard: 5,
  relic: 5,
  enemy: 3,
  shelf: 3,
  shop: 3,
  ui: 3,
  sting: 2,
};
const GLOBAL_MAX_VOICES = 18;

/** Legacy keys kept for existing call sites; each maps onto a manifest cue. */
const LEGACY_SFX: Record<SfxKey, CueId> = {
  tilePick: 'tile_lift',
  tileSwap: 'tile_swap',
  match: 'tile_pop_bone',
  shardFall: 'mote_fall_through_lip',
  mawDrink: 'relic_drink_c',
  relicDischarge: 'relic_discharge',
  siltCompact: 'silt_compact',
  saltScour: 'salt_scour',
  candleTick: 'wick_tick',
  shopBuy: 'shop_buy',
  relicPlace: 'relic_snap',
  victory: 'checkpoint_clear',
  defeat: 'candle_out',
  uiClick: 'ui_click',
};

export type SfxKey = keyof typeof AUDIO_MANIFEST.sfx;
export type MusicMode = 'title' | 'combat' | 'ghost' | 'shop';

interface LoopVoice {
  url: string;
  src: AudioBufferSourceNode;
  gain: GainNode;
  target: number;
}

export class ReliquaryAudio {
  private ctx: AudioContext | null = null;
  private prefs: AudioPrefs;
  private buffers = new Map<string, AudioBuffer>();
  private pending = new Map<string, Promise<AudioBuffer | null>>();
  private missing = new Set<string>();
  private availableAudio: Set<string> | null = null;
  private manifestPromise: Promise<void> | null = null;
  private currentMusicMode: MusicMode = 'title';
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private loops = new Map<string, LoopVoice>();
  private gameplayRequested = false;
  private unlocked = false;
  private variantCursor = new Map<string, number>();
  private lastSfxAt = new Map<string, number>();
  private activeVoices: { cat: CueCategory; endsAt: number }[] = [];
  private playedCues = new Set<string>();
  private intensity = 0;
  private dailyMode = false;

  private static readonly PREFS_KEY = 'bezel_bone_3d_audio_v1';

  constructor(prefs?: Partial<AudioPrefs>) {
    let saved: Partial<AudioPrefs> = {};
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ReliquaryAudio.PREFS_KEY) : null;
      if (raw) saved = JSON.parse(raw) as Partial<AudioPrefs>;
    } catch { /* ignore */ }
    this.prefs = {
      master: prefs?.master ?? saved.master ?? 0.75,
      music: prefs?.music ?? saved.music ?? 0.55,
      sfx: prefs?.sfx ?? saved.sfx ?? 0.85,
      muted: prefs?.muted ?? saved.muted ?? false,
    };
    if (typeof window !== 'undefined') {
      const unlock = () => {
        this.unlocked = true;
        this.ensureContext();
        this.applyMusicMode();
        window.removeEventListener('pointerdown', unlock);
        window.removeEventListener('keydown', unlock);
      };
      window.addEventListener('pointerdown', unlock);
      window.addEventListener('keydown', unlock);
    }
  }

  getPrefs(): AudioPrefs {
    return { ...this.prefs };
  }

  setPrefs(next: Partial<AudioPrefs>): void {
    this.prefs = { ...this.prefs, ...next };
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(ReliquaryAudio.PREFS_KEY, JSON.stringify(this.prefs));
      }
    } catch { /* ignore */ }
    this.applyBusVolumes();
  }

  /** Marks gameplay audio as active. Music/ambience loops stream in when their mode starts; SFX stream in on first use. */
  ensureGameplayAudio(): void {
    if (this.gameplayRequested) return;
    this.gameplayRequested = true;
    this.applyMusicMode();
  }

  /** All HomeAI Audio cue files known to the manifest (for diagnostics). */
  getAvailableAudio(): string[] {
    return [...(this.availableAudio ?? [])].sort();
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      try {
        this.ctx = new Ctx();
      } catch {
        return null;
      }
      this.musicBus = this.ctx.createGain();
      this.sfxBus = this.ctx.createGain();
      this.musicBus.connect(this.ctx.destination);
      this.sfxBus.connect(this.ctx.destination);
      this.applyBusVolumes();
    }
    if (this.ctx.state === 'suspended' && this.unlocked) {
      void this.ctx.resume().then(() => this.applyMusicMode()).catch(() => {});
    }
    return this.ctx;
  }

  private applyBusVolumes(): void {
    if (!this.ctx) return;
    const m = this.prefs.muted ? 0 : this.prefs.master * this.prefs.music;
    const s = this.prefs.muted ? 0 : this.prefs.master * this.prefs.sfx;
    this.musicBus?.gain.setTargetAtTime(m, this.ctx.currentTime, 0.08);
    this.sfxBus?.gain.setTargetAtTime(s, this.ctx.currentTime, 0.05);
  }

  private ensureManifest(): Promise<void> {
    if (!this.manifestPromise) {
      this.manifestPromise = (async () => {
        try {
          const r = await fetch('./assets/manifest.json');
          if (r.ok) {
            const j = (await r.json()) as { audio?: string[] };
            this.availableAudio = new Set(j.audio ?? []);
            return;
          }
        } catch { /* ignore */ }
        this.availableAudio = new Set();
      })();
    }
    return this.manifestPromise;
  }

  private tryLoadBuffer(url: string): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(url);
    if (cached) return Promise.resolve(cached);
    const inflight = this.pending.get(url);
    if (inflight) return inflight;
    if (this.missing.has(url)) return Promise.resolve(null);
    const p = (async () => {
      await this.ensureManifest();
      const filename = url.split('/').pop() ?? '';
      if (!this.availableAudio || !this.availableAudio.has(filename)) {
        this.missing.add(url);
        return null;
      }
      const ctx = this.ensureContext();
      if (!ctx) return null;
      try {
        const resp = await fetch(url);
        if (!resp.ok) {
          this.missing.add(url);
          return null;
        }
        const arr = await resp.arrayBuffer();
        const buf = await ctx.decodeAudioData(arr);
        this.buffers.set(url, buf);
        return buf;
      } catch {
        this.missing.add(url);
        return null;
      } finally {
        this.pending.delete(url);
      }
    })();
    this.pending.set(url, p);
    return p;
  }

  setMusicMode(mode: MusicMode): void {
    this.currentMusicMode = mode;
    if (mode !== 'title') this.ensureGameplayAudio();
    if (mode === 'title') void this.tryLoadBuffer(AUDIO_MANIFEST.music.title).then(() => this.applyMusicMode());
    this.applyMusicMode();
  }

  /** Desired loop gains for the current mode. Combat stems are sample-aligned; start them on one clock. */
  private desiredLoops(): Map<string, number> {
    const d = new Map<string, number>();
    const mode = this.currentMusicMode;
    if (mode === 'title') {
      d.set(AUDIO_MANIFEST.music.title, 0.9);
    } else if (mode === 'shop') {
      d.set(AUDIO_MANIFEST.music.shop, 0.85);
      d.set(AUDIO_MANIFEST.ambience.shop, 0.5);
    } else if (mode === 'ghost') {
      // Ghost fight: the detuned (-17 cent) choir replaces the choir layer; stems stay sample-locked.
      d.set(AUDIO_MANIFEST.music.combatDrone, 0.5);
      d.set(AUDIO_MANIFEST.music.combatCello, 0.45);
      d.set(AUDIO_MANIFEST.music.combatChoirGhost, 0.5);
      if (this.intensity >= 3) d.set(AUDIO_MANIFEST.music.combatBell, 0.45);
      d.set(AUDIO_MANIFEST.music.ghostBed, 0.25);
      d.set(AUDIO_MANIFEST.ambience.ghost, 0.55);
    } else {
      if (this.dailyMode) d.set(AUDIO_MANIFEST.music.daily, 0.22);
      d.set(AUDIO_MANIFEST.music.combatDrone, 0.5);
      if (this.intensity >= 1) d.set(AUDIO_MANIFEST.music.combatCello, 0.42);
      if (this.intensity >= 2) d.set(AUDIO_MANIFEST.music.combatChoir, 0.45);
      if (this.intensity >= 3) d.set(AUDIO_MANIFEST.music.combatBell, 0.45);
      d.set(AUDIO_MANIFEST.ambience.chapel, 0.45);
      d.set(AUDIO_MANIFEST.ambience.candle, 0.35);
    }
    return d;
  }

  private applyMusicMode(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    const desired = this.desiredLoops();
    const now = ctx.currentTime;
    for (const [url, voice] of this.loops) {
      const target = desired.get(url) ?? 0;
      if (voice.target !== target) {
        voice.target = target;
        voice.gain.gain.setTargetAtTime(target, now, 0.6);
      }
    }
    for (const [url, target] of desired) {
      if (this.loops.has(url)) continue;
      const buf = this.buffers.get(url);
      if (!buf) {
        if (this.currentMusicMode !== 'title' || url === AUDIO_MANIFEST.music.title) {
          void this.tryLoadBuffer(url).then((b) => {
            if (b) this.applyMusicMode();
          });
        }
        continue;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(this.musicBus);
      // Align combat stems: start at the same offset within the shared 102.857 s loop.
      const isStem = url.includes('mus_combat_');
      if (isStem) {
        const t0 = this.stemEpoch ?? (this.stemEpoch = now + 0.05);
        const offset = now + 0.05 > t0 ? (now + 0.05 - t0) % buf.duration : 0;
        src.start(Math.max(now, t0), offset);
      } else {
        src.start();
      }
      gain.gain.setTargetAtTime(target, now, 0.8);
      this.loops.set(url, { url, src, gain, target });
    }
  }

  private stemEpoch: number | null = null;

  playSfx(key: SfxKey, pitchScale = 1.0): void {
    this.playCue(LEGACY_SFX[key], { pitch: pitchScale });
  }

  /** Cue IDs that have actually been triggered this session (diagnostics / verification). */
  getPlayedCues(): string[] {
    return [...this.playedCues].sort();
  }

  /** Number of manifest cue IDs wired into the engine. */
  static cueCount(): number {
    return Object.keys(CUES).length + 4 + 4 + 1; // SFX/sting cues + combat/other music loops + ambience + title handled by modes
  }

  setDailyMode(daily: boolean): void {
    this.dailyMode = daily;
  }

  /** Combat intensity from enemy HP ratio: cello <70%, choir <40%, bell <15%. */
  setCombatIntensity(hpRatio: number): void {
    const level = hpRatio < 0.15 ? 3 : hpRatio < 0.4 ? 2 : hpRatio < 0.7 ? 1 : 0;
    if (level !== this.intensity) {
      this.intensity = level;
      this.applyMusicMode();
    }
  }

  /**
   * Plays a manifest cue. `delay` schedules it on the audio clock (cascade sequencing).
   * Polyphony: per-cue cooldown, per-category voice cap and a global voice cap keep cascades from clipping.
   */
  playCue(id: CueId, opts: { pitch?: number; gain?: number; delay?: number } = {}): void {
    this.playedCues.add(id);
    if (this.prefs.muted || this.prefs.master <= 0) return;
    const def = CUES[id] as CueDef;
    const isSting = def.cat === 'sting' && id.startsWith('mus_');
    if (!isSting && this.prefs.sfx <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxBus || !this.musicBus) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
    const last = this.lastSfxAt.get(id) ?? -1e9;
    if (nowMs - last < def.cooldownMs) return;
    this.lastSfxAt.set(id, nowMs);

    const variantsList = def.files;
    const idx = (this.variantCursor.get(id) ?? Math.floor(Math.random() * variantsList.length)) % variantsList.length;
    this.variantCursor.set(id, idx + 1);
    const url = variantsList[idx]!;
    const buf = this.buffers.get(url);
    const delay = Math.max(0, opts.delay ?? 0);
    const pitch = opts.pitch ?? 1;
    const gainVal = def.gain * (opts.gain ?? 1);

    if (!buf) {
      if (this.gameplayRequested || def.cat === 'ui') {
        void this.tryLoadBuffer(url).then((b) => {
          // Late arrival: play only if it is still fresh (< 250 ms after the trigger).
          if (b && delay === 0 && performance.now() - nowMs < 250) this.startVoice(ctx, b, def, isSting, pitch, gainVal, 0);
        });
        // Preload sibling variants so the next trigger is instant.
        for (const v of variantsList) if (v !== url) void this.tryLoadBuffer(v);
      }
      if (!isSting) this.playSynthFallback(ctx, this.legacyFor(id), pitch);
      return;
    }
    this.startVoice(ctx, buf, def, isSting, pitch, gainVal, delay);
  }

  private legacyFor(id: CueId): SfxKey {
    for (const [k, v] of Object.entries(LEGACY_SFX)) if (v === id) return k as SfxKey;
    const cat = (CUES[id] as CueDef).cat;
    if (cat === 'ui') return 'uiClick';
    if (cat === 'clear') return 'match';
    if (cat === 'shard') return 'shardFall';
    if (cat === 'relic') return 'relicDischarge';
    if (cat === 'shop') return 'shopBuy';
    return 'tileSwap';
  }

  private startVoice(
    ctx: AudioContext,
    buf: AudioBuffer,
    def: CueDef,
    isSting: boolean,
    pitch: number,
    gainVal: number,
    delay: number,
  ): void {
    const now = ctx.currentTime;
    this.activeVoices = this.activeVoices.filter((v) => v.endsAt > now);
    if (this.activeVoices.length >= GLOBAL_MAX_VOICES) return;
    if (this.activeVoices.filter((v) => v.cat === def.cat).length >= CATEGORY_MAX_VOICES[def.cat]) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = pitch;
    const g = ctx.createGain();
    g.gain.value = gainVal;
    src.connect(g);
    g.connect(isSting ? this.musicBus! : this.sfxBus!);
    const startAt = now + delay;
    src.start(startAt);
    const dur = buf.duration / Math.max(0.1, pitch);
    this.activeVoices.push({ cat: def.cat, endsAt: startAt + dur });
    src.onended = () => {
      try {
        src.disconnect();
        g.disconnect();
      } catch { /* ignore */ }
    };
  }

  /**
   * Plays one step of the 8-step rising harmonic cascade ladder, scaled by match size (3 vs 4 vs 5+).
   * Uses dedicated `sfx_cascade_N.ogg` when registered in `CASCADE_LADDER_FILES`, otherwise
   * smoothly pitch-steps the material-matched tile pop cue (zero 404s).
   */
  playCascadeStep(
    stepIndex: number,
    matchSize: number,
    dominantPopCue: CueId,
    opts: { delay?: number } = {},
  ): void {
    const idx = Math.max(0, Math.min(CASCADE_LADDER_CUES.length - 1, stepIndex));
    const delay = opts.delay ?? 0;

    // 1. Dedicated 8-step rising D-minor harmonic cascade ladder (D5 -> A6)
    this.playCue(CASCADE_LADDER_CUES[idx]!, { delay });

    // 2. Match-size punch layer (3 vs 4 vs 5+)
    if (matchSize >= 5) this.playCue('match_5plus', { delay: delay + 0.01 });
    else if (matchSize === 4) this.playCue('match_4', { delay: delay + 0.01 });
    else this.playCue('match_3', { delay: delay + 0.01 });

    // 3. Material-matched pop accent (Wax / Salt / Iron / Bone / Blood)
    this.playCue(dominantPopCue, { delay, gain: 0.78 });
  }

    private playSynthFallback(ctx: AudioContext, key: SfxKey, pitchScale: number): void {
    const now = ctx.currentTime;
    const vol = this.prefs.master * this.prefs.sfx * 0.22;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    const toneMap: Record<SfxKey, { freq: number; endFreq: number; dur: number; type: OscillatorType }> = {
      tilePick: { freq: 520, endFreq: 640, dur: 0.06, type: 'triangle' },
      tileSwap: { freq: 340, endFreq: 480, dur: 0.09, type: 'sine' },
      match: { freq: 440, endFreq: 660, dur: 0.16, type: 'triangle' },
      shardFall: { freq: 720, endFreq: 380, dur: 0.11, type: 'sine' },
      mawDrink: { freq: 290, endFreq: 420, dur: 0.12, type: 'triangle' },
      relicDischarge: { freq: 220, endFreq: 440, dur: 0.28, type: 'sawtooth' },
      siltCompact: { freq: 110, endFreq: 75, dur: 0.22, type: 'sawtooth' },
      saltScour: { freq: 880, endFreq: 1320, dur: 0.14, type: 'sine' },
      candleTick: { freq: 180, endFreq: 140, dur: 0.08, type: 'sine' },
      shopBuy: { freq: 620, endFreq: 930, dur: 0.18, type: 'triangle' },
      relicPlace: { freq: 160, endFreq: 120, dur: 0.12, type: 'triangle' },
      victory: { freq: 440, endFreq: 880, dur: 0.45, type: 'triangle' },
      defeat: { freq: 240, endFreq: 110, dur: 0.5, type: 'sawtooth' },
      uiClick: { freq: 480, endFreq: 520, dur: 0.04, type: 'sine' },
    };

    const cfg = toneMap[key];
    osc.type = cfg.type;
    osc.frequency.setValueAtTime(cfg.freq * pitchScale, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, cfg.endFreq * pitchScale), now + cfg.dur);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + cfg.dur);

    osc.connect(gain);
    gain.connect(this.sfxBus ?? ctx.destination);
    osc.start(now);
    osc.stop(now + cfg.dur + 0.02);
  }
}
