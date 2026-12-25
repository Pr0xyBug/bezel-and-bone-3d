import { h } from 'preact';
import { useState } from 'preact/hooks';
import {
  ENEMIES,
  KITS,
  PALETTES,
  REAGENTS,
  RELICS,
  RULES,
  RULE_BY_ENUM,
  getRelic,
} from '../content';
import {
  RARITY_NAMES,
  SIM,
  TILE_COLORS,
  TILE_NAMES,
  banishCost,
  depthBand,
  rerollCost,
  type TileType,
} from '../content/types';
import type { AudioPrefs } from '../audio/manager';
import type { Encounter } from '../sim/encounter';
import type { FallPreview } from '../sim/preview';
import type { CollectionProgress, GameMode, RunController } from '../sim/run';
import { relicDeepestRow, type RelicInstance } from '../sim/shelf';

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
  todayIso: string;
}

export interface UiActions {
  startRun: (opts: { mode: GameMode; kitId: string; vigil: number; expandedRules: boolean }) => void;
  continueRun: () => void;
  openCollection: () => void;
  openTitle: () => void;
  toggleOptions: () => void;
  toggleLog: () => void;
  updateAudio: (patch: Partial<AudioPrefs>) => void;
  resetCamera: () => void;
  selectRelic: (uid: number | null) => void;
  previewBestSwap: () => void;
  confirmPreviewSwap: () => void;
  enterShop: () => void;
  buyRelic: (slot: number) => void;
  buyReagent: (slot: number) => void;
  buyShelfRow: () => void;
  rerollShop: () => void;
  banishRelic: (slot: number) => void;
  sellRelic: (uid: number) => void;
  rotateRelic: (uid: number) => void;
  proceedNextCheckpoint: () => void;
  selectPalette: (paletteId: string) => void;
}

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

function TileBadge({ label, tile }: { label: string; tile: TileType }) {
  return (
    <span class="tile-badge">
      <img class="tile-icon" src={tileIcon(tile)} alt="" draggable={false} />
      {label}: {TILE_NAMES[tile]}
    </span>
  );
}

export function App({ state, actions }: { state: UiState; actions: UiActions }) {
  const [kitId, setKitId] = useState(KITS[0]!.id);
  const [vigil, setVigil] = useState(1);
  const [expandedRules, setExpandedRules] = useState(false);
  const [colTab, setColTab] = useState<'relics' | 'enemies' | 'rules' | 'palettes'>('relics');

  const { enc, run, preview } = state;
  const selectedRelic: RelicInstance | null =
    state.selectedRelicUid !== null ? (enc.shelf.relics.find((r) => r.uid === state.selectedRelicUid) ?? null) : null;
  const activeRuleDef = RULE_BY_ENUM.get(enc.enemy.rule);

  return (
    <div>
      {state.screen === 'title' && (
        <div class="title-overlay" data-testid="title-screen">
          <div class="title-card">
            <img class="title-logo" src={`${ART}/ui/logo_bezel_bone_3d.webp`} alt="Bezel & Bone: The Reliquary Engine" draggable={false} />
            <div class="title-eyebrow">CampAIgn 3D · Reliquary Edition</div>
            <h1 class="title-h1 sr-only">BEZEL &amp; BONE</h1>
            <p class="title-sub">The Reliquary Engine — Match-3 Spatial Inventory Roguelike</p>

            <div class="setup-grid">
              <div class="setup-box">
                <div class="setup-label">Starting Kit</div>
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
                <div class="setup-label">Vigil Difficulty ({vigil} / {SIM.VIGILS})</div>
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
                  {vigil === 1 && 'Standard 10-checkpoint pilgrimage.'}
                  {vigil === 2 && 'Enemy Rules activate earlier (CP3).'}
                  {vigil === 3 && '+15% Enemy HP across the run.'}
                  {vigil === 4 && '+1 Warded column from CP4 onward.'}
                  {vigil === 5 && '-1 Starting Wick per checkpoint.'}
                  {vigil === 6 && '+25% Enemy HP across the run.'}
                  {vigil === 7 && 'Double stacked Rules from CP6 onward.'}
                </div>
              </div>
            </div>

            <label class="toggle-row pointer-auto">
              <span>
                <strong>Ruleset:</strong> {expandedRules ? 'Expanded Rules (Wax refund + extra sockets + memory/cascade)' : 'Shipped 2D Parity (Default)'}
              </span>
              <input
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
                Daily Reliquary ({state.todayIso})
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
              <button class="btn" onClick={actions.toggleOptions}><img class="btn-icon" src={`${ART}/icons/icon_mode_zen.webp`} alt="" draggable={false} />Options &amp; Audio</button>
            </div>
          </div>
        </div>
      )}

      {state.screen === 'battle' && (
        <div>
          <div class="hud-top" data-testid="battle-hud">
            <div class="hud-enemy">
              <span class="cp-tag">
                {run.mode === 'endless' ? `ENDLESS ${run.checkpointIndex + 1}` : `CP ${run.checkpointIndex + 1}/10`}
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
              {enc.ghost && <span class="stat-chip ghost">GHOST: {enc.ghost.name}</span>}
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
                Wicks {enc.wicks}/{enc.wicksMax}
              </span>
              <span class="stat-chip">Fervour ×{enc.fervour.toFixed(2)}</span>
              <button class="btn btn-sm" onClick={actions.resetCamera} title="Reset 3D Camera">Cam</button>
              <button class="btn btn-sm" onClick={actions.openTitle}>Title</button>
            </div>
          </div>

          {preview && preview.legal && (
            <div class="preview-banner" data-testid="fall-preview">
              <span><strong>FALL PREVIEW</strong></span>
              <span class="preview-dmg">+{preview.projectedDamage} DMG</span>
              <span>
                {preview.mawDrinks.length > 0
                  ? `Drinks: ${preview.mawDrinks.map((d) => `${d.relicName}${d.willDischarge ? ' ⚡' : ''}`).join(', ')}`
                  : 'Overflow only'}
              </span>
              {preview.warnings.length > 0 && (
                <span class="preview-warn">{preview.warnings.join(' · ')}</span>
              )}
              <button class="btn btn-primary btn-sm" onClick={actions.confirmPreviewSwap}>
                Commit Swap
              </button>
            </div>
          )}

          {selectedRelic && (
            <div class="inspector-card" data-testid="relic-inspector">
              <div class="inspector-head">
                <div>
                  <div class="inspector-title">{selectedRelic.def.name}</div>
                  <div style={{ fontSize: '10px', color: 'var(--brass)', letterSpacing: '0.1em' }}>
                    {RARITY_NAMES[selectedRelic.def.rarity]} · {selectedRelic.def.footprintId} · Band ×{depthBand(relicDeepestRow(selectedRelic))}
                  </div>
                </div>
                <button class="btn btn-sm" onClick={() => actions.selectRelic(null)}>✕</button>
              </div>
              <div class="inspector-meta">
                {selectedRelic.def.sign !== -1 && <TileBadge label="Sign" tile={selectedRelic.def.sign} />}
                {selectedRelic.def.thirst.map((t) => <TileBadge key={t} label="Thirst" tile={t} />)}
              </div>
              {selectedRelic.thresholdLive > 0 && (
                <div>
                  <div style={{ fontSize: '11px', fontFamily: 'system-ui, sans-serif', marginBottom: '3px', display: 'flex', justifyContent: 'space-between' }}>
                    <span>Charge {selectedRelic.charge} / {selectedRelic.thresholdLive}</span>
                    {selectedRelic.temper > 0 && <span>Temper +{selectedRelic.temper}</span>}
                  </div>
                  <div class="charge-track">
                    <div
                      class="charge-fill"
                      style={{ width: `${Math.min(100, (selectedRelic.charge / Math.max(1, selectedRelic.thresholdLive)) * 100)}%` }}
                    />
                  </div>
                </div>
              )}
              <p class="inspector-text">{selectedRelic.def.text}</p>
            </div>
          )}

          {state.showLog && (
            <div class="log-drawer">
              <div style={{ fontWeight: 700, marginBottom: '4px', color: 'var(--brass)' }}>Why Log (Turn {enc.turn})</div>
              {enc.log.slice(-18).reverse().map((entry, idx) => (
                <div key={idx} class={`log-line ${entry.kind}`}>
                  [T{entry.turn}] {entry.text}
                </div>
              ))}
            </div>
          )}

          <div class="hud-bottom">
            <div class="hud-bottom-group">
              <button class="btn btn-sm" onClick={actions.toggleLog}>{state.showLog ? 'Hide Log' : 'Why Log'}</button>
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
        <div class="modal-backdrop" data-testid="shop-screen">
          <div class="modal-card">
            <div class="modal-head">
              <div>
                <div style={{ fontSize: '18px', fontWeight: 700, color: '#f7e6c4' }}>THE TITHE SHOP</div>
                <div style={{ fontSize: '12px', color: 'var(--muted)', fontFamily: 'system-ui, sans-serif' }}>
                  Checkpoint {run.checkpointIndex + 1} Cleared · Shelf {run.shelf.rows}/6 Rows · Right-click/R to rotate
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span class="stat-chip" style={{ color: '#ffd978', fontWeight: 700 }}><img class="chip-icon" src={`${ART}/icons/icon_tithe.webp`} alt="" draggable={false} />Tithe: {run.tithe}</span>
                <button class="btn btn-sm" onClick={actions.rerollShop}>
                  Reroll ({rerollCost(run.shop.rerollsDone)}T)
                </button>
                {run.nextShelfRowCost() !== null && (
                  <button class="btn btn-sm" onClick={actions.buyShelfRow}>
                    +1 Shelf Row ({run.nextShelfRowCost()}T)
                  </button>
                )}
                <button class="btn btn-primary" data-testid="btn-next-cp" onClick={actions.proceedNextCheckpoint}>
                  Next Checkpoint →
                </button>
              </div>
            </div>

            <div class="modal-body">
              <div class="setup-label">Relic Offers</div>
              <div class="offer-grid">
                {run.shop.relicOffers.map((offer, i) => {
                  const def = getRelic(offer.id);
                  if (!def) return null;
                  return (
                    <div key={offer.id + i} class={`offer-card ${offer.sold ? 'sold' : ''}`}>
                      <div class="offer-name">{def.name}</div>
                      <div class="vellum-meta">
                        {RARITY_NAMES[def.rarity]} · {def.footprintId} · {offer.cost}T
                      </div>
                      <TagRow tags={def.tags} />
                      <div class="offer-desc">{def.text}</div>
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <button
                          class="btn btn-primary btn-sm"
                          style={{ flex: 1 }}
                          disabled={offer.sold || run.tithe < offer.cost}
                          onClick={() => actions.buyRelic(i)}
                        >
                          {offer.sold ? 'Sold' : `Buy (${offer.cost}T)`}
                        </button>
                        {!offer.sold && (
                          <button
                            class="btn btn-sm"
                            onClick={() => actions.banishRelic(i)}
                            title={`Banish (${banishCost(run.shop!.banishesDone)}T)`}
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div class="setup-label">Reagents (3T)</div>
              <div class="offer-grid">
                {run.shop.reagentOffers.map((offer, i) => {
                  const def = REAGENTS.find((r) => r.id === offer.id);
                  if (!def) return null;
                  return (
                    <div key={offer.id + i} class={`offer-card ${offer.sold ? 'sold' : ''}`}>
                      <div class="offer-name">
                        <img class="chip-icon" src={`${ART}/icons/icon_reagent_${String(def.id).toLowerCase()}.webp`} alt="" draggable={false} />
                        {def.name}
                      </div>
                      <div class="offer-desc">{def.textBedded}</div>
                      <button
                        class="btn btn-sm"
                        disabled={offer.sold || run.tithe < offer.cost}
                        onClick={() => actions.buyReagent(i)}
                      >
                        {offer.sold ? 'Placed' : `Buy (${offer.cost}T)`}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div class="setup-label">Your Shelf ({run.shelf.relics.length} Relics)</div>
              <div class="shelf-list">
                {run.shelf.relics.map((inst) => (
                  <div key={inst.uid} class="stat-chip">
                    <span>{inst.def.name} ({inst.def.footprintId})</span>
                    <button class="btn btn-sm" onClick={() => actions.rotateRelic(inst.uid)}>↻</button>
                    <button
                      class="btn btn-sm"
                      disabled={run.shelf.relics.length <= 1}
                      onClick={() => actions.sellRelic(inst.uid)}
                    >
                      Sell +2T
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {state.screen === 'collection' && (
        <div class="modal-backdrop" data-testid="collection-screen">
          <div class="modal-card">
            <div class="modal-head">
              <div style={{ fontSize: '18px', fontWeight: 700, color: '#f7e6c4' }}><img class="btn-icon" src={`${ART}/icons/icon_wake_seal.webp`} alt="" draggable={false} />THE COLLECTION SHELF</div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button class={`pill ${colTab === 'relics' ? 'active' : ''}`} onClick={() => setColTab('relics')}>Relics ({RELICS.length})</button>
                <button class={`pill ${colTab === 'enemies' ? 'active' : ''}`} onClick={() => setColTab('enemies')}>Enemies ({ENEMIES.length})</button>
                <button class={`pill ${colTab === 'rules' ? 'active' : ''}`} onClick={() => setColTab('rules')}>Rules ({RULES.length})</button>
                <button class={`pill ${colTab === 'palettes' ? 'active' : ''}`} onClick={() => setColTab('palettes')}>Finishes ({PALETTES.length})</button>
                <button class="btn btn-sm" onClick={actions.openTitle}>Close</button>
              </div>
            </div>
            <div class="modal-body">
              {colTab === 'relics' && (
                <div class="offer-grid">
                  {RELICS.map((r) => (
                    <div key={r.id} class="offer-card">
                      <div class="offer-name">{r.name}</div>
                      <TagRow tags={r.tags} />
                      <div class="vellum-meta">{RARITY_NAMES[r.rarity]} · {r.footprintId} · Thresh {r.threshold}</div>
                      <div class="offer-desc">{r.text}</div>
                    </div>
                  ))}
                </div>
              )}
              {colTab === 'enemies' && (
                <div class="offer-grid">
                  {ENEMIES.map((e) => (
                    <div key={e.id} class="offer-card">
                      {enemyPortrait(e.id) && <img class="collection-portrait" src={enemyPortrait(e.id)!} alt={e.name} loading="lazy" draggable={false} />}
                      <div class="offer-name">CP{e.checkpoint + 1}: {e.name}</div>
                      <div class="vellum-meta">HP {e.hp} · {e.wicks} Wicks · {e.ghostSlot ? 'GHOST' : 'Standard'}</div>
                      <div class="offer-desc">{e.text}</div>
                    </div>
                  ))}
                </div>
              )}
              {colTab === 'rules' && (
                <div class="offer-grid">
                  {RULES.map((r) => (
                    <div key={r.id} class="offer-card">
                      <div class="offer-name">
                        {ruleIcon(r.id) && <img class="chip-icon" src={ruleIcon(r.id)!} alt="" draggable={false} />}
                        {r.name}
                      </div>
                      <div class="offer-desc">{r.text}</div>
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
                        {[0, 1, 2, 3, 4].map((t) => (
                          <span key={t} class="tile-dot" style={{ background: p.tiles[t as TileType], width: '14px', height: '14px' }} />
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
          <div class="modal-card" style={{ maxWidth: '460px', textAlign: 'center' }}>
            <h2 style={{ margin: '0 0 6px', color: enc.won ? '#ffd978' : '#ff8e84' }}>
              {run.runWon ? 'THE RELIQUARY ENDURES' : enc.won ? `${enc.enemy.def.name} FELLED` : 'THE CANDLE IS OUT'}
            </h2>
            <p style={{ fontSize: '13px', color: 'var(--muted)', fontFamily: 'system-ui, sans-serif', margin: '0 0 14px' }}>
              {enc.won
                ? `Cleared Checkpoint ${run.checkpointIndex + 1} with ${enc.wicks} wick(s) remaining and ${enc.damageTotal} total Tally dealt.`
                : `Reached Checkpoint ${run.checkpointIndex + 1} (${enc.enemy.def.name}) — ${enc.enemy.hp} HP remaining.`}
            </p>
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
              {enc.won && !run.runOver && (
                <button class="btn btn-primary" data-testid="btn-enter-shop" onClick={actions.enterShop}>
                  Enter Tithe Shop
                </button>
              )}
              <button class="btn" onClick={actions.openTitle}>Return to Title</button>
            </div>
          </div>
        </div>
      )}

      {state.showOptions && (
        <div class="modal-backdrop" data-testid="options-modal">
          <div class="modal-card" style={{ maxWidth: '380px' }}>
            <div class="modal-head">
              <strong>Options &amp; Audio</strong>
              <button class="btn btn-sm" onClick={actions.toggleOptions}>Close</button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontFamily: 'system-ui, sans-serif', fontSize: '13px' }}>
              <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Master Volume</span>
                <input
                  type="range" min="0" max="1" step="0.05" value={state.audioPrefs.master}
                  onInput={(e) => actions.updateAudio({ master: Number((e.target as HTMLInputElement).value) })}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Music Volume</span>
                <input
                  type="range" min="0" max="1" step="0.05" value={state.audioPrefs.music}
                  onInput={(e) => actions.updateAudio({ music: Number((e.target as HTMLInputElement).value) })}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>SFX Volume</span>
                <input
                  type="range" min="0" max="1" step="0.05" value={state.audioPrefs.sfx}
                  onInput={(e) => actions.updateAudio({ sfx: Number((e.target as HTMLInputElement).value) })}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Mute Audio</span>
                <input
                  type="checkbox" checked={state.audioPrefs.muted}
                  onChange={(e) => actions.updateAudio({ muted: (e.target as HTMLInputElement).checked })}
                />
              </label>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
