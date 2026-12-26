// Bezel & Bone: The Reliquary Engine — Entry Point
import { h, render } from 'preact';
import { warmDom } from '@campaign/engine/kit3d/app';
import './ui/styles.css';
import { PALETTES } from './content';
import { ReliquaryAudio } from './audio/manager';
import { playTurnCues, snapshotRelics, type TurnSnap } from './audio/turnCues';
import { ReliquaryScene, type FloatingCalloutEvent } from './render/scene';
import {
  RunController,
  computeFallPreview,
  hasSavedRun,
  loadCollection,
  loadSavedRun,
  recordCollectionProgress,
  saveCollection,
  saveRunSummary,
  clearSavedRun,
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
        reagentCount: number;
        hasPreview: boolean;
        selectedRelicUid: number | null;
      };
      getStats: () => { calls: number; triangles: number; fps: number; backend: string; loadedGlbs: string[]; artReady?: boolean; artRequested?: boolean };
      startRun: (opts?: { mode?: GameMode; kitId?: string; vigil?: number; expandedRules?: boolean }) => void;
      openShop: () => void;
      openCollection: () => void;
      openOptions: () => void;
      openTitle: () => void;
      previewBestSwap: () => FallPreview | null;
      commitBestSwap: () => boolean;
      selectFirstRelic: () => void;
      jumpCheckpoint: (cpIndex: number) => void;
      showDefeat: () => void;
      ensureArt: () => Promise<boolean>;
      getAudioCues: () => string[];
      triggerInvalidSwap: () => void;
      dismissOnboarding: () => void;
      resetOnboarding: () => void;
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
  let showGuide = false;
  let collection = loadCollection();
  const todayIso = new Date().toISOString().slice(0, 10);
  const ONBOARD_KEY = 'bezel_bone_onboarding_v1';
  const REDUCED_KEY = 'bezel_bone_reduced_motion_v1';
  let onboardState: { battleDone: boolean; shopDone: boolean } = { battleDone: false, shopDone: false };
  try {
    const raw = localStorage.getItem(ONBOARD_KEY);
    if (raw) onboardState = { ...onboardState, ...(JSON.parse(raw) as Partial<typeof onboardState>) };
  } catch { /* ignore */ }
  function saveOnboard(): void {
    try { localStorage.setItem(ONBOARD_KEY, JSON.stringify(onboardState)); } catch { /* ignore */ }
  }
  let battleTourStep: number | null = null; // 0 | 1 | 2
  let showShopTip = false;

  let reducedMotion = false;
  try {
    const rawRm = localStorage.getItem(REDUCED_KEY);
    if (rawRm !== null) reducedMotion = rawRm === '1';
    else reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
  } catch { /* ignore */ }

  let floatingCallouts: FloatingCalloutEvent[] = [];

  let scene!: ReliquaryScene;

  function applySelectedPalette(): void {
    const pal = PALETTES.find((p) => p.id === collection.selectedPaletteId) ?? PALETTES[0];
    if (pal && scene) scene.applyPalette(pal);
  }

  function findBestSwap(): { swap: SwapMove; preview: FallPreview } | null {
    const swaps = run.encounter.board.legalSwaps();
    if (swaps.length === 0) return null;
    let best: { swap: SwapMove; preview: FallPreview } | null = null;
    for (const s of swaps.slice(0, 24)) {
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
    const titheBefore = run.tithe;
    const outcome = run.encounter.resolveTurn(swap);
    if (!outcome.legal) {
      audio.playCue('tile_invalid');
      scene.playInvalidSwap(swap);
      return false;
    }
    const after = snapTurn();
    const relicRowFn = (uid: number) => {
      const inst = run.encounter.shelf.relics.find((r) => r.uid === uid);
      return inst ? Math.max(...inst.footprintLive.map((c) => c.y)) : 0;
    };
    playTurnCues(
      audio,
      outcome,
      before,
      after,
      run.encounter.log,
      relicRowFn,
      run.encounter.ghost !== null,
    );
    audio.setCombatIntensity(run.encounter.enemy.hp / Math.max(1, run.encounter.enemy.maxHp));
    scene.spawnTurnShards(outcome);
    const wickDelta = Math.max(0, after.wicks - before.wicks);
    const wardChanged = after.ward !== before.ward;
    const piercedWard = outcome.wardedLoss === 0 && outcome.damageDealt > 0 && run.encounter.enemy.ward.length > 0;
    scene.playTurnJuice(swap, outcome, {
      wickDelta,
      wardChanged,
      piercedWard,
      titheGain: outcome.won ? Math.max(0, run.tithe - titheBefore + 6) : 0,
      relicRow: relicRowFn,
    });
    selectedTile = null;
    preview = null;
    if (run.encounter.finished && !run.encounter.won) {
      // BB-G29: a lost run is over — clear the active save so it cannot be retried via Continue.
      clearSavedRun();
    } else if (run.encounter.finished && run.encounter.won) {
      // BB-G29: persist the Victory Summary so Continue reopens it instead of restarting the won fight.
      saveRunSummary(run, 'summary');
    } else {
      saveRunSummary(run, 'battle');
    }

    if (run.encounter.finished) {
      if (run.encounter.won) {
        if (run.mode !== 'endless' && run.checkpointIndex >= SIM.CHECKPOINTS - 1) {
          audio.playCue('vigil_victory', { delay: 0.45 });
          audio.playCue('mus_run_won', { delay: 2.2 });
        }
        collection = recordCollectionProgress(collection, run, todayIso);
      }
      screen = 'summary';
    }
    sync();
    return true;
  }

  /** BB-G29/BB-G30: save battle, shop, or victory summary; never keep a defeated run. */
  function flushActiveRunSave(): void {
    if (screen === 'summary') {
      if (run.encounter.finished && !run.encounter.won) clearSavedRun();
      else if (run.encounter.won) saveRunSummary(run, 'summary');
      return;
    }
    if (screen === 'battle' || screen === 'shop') {
      if (screen === 'battle' && run.encounter.finished && !run.encounter.won) {
        clearSavedRun();
        return;
      }
      saveRunSummary(run, screen === 'shop' || run.shop ? 'shop' : 'battle');
    }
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
      collection = recordCollectionProgress(collection, run, todayIso);
      screen = 'battle';
      selectedTile = null;
      selectedRelicUid = null;
      preview = null;
      audio.setMusicMode(run.encounter.ghost ? 'ghost' : 'combat');
      saveRunSummary(run);
      if (!onboardState.battleDone && run.checkpointIndex === 0) {
        battleTourStep = 0;
      } else {
        battleTourStep = null;
      }
      sync();
    },
    continueRun() {
      const loaded = loadSavedRun();
      if (!loaded) return;
      audio.playCue('ui_confirm');
      run = loaded;
      // BB-G28: resume on the exact screen the run was saved on (Tithe Shop or mid-battle).
      const resumeInShop = run.resumeScreen === 'shop' && run.shop !== null;
      // BB-G29: a saved Victory Summary reopens on the summary screen.
      const resumeInSummary = !resumeInShop && run.resumeScreen === 'summary' && run.encounter.finished && run.encounter.won;
      screen = resumeInShop ? 'shop' : resumeInSummary ? 'summary' : 'battle';
      selectedTile = null;
      selectedRelicUid = null;
      preview = null;
      // BB-G07: Stop Title music and enter proper combat/ghost/daily audio mode on resume
      audio.setDailyMode(run.mode === 'daily');
      if (resumeInShop) {
        audio.setMusicMode('shop');
        sync();
        return;
      }
      if (resumeInSummary) {
        sync();
        return;
      }
      audio.setMusicMode(run.encounter.ghost ? 'ghost' : 'combat');
      audio.setCombatIntensity(run.encounter.enemy.hp / Math.max(1, run.encounter.enemy.maxHp));
      sync();
    },
    openCollection() {
      audio.playCue('page_codex');
      screen = 'collection';
      sync();
    },
    openTitle() {
      audio.playCue('ui_back');
      // BB-G28: flush the latest battle/shop state (and which screen) right before returning to Title.
      if (screen === 'battle' || screen === 'shop' || screen === 'summary') {
        flushActiveRunSave();
      }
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
      // BB-A10: opening Why Log on compact viewports closes the Relic Inspector.
      if (showLog && (window.innerWidth <= 900 || window.innerHeight <= 500)) selectedRelicUid = null;
      sync();
    },
    toggleGuide() {
      audio.playCue(showGuide ? 'ui_back' : 'ui_click');
      showGuide = !showGuide;
      sync();
    },
    updateAudio(patch) {
      audio.setPrefs(patch);
      sync();
    },
    resetCamera() {
      scene.resetCamera();
    },
    setReducedMotion(val: boolean) {
      reducedMotion = val;
      try { localStorage.setItem(REDUCED_KEY, val ? '1' : '0'); } catch { /* ignore */ }
      scene.setReducedMotion(val);
      sync();
    },
    nextBattleTourStep() {
      audio.playCue('ui_click');
      if (battleTourStep === null) return;
      if (battleTourStep >= 2) {
        battleTourStep = null;
        onboardState.battleDone = true;
        saveOnboard();
      } else {
        battleTourStep += 1;
      }
      sync();
    },
    prevBattleTourStep() {
      audio.playCue('ui_back');
      if (battleTourStep === null || battleTourStep <= 0) return;
      battleTourStep -= 1;
      sync();
    },
    skipBattleTour() {
      audio.playCue('ui_back');
      battleTourStep = null;
      onboardState.battleDone = true;
      saveOnboard();
      sync();
    },
    dismissShopTip() {
      audio.playCue('ui_click');
      showShopTip = false;
      onboardState.shopDone = true;
      saveOnboard();
      sync();
    },
    replayOnboarding() {
      audio.playCue('ui_confirm');
      onboardState = { battleDone: false, shopDone: false };
      saveOnboard();
      showOptions = false;
      showGuide = false;
      if (screen === 'battle') battleTourStep = 0;
      else if (screen === 'shop') showShopTip = true;
      sync();
    },
    selectRelic(uid) {
      if (uid !== null && uid !== selectedRelicUid) audio.playCue('relic_pickup');
      selectedRelicUid = uid;
      if (uid !== null && (window.innerWidth <= 900 || window.innerHeight <= 500)) showLog = false;
      sync();
    },
    previewBestSwap() {
      const best = findBestSwap();
      if (!best) return;
      selectedTile = { col: best.swap.x1, row: best.swap.y1 };
      preview = best.preview;
      // BB-G05: Auto-dismiss inspector on compact viewports so preview banner is never buried
      if (window.innerWidth <= 900 || window.innerHeight <= 460) {
        selectedRelicUid = null;
      }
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
      collection = recordCollectionProgress(collection, run, todayIso);
      audio.playCue('tithe_gain');
      screen = run.runOver ? 'summary' : 'shop';
      audio.setMusicMode('shop');
      if (screen === 'shop' && !onboardState.shopDone) {
        showShopTip = true;
      }
      saveRunSummary(run);
      sync();
    },
    buyRelic(slot, origin, rotation) {
      if (run.buyRelicOffer(slot, origin, rotation)) {
        audio.playCue('shop_buy');
        audio.playCue('relic_snap', { delay: 0.2 });
        collection = recordCollectionProgress(collection, run, todayIso);
        saveRunSummary(run);
        sync();
        return true;
      }
      audio.playCue('relic_invalid');
      return false;
    },
    buyReagent(slot, cell) {
      if (run.buyReagentOffer(slot, cell)) {
        audio.playCue('shop_buy');
        audio.playCue('reagent_place', { delay: 0.2 });
        saveRunSummary(run);
        sync();
        return true;
      }
      audio.playCue('relic_invalid');
      return false;
    },
    moveRelic(uid, origin, rotation) {
      if (run.shelf.moveRelic(uid, origin, rotation)) {
        audio.playCue('relic_snap');
        saveRunSummary(run);
        sync();
        return true;
      }
      audio.playCue('relic_invalid');
      return false;
    },
    moveReagent(uid, cell) {
      if (run.shelf.moveReagent(uid, cell)) {
        audio.playCue('reagent_place');
        saveRunSummary(run);
        sync();
        return true;
      }
      audio.playCue('relic_invalid');
      return false;
    },
    toggleOfferLock(kind, slot) {
      if (run.toggleOfferLock(kind, slot)) {
        audio.playCue('ui_click');
        // BB-G30: persist lock/unlock immediately so a reload keeps it.
        saveRunSummary(run);
        sync();
      }
    },
    buyShelfRow() {
      if (run.buyShelfRow()) {
        audio.playCue('tithe_gain');
        audio.playCue('shelf_row_unlock', { delay: 0.15 });
        saveRunSummary(run);
        sync();
      }
    },
    rerollShop() {
      if (run.rerollShop()) {
        audio.playCue('shop_reroll');
        saveRunSummary(run);
        sync();
      }
    },
    banishRelic(slot) {
      if (run.banishOffer(slot)) {
        audio.playCue('shop_banish');
        saveRunSummary(run);
        sync();
      }
    },
    sellRelic(uid) {
      if (run.sellRelic(uid)) {
        audio.playCue('shop_sell');
        saveRunSummary(run);
        sync();
      }
    },
    rotateRelic(uid) {
      const inst = run.shelf.relics.find((r) => r.uid === uid);
      if (!inst) return;
      const nextRot = (inst.rotation + 1) % 4;
      if (run.shelf.moveRelic(uid, inst.origin, nextRot)) {
        audio.playCue('relic_rotate');
        saveRunSummary(run);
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
      applySelectedPalette();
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
        if (p.legal && (window.innerWidth <= 900 || window.innerHeight <= 460)) {
          selectedRelicUid = null;
        }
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
      // BB-A10: opening the Relic Inspector collapses the Why Log on compact viewports.
      if (uid !== null && (window.innerWidth <= 900 || window.innerHeight <= 500)) showLog = false;
      sync();
    },
    onClickShelfCell() {
      // Handled via onSelectRelic
    },
    onFloatingCallout(ev) {
      floatingCallouts = [...floatingCallouts.slice(-5), ev];
      sync();
      window.setTimeout(() => {
        floatingCallouts = floatingCallouts.filter((c) => c.id !== ev.id);
        sync();
      }, 1150);
    },
  });
  scene.setReducedMotion(reducedMotion);

  applySelectedPalette();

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
          showGuide,
          todayIso,
          reducedMotion,
          floatingCallouts,
          battleTourStep,
          showShopTip,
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
      reagentCount: run.shelf.reagents.length,
      hasPreview: Boolean(preview?.legal),
      selectedRelicUid,
    }),
    getStats: () => scene.getStats(),
    ensureArt: () => scene.ensureArt(),
    getAudioCues: () => audio.getPlayedCues(),
    triggerInvalidSwap: () => {
      // Find two adjacent cells whose swap is illegal
      const enc = run.encounter;
      for (let c = 0; c < SIM.COLUMNS - 1; c++) {
        for (let r = 0; r < enc.board.columnHeight(c); r++) {
          if (r >= enc.board.columnHeight(c + 1)) continue;
          const sw: SwapMove = { x1: c, y1: r, x2: c + 1, y2: r };
          const p = computeFallPreview(enc, sw);
          if (!p.legal) {
            commitSwap(sw);
            return;
          }
        }
      }
    },
    dismissOnboarding: () => {
      battleTourStep = null;
      showShopTip = false;
      onboardState = { battleDone: true, shopDone: true };
      saveOnboard();
      sync();
    },
    resetOnboarding: () => {
      actions.replayOnboarding();
    },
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
    openOptions: () => actions.toggleOptions(),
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
      if (selectedRelicUid !== null && (window.innerWidth <= 900 || window.innerHeight <= 500)) showLog = false;
      sync();
    },
    showDefeat: () => {
      run.encounter.won = false;
      run.encounter.finished = true;
      clearSavedRun(); // BB-G29
      screen = 'summary';
      sync();
    },
    jumpCheckpoint: (cpIndex: number) => {
      const clamped = run.mode === 'endless' ? Math.max(0, cpIndex) : Math.min(SIM.CHECKPOINTS - 1, Math.max(0, cpIndex));
      run.checkpointIndex = clamped - 1;
      run.proceedToNextCheckpoint();
      run.checkpointIndex = clamped;
      screen = 'battle';
      sync();
    },
  };

  // BB-G30: flush the active run when the page is hidden or unloaded (reload, tab switch, mobile discard).
  const flushOnHide = (): void => flushActiveRunSave();
  window.addEventListener('pagehide', flushOnHide);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushOnHide();
  });

  sync();
}

void boot();
