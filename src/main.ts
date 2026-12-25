// Bezel & Bone: The Reliquary Engine — Entry Point
import { h, render } from 'preact';
import { warmDom } from '@campaign/engine/kit3d/app';
import './ui/styles.css';
import { ReliquaryAudio } from './audio/manager';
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
import type { SwapMove } from './content/types';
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

  function commitSwap(swap: SwapMove): boolean {
    if (screen !== 'battle' || run.encounter.finished) return false;
    const outcome = run.encounter.resolveTurn(swap);
    if (!outcome.legal) return false;
    audio.playSfx('match');
    if (outcome.dischargedRelicUids.length > 0) audio.playSfx('relicDischarge');
    if (outcome.siltAddedCols.length > 0) audio.playSfx('siltCompact');
    scene.spawnTurnShards(outcome);
    selectedTile = null;
    preview = null;
    saveRunSummary(run);

    if (run.encounter.finished) {
      if (run.encounter.won) {
        audio.playSfx('victory');
        if (!collection.defeatedEnemies.includes(run.encounter.enemy.def.id)) {
          collection.defeatedEnemies.push(run.encounter.enemy.def.id);
          saveCollection(collection);
        }
      } else {
        audio.playSfx('defeat');
      }
      screen = 'summary';
    }
    sync();
    return true;
  }

  const actions: UiActions = {
    startRun(opts) {
      audio.playSfx('uiClick');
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
      audio.playSfx('uiClick');
      run = loaded;
      screen = 'battle';
      selectedTile = null;
      selectedRelicUid = null;
      preview = null;
      sync();
    },
    openCollection() {
      audio.playSfx('uiClick');
      screen = 'collection';
      sync();
    },
    openTitle() {
      audio.playSfx('uiClick');
      screen = 'title';
      preview = null;
      selectedTile = null;
      audio.setMusicMode('title');
      sync();
    },
    toggleOptions() {
      showOptions = !showOptions;
      sync();
    },
    toggleLog() {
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
      selectedRelicUid = uid;
      sync();
    },
    previewBestSwap() {
      const best = findBestSwap();
      if (!best) return;
      selectedTile = { col: best.swap.x1, row: best.swap.y1 };
      preview = best.preview;
      audio.playSfx('tilePick');
      sync();
    },
    confirmPreviewSwap() {
      if (!preview || !preview.legal) return;
      commitSwap(preview.swap);
    },
    enterShop() {
      audio.playSfx('shopBuy');
      run.completeCheckpoint();
      screen = run.runOver ? 'summary' : 'shop';
      audio.setMusicMode('shop');
      sync();
    },
    buyRelic(slot) {
      if (run.buyRelicOffer(slot)) {
        audio.playSfx('shopBuy');
        saveRunSummary(run);
        sync();
      }
    },
    buyReagent(slot) {
      if (run.buyReagentOffer(slot)) {
        audio.playSfx('shopBuy');
        sync();
      }
    },
    buyShelfRow() {
      if (run.buyShelfRow()) {
        audio.playSfx('relicPlace');
        sync();
      }
    },
    rerollShop() {
      if (run.rerollShop()) {
        audio.playSfx('uiClick');
        sync();
      }
    },
    banishRelic(slot) {
      if (run.banishOffer(slot)) {
        audio.playSfx('uiClick');
        sync();
      }
    },
    sellRelic(uid) {
      if (run.sellRelic(uid)) {
        audio.playSfx('shopBuy');
        sync();
      }
    },
    rotateRelic(uid) {
      const inst = run.shelf.relics.find((r) => r.uid === uid);
      if (!inst) return;
      const nextRot = (inst.rotation + 1) % 4;
      if (run.shelf.moveRelic(uid, inst.origin, nextRot)) {
        audio.playSfx('relicPlace');
        sync();
      }
    },
    proceedNextCheckpoint() {
      audio.playSfx('uiClick');
      run.proceedToNextCheckpoint();
      screen = 'battle';
      selectedTile = null;
      selectedRelicUid = null;
      preview = null;
      audio.setMusicMode(run.encounter.ghost ? 'ghost' : 'combat');
      saveRunSummary(run);
      sync();
    },
    selectPalette(paletteId) {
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
        }
      }
      selectedTile = { col, row };
      preview = null;
      audio.playSfx('tilePick');
      sync();
    },
    onHoverBoardTile(col, row) {
      if (screen !== 'battle' || !selectedTile) return;
      const dist = Math.abs(selectedTile.col - col) + Math.abs(selectedTile.row - row);
      if (dist === 1) {
        const swap: SwapMove = { x1: selectedTile.col, y1: selectedTile.row, x2: col, y2: row };
        const p = computeFallPreview(run.encounter, swap);
        preview = p.legal ? p : null;
        sync();
      }
    },
    onCommitSwap(swap) {
      commitSwap(swap);
    },
    onSelectRelic(uid) {
      selectedRelicUid = uid;
      if (uid !== null) audio.playSfx('tilePick', 0.85);
      sync();
    },
    onClickShelfCell() {
      // Handled via onSelectRelic
    },
  });

  window.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() === 'r' && selectedRelicUid !== null && screen === 'shop') {
      actions.rotateRelic(selectedRelicUid);
    }
  });

  function sync(): void {
    if (screen !== 'title' && screen !== 'collection') void scene.ensureArt();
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
