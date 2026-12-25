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

  constructor(prefs?: Partial<AudioPrefs>) {
    this.prefs = {
      master: prefs?.master ?? 0.75,
      music: prefs?.music ?? 0.55,
      sfx: prefs?.sfx ?? 0.85,
      muted: prefs?.muted ?? false,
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
      d.set(AUDIO_MANIFEST.music.combatDrone, 0.5);
      d.set(AUDIO_MANIFEST.music.combatCello, 0.45);
      d.set(AUDIO_MANIFEST.music.combatChoirGhost, 0.5);
      d.set(AUDIO_MANIFEST.ambience.ghost, 0.55);
    } else {
      d.set(AUDIO_MANIFEST.music.combatDrone, 0.5);
      d.set(AUDIO_MANIFEST.music.combatCello, 0.42);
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
    if (this.prefs.muted || this.prefs.master <= 0 || this.prefs.sfx <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxBus) return;
    const variants = AUDIO_MANIFEST.sfx[key];
    const idx = (this.variantCursor.get(key) ?? 0) % variants.length;
    this.variantCursor.set(key, idx + 1);
    const url = variants[idx]!;
    const buf = this.buffers.get(url);
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
    const last = this.lastSfxAt.get(key) ?? -1e9;
    if (nowMs - last < 35) return;
    this.lastSfxAt.set(key, nowMs);

    if (buf) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = pitchScale;
      src.connect(this.sfxBus);
      src.start();
      return;
    }
    if (this.gameplayRequested || key === 'uiClick') void this.tryLoadBuffer(url);
    this.playSynthFallback(ctx, key, pitchScale);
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
