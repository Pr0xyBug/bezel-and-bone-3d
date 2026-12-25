// Manifest-driven Web Audio Manager for Bezel & Bone: The Reliquary Engine
// Loads HomeAI Audio .ogg files from /assets/audio/ when present, with clean procedural Web Audio synth fallbacks.

export interface AudioPrefs {
  master: number;
  music: number;
  sfx: number;
  muted: boolean;
}

export const AUDIO_MANIFEST = {
  music: {
    title: './assets/audio/bgm_title.ogg',
    combatBase: './assets/audio/bgm_combat_base.ogg',
    combatLowWicks: './assets/audio/bgm_combat_low_wicks.ogg',
    combatGhost: './assets/audio/bgm_combat_ghost.ogg',
    shop: './assets/audio/bgm_shop.ogg',
  },
  sfx: {
    tilePick: './assets/audio/sfx_tile_pick.ogg',
    tileSwap: './assets/audio/sfx_tile_swap.ogg',
    match: './assets/audio/sfx_match.ogg',
    shardFall: './assets/audio/sfx_shard_fall.ogg',
    mawDrink: './assets/audio/sfx_maw_drink.ogg',
    relicDischarge: './assets/audio/sfx_relic_discharge.ogg',
    siltCompact: './assets/audio/sfx_silt_compact.ogg',
    saltScour: './assets/audio/sfx_salt_scour.ogg',
    candleTick: './assets/audio/sfx_candle_tick.ogg',
    shopBuy: './assets/audio/sfx_shop_buy.ogg',
    relicPlace: './assets/audio/sfx_relic_place.ogg',
    victory: './assets/audio/sfx_victory.ogg',
    defeat: './assets/audio/sfx_defeat.ogg',
    uiClick: './assets/audio/sfx_ui_click.ogg',
  },
} as const;

export type SfxKey = keyof typeof AUDIO_MANIFEST.sfx;
export type MusicMode = 'title' | 'combat' | 'ghost' | 'shop';

export class ReliquaryAudio {
  private ctx: AudioContext | null = null;
  private prefs: AudioPrefs;
  private buffers = new Map<string, AudioBuffer>();
  private missing = new Set<string>();
  private availableAudio: Set<string> | null = null;
  private manifestLoaded = false;
  private currentMusicMode: MusicMode = 'title';
  private droneGain: GainNode | null = null;

  constructor(prefs?: Partial<AudioPrefs>) {
    this.prefs = {
      master: prefs?.master ?? 0.75,
      music: prefs?.music ?? 0.55,
      sfx: prefs?.sfx ?? 0.85,
      muted: prefs?.muted ?? false,
    };
  }

  getPrefs(): AudioPrefs {
    return { ...this.prefs };
  }

  setPrefs(next: Partial<AudioPrefs>): void {
    this.prefs = { ...this.prefs, ...next };
    if (this.droneGain && this.ctx) {
      const vol = this.prefs.muted ? 0 : this.prefs.master * this.prefs.music * 0.06;
      this.droneGain.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.15);
    }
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
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private async ensureManifest(): Promise<void> {
    if (this.manifestLoaded) return;
    this.manifestLoaded = true;
    try {
      const r = await fetch('./assets/manifest.json');
      if (r.ok) {
        const j = (await r.json()) as { audio?: string[] };
        this.availableAudio = new Set(j.audio ?? []);
        return;
      }
    } catch { /* ignore */ }
    this.availableAudio = new Set();
  }

  private async tryLoadBuffer(url: string): Promise<AudioBuffer | null> {
    await this.ensureManifest();
    const filename = url.split('/').pop() ?? '';
    if (!this.availableAudio || !this.availableAudio.has(filename)) {
      this.missing.add(url);
      return null;
    }
    if (this.buffers.has(url)) return this.buffers.get(url)!;
    if (this.missing.has(url)) return null;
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
    }
  }

  setMusicMode(mode: MusicMode): void {
    this.currentMusicMode = mode;
    void this.currentMusicMode;
  }

  playSfx(key: SfxKey, pitchScale = 1.0): void {
    if (this.prefs.muted || this.prefs.master <= 0 || this.prefs.sfx <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const url = AUDIO_MANIFEST.sfx[key];
    const cached = this.buffers.get(url);
    if (cached) {
      const src = ctx.createBufferSource();
      src.buffer = cached;
      src.playbackRate.value = pitchScale;
      const gain = ctx.createGain();
      gain.gain.value = this.prefs.master * this.prefs.sfx;
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start();
      return;
    }

    // Attempt lazy load for next time (non-blocking) and synthesize immediately
    if (!this.missing.has(url)) {
      void this.tryLoadBuffer(url);
    }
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
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + cfg.dur + 0.02);
  }
}
