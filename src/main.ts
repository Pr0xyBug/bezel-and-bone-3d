// Bezel & Bone: The Reliquary Engine — Entry Point
import { h, render } from 'preact';
import { warmDom } from '@campaign/engine/kit3d/app';
import './ui/styles.css';
import { ReliquaryAudio } from './audio/manager';
import { playTurnCues, snapshotRelics, type TurnSnap } from './audio/turnCues';
import { ReliquaryScene } from './render/scene';
import {
  RunController,
  computeFallPreview,
  hasSavedRun,
  loadCollection,
  loadSavedRun,
  saveCollection,
  saveRunSummary,
  type FallPreview,
  type GameMode,
} from './sim';
import { SIM, type SwapMove } from './content/types';
import { App, type ScreenMode, type UiActions } from './ui/App';

declare global {
  interface Window {
    __bezelTest?: {
      getState: () => {
        screen: ScreenMode;
        checkpoint: number;
        enemyHp: number;
        wicks: number;
        tithe: number;
        relicCount: number;
        hasPreview: boolean;
        selectedRelicUid: number | null;
      };
      getStats: () => { calls: number; triangles: number; fps: number; backend: string; loadedGlbs: string[]; artReady?: boolean; artRequested?: boolean };
      startRun: (opts?: { mode?: GameMode; kitId?: string; vigil?: number; expandedRules?: boolean }) => void;
      openShop: () => void;
      openCollection: () => void;
      openTitle: () => void;
      previewBestSwap: () => FallPreview | null;
      commitBestSwap: () => boolean;
      selectFirstRelic: () => void;
      jumpCheckpoint: (cpIndex: number) => void;
      ensureArt: () => Promise<boolean>;
      getAudioCues: () => string[];
    };
  }
}

async function boot(): Promise<void> {
  const gameEl = document.getElementById('game')!;
  const uiEl = document.getElementById('ui')!;
  warmDom([uiEl]);

  const audio = new ReliquaryAudio();
  audio.setMusicMode('title');
  let run = new RunController({ mode: 'standard', seed: 424242 });
  let screen: ScreenMode = 'title';
  let selectedTile: { col: number; row: number } | null = null;
  let selectedRelicUid: number | null = null;
  let preview: FallPreview | null = null;
  let showOptions = false;
  let showLog = false;
  let collection = loadCollection();
  const todayIso = new Date().toISOString().slice(0, 10);

  let scene!: ReliquaryScene;

  function findBestSwap(): { swap: SwapMove; preview: FallPreview } | null {
    const swaps = run.encounter.board.legalSwaps();
    if (swaps.length === 0) return null;
    let best: { swap: SwapMove; preview: FallPreview } | null = null;
    for (const s of swaps.slice(0, 18)) {
      const p = computeFallPreview(run.encounter, s);
      if (!p.legal) continue;
      if (!best || p.projectedDamage > best.preview.projectedDamage || (p.projectedDamage === best.preview.projectedDamage && p.mawDrinks.length > best.preview.mawDrinks.length)) {
        best = { swap: s, preview: p };
      }
    }
    return best;
  }

  function snapTurn(): TurnSnap {
    const enc = run.encounter;
    return {
      relics: snapshotRelics(enc.shelf.relics, enc.turn, (r, t) => enc.shelf.isDrowned(r, t)),
      ward: [...enc.enemy.ward].sort((a, b) => a - b).join(','),
      wicks: enc.wicks,
      hp: enc.enemy.hp,
      logLen: enc.log.length,
      reagentsFused: enc.shelf.reagents.filter((r) => r.fused).length,
    };
  }

  function commitSwap(swap: SwapMove): boolean {
    if (screen !== 'battle' || run.encounter.finished) return false;
    const before = snapTurn();
    const outcome = run.encounter.resolveTurn(swap);
    if (!outcome.legal) {
      audio.playCue('tile_invalid');
      return false;
    }
    const after = snapTurn();
    playTurnCues(
      audio,
      outcome,
      before,
      after,
      run.encounter.log,
      (uid) => {
        const inst = run.encounter.shelf.relics.find((r) => r.uid === uid);
        return inst ? Math.max(...inst.footprintLive.map((c) => c.y)) : 0;
      },
      run.encounter.ghost !== null,
    );
    audio.setCombatIntensity(run.encounter.enemy.hp / Math.max(1, run.encounter.enemy.maxHp));
    scene.spawnTurnShards(outcome);
    selectedTile = null;
    preview = null;
    saveRunSummary(run);

    if (run.encounter.finished) {
      if (run.encounter.won) {
        if (run.mode !== 'endless' && run.checkpointIndex >= SIM.CHECKPOINTS - 1) audio.playCue('mus_run_won', { delay: 2.2 });
        if (!collection.defeatedEnemies.includes(run.encounter.enemy.def.id)) {
          collection.defeatedEnemies.push(run.encounter.enemy.def.id);
          saveCollection(collection);
        }
      }
      screen = 'summary';
    }
    sync();
    return true;
  }

  const actions: UiActions = {
    startRun(opts) {
      audio.playCue('ui_confirm');
      audio.setDailyMode(opts.mode === 'daily');
      run = new RunController({
        mode: opts.mode,
        kitId: opts.kitId,
        vigil: opts.vigil,
        expandedRules: opts.expandedRules,
      });
      screen = 'battle';
      selectedTile = null;
      selectedRelicUid = null;
      preview = null;
      audio.setMusicMode(run.encounter.ghost ? 'ghost' : 'combat');
      saveRunSummary(run);
      sync();
    },
    continueRun() {
      const loaded = loadSavedRun();
      if (!loaded) return;
      audio.playCue('ui_confirm');
      run = loaded;
      screen = 'battle';
      selectedTile = null;
      selectedRelicUid = null;
      preview = null;
      sync();
    },
    openCollection() {
      audio.playCue('page_codex');
      screen = 'collection';
      sync();
    },
    openTitle() {
      audio.playCue('ui_back');
      screen = 'title';
      preview = null;
      selectedTile = null;
      audio.setMusicMode('title');
      sync();
    },
    toggleOptions() {
      audio.playCue(showOptions ? 'ui_back' : 'ui_click');
      showOptions = !showOptions;
      sync();
    },
    toggleLog() {
      audio.playCue('ui_click');
      showLog = !showLog;
      sync();
    },
    updateAudio(patch) {
      audio.setPrefs(patch);
      sync();
    },
    resetCamera() {
      scene.resetCamera();
    },
    selectRelic(uid) {
      if (uid !== null && uid !== selectedRelicUid) audio.playCue('relic_pickup');
      selectedRelicUid = uid;
      sync();
    },
    previewBestSwap() {
      const best = findBestSwap();
      if (!best) return;
      selectedTile = { col: best.swap.x1, row: best.swap.y1 };
      preview = best.preview;
      audio.playCue('preview_trace');
      audio.playCue('tile_lift');
      sync();
    },
    confirmPreviewSwap() {
      if (!preview || !preview.legal) return;
      commitSwap(preview.swap);
    },
    enterShop() {
      run.completeCheckpoint();
      audio.playCue('tithe_gain');
      screen = run.runOver ? 'summary' : 'shop';
      audio.setMusicMode('shop');
      sync();
    },
    buyRelic(slot) {
      if (run.buyRelicOffer(slot)) {
        audio.playCue('shop_buy');
        audio.playCue('relic_snap', { delay: 0.25 });
        saveRunSummary(run);
        sync();
      }
    },
    buyReagent(slot) {
      if (run.buyReagentOffer(slot)) {
        audio.playCue('shop_buy');
        audio.playCue('reagent_place', { delay: 0.25 });
        sync();
      }
    },
    buyShelfRow() {
      if (run.buyShelfRow()) {
        audio.playCue('tithe_gain');
        audio.playCue('shelf_row_unlock', { delay: 0.15 });
        sync();
      }
    },
    rerollShop() {
      if (run.rerollShop()) {
        audio.playCue('shop_reroll');
        sync();
      }
    },
    banishRelic(slot) {
      if (run.banishOffer(slot)) {
        audio.playCue('shop_banish');
        sync();
      }
    },
    sellRelic(uid) {
      if (run.sellRelic(uid)) {
        audio.playCue('shop_sell');
        sync();
      }
    },
    rotateRelic(uid) {
      const inst = run.shelf.relics.find((r) => r.uid === uid);
      if (!inst) return;
      const nextRot = (inst.rotation + 1) % 4;
      if (run.shelf.moveRelic(uid, inst.origin, nextRot)) {
        audio.playCue('relic_rotate');
        sync();
      } else {
        audio.playCue('relic_invalid');
      }
    },
    proceedNextCheckpoint() {
      audio.playCue('ui_confirm');
      run.proceedToNextCheckpoint();
      screen = 'battle';
      selectedTile = null;
      selectedRelicUid = null;
      preview = null;
      audio.setMusicMode(run.encounter.ghost ? 'ghost' : 'combat');
      audio.setCombatIntensity(1);
      saveRunSummary(run);
      sync();
    },
    selectPalette(paletteId) {
      audio.playCue('unlock');
      collection = { ...collection, selectedPaletteId: paletteId };
      saveCollection(collection);
      sync();
    },
  };

  scene = await ReliquaryScene.create(gameEl, {
    onSelectBoardTile(col, row) {
      if (screen !== 'battle') return;
      if (selectedTile) {
        const dist = Math.abs(selectedTile.col - col) + Math.abs(selectedTile.row - row);
        if (dist === 1) {
          const swap: SwapMove = { x1: selectedTile.col, y1: selectedTile.row, x2: col, y2: row };
          if (commitSwap(swap)) return;
          if (selectedTile.col !== col || selectedTile.row !== row) audio.playCue('tile_invalid');
        }
      }
      if (selectedTile && selectedTile.col === col && selectedTile.row === row) {
        selectedTile = null;
        preview = null;
        audio.playCue('tile_drop');
        sync();
        return;
      }
      selectedTile = { col, row };
      preview = null;
      audio.playCue('tile_lift');
      sync();
    },
    onHoverBoardTile(col, row) {
      if (screen !== 'battle' || !selectedTile) return;
      const dist = Math.abs(selectedTile.col - col) + Math.abs(selectedTile.row - row);
      if (dist === 1) {
        const swap: SwapMove = { x1: selectedTile.col, y1: selectedTile.row, x2: col, y2: row };
        const p = computeFallPreview(run.encounter, swap);
        if (p.legal && !preview) audio.playCue('preview_trace');
        preview = p.legal ? p : null;
        sync();
      }
    },
    onCommitSwap(swap) {
      commitSwap(swap);
    },
    onSelectRelic(uid) {
      if (uid !== null && uid !== selectedRelicUid) audio.playCue('relic_pickup');
      else if (uid === null && selectedRelicUid !== null) audio.playCue('relic_lock');
      selectedRelicUid = uid;
      sync();
    },
    onClickShelfCell() {
      // Handled via onSelectRelic
    },
  });

  // UI hover / disabled feedback (delegated so every button, pill and tab is covered).
  let lastHover: Element | null = null;
  uiEl.addEventListener('pointerover', (e) => {
    const t = (e.target as HTMLElement | null)?.closest('button, .pill');
    if (!t || t === lastHover) return;
    lastHover = t;
    if (!(t as HTMLButtonElement).disabled) audio.playCue('ui_move');
  });
  uiEl.addEventListener(
    'pointerdown',
    (e) => {
      const t = (e.target as HTMLElement | null)?.closest('button');
      if (t && (t as HTMLButtonElement).disabled) audio.playCue('ui_disabled');
    },
    true,
  );
  uiEl.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement | null)?.closest('[data-testid="collection-screen"] .pill');
    if (t) audio.playCue('page_codex');
  });

  window.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() === 'r' && selectedRelicUid !== null && screen === 'shop') {
      actions.rotateRelic(selectedRelicUid);
    }
  });

  function sync(): void {
    if (screen !== 'title') void scene.ensureArt();
    scene.setScreenMode(screen);
    scene.syncState(run.encounter, selectedTile, selectedRelicUid, preview);
    render(
      h(App, {
        state: {
          screen,
          run,
          enc: run.encounter,
          selectedRelicUid,
          preview,
          collection,
          hasSave: hasSavedRun(),
          audioPrefs: audio.getPrefs(),
          showOptions,
          showLog,
          todayIso,
        },
        actions,
      }),
      uiEl,
    );
  }

  window.__bezelTest = {
    getState: () => ({
      screen,
      checkpoint: run.checkpointIndex,
      enemyHp: run.encounter.enemy.hp,
      wicks: run.encounter.wicks,
      tithe: run.tithe,
      relicCount: run.shelf.relics.length,
      hasPreview: Boolean(preview?.legal),
      selectedRelicUid,
    }),
    getStats: () => scene.getStats(),
    ensureArt: () => scene.ensureArt(),
      getAudioCues: () => audio.getPlayedCues(),
    startRun: (opts) =>
      actions.startRun({
        mode: opts?.mode ?? 'standard',
        kitId: opts?.kitId ?? 'acolyte',
        vigil: opts?.vigil ?? 1,
        expandedRules: opts?.expandedRules ?? false,
      }),
    openShop: () => {
      run.encounter.enemy.hp = 0;
      run.encounter.won = true;
      run.encounter.finished = true;
      actions.enterShop();
    },
    openCollection: () => actions.openCollection(),
    openTitle: () => actions.openTitle(),
    previewBestSwap: () => {
      actions.previewBestSwap();
      return preview;
    },
    commitBestSwap: () => {
      const best = findBestSwap();
      return best ? commitSwap(best.swap) : false;
    },
    selectFirstRelic: () => {
      const first = run.shelf.relics[0];
      selectedRelicUid = first ? first.uid : null;
      sync();
    },
    jumpCheckpoint: (cpIndex: number) => {
      run.checkpointIndex = Math.max(0, cpIndex) - 1;
      run.proceedToNextCheckpoint();
      run.checkpointIndex = Math.max(0, cpIndex);
      screen = 'battle';
      sync();
    },
  };

  sync();
}

void boot();
