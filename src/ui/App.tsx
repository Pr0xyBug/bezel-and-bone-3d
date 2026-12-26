import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  ENEMIES,
  KITS,
  PALETTES,
  REAGENTS,
  RELICS,
  RULES,
  RULE_BY_ENUM,
  getRelic,
  rotateCells,
} from '../content';
import {
  RARITY_NAMES,
  SIM,
  TILE_COLORS,
  TILE_NAMES,
  banishCost,
  depthBand,
  rerollCost,
  type ReagentDef,
  type RelicDef,
  type TileType,
} from '../content/types';
import type { AudioPrefs } from '../audio/manager';
import type { FloatingCalloutEvent } from '../render/scene';
import type { Encounter } from '../sim/encounter';
import type { FallPreview } from '../sim/preview';
import type { CollectionProgress, GameMode, RunController } from '../sim/run';
import {
  relicDeepestRow,
  relicSocketCells,
  type RelicInstance,
} from '../sim/shelf';
import { formatRelicMechanics } from './relicSummary';

export type ScreenMode = 'title' | 'battle' | 'shop' | 'collection' | 'summary';

export interface UiState {
  screen: ScreenMode;
  run: RunController;
  enc: Encounter;
  selectedRelicUid: number | null;
  preview: FallPreview | null;
  collection: CollectionProgress;
  hasSave: boolean;
  audioPrefs: AudioPrefs;
  showOptions: boolean;
  showLog: boolean;
  showGuide: boolean;
  todayIso: string;
  reducedMotion: boolean;
  floatingCallouts: readonly FloatingCalloutEvent[];
  battleTourStep: number | null;
  showShopTip: boolean;
}

export interface UiActions {
  startRun: (opts: { mode: GameMode; kitId: string; vigil: number; expandedRules: boolean }) => void;
  continueRun: () => void;
  openCollection: () => void;
  openTitle: () => void;
  toggleOptions: () => void;
  toggleLog: () => void;
  toggleGuide: () => void;
  updateAudio: (patch: Partial<AudioPrefs>) => void;
  resetCamera: () => void;
  selectRelic: (uid: number | null) => void;
  previewBestSwap: () => void;
  confirmPreviewSwap: () => void;
  enterShop: () => void;
  buyRelic: (slot: number, origin?: { x: number; y: number }, rotation?: number) => boolean;
  buyReagent: (slot: number, cell?: { x: number; y: number }) => boolean;
  moveRelic: (uid: number, origin: { x: number; y: number }, rotation: number) => boolean;
  moveReagent: (uid: number, cell: { x: number; y: number }) => boolean;
  toggleOfferLock: (kind: 'relic' | 'reagent', slot: number) => void;
  buyShelfRow: () => void;
  rerollShop: () => void;
  banishRelic: (slot: number) => void;
  sellRelic: (uid: number) => void;
  rotateRelic: (uid: number) => void;
  proceedNextCheckpoint: () => void;
  selectPalette: (paletteId: string) => void;
  setReducedMotion: (val: boolean) => void;
  nextBattleTourStep: () => void;
  skipBattleTour: () => void;
  prevBattleTourStep: () => void;
  dismissShopTip: () => void;
  replayOnboarding: () => void;
}

type ShopPick =
  | { kind: 'buyRelic'; slot: number; def: RelicDef; rot: number }
  | { kind: 'buyReagent'; slot: number; def: ReagentDef }
  | { kind: 'moveRelic'; uid: number; def: RelicDef; rot: number }
  | { kind: 'moveReagent'; uid: number; def: ReagentDef };

const ART = './assets/pictures';
const TILE_ICON_NAMES = ['bone', 'salt', 'wax', 'iron', 'blood'];
const TAG_ICON_NAMES = ['bone', 'wax', 'iron', 'salt', 'blood', 'pillar', 'deep', 'wide', 'tall', 'hollow', 'growing', 'waning'];

function tileIcon(tile: number): string {
  return `${ART}/icons/icon_tile_${TILE_ICON_NAMES[tile] ?? 'bone'}.webp`;
}

function tagIcon(tag: number): string {
  return `${ART}/icons/icon_tag_${TAG_ICON_NAMES[tag] ?? 'bone'}.webp`;
}

function ruleIcon(ruleId: string): string | null {
  return `${ART}/icons/icon_rule_${ruleId}.webp`;
}

function enemyPortrait(enemyId: string): string | null {
  return `${ART}/portraits/portrait_enemy_${enemyId}.webp`;
}

function TagRow({ tags }: { tags: readonly number[] }) {
  if (tags.length === 0) return null;
  return (
    <div class="tag-row">
      {tags.map((t) => (
        <img key={t} class="tag-icon" src={tagIcon(t)} alt={TAG_ICON_NAMES[t] ?? ''} title={(TAG_ICON_NAMES[t] ?? '').toUpperCase()} draggable={false} />
      ))}
    </div>
  );
}

const TILE_TOOLTIPS: readonly string[] = [
  'Bone — fuels Bone relics for direct damage.',
  'Salt — clears Silt and Sediment from your shelf.',
  'Wax — fuels Candle relics and refunds turns.',
  'Iron — pierces enemy Ward shields for full damage.',
  'Blood — builds Fervour to multiply all damage.',
];

function TileBadge({ label, tile, tip }: { label: string; tile: TileType; tip?: string }) {
  return (
    <span class="tile-badge" title={tip ? `${tip} ${TILE_TOOLTIPS[tile] ?? ''}` : (TILE_TOOLTIPS[tile] ?? '')}>
      <img class="tile-icon" src={tileIcon(tile)} alt="" draggable={false} />
      {label}: {TILE_NAMES[tile]}
    </span>
  );
}

/** BB-G24: plain-English keyword definitions shown as hover/tap tooltips. */
const KEYWORD_TIPS = {
  temper: 'Temper — bonus damage stored on a relic. Some relics deal damage based on their Temper.',
  fervour: 'Fervour — your damage multiplier. Blood tiles and some relics raise it.',
  silt: 'Silt — blocked tiles on your shelf that drown relics. Salt tiles clear Silt.',
  spawns: 'Spawns — this relic adds more of this tile to its column when the board refills.',
  charges: 'Charges from — this relic gains charge when this tile drops onto it.',
  needs: 'Needs — how much charge this relic needs before it fires.',
} as const;

/** BB-G21: show sim log/preview strings with the plain-English glossary (sim text stays untouched). */
export function plainLogText(text: string): string {
  return text
    .replace(/^TALLY (\d)/, 'Damage $1')
    .replace(/\+(\d+) Iron Tally\b/g, '+$1 Damage (Pierces Ward)')
    .replace(/\+(\d+) Tally\b/g, '+$1 Damage')
    // Only resource phrases — never relic names like "Ossuary Wick".
    .replace(/([+-]?\d+) wicks?\b/g, (_m, n) => `${n} Candle turn${n === '1' || n === '-1' || n === '+1' ? '' : 's'}`)
    .replace(/\bwick\(s\)/g, 'Candle turn(s)')
    .replace(/\b0 wick cost\b/g, '0 Candle turn cost')
    .replace(/\(wick cap\)/g, '(Candle turn cap)')
    .replace(/\bFinal Wick!/g, 'Last Candle turn!')
    .replace(/-(\d+) Wick\b/g, '-$1 Candle turn');
}

/** QA P3: the checkpoint reward is paid when you enter the shop, so preview it on the summary. */
function summaryTithe(run: RunController, enc: Encounter): { total: number; earned: number } {
  if (!enc.won || run.runOver) return { total: run.tithe, earned: 0 };
  if (run.mode !== 'endless' && run.checkpointIndex >= SIM.CHECKPOINTS - 1) return { total: run.tithe, earned: 0 };
  const cp = Math.min(run.checkpointIndex, SIM.TITHE_AFTER_CHECKPOINT.length - 1);
  const base = SIM.TITHE_AFTER_CHECKPOINT[cp]!;
  const overkill = Math.min(SIM.OVERKILL_TITHE_CAP, enc.wicks * SIM.OVERKILL_TITHE_PER_WICK);
  const ghost = enc.ghost ? SIM.GHOST_CLEAR_TITHE : 0;
  const earned = base + overkill + ghost;
  return { total: run.tithe + earned, earned };
}

function RelicBadges({ def }: { def: RelicDef }) {
  return (
    <div class="relic-badges">
      {def.sign !== -1 && <TileBadge label="Spawns" tile={def.sign} tip={KEYWORD_TIPS.spawns} />}
      {def.thirst.map((t) => <TileBadge key={t} label="Charges from" tile={t} tip={KEYWORD_TIPS.charges} />)}
      {def.threshold > 0 && <span class="tile-badge" title={KEYWORD_TIPS.needs}>Needs: {def.threshold}</span>}
    </div>
  );
}


/** BB-A18: keep whole words so shelf cells never clip mid-word ("Knuckle N"). */
function shelfShortLabel(name: string): string {
  return name.replace(/^The\s+/i, '').trim();
}

export function App({ state, actions }: { state: UiState; actions: UiActions }) {
  const [kitId, setKitId] = useState(KITS[0]!.id);
  const [vigil, setVigil] = useState(1);
  const [expandedRules, setExpandedRules] = useState(false);
  const [colTab, setColTab] = useState<'relics' | 'enemies' | 'rules' | 'palettes'>('relics');
  const [shopPick, setShopPick] = useState<ShopPick | null>(null);
  const shelfPanelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shopPick) return;
    shelfPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [shopPick]);
  const [hoverCell, setHoverCell] = useState<{ x: number; y: number } | null>(null);
  const [guideDismissed, setGuideDismissed] = useState(false);
  // Eric UX: Return to Title lives inside Options and always asks for confirmation first.
  const [confirmReturnTitle, setConfirmReturnTitle] = useState(false);
  const cancelReturnRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Reset the confirmation whenever Options closes or reopens.
    setConfirmReturnTitle(false);
  }, [state.showOptions, state.screen]);
  useEffect(() => {
    if (confirmReturnTitle) cancelReturnRef.current?.focus();
  }, [confirmReturnTitle]);
  const inActiveRun = state.screen === 'battle' || state.screen === 'shop';

  const { enc, run, preview } = state;
  const selectedRelic: RelicInstance | null =
    state.selectedRelicUid !== null ? (enc.shelf.relics.find((r) => r.uid === state.selectedRelicUid) ?? null) : null;
  const activeRuleDef = RULE_BY_ENUM.get(enc.enemy.rule);

  // Clear shop selection whenever leaving the shop
  useEffect(() => {
    if (state.screen !== 'shop' && shopPick !== null) {
      setShopPick(null);
      setHoverCell(null);
    }
  }, [state.screen]);

  // Press R in shop to rotate picked relic (BB-G01 / BB-G11)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (state.screen !== 'shop') return;
      if (e.key.toLowerCase() === 'r' && shopPick && (shopPick.kind === 'buyRelic' || shopPick.kind === 'moveRelic')) {
        e.preventDefault();
        setShopPick({ ...shopPick, rot: (shopPick.rot + 1) % 4 });
      } else if (e.key === 'Escape' && shopPick) {
        setShopPick(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state.screen, shopPick]);

  // Compute preview cells for shop spatial placement
  const previewCells = new Map<string, boolean>();
  if (state.screen === 'shop' && shopPick && hoverCell) {
    if (shopPick.kind === 'buyRelic' || shopPick.kind === 'moveRelic') {
      const ignoreUid = shopPick.kind === 'moveRelic' ? shopPick.uid : -1;
      const valid = run.shelf.canPlaceRelic(shopPick.def, hoverCell, shopPick.rot, ignoreUid);
      const rotCells = rotateCells(shopPick.def.footprint, shopPick.rot);
      for (const c of rotCells) {
        previewCells.set(`${hoverCell.x + c.x},${hoverCell.y + c.y}`, valid);
      }
    } else {
      const ignoreUid = shopPick.kind === 'moveReagent' ? shopPick.uid : -1;
      const valid = run.shelf.canPlaceReagent(hoverCell, ignoreUid);
      previewCells.set(`${hoverCell.x},${hoverCell.y}`, valid);
    }
  }

  // Open socket map for shop shelf grid
  const openSocketSet = new Set<string>();
  if (state.screen === 'shop') {
    for (const r of run.shelf.relics) {
      for (const sc of relicSocketCells(r, run.shelf.expandedRules)) {
        if (!run.shelf.reagentAt(sc.x, sc.y)) {
          openSocketSet.add(`${sc.x},${sc.y}`);
        }
      }
    }
  }

  function handleShopCellClick(x: number, y: number): void {
    if (shopPick) {
      if (shopPick.kind === 'buyRelic') {
        if (actions.buyRelic(shopPick.slot, { x, y }, shopPick.rot)) {
          setShopPick(null);
        }
      } else if (shopPick.kind === 'buyReagent') {
        if (actions.buyReagent(shopPick.slot, { x, y })) {
          setShopPick(null);
        }
      } else if (shopPick.kind === 'moveRelic') {
        if (actions.moveRelic(shopPick.uid, { x, y }, shopPick.rot)) {
          setShopPick(null);
        }
      } else if (shopPick.kind === 'moveReagent') {
        if (actions.moveReagent(shopPick.uid, { x, y })) {
          setShopPick(null);
        }
      }
      return;
    }
    // No active pick: click an existing reagent or relic on the grid to pick it up & move/rotate/sell
    const rg = run.shelf.reagentAt(x, y);
    if (rg) {
      setShopPick({ kind: 'moveReagent', uid: rg.uid, def: rg.def });
      return;
    }
    const rel = run.shelf.relicAt(x, y);
    if (rel) {
      setShopPick({ kind: 'moveRelic', uid: rel.uid, def: rel.def, rot: rel.rotation });
    }
  }

  const nextRowCost = run.nextShelfRowCost();
  const curRerollCost = run.shop ? rerollCost(run.shop.rerollsDone) : 0;
  const curBanishCost = run.shop ? banishCost(run.shop.banishesDone) : 0;

  return (
    <div>
      {state.screen === 'title' && (
        <div class="title-overlay" data-testid="title-screen">
          <div class="title-card">
            <img class="title-logo" src={`${ART}/ui/logo_bezel_bone_3d.webp`} alt="Bezel & Bone: The Reliquary Engine" draggable={false} />
            <div class="title-eyebrow">3D Reliquary Edition</div>
            <h1 class="title-h1 sr-only">BEZEL &amp; BONE</h1>
            <p class="title-sub">Match tiles to charge 3D relics, chain combos, and shatter enemies before your candle burns out.</p>

            <div class="setup-grid">
              <div class="setup-box">
                <div class="setup-label vellum-heading">Starting Kit</div>
                <div class="kit-pills">
                  {KITS.map((k) => (
                    <button
                      key={k.id}
                      class={`pill ${kitId === k.id ? 'active' : ''}`}
                      onClick={() => setKitId(k.id)}
                    >
                      <img class="pill-icon" src={`${ART}/icons/icon_kit_${k.id}.webp`} alt="" draggable={false} />
                      {k.name.replace('The ', '')}
                    </button>
                  ))}
                </div>
                <div class="kit-desc">{(KITS.find((k) => k.id === kitId) ?? KITS[0]!).circuit || 'Balanced starter circuit.'}</div>
              </div>

              <div class="setup-box">
                <div class="setup-label vellum-heading">Vigil Difficulty ({vigil} / {SIM.VIGILS})</div>
                <div class="kit-pills">
                  {[1, 2, 3, 4, 5, 6, 7].map((v) => (
                    <button
                      key={v}
                      class={`pill ${vigil === v ? 'active' : ''}`}
                      onClick={() => setVigil(v)}
                    >
                      <img class="pill-icon" src={`${ART}/icons/icon_vigil_${v}.webp`} alt="" draggable={false} />
                      V{v}
                    </button>
                  ))}
                </div>
                <div class="kit-desc">
                  {vigil === 1 && 'Standard 10-fight run. Best place to start.'}
                  {vigil === 2 && 'Enemy modifiers start earlier (Fight 3).'}
                  {vigil === 3 && 'Enemies have +15% HP.'}
                  {vigil === 4 && 'Enemies Ward +1 extra column from Fight 4 on.'}
                  {vigil === 5 && 'Start each fight with 1 fewer Candle turn.'}
                  {vigil === 6 && 'Enemies have +25% HP.'}
                  {vigil === 7 && 'Enemies stack 2 modifiers from Fight 6 on.'}
                </div>
              </div>
            </div>

            <label
              class="toggle-row pointer-auto"
              title="Classic Rules is the standard ruleset. Expanded Rules lets matches of 4 or 5 Wax tiles give back Candle turns, adds 10 extra relic sockets, and adds extra combo triggers."
            >
              <div>
                <div>
                  <strong>Ruleset:</strong> {expandedRules ? 'Expanded Rules' : 'Classic Rules (Default)'}
                </div>
                <div class="toggle-hint">
                  {expandedRules
                    ? '4/5-tile Wax matches refund Candle turns · +10 socketed relics · extra combo triggers'
                    : 'Balanced classic ruleset (toggle on for Wax turn refunds and extra reagent sockets)'}
                </div>
              </div>
              <input
                class="brass-check"
                type="checkbox"
                checked={expandedRules}
                onChange={(e) => setExpandedRules((e.target as HTMLInputElement).checked)}
              />
            </label>

            <div class="title-actions">
              <button
                class="btn btn-primary"
                data-testid="btn-start-standard"
                onClick={() => actions.startRun({ mode: 'standard', kitId, vigil, expandedRules })}
              >
                <img class="btn-icon" src={`${ART}/icons/icon_mode_mastery.webp`} alt="" draggable={false} />
                Begin Standard Run
              </button>
              {state.hasSave && (
                <button class="btn" onClick={actions.continueRun}>Continue Saved Run</button>
              )}
              <button
                class="btn"
                data-testid="btn-start-daily"
                onClick={() => actions.startRun({ mode: 'daily', kitId, vigil: 1, expandedRules })}
              >
                <img class="btn-icon" src={`${ART}/icons/icon_mode_daily.webp`} alt="" draggable={false} />
                <span>Daily Reliquary <span class="daily-date nowrap">({state.todayIso})</span></span>
              </button>
              <button
                class="btn"
                data-testid="btn-start-endless"
                onClick={() => actions.startRun({ mode: 'endless', kitId, vigil, expandedRules })}
              >
                <img class="btn-icon" src={`${ART}/icons/icon_mode_endless.webp`} alt="" draggable={false} />
                Endless Vigil
              </button>
              <button class="btn" data-testid="btn-collection" onClick={actions.openCollection}>
                Collection Shelf ({RELICS.length})
              </button>
              <button class="btn" onClick={actions.toggleOptions}>
                <img class="btn-icon" src={`${ART}/icons/icon_mode_zen.webp`} alt="" draggable={false} />
                Options &amp; Audio
              </button>
            </div>
          </div>
        </div>
      )}

      {state.screen === 'battle' && (
        <div>
          {/* BB-A04 / BB-G05: Top HUD stack keeps .preview-banner cleanly in flow below .hud-top */}
          <div class="hud-top-stack">
            <div class="hud-top" data-testid="battle-hud">
              <div class="hud-enemy">
                <span class="cp-tag">
                  {run.mode === 'endless'
                    ? `ENDLESS ${run.checkpointIndex + 1}`
                    : `CP ${Math.min(SIM.CHECKPOINTS, run.checkpointIndex + 1)}/10`}
                </span>
                {enemyPortrait(enc.enemy.def.id) && (
                  <img class="enemy-portrait" src={enemyPortrait(enc.enemy.def.id)!} alt="" draggable={false} />
                )}
                <span class="enemy-name">{enc.enemy.def.name}</span>
                <div class="hp-bar-wrap">
                  <div
                    class="hp-bar-fill"
                    style={{ width: `${Math.max(0, Math.min(100, (enc.enemy.hp / Math.max(1, enc.enemy.maxHp)) * 100))}%` }}
                  />
                  <div class="hp-bar-text">{enc.enemy.hp} / {enc.enemy.maxHp}</div>
                </div>
              </div>

              <div class="hud-stats">
                {enc.ghost && (
                  <span class="stat-chip ghost" title="Unclaimed tiles in Ghost columns charge the Shade and drain Candle turns (max -2 per fight).">
                    GHOST: {enc.ghost.name}
                  </span>
                )}
                {activeRuleDef && (
                  <span class="stat-chip rule" title={activeRuleDef.text}>
                    {ruleIcon(activeRuleDef.id) && <img class="chip-icon" src={ruleIcon(activeRuleDef.id)!} alt="" draggable={false} />}
                    {activeRuleDef.name}
                  </span>
                )}
                <span class={`stat-chip ${enc.wicks <= 3 ? 'warn' : ''}`} data-testid="wick-counter">
                  <span class="candle-meter" aria-hidden="true">
                    <span class="candle-meter-fill" style={{ height: `${Math.max(6, Math.min(100, (enc.wicks / Math.max(1, enc.wicksMax)) * 100))}%` }} />
                  </span>
                  Candle {enc.wicks}/{enc.wicksMax}
                </span>
                <span class="stat-chip" title={KEYWORD_TIPS.fervour}>Fervour ×{enc.fervour.toFixed(2)}</span>
                <button class="btn btn-sm" onClick={actions.toggleGuide} title="How to Play / Circuit Guide">?</button>
                <button class="btn btn-sm" onClick={actions.resetCamera} title="Reset 3D Camera">Cam</button>
                <button class="btn btn-sm btn-options-hud" data-testid="btn-battle-options" onClick={actions.toggleOptions} title="Options & Audio" aria-label="Options & Audio">⚙</button>
              </div>
            </div>

            {preview && preview.legal && (
              <div class="preview-banner" data-testid="fall-preview">
                <span><strong>SWAP PREVIEW</strong></span>
                <span class="preview-dmg">+{preview.projectedDamage} DMG</span>
                <span class="preview-drinks">
                  {preview.mawDrinks.length > 0
                    ? `Charges: ${preview.mawDrinks.map((d) => `${d.relicName}${d.willDischarge ? ' ⚡FIRES' : ''}`).join(', ')}`
                    : 'No relic match (falls to bottom)'}
                </span>
                {preview.warnings.length > 0 && (
                  <span class="preview-warn">{preview.warnings.map(plainLogText).join(' · ')}</span>
                )}
                <button class="btn btn-primary btn-sm nowrap" onClick={actions.confirmPreviewSwap}>
                  Make Swap
                </button>
              </div>
            )}

            {void guideDismissed}
          </div>

          {selectedRelic && (
            <div class="inspector-card" data-testid="relic-inspector">
              <div class="inspector-head">
                <div>
                  <div class="inspector-title">{selectedRelic.def.name}</div>
                  <div class="inspector-sub">
                    {RARITY_NAMES[selectedRelic.def.rarity]} · {selectedRelic.def.footprintId} · <span class="nowrap">Band ×{depthBand(relicDeepestRow(selectedRelic))}</span>
                  </div>
                </div>
                <button class="btn btn-sm btn-close-sq" onClick={() => actions.selectRelic(null)} aria-label="Close Inspector">✕</button>
              </div>
              <div class="inspector-meta">
                {selectedRelic.def.sign !== -1 && <TileBadge label="Spawns" tile={selectedRelic.def.sign} tip={KEYWORD_TIPS.spawns} />}
                {selectedRelic.def.thirst.map((t) => <TileBadge key={t} label="Charges from" tile={t} tip={KEYWORD_TIPS.charges} />)}
              </div>
              {selectedRelic.thresholdLive > 0 && (
                <div>
                  <div style={{ fontSize: '11px', fontFamily: 'system-ui, sans-serif', marginBottom: '3px', display: 'flex', justifyContent: 'space-between' }}>
                    <span>Charge {selectedRelic.charge} / {selectedRelic.thresholdLive}</span>
                    {selectedRelic.temper > 0 && <span title={KEYWORD_TIPS.temper}>Temper +{selectedRelic.temper}</span>}
                  </div>
                  <div class="charge-track">
                    <div
                      class="charge-fill"
                      style={{ width: `${Math.min(100, (selectedRelic.charge / Math.max(1, selectedRelic.thresholdLive)) * 100)}%` }}
                    />
                  </div>
                </div>
              )}
              <div class="mech-rule">{formatRelicMechanics(selectedRelic.def)}</div>
              <p class="inspector-text">{selectedRelic.def.text}</p>
            </div>
          )}

          {state.showLog && (
            <div class="log-drawer">
              <div style={{ fontWeight: 700, marginBottom: '4px', color: 'var(--gold)' }}>Turn Log (Turn {enc.turn})</div>
              {enc.log.slice(-18).reverse().map((entry, idx) => (
                <div key={idx} class={`log-line ${entry.kind}`}>
                  [T{entry.turn}] {plainLogText(entry.text)}
                </div>
              ))}
            </div>
          )}

          {state.floatingCallouts.length > 0 && (
            <div class="floating-callout-layer" aria-hidden="true">
              {state.floatingCallouts.map((c) => (
                <div
                  key={c.id}
                  class={`floating-callout kind-${c.kind} tier-${Math.min(6, Math.max(1, c.tier))}`}
                  style={{ left: `${c.xPct}%`, top: `${c.yPct}%` }}
                >
                  <div class="fc-main">{c.text}</div>
                  {c.subtext && <div class="fc-sub">{c.subtext}</div>}
                </div>
              ))}
            </div>
          )}

          {state.battleTourStep !== null && (
            <div class="onboarding-card" data-testid="onboarding-tour" role="dialog" aria-label="Quick Start Guide">
              <div class="onboarding-head">
                <span class="onboarding-step-pill">Quick Guide · {state.battleTourStep + 1} / 3</span>
                <button class="btn btn-sm" data-testid="btn-onboarding-skip" onClick={actions.skipBattleTour}>Skip</button>
              </div>
              {state.battleTourStep === 0 && (
                <div class="onboarding-body">
                  <strong>Goal: Defeat the Enemy Before Your Candle Burns Out</strong>
                  <p>Drain the enemy&apos;s HP bar at the top before your <strong>Candle</strong> turns hit 0. Click or drag any two adjacent tiles to swap and match 3 or more.</p>
                </div>
              )}
              {state.battleTourStep === 1 && (
                <div class="onboarding-body">
                  <strong>Match Tiles to Fuel Your Relics</strong>
                  <p>Every tile material does something different. <span title={KEYWORD_TIPS.silt}><strong>Silt</strong></span> is blocked tiles on your shelf that drown relics.</p>
                  <div class="onboarding-tiles">
                    <span title={TILE_TOOLTIPS[0]}><img class="tile-icon" src={tileIcon(0)} alt="" /> <strong>Bone</strong>: Damage</span>
                    <span title={`${TILE_TOOLTIPS[1]} ${KEYWORD_TIPS.silt}`}><img class="tile-icon" src={tileIcon(1)} alt="" /> <strong>Salt</strong>: Clears Silt</span>
                    <span title={TILE_TOOLTIPS[2]}><img class="tile-icon" src={tileIcon(2)} alt="" /> <strong>Wax</strong>: Candle turns</span>
                    <span title={TILE_TOOLTIPS[3]}><img class="tile-icon" src={tileIcon(3)} alt="" /> <strong>Iron</strong>: Pierces Ward</span>
                    <span title={TILE_TOOLTIPS[4]}><img class="tile-icon" src={tileIcon(4)} alt="" /> <strong>Blood</strong>: Builds Fervour (× damage)</span>
                  </div>
                </div>
              )}
              {state.battleTourStep === 2 && (
                <div class="onboarding-body">
                  <strong>Relics Fire Automatically</strong>
                  <p>Cleared tiles drop straight down into the relics below. Fill a relic&apos;s charge bar and it fires automatically—blasting the enemy, breaking Ward, or restoring Candle turns. Deeper rows (<strong>S3 = ×2</strong>) hit harder!</p>
                  <p class="onboarding-glossary"><span title={KEYWORD_TIPS.temper}><strong>Temper</strong></span>: bonus damage on a relic · <span title={KEYWORD_TIPS.fervour}><strong>Fervour</strong></span>: damage multiplier · <span title={KEYWORD_TIPS.silt}><strong>Silt</strong></span>: blocked tiles cleared by Salt</p>
                </div>
              )}
              <div class="onboarding-foot">
                {state.battleTourStep > 0 && (
                  <button class="btn btn-sm" data-testid="btn-onboarding-back" onClick={actions.prevBattleTourStep}>← Back</button>
                )}
                <button class="btn btn-primary btn-sm" data-testid="btn-onboarding-next" onClick={actions.nextBattleTourStep}>
                  {state.battleTourStep >= 2 ? 'Start Fighting →' : 'Next →'}
                </button>
              </div>
            </div>
          )}

          <div class="hud-bottom">
            <div class="hud-bottom-group">
              <button class="btn btn-sm" onClick={actions.toggleLog}>{state.showLog ? 'Hide Log' : 'Turn Log'}</button>
              <button class="btn btn-sm" data-testid="btn-preview-best" onClick={actions.previewBestSwap}>
                Preview Best Swap
              </button>
            </div>
            <div class="hud-bottom-group">
              <span class="stat-chip"><img class="chip-icon" src={`${ART}/icons/icon_tithe.webp`} alt="" draggable={false} />Tithe {run.tithe}</span>
              <span class="stat-chip">Shelf {enc.shelf.rows} Rows</span>
            </div>
          </div>
        </div>
      )}

      {state.screen === 'shop' && run.shop && (
        <div
          class="modal-backdrop"
          data-testid="shop-screen"
          onContextMenu={(e) => {
            if (shopPick && (shopPick.kind === 'buyRelic' || shopPick.kind === 'moveRelic')) {
              e.preventDefault();
              setShopPick({ ...shopPick, rot: (shopPick.rot + 1) % 4 });
            }
          }}
        >
          <div class="modal-card modal-shop shop-card">
            <div class="modal-head">
              <div class="modal-title-block">
                <div class="modal-title">THE TITHE SHOP</div>
                <button class="btn btn-sm btn-options-hud btn-shop-options btn-shop-options-inline" data-testid="btn-shop-options-inline" onClick={actions.toggleOptions} title="Options & Audio" aria-label="Options & Audio">⚙</button>
                <div class="modal-subtitle">
                  Fight {run.checkpointIndex + 1} Cleared · Shelf {run.shelf.rows}/6 Rows · Buy a relic or reagent, then click a slot on the grid to place it (R to rotate)
                </div>
              </div>
              <div class="modal-actions-row">
                <span class="stat-chip tithe-pill">
                  <img class="chip-icon" src={`${ART}/icons/icon_tithe.webp`} alt="" draggable={false} />
                  Tithe: {run.tithe}
                </span>
                <button
                  class="btn btn-sm nowrap"
                  disabled={run.tithe < curRerollCost}
                  onClick={actions.rerollShop}
                >
                  Reroll ({curRerollCost}T)
                </button>
                {nextRowCost !== null && (
                  <button
                    class="btn btn-sm nowrap"
                    disabled={run.tithe < nextRowCost}
                    onClick={actions.buyShelfRow}
                  >
                    +1 Shelf Row ({nextRowCost}T)
                  </button>
                )}
                <button class="btn btn-primary nowrap shop-next-desktop" data-testid="btn-next-cp" onClick={actions.proceedNextCheckpoint}>
                  Next Checkpoint →
                </button>
                <button class="btn btn-sm btn-options-hud btn-shop-options" data-testid="btn-shop-options" onClick={actions.toggleOptions} title="Options & Audio" aria-label="Options & Audio">⚙</button>
              </div>
            </div>

            <div class="modal-body">
              {/* BB-G01: Interactive 7xN Spatial Shelf Grid inside the Tithe Shop */}
              <div class="shop-layout"><div class="shop-shelf-panel" ref={shelfPanelRef} data-testid="shop-shelf-grid">
                <div class="shop-shelf-head">
                  <div class="setup-label obsidian-heading" style={{ marginBottom: 0 }}>
                    Reliquary Shelf ({run.shelf.rows}×7) — Depth Bands &amp; Sockets
                  </div>
                  <div class="shop-shelf-controls">
                    {shopPick ? (
                      <>
                        <span class="pick-banner">
                          {shopPick.kind === 'buyRelic' && `${shopPick.def.name} · ${shopPick.rot * 90}°`}
                          {shopPick.kind === 'buyReagent' && `Socketing/Placing ${shopPick.def.name}`}
                          {shopPick.kind === 'moveRelic' && `${shopPick.def.name} · ${shopPick.rot * 90}°`}
                          {shopPick.kind === 'moveReagent' && `Moving ${shopPick.def.name}`}
                        </span>
                        {(shopPick.kind === 'buyRelic' || shopPick.kind === 'moveRelic') && (
                          <button
                            class="btn btn-sm"
                            onClick={() => setShopPick({ ...shopPick, rot: (shopPick.rot + 1) % 4 })}
                          >
                            ↻ Rotate (R)
                          </button>
                        )}
                        {shopPick.kind === 'moveRelic' && (
                          <button
                            class="btn btn-sm"
                            disabled={run.shelf.relics.length <= 1}
                            onClick={() => {
                              actions.sellRelic(shopPick.uid);
                              setShopPick(null);
                            }}
                          >
                            Sell (+{SIM.SELL_BACK_TITHE}T)
                          </button>
                        )}
                        <button class="btn btn-sm" onClick={() => setShopPick(null)}>Cancel</button>
                      </>
                    ) : (
                      <span class="shelf-hint">Select a relic on the grid to move, rotate, or sell · Pick an offer to place</span>
                    )}
                  </div>
                </div>

                <div class="shelf-grid-wrap" onMouseLeave={() => setHoverCell(null)}>
                  <div class="shelf-col-headers">
                    <span class="band-col-spacer">Band</span>
                    {['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((lbl) => (
                      <span key={lbl} class="shelf-col-hdr">{lbl}</span>
                    ))}
                  </div>
                  {Array.from({ length: run.shelf.rows }, (_, y) => {
                    const band = depthBand(y);
                    return (
                      <div key={y} class="shelf-grid-row">
                        <span class={`band-badge band-${band}`}>S{y + 1} ×{band}</span>
                        {Array.from({ length: SIM.COLUMNS }, (_, x) => {
                          const rel = run.shelf.relicAt(x, y);
                          const rg = run.shelf.reagentAt(x, y);
                          const key = `${x},${y}`;
                          const isOpenSocket = openSocketSet.has(key);
                          const prevState = previewCells.get(key);
                          const isPicked =
                            (shopPick?.kind === 'moveRelic' && rel?.uid === shopPick.uid) ||
                            (shopPick?.kind === 'moveReagent' && rg?.uid === shopPick.uid);
                          const isReagentTarget =
                            (shopPick?.kind === 'buyReagent' || shopPick?.kind === 'moveReagent') &&
                            run.shelf.canPlaceReagent({ x, y }, shopPick.kind === 'moveReagent' ? shopPick.uid : -1);

                          const cls = [
                            'shelf-cell',
                            rel ? 'has-relic' : 'empty',
                            isPicked ? 'is-picked' : '',
                            prevState === true ? 'preview-ok' : prevState === false ? 'preview-bad' : '',
                            isReagentTarget && isOpenSocket ? 'socket-target' : isReagentTarget ? 'reagent-target' : '',
                          ].filter(Boolean).join(' ');

                          const signColor = rel && rel.def.sign >= 0 ? TILE_COLORS[rel.def.sign as TileType] : undefined;
                          const thirstColor = rel && rel.def.thirst[0] !== undefined ? TILE_COLORS[rel.def.thirst[0]] : undefined;
                          const isOrigin = rel && rel.origin.x === x && rel.origin.y === y;

                          return (
                            <button
                              key={x}
                              type="button"
                              class={cls}
                              data-cell={key}
                              onMouseEnter={() => setHoverCell({ x, y })}
                              onClick={() => handleShopCellClick(x, y)}
                              title={
                                rel
                                  ? `${rel.def.name} (${rel.def.footprintId}, Band ×${band})${isOpenSocket ? ' — Open Socket ◎' : ''}`
                                  : rg
                                    ? `${rg.fused ? 'TRUE ' : ''}${rg.def.name} (${rg.mode})`
                                    : `Col ${['A', 'B', 'C', 'D', 'E', 'F', 'G'][x]} Row S${y + 1} (×${band})`
                              }
                            >
                              {rel && (
                                <div class="cell-relic">
                                  <div class="cell-pips">
                                    {signColor && <span class="pip-dot" style={{ background: signColor }} title={KEYWORD_TIPS.spawns} />}
                                    {thirstColor && <span class="pip-dot pip-thirst" style={{ background: thirstColor }} title={KEYWORD_TIPS.charges} />}
                                  </div>
                                  {isOrigin && <span class="cell-name">{shelfShortLabel(rel.def.name)}</span>}
                                  {isOpenSocket && <span class="socket-glyph" title="Open Reagent Socket">◎</span>}
                                </div>
                              )}
                              {rg && (
                                <span
                                  class={`cell-reagent ${rg.mode.toLowerCase()}`}
                                  style={{ borderColor: TILE_COLORS[rg.def.tile] }}
                                >
                                  {rg.fused ? '★' : ''}{rg.def.name.slice(0, 3)}
                                  <small>{rg.mode === 'SOCKETED' ? 'S' : rg.mode === 'BRIDGING' ? 'B' : '·'}</small>
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div class="shop-offers-col">
              {state.showShopTip && (
                <div class="shop-onboard-banner" data-testid="shop-onboarding-tip">
                  <div>
                    <strong>Shop &amp; Reagents:</strong> Click <strong>Buy</strong>, then click a grid slot to place (<strong>R</strong> rotates). <strong>Reagents</strong> socket onto a relic, bridge two relics for combos, or sit in an empty column to spawn more of that tile.
                  </div>
                  <button class="btn btn-sm nowrap" data-testid="btn-shop-tip-dismiss" onClick={actions.dismissShopTip}>Got it</button>
                </div>
              )}
              <div class="setup-label obsidian-heading">Relic Offers</div>
              <div class="offer-grid">
                {run.shop.relicOffers.map((offer, i) => {
                  const def = getRelic(offer.id);
                  if (!def) return null;
                  const canAfford = run.tithe >= offer.cost;
                  const hasRoom = run.hasSpaceForRelic(def);
                  const isPlacingThis = shopPick?.kind === 'buyRelic' && shopPick.slot === i;
                  return (
                    <div key={offer.id + i} class={`offer-card ${offer.sold ? 'sold' : ''} ${isPlacingThis ? 'picking' : ''}`}>
                      <div class="offer-top-row">
                        <div class="offer-name">{def.name}</div>
                        {!offer.sold && (
                          <button
                            class={`btn-lock ${offer.locked ? 'locked' : ''}`}
                            onClick={() => actions.toggleOfferLock('relic', i)}
                            title={offer.locked ? 'Unlock offer' : 'Lock offer across rerolls'}
                          >
                            {offer.locked ? '🔒' : '🔓'}
                          </button>
                        )}
                      </div>
                      <div class="vellum-meta">
                        {RARITY_NAMES[def.rarity]} · {def.footprintId} · {offer.cost}T
                      </div>
                      <RelicBadges def={def} />
                      <TagRow tags={def.tags} />
                      <div class="offer-mech">{formatRelicMechanics(def)}</div>
                      <div class="offer-desc">{def.text}</div>
                      <div class="offer-foot">
                        <button
                          class="btn btn-primary btn-sm nowrap"
                          disabled={offer.sold || !canAfford || !hasRoom}
                          onClick={() => {
                            if (isPlacingThis) setShopPick(null);
                            else setShopPick({ kind: 'buyRelic', slot: i, def, rot: 0 });
                          }}
                        >
                          {offer.sold
                            ? 'Sold'
                            : isPlacingThis
                              ? 'Placing…'
                              : !hasRoom
                                ? 'Shelf Full'
                                : `Buy (${offer.cost}T)`}
                        </button>
                        {!offer.sold && (
                          <button
                            class="btn btn-sm nowrap"
                            disabled={run.tithe < curBanishCost}
                            onClick={() => actions.banishRelic(i)}
                            title={`Remove from pool for ${curBanishCost}T`}
                          >
                            Banish ({curBanishCost}T)
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div class="setup-label obsidian-heading">Reagent Offers</div>
              <div class="offer-grid">
                {run.shop.reagentOffers.map((offer, i) => {
                  const def = REAGENTS.find((r) => r.id === offer.id);
                  if (!def) return null;
                  const canAfford = run.tithe >= offer.cost;
                  const hasRoom = run.hasSpaceForReagent();
                  const isPlacingThis = shopPick?.kind === 'buyReagent' && shopPick.slot === i;
                  return (
                    <div key={offer.id + i} class={`offer-card ${offer.sold ? 'sold' : ''} ${isPlacingThis ? 'picking' : ''}`}>
                      <div class="offer-top-row">
                        <div class="offer-name" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <img class="tile-icon" src={`${ART}/icons/icon_reagent_${def.slug}.webp`} alt="" draggable={false} />
                          {def.name}
                        </div>
                        {!offer.sold && (
                          <button
                            class={`btn-lock ${offer.locked ? 'locked' : ''}`}
                            onClick={() => actions.toggleOfferLock('reagent', i)}
                            title={offer.locked ? 'Unlock offer' : 'Lock offer across rerolls'}
                          >
                            {offer.locked ? '🔒' : '🔓'}
                          </button>
                        )}
                      </div>
                      <div class="vellum-meta">{TILE_NAMES[def.tile]} Reagent · {offer.cost}T</div>
                      <div class="reagent-contexts">
                        <div><strong>Socketed:</strong> {def.textSocketed}</div>
                        <div><strong>Bridging:</strong> {def.textBridging}</div>
                        <div><strong>Bedded:</strong> {def.textBedded}</div>
                      </div>
                      <div class="offer-foot">
                        <button
                          class="btn btn-primary btn-sm nowrap"
                          disabled={offer.sold || !canAfford || !hasRoom}
                          onClick={() => {
                            if (isPlacingThis) setShopPick(null);
                            else setShopPick({ kind: 'buyReagent', slot: i, def });
                          }}
                        >
                          {offer.sold
                            ? 'Sold'
                            : isPlacingThis
                              ? 'Placing…'
                              : !hasRoom
                                ? 'Shelf Full'
                                : `Buy (${offer.cost}T)`}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              </div>
              </div>
            </div>

            {/* BB-G02 / BB-A01: Sticky footer guarantees Next Checkpoint is always visible & tappable on Mobile Portrait */}
            <div class="modal-footer-sticky">
              <button class="btn btn-primary btn-block" data-testid="btn-next-cp-mobile" onClick={actions.proceedNextCheckpoint}>
                Next Checkpoint →
              </button>
            </div>
          </div>
        </div>
      )}

      {state.screen === 'collection' && (
        <div class="modal-backdrop" data-testid="collection-screen">
          <div class="modal-card">
            {/* BB-A02: Two-row responsive header so tabs & Close never clip off-screen on 390px Portrait */}
            <div class="modal-head collection-head">
              <div class="collection-top-bar">
                <div class="modal-title">COLLECTION SHELF</div>
                <button class="btn btn-sm nowrap" data-testid="btn-close-collection" onClick={actions.openTitle}>Close</button>
              </div>
              <div class="collection-tabs">
                <button class={`pill ${colTab === 'relics' ? 'active' : ''}`} onClick={() => setColTab('relics')}>
                  Relics ({state.collection.discoveredRelics.length}/{RELICS.length})
                </button>
                <button class={`pill ${colTab === 'enemies' ? 'active' : ''}`} onClick={() => setColTab('enemies')}>
                  Enemies ({state.collection.defeatedEnemies.length}/{ENEMIES.length})
                </button>
                <button class={`pill ${colTab === 'rules' ? 'active' : ''}`} onClick={() => setColTab('rules')}>
                  Rules ({RULES.length})
                </button>
                <button class={`pill ${colTab === 'palettes' ? 'active' : ''}`} onClick={() => setColTab('palettes')}>
                  Finishes ({PALETTES.length})
                </button>
              </div>
            </div>
            <div class="modal-body">
              {colTab === 'relics' && (
                <div class="offer-grid">
                  {RELICS.map((r) => (
                    <div key={r.id} class="offer-card">
                      <div class="offer-name">{r.name}</div>
                      <div class="vellum-meta">{RARITY_NAMES[r.rarity]} · {r.footprintId} · {r.cost}T</div>
                      <RelicBadges def={r} />
                      <TagRow tags={r.tags} />
                      <div class="offer-mech">{formatRelicMechanics(r)}</div>
                      <div class="offer-desc">{r.text}</div>
                    </div>
                  ))}
                </div>
              )}
              {colTab === 'enemies' && (
                <div class="offer-grid">
                  {ENEMIES.map((e) => (
                    <div key={e.id} class="offer-card">
                      {enemyPortrait(e.id) && (
                        <img class="collection-portrait" src={enemyPortrait(e.id)!} alt={e.name} draggable={false} />
                      )}
                      <div class="offer-name">{e.name}</div>
                      <div class="vellum-meta">CP {e.checkpoint + 1} · {e.hp} HP · {e.wicks} Candle turns</div>
                      <div class="offer-desc">{e.ghostSlot ? 'Ghost Fight · Shade steals overflow in its columns.' : (RULE_BY_ENUM.get(e.rule)?.text ?? 'Reliquary Guardian encounter.')}</div>
                    </div>
                  ))}
                </div>
              )}
              {colTab === 'rules' && (
                <div class="offer-grid">
                  {RULES.map((ru) => (
                    <div key={ru.id} class="offer-card">
                      <div class="offer-name" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {ruleIcon(ru.id) && <img class="rule-card-icon" src={ruleIcon(ru.id)!} alt="" draggable={false} />}
                        {ru.name}
                      </div>
                      <div class="offer-desc">{ru.text}</div>
                    </div>
                  ))}
                </div>
              )}
              {colTab === 'palettes' && (
                <div class="offer-grid">
                  {PALETTES.map((p) => (
                    <div key={p.id} class="offer-card">
                      <div class="offer-name">{p.name}</div>
                      <div style={{ display: 'flex', gap: '5px', margin: '4px 0' }}>
                        {Object.values(p.tiles).map((hex, idx) => (
                          <span key={idx} style={{ width: '20px', height: '20px', borderRadius: '4px', background: hex, border: '1px solid #332618' }} />
                        ))}
                      </div>
                      <button
                        class={`btn btn-sm ${state.collection.selectedPaletteId === p.id ? 'btn-primary' : ''}`}
                        onClick={() => actions.selectPalette(p.id)}
                      >
                        {state.collection.selectedPaletteId === p.id ? 'Active Finish' : 'Select Finish'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {state.screen === 'summary' && (
        <div class="modal-backdrop" data-testid="summary-screen">
          {/* BB-A15: Ornate Victory & Defeat framing with emblem + aligned stat chips */}
          <div class="modal-card summary-card">
            <div class="summary-emblem">
              {enc.won && enemyPortrait(enc.enemy.def.id) ? (
                <img class="summary-portrait" src={enemyPortrait(enc.enemy.def.id)!} alt={enc.enemy.def.name} draggable={false} />
              ) : (
                <div class="summary-snuffed" aria-hidden="true">🕯</div>
              )}
              <div class={`summary-seal ${enc.won ? 'victory' : 'defeat'}`}>
                {enc.won ? 'CHECKPOINT CLEARED' : 'CANDLE BURNED OUT'}
              </div>
            </div>
            <h2 class="summary-heading">
              {enc.won ? `${enc.enemy.def.name} Felled` : 'The Candle Is Out'}
            </h2>
            <p class="summary-prose">
              {enc.won
                ? `The reliquary circuit held through ${enc.turn} turns against ${enc.enemy.def.name}.`
                : `The flame guttered on Checkpoint ${run.checkpointIndex + 1} with ${enc.enemy.hp} HP remaining.`}
            </p>
            <div class="summary-stats">
              <div class="summary-stat">
                <span>Checkpoint</span>
                <strong>{run.checkpointIndex + 1}{run.mode !== 'endless' ? '/10' : ''}</strong>
              </div>
              <div class="summary-stat">
                <span>Candle Left</span>
                <strong>{enc.wicks}/{enc.wicksMax}</strong>
              </div>
              <div class="summary-stat">
                <span>Total Damage</span>
                <strong>{enc.damageTotal}</strong>
              </div>
              <div class="summary-stat">
                <span>Tithe</span>
                <strong data-testid="summary-tithe">{summaryTithe(run, enc).total}T{summaryTithe(run, enc).earned > 0 ? ` (+${summaryTithe(run, enc).earned})` : ''}</strong>
              </div>
            </div>
            <div class="summary-actions">
              {enc.won && !run.runOver && (
                <button class="btn btn-primary" data-testid="btn-enter-shop" onClick={actions.enterShop}>
                  Enter Tithe Shop →
                </button>
              )}
              <button class="btn" onClick={actions.openTitle}>Return to Title</button>
            </div>
          </div>
        </div>
      )}

      {state.showGuide && (
        <div class="modal-backdrop" onClick={actions.toggleGuide}>
          <div class="modal-card guide-card" onClick={(e) => e.stopPropagation()}>
            <div class="modal-head">
              <strong class="modal-title">How to Play</strong>
              <div class="modal-actions-row">
                <button class="btn btn-sm" onClick={actions.replayOnboarding}>Replay Guided Tour</button>
                <button class="btn btn-sm" onClick={actions.toggleGuide}>Close</button>
              </div>
            </div>
            <div class="modal-body guide-body">
              <div class="guide-step">
                <strong>1. Swap &amp; Match Tiles</strong>
                <p>Swap two adjacent tiles to match 3 or more. Cleared tiles drop straight down into the shelf column directly below.</p>
              </div>
              <div class="guide-step">
                <strong>2. Charge &amp; Fire Relics</strong>
                <p>Each relic <strong title={KEYWORD_TIPS.spawns}>Spawns</strong> more of one tile in its column, and <strong title={KEYWORD_TIPS.charges}>Charges from</strong> its matching tile when that tile drops onto it. The <strong title={KEYWORD_TIPS.needs}>Needs</strong> number is how much charge it takes to fire. When full, it fires automatically—dealing damage, breaking Ward, or adding Candle turns!</p>
              </div>
              <div class="guide-step">
                <strong>3. Deeper Rows, Silt &amp; Ward</strong>
                <p>Deeper rows multiply charge (S1–S2 <strong>×1</strong>, S3–S4 <strong>×2</strong>, S5–S6 <strong>×3</strong>). Unclaimed shards build Sediment → Silt (which drowns relics); <strong>Salt</strong> scours Silt. <strong>Iron</strong> damage pierces Ward shutters. <span title={KEYWORD_TIPS.temper}><strong>Temper</strong></span> is bonus damage stored on a relic, and <span title={KEYWORD_TIPS.fervour}><strong>Fervour</strong></span> multiplies all your damage.</p>
              </div>
              <div class="guide-step">
                <strong>4. Reagents (Socketed / Bridging / Bedded)</strong>
                <p>Place Reagents in the Tithe Shop: inside a relic&apos;s open <strong>◎ Socket</strong>, <strong>Bridging</strong> 2+ adjacent relics, or <strong>Bedded</strong> loose to boost column spawns. Adjacent identical Reagents fuse into <strong>TRUE</strong> (150%)!</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {state.showOptions && (
        <div class="modal-backdrop" onClick={actions.toggleOptions}>
          <div class="modal-card options-card" onClick={(e) => e.stopPropagation()}>
            <div class="modal-head">
              <strong class="modal-title">Options &amp; Audio</strong>
              <button class="btn btn-sm" onClick={actions.toggleOptions}>Close</button>
            </div>
            <div class="options-body">
              <label class="option-row">
                <span>Master Volume ({Math.round(state.audioPrefs.master * 100)}%)</span>
                <input
                  class="brass-range"
                  type="range" min="0" max="1" step="0.05" value={state.audioPrefs.master}
                  onInput={(e) => actions.updateAudio({ master: Number((e.target as HTMLInputElement).value) })}
                />
              </label>
              <label class="option-row">
                <span>Music Volume ({Math.round(state.audioPrefs.music * 100)}%)</span>
                <input
                  class="brass-range"
                  type="range" min="0" max="1" step="0.05" value={state.audioPrefs.music}
                  onInput={(e) => actions.updateAudio({ music: Number((e.target as HTMLInputElement).value) })}
                />
              </label>
              <label class="option-row">
                <span>SFX Volume ({Math.round(state.audioPrefs.sfx * 100)}%)</span>
                <input
                  class="brass-range"
                  type="range" min="0" max="1" step="0.05" value={state.audioPrefs.sfx}
                  onInput={(e) => actions.updateAudio({ sfx: Number((e.target as HTMLInputElement).value) })}
                />
              </label>
              <label class="option-row">
                <span>Mute Audio</span>
                <input
                  class="brass-check"
                  type="checkbox" checked={state.audioPrefs.muted}
                  onChange={(e) => actions.updateAudio({ muted: (e.target as HTMLInputElement).checked })}
                />
              </label>
              <label class="option-row">
                <span>Reduced Motion (disables shake &amp; hitstop)</span>
                <input
                  class="brass-check"
                  type="checkbox" checked={state.reducedMotion}
                  onChange={(e) => actions.setReducedMotion((e.target as HTMLInputElement).checked)}
                />
              </label>
              <div class="option-row">
                <span>First-Time Guided Tour</span>
                <button class="btn btn-sm" onClick={actions.replayOnboarding}>Replay Tour</button>
              </div>
              {inActiveRun && !confirmReturnTitle && (
                <div class="option-row options-return-row">
                  <span>Leave this run</span>
                  <button class="btn btn-sm" data-testid="btn-options-return-title" onClick={() => setConfirmReturnTitle(true)}>
                    Return to Title
                  </button>
                </div>
              )}
              {inActiveRun && confirmReturnTitle && (
                <div class="options-return-confirm" data-testid="return-title-confirm" role="alertdialog" aria-labelledby="return-title-confirm-text">
                  <p id="return-title-confirm-text" class="options-return-confirm-text">
                    Return to Title? Your run is saved and you can continue from the title screen.
                  </p>
                  <div class="options-return-confirm-actions">
                    <button
                      class="btn btn-sm btn-safe-default"
                      data-testid="btn-return-title-cancel"
                      ref={cancelReturnRef}
                      onClick={() => setConfirmReturnTitle(false)}
                    >
                      Cancel
                    </button>
                    <button
                      class="btn btn-sm btn-danger"
                      data-testid="btn-return-title-confirm"
                      onClick={() => {
                        setConfirmReturnTitle(false);
                        actions.toggleOptions();
                        actions.openTitle();
                      }}
                    >
                      Return to Title
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
