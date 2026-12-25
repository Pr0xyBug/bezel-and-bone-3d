// Bezel & Bone: The Reliquary Engine — 3D Reliquary Cabinet Scene
// Built on CampAIgn v0.40.1 kit3d (three/webgpu with WebGL2 fallback on software WebGPU adapters).
import * as THREE from 'three/webgpu';
import { createApp, type App } from '@campaign/engine/kit3d/app';
import { SIM, TILE_COLORS, TILE_COUNT, Tag, Tile, type PaletteDef, type SwapMove, type TileType } from '../content/types';
import type { Encounter, TurnOutcome } from '../sim/encounter';
import type { FallPreview } from '../sim/preview';
import { relicMaws, type RelicInstance } from '../sim/shelf';
import { ModelLibrary } from './assets';
import { ReliquaryArt, relicTagTint, type ArtHost, type TileAnimOffset } from './art';
import { ReliquaryVfx, VFX_COLORS } from './vfx';

// HomeAI Artist convention: 1.0 unit = 1 cell. Cabinet root sits at y = 1.20 on the workbench tabletop.
// Board row r centre: y = 8.40 + r. Shelf row r (S1 = row 0, top) centre: y = 6.90 - r. Columns: x = col - 3.
const CELL = 1.0;
const LIP_Y = 0.0;

function colToX(col: number): number {
  return (col - (SIM.COLUMNS - 1) / 2) * CELL;
}

function boardRowToY(row: number): number {
  return 8.4 + row * CELL;
}

function shelfRowToY(row: number): number {
  return 6.9 - row * CELL;
}

async function shouldForceWebGL(): Promise<boolean> {
  try {
    const nav = navigator as Navigator & {
      gpu?: {
        requestAdapter?: () => Promise<{
          isFallbackAdapter?: boolean;
          info?: { vendor?: string; architecture?: string; device?: string; description?: string };
        } | null>;
      };
    };
    if (!nav.gpu?.requestAdapter) return true;
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) return true;
    if ((adapter as { isFallbackAdapter?: boolean }).isFallbackAdapter) return true;
    const info = adapter.info;
    const desc = [info?.vendor, info?.architecture, info?.device, info?.description].filter(Boolean).join(' ');
    if (/llvmpipe|swiftshader|lavapipe|software|microsoft basic render|subzero/i.test(desc)) return true;
    return false;
  } catch {
    return true;
  }
}

interface FallingShard {
  kind: 'mote' | 'fallback' | 'sweep';
  tile: TileType;
  z: number;
  y: number;
  rx: number;
  ry: number;
  scale: number;
  startY: number;
  endY: number;
  x: number;
  t: number;
  duration: number;
}

export interface FloatingCalloutEvent {
  id: number;
  kind: 'combo' | 'damage' | 'ward' | 'wick' | 'tithe';
  text: string;
  subtext?: string;
  tier: number; // 1..6 for escalating gold/amber intensity
  xPct: number; // clamped viewport %
  yPct: number;
}

interface TileAnimState {
  kind: 'swap' | 'invalid' | 'drop' | 'swell';
  fromDx: number;
  fromDy: number;
  t: number;
  dur: number;
  delay: number;
  landedGlint: boolean;
}

interface ScheduledBeat {
  delay: number;
  run: () => void;
}

export interface SceneCallbacks {
  onSelectBoardTile: (col: number, row: number) => void;
  onHoverBoardTile: (col: number, row: number) => void;
  onCommitSwap: (swap: SwapMove) => void;
  onSelectRelic: (uid: number | null) => void;
  onClickShelfCell: (col: number, row: number) => void;
  onFloatingCallout?: (ev: FloatingCalloutEvent) => void;
}

export class ReliquaryScene {
  private app: App;
  private models = new ModelLibrary();
  private callbacks: SceneCallbacks;

  private rootGroup = new THREE.Group();
  private tileInstanced: THREE.InstancedMesh[] = [];
  private boardPickPlane!: THREE.Mesh;
  private shelfPickPlane!: THREE.Mesh;

  private relicGroup = new THREE.Group();
  private shelfCellsGroup = new THREE.Group();
  private siltGroup = new THREE.Group();
  private wardGroup = new THREE.Group();
  private previewGroup = new THREE.Group();
  private shardGroup = new THREE.Group();
  private enemyGroup = new THREE.Group();
  private dustPoints!: THREE.Points;

  private selectionRing!: THREE.Mesh;
  private candleWax!: THREE.Mesh;
  private candleFlame!: THREE.Mesh;
  private candleLight!: THREE.PointLight;
  private enemyBust!: THREE.Mesh;
  private ghostVeil!: THREE.Mesh;

  private fallingShards: FallingShard[] = [];
  private currentEnc: Encounter | null = null;
  private selectedTile: { col: number; row: number } | null = null;
  private selectedRelicUid: number | null = null;
  private currentPreview: FallPreview | null = null;

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private dragStartTile: { col: number; row: number } | null = null;
  private orbitDragging = false;
  private orbitLastX = 0;
  private orbitLastY = 0;
  private orbitYaw = 0.0;
  private orbitPitch = 0.06;
  private targetYaw = 0.0;
  private targetPitch = 0.06;
  private elapsed = 0;
  private lastFps = 60;
  private lastBoardRows = 8;
  private lastShelfRows = 3;
  private dummy = new THREE.Object3D();
  private art: ReliquaryArt | null = null;
  private screenMode = 'title';
  private activePalette: PaletteDef | null = null;
  private artRequested = false;
  private artReadyPromise: Promise<boolean> | null = null;
  private fallbackObjects: THREE.Object3D[] = [];
  private candleGroup = new THREE.Group();
  private alcoveGroup = new THREE.Group();
  private benchFallback: THREE.Object3D | null = null;
  private vfx = new ReliquaryVfx();
  private tileAnims = new Map<string, TileAnimState>();
  private scheduledBeats: ScheduledBeat[] = [];
  private shakeAmp = 0;
  private shakeTime = 0;
  private hitstopRem = 0;
  private reducedMotion = false;
  private calloutSeq = 1;
  private tmpAnim: TileAnimOffset = { dx: 0, dy: 0, dz: 0, sx: 1, sy: 1, sz: 1, rx: 0, ry: 0, rz: 0 };

  private constructor(app: App, callbacks: SceneCallbacks) {
    this.app = app;
    this.callbacks = callbacks;
    this.buildEnvironment();
    this.buildCabinet();
    this.buildTileInstancedMeshes();
    this.buildCandle();
    this.buildEnemyAlcove();
    this.buildPickPlanes();
    this.rootGroup.add(this.vfx.group);
    try {
      this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
    } catch { /* ignore */ }
    this.bindInput();
    this.updateCameraLayout();
    this.app.onFrame = ({ dt }) => this.tick(dt);
    this.app.start();
  }

  static async create(container: HTMLElement, callbacks: SceneCallbacks): Promise<ReliquaryScene> {
    const forceWebGL = await shouldForceWebGL();
    const app = await createApp({
      parent: container,
      quality: 'high',
      forceWebGL,
      fov: 32,
      near: 0.2,
      far: 120,
    });
    app.scene.background = new THREE.Color('#15100d');
    app.scene.fog = new THREE.FogExp2('#15100d', 0.016);
    app.renderer.toneMappingExposure = 1.22;
    return new ReliquaryScene(app, callbacks);
  }

  /** Loads HomeAI Artist GLBs on demand (kept off the Title screen to protect the Title budget). */
  ensureArt(): Promise<boolean> {
    if (this.artReadyPromise) return this.artReadyPromise;
    this.artRequested = true;
    this.artReadyPromise = (async () => {
      const art = new ReliquaryArt(
        {
          root: this.rootGroup,
          relicGroup: this.relicGroup,
          shelfCellsGroup: this.shelfCellsGroup,
          siltGroup: this.siltGroup,
          wardGroup: this.wardGroup,
          enemyGroup: this.enemyGroup,
          shardGroup: this.shardGroup,
          tileInstanced: this.tileInstanced,
          fallbackCabinet: this.fallbackCabinet,
          candleGroup: this.candleGroup,
          alcoveGroup: this.alcoveGroup,
          benchFallback: this.benchFallback,
          candleFlame: this.candleFlame,
          candleLight: this.candleLight,
          ghostVeil: this.ghostVeil,
        },
        this.models,
      );
      art.setScreenMode(this.screenMode);
      art.onLazyLoaded = () => {
        if (this.art && this.currentEnc) {
          this.syncState(this.currentEnc, this.selectedTile, this.selectedRelicUid, this.currentPreview);
        }
      };
      try {
        const ok = await art.load();
        if (!ok) return false;
        this.art = art;
        if (this.activePalette) art.applyPalette(this.activePalette);
        if (this.currentEnc) {
          this.syncState(this.currentEnc, this.selectedTile, this.selectedRelicUid, this.currentPreview);
        }
        return true;
      } catch (err) {
        console.warn('[art] integration failed, keeping procedural cabinet', err);
        return false;
      }
    })();
    return this.artReadyPromise;
  }

  isArtReady(): boolean {
    return this.art?.ready ?? false;
  }

  getStats() {
    const s = this.app.stats();
    return {
      calls: s.calls,
      triangles: s.triangles,
      fps: Math.round(s.fps || this.lastFps),
      backend: s.backend,
      loadedGlbs: this.models.getLoadedGlbs(),
      artReady: (this.art?.ready ?? false) && (this.art?.lazySettled() ?? true),
      artRequested: this.artRequested,
    };
  }

  setScreenMode(mode: string): void {
    this.screenMode = mode;
    this.art?.setScreenMode(mode);
    if (this.currentEnc) this.art?.syncProps(this.currentEnc);
  }

  applyPalette(palette: PaletteDef): void {
    this.activePalette = palette;
    this.art?.applyPalette(palette);
    for (let idx = 0; idx < TILE_COUNT; idx++) {
      const hex = palette.tiles[idx as TileType];
      const m = this.tileInstanced[idx]?.material as THREE.MeshStandardMaterial | undefined;
      if (hex && m) {
        m.color.set(hex);
        m.emissive.set(hex);
      }
    }
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--gold', palette.tiles[Tile.WAX] ?? '#c89b4b');
      document.documentElement.style.setProperty('--crimson', palette.tiles[Tile.BLOOD] ?? '#932b36');
    }
  }

  resetCamera(): void {
    this.targetYaw = 0;
    this.targetPitch = 0.06;
  }

  private buildEnvironment(): void {
    const scene = this.app.scene;
    scene.add(this.rootGroup);
    this.rootGroup.add(this.shelfCellsGroup);
    this.rootGroup.add(this.relicGroup);
    this.rootGroup.add(this.siltGroup);
    this.rootGroup.add(this.wardGroup);
    this.rootGroup.add(this.previewGroup);
    this.rootGroup.add(this.shardGroup);
    this.rootGroup.add(this.enemyGroup);

    // Warm chapel studio lighting
    const hemi = new THREE.HemisphereLight('#f0d0a0', '#1c1410', 0.64);
    scene.add(hemi);

    const key = new THREE.DirectionalLight('#ffe4ba', 1.6);
    key.position.set(5, 11, 14);
    scene.add(key);

    const rim = new THREE.DirectionalLight('#6b88b5', 0.65);
    rim.position.set(-9, 6, -6);
    scene.add(rim);

    // Chapel workbench surface
    const benchGeo = new THREE.BoxGeometry(28, 0.8, 12);
    const benchMat = new THREE.MeshStandardMaterial({ color: '#241812', roughness: 0.82, metalness: 0.08 });
    const bench = new THREE.Mesh(benchGeo, benchMat);
    bench.position.set(0, -6.4, -0.5);
    this.benchFallback = bench;
    this.rootGroup.add(bench);

    // Subtle floating dust motes in candlelight
    const count = 90;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 14;
      pos[i * 3 + 1] = (Math.random() - 0.3) * 11;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 5;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const dustMat = new THREE.PointsMaterial({ color: '#f5d28e', size: 0.06, transparent: true, opacity: 0.45 });
    this.dustPoints = new THREE.Points(dustGeo, dustMat);
    this.rootGroup.add(this.dustPoints);
  }

  private fallbackCabinet = new THREE.Group();

  private buildCabinet(): void {
    this.rootGroup.add(this.fallbackCabinet);
    const oakMat = new THREE.MeshStandardMaterial({ color: '#332016', roughness: 0.72, metalness: 0.12 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#c89b4b', roughness: 0.32, metalness: 0.85 });
    const glassBackMat = new THREE.MeshStandardMaterial({
      color: '#18141c',
      roughness: 0.45,
      metalness: 0.25,
      emissive: '#1e1624',
      emissiveIntensity: 0.35,
    });

    const boardW = SIM.COLUMNS * CELL + 0.5;
    const boardH = 8 * CELL + 0.6;

    // Upper stained-glass lattice backplate
    const back = new THREE.Mesh(new THREE.BoxGeometry(boardW, boardH, 0.25), glassBackMat);
    back.position.set(0, LIP_Y + boardH / 2 + 0.18, -0.45);
    this.fallbackCabinet.add(back);

    // Side mahogany pillars
    const pillarGeo = new THREE.BoxGeometry(0.45, boardH + 6.4, 0.95);
    const leftPillar = new THREE.Mesh(pillarGeo, oakMat);
    leftPillar.position.set(-boardW / 2 - 0.18, 0.9, -0.1);
    const rightPillar = new THREE.Mesh(pillarGeo, oakMat);
    rightPillar.position.set(boardW / 2 + 0.18, 0.9, -0.1);
    this.fallbackCabinet.add(leftPillar, rightPillar);

    // Top arched pediment bar
    const crown = new THREE.Mesh(new THREE.BoxGeometry(boardW + 1.1, 0.55, 1.1), oakMat);
    crown.position.set(0, LIP_Y + boardH + 0.42, -0.05);
    this.fallbackCabinet.add(crown);

    const crownTrim = new THREE.Mesh(new THREE.BoxGeometry(boardW + 0.8, 0.12, 1.18), brassMat);
    crownTrim.position.set(0, LIP_Y + boardH + 0.14, 0.02);
    this.fallbackCabinet.add(crownTrim);

    // Vertical brass lattice mullions dividing the 7 columns
    const mullionGeo = new THREE.BoxGeometry(0.055, boardH, 0.22);
    for (let i = 0; i <= SIM.COLUMNS; i++) {
      const m = new THREE.Mesh(mullionGeo, brassMat);
      m.position.set(-SIM.COLUMNS * CELL / 2 + i * CELL, LIP_Y + boardH / 2 + 0.18, -0.25);
      this.fallbackCabinet.add(m);
    }

    // THE BRASS LIP — iconic divider with 7 column funnel mouths
    const lipBar = new THREE.Mesh(new THREE.BoxGeometry(boardW + 0.6, 0.34, 1.05), brassMat);
    lipBar.position.set(0, LIP_Y, 0.08);
    this.fallbackCabinet.add(lipBar);

    const funnelGeo = new THREE.CylinderGeometry(0.28, 0.16, 0.26, 8, 1, true);
    const funnelMat = new THREE.MeshStandardMaterial({
      color: '#e0b35e',
      roughness: 0.28,
      metalness: 0.88,
      side: THREE.DoubleSide,
    });
    for (let c = 0; c < SIM.COLUMNS; c++) {
      const f = new THREE.Mesh(funnelGeo, funnelMat);
      f.position.set(colToX(c), LIP_Y - 0.18, 0.22);
      this.fallbackCabinet.add(f);
    }

    // Selection ring for picked board tile
    const ringGeo = new THREE.TorusGeometry(0.39, 0.045, 10, 28);
    const ringMat = new THREE.MeshStandardMaterial({
      color: '#ffe28a',
      emissive: '#f5b83d',
      emissiveIntensity: 0.9,
      roughness: 0.2,
      metalness: 0.8,
    });
    this.selectionRing = new THREE.Mesh(ringGeo, ringMat);
    this.selectionRing.visible = false;
    this.rootGroup.add(this.selectionRing);
  }

  private buildTileInstancedMeshes(): void {
    // 5 silhouette-distinct 3D carved gemstone geometries (5 draw calls total for entire board!)
    const geometries: THREE.BufferGeometry[] = [
      new THREE.CapsuleGeometry(0.19, 0.28, 6, 12),          // BONE: tall capsule
      new THREE.OctahedronGeometry(0.30, 0),                // SALT: faceted upward crystal
      new THREE.CylinderGeometry(0.31, 0.33, 0.18, 16),     // WAX: flat medallion disc
      new THREE.BoxGeometry(0.50, 0.50, 0.26),              // IRON: rivet square nail-head
      new THREE.ConeGeometry(0.28, 0.56, 6),                // BLOOD: crimson teardrop crescent
    ];
    geometries[Tile.SALT]!.scale(0.85, 1.2, 0.72);
    geometries[Tile.WAX]!.rotateX(Math.PI / 2);
    geometries[Tile.BLOOD]!.rotateZ(Math.PI);

    const roughness = [0.42, 0.18, 0.36, 0.26, 0.16];
    const metalness = [0.08, 0.22, 0.15, 0.82, 0.30];

    for (let t = 0; t < TILE_COUNT; t++) {
      const mat = new THREE.MeshStandardMaterial({
        color: TILE_COLORS[t as TileType],
        roughness: roughness[t],
        metalness: metalness[t],
        emissive: TILE_COLORS[t as TileType],
        emissiveIntensity: t === Tile.BLOOD || t === Tile.WAX ? 0.16 : 0.08,
      });
      const mesh = new THREE.InstancedMesh(geometries[t]!, mat, SIM.COLUMNS * SIM.BOARD_MAX_ROWS);
      mesh.count = 0;
      this.tileInstanced.push(mesh);
      this.rootGroup.add(mesh);
    }
  }

  private buildCandle(): void {
    const group = this.candleGroup;
    group.position.set(-4.55, -2.5, 0.35);

    const brassMat = new THREE.MeshStandardMaterial({ color: '#b98b3e', roughness: 0.35, metalness: 0.85 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.68, 0.32, 16), brassMat);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 1.0, 12), brassMat);
    stem.position.y = 0.62;
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.26, 0.22, 16), brassMat);
    cup.position.y = 1.18;
    group.add(base, stem, cup);

    const waxMat = new THREE.MeshStandardMaterial({
      color: '#eedcb4',
      roughness: 0.55,
      metalness: 0.04,
      emissive: '#f0a630',
      emissiveIntensity: 0.12,
    });
    this.candleWax = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.31, 3.2, 16), waxMat);
    this.candleWax.position.y = 2.85;
    group.add(this.candleWax);

    const flameMat = new THREE.MeshStandardMaterial({
      color: '#fff1b0',
      emissive: '#ff9c24',
      emissiveIntensity: 2.2,
      roughness: 0.1,
    });
    this.candleFlame = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.48, 10), flameMat);
    this.candleFlame.position.y = 4.68;
    group.add(this.candleFlame);

    this.candleLight = new THREE.PointLight('#ffaa44', 18, 18, 1.4);
    this.candleLight.position.set(0, 4.9, 0.6);
    group.add(this.candleLight);

    this.rootGroup.add(group);
  }

  private buildEnemyAlcove(): void {
    const alcove = this.alcoveGroup;
    alcove.position.set(4.55, 2.5, -0.1);

    const stoneMat = new THREE.MeshStandardMaterial({ color: '#2b2528', roughness: 0.85, metalness: 0.12 });
    const archBack = new THREE.Mesh(new THREE.BoxGeometry(1.75, 2.9, 0.6), stoneMat);
    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.45, 1.0), stoneMat);
    pedestal.position.set(0, -1.25, 0.2);
    alcove.add(archBack, pedestal);

    const bustMat = new THREE.MeshStandardMaterial({
      color: '#8e7c6d',
      roughness: 0.42,
      metalness: 0.55,
      emissive: '#38151c',
      emissiveIntensity: 0.22,
    });
    this.enemyBust = new THREE.Mesh(new THREE.DodecahedronGeometry(0.56, 1), bustMat);
    this.enemyBust.position.set(0, 0.1, 0.35);
    alcove.add(this.enemyBust);

    // Smoked-glass veil visible during Ghost fights (CP3/6/9)
    const veilMat = new THREE.MeshStandardMaterial({
      color: '#9db4cc',
      transparent: true,
      opacity: 0.28,
      roughness: 0.15,
      metalness: 0.35,
      emissive: '#5a7899',
      emissiveIntensity: 0.35,
    });
    this.ghostVeil = new THREE.Mesh(new THREE.BoxGeometry(1.65, 2.75, 0.08), veilMat);
    this.ghostVeil.position.set(0, 0.05, 0.92);
    this.ghostVeil.visible = false;
    alcove.add(this.ghostVeil);

    this.enemyGroup.add(alcove);
  }

  private buildPickPlanes(): void {
    const invisibleMat = new THREE.MeshBasicMaterial({ visible: false });
    this.boardPickPlane = new THREE.Mesh(new THREE.PlaneGeometry(SIM.COLUMNS * CELL, SIM.BOARD_MAX_ROWS * CELL), invisibleMat);
    this.boardPickPlane.position.set(0, boardRowToY((SIM.BOARD_MAX_ROWS - 1) / 2), 0.25);
    this.rootGroup.add(this.boardPickPlane);

    this.shelfPickPlane = new THREE.Mesh(new THREE.PlaneGeometry(SIM.COLUMNS * CELL, SIM.SHELF_MAX_ROWS * CELL), invisibleMat);
    this.shelfPickPlane.position.set(0, shelfRowToY((SIM.SHELF_MAX_ROWS - 1) / 2), 0.25);
    this.rootGroup.add(this.shelfPickPlane);
  }

  private bindInput(): void {
    const dom = this.app.renderer.domElement;
    dom.addEventListener('contextmenu', (e) => e.preventDefault());

    const toNdc = (ev: PointerEvent) => {
      const rect = dom.getBoundingClientRect();
      this.pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickBoardCell = (ev: PointerEvent): { col: number; row: number } | null => {
      toNdc(ev);
      this.raycaster.setFromCamera(this.pointer, this.app.camera);
      const hits = this.raycaster.intersectObject(this.boardPickPlane, false);
      if (hits.length === 0) return null;
      const p = hits[0]!.point;
      const col = Math.round(p.x / CELL + (SIM.COLUMNS - 1) / 2);
      const row = Math.round((p.y - boardRowToY(0)) / CELL);
      if (this.currentEnc && this.currentEnc.board.isPlayable(col, row)) {
        return { col, row };
      }
      return null;
    };

    const pickShelfCell = (ev: PointerEvent): { col: number; row: number } | null => {
      toNdc(ev);
      this.raycaster.setFromCamera(this.pointer, this.app.camera);
      const hits = this.raycaster.intersectObject(this.shelfPickPlane, false);
      if (hits.length === 0) return null;
      const p = hits[0]!.point;
      const col = Math.round(p.x / CELL + (SIM.COLUMNS - 1) / 2);
      const row = Math.round((shelfRowToY(0) - p.y) / CELL);
      if (this.currentEnc && col >= 0 && col < SIM.COLUMNS && row >= 0 && row < this.currentEnc.shelf.rows) {
        return { col, row };
      }
      return null;
    };

    dom.addEventListener('pointerdown', (ev) => {
      if (ev.button === 2 || ev.shiftKey) {
        this.orbitDragging = true;
        this.orbitLastX = ev.clientX;
        this.orbitLastY = ev.clientY;
        return;
      }
      const bCell = pickBoardCell(ev);
      if (bCell) {
        this.dragStartTile = bCell;
        this.callbacks.onSelectBoardTile(bCell.col, bCell.row);
        return;
      }
      const sCell = pickShelfCell(ev);
      if (sCell && this.currentEnc) {
        const relic = this.currentEnc.shelf.relicAt(sCell.col, sCell.row);
        this.callbacks.onSelectRelic(relic ? relic.uid : null);
        this.callbacks.onClickShelfCell(sCell.col, sCell.row);
      }
    });

    dom.addEventListener('pointermove', (ev) => {
      if (this.orbitDragging) {
        const dx = ev.clientX - this.orbitLastX;
        const dy = ev.clientY - this.orbitLastY;
        this.orbitLastX = ev.clientX;
        this.orbitLastY = ev.clientY;
        this.targetYaw = Math.max(-0.34, Math.min(0.34, this.targetYaw + dx * 0.003));
        this.targetPitch = Math.max(-0.14, Math.min(0.28, this.targetPitch + dy * 0.003));
        return;
      }
      const bCell = pickBoardCell(ev);
      if (bCell) {
        if (this.dragStartTile) {
          const dist = Math.abs(bCell.col - this.dragStartTile.col) + Math.abs(bCell.row - this.dragStartTile.row);
          if (dist === 1) {
            this.callbacks.onCommitSwap({
              x1: this.dragStartTile.col,
              y1: this.dragStartTile.row,
              x2: bCell.col,
              y2: bCell.row,
            });
            this.dragStartTile = null;
            return;
          }
        }
        this.callbacks.onHoverBoardTile(bCell.col, bCell.row);
      }
    });

    window.addEventListener('pointerup', () => {
      this.orbitDragging = false;
      this.dragStartTile = null;
    });

    window.addEventListener('resize', () => this.updateCameraLayout());
  }

  private updateCameraLayout(): void {
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 800;
    const aspect = w / Math.max(1, h);
    const cam = this.app.camera as THREE.PerspectiveCamera;

    const isPortrait = aspect < 0.72;
    const isMobileLandscape = aspect > 1.85 && h < 500;
    const wantFov = isPortrait ? 41 : 33;
    if (Math.abs(cam.fov - wantFov) > 0.01) {
      cam.fov = wantFov;
      cam.updateProjectionMatrix();
    }
    const tallBonus = this.lastBoardRows >= 8 ? 0.35 : 0;
    const centerY = isPortrait ? 9.5 + tallBonus : isMobileLandscape ? 9.4 + tallBonus : 9.15 + tallBonus * 0.6;
    void CELL;

    let dist: number;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
    if (isPortrait) {
      dist = Math.max(25.8, 5.1 / (tanHalf * aspect));
    } else if (isMobileLandscape) {
      dist = 36.5 + (this.lastBoardRows >= 8 ? 1.5 : 0);
    } else {
      dist = 35.8;
    }

    const r = dist;
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeAmp > 0.001 && !this.reducedMotion) {
      shakeX = Math.sin(this.shakeTime * 58) * this.shakeAmp;
      shakeY = Math.cos(this.shakeTime * 71) * this.shakeAmp * 0.72;
    }
    cam.position.set(
      Math.sin(this.orbitYaw) * r + shakeX,
      centerY + Math.sin(this.orbitPitch) * r * 0.45 + shakeY,
      Math.cos(this.orbitYaw) * r,
    );
    cam.lookAt(shakeX * 0.35, centerY + shakeY * 0.35, 0);
  }

  syncState(
    enc: Encounter,
    selectedTile: { col: number; row: number } | null,
    selectedRelicUid: number | null,
    preview: FallPreview | null,
  ): void {
    this.currentEnc = enc;
    this.selectedTile = selectedTile;
    this.selectedRelicUid = selectedRelicUid;
    this.currentPreview = preview;

    let maxH = 6;
    for (let c = 0; c < SIM.COLUMNS; c++) maxH = Math.max(maxH, enc.board.columnHeight(c));
    this.lastBoardRows = maxH;
    this.lastShelfRows = enc.shelf.rows;

    this.syncTiles(enc);
    this.syncShelf(enc);
    this.syncWards(enc);
    this.syncCandle(enc);
    this.syncEnemy(enc);
    this.art?.syncProps(enc);
    this.syncPreview(enc, preview);
    this.updateCameraLayout();
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    if (reduced) {
      this.shakeAmp = 0;
      this.hitstopRem = 0;
    }
  }

  getReducedMotion(): boolean {
    return this.reducedMotion;
  }

  private projectScreen(worldPos: THREE.Vector3): { xPct: number; yPct: number } {
    const v = worldPos.clone().project(this.app.camera);
    const rawX = (v.x * 0.5 + 0.5) * 100;
    const rawY = (-v.y * 0.5 + 0.5) * 100;
    // Clamp safely away from top HUD, bottom HUD, and edges
    return {
      xPct: Math.max(18, Math.min(82, rawX)),
      yPct: Math.max(16, Math.min(76, rawY)),
    };
  }

  private emitCallout(
    kind: FloatingCalloutEvent['kind'],
    text: string,
    worldPos: THREE.Vector3,
    tier = 1,
    subtext?: string,
  ): void {
    if (!this.callbacks.onFloatingCallout) return;
    const { xPct, yPct } = this.projectScreen(worldPos);
    this.callbacks.onFloatingCallout({
      id: this.calloutSeq++,
      kind,
      text,
      subtext,
      tier,
      xPct,
      yPct,
    });
  }

  private addShake(amp: number): void {
    if (this.reducedMotion) return;
    this.shakeAmp = Math.min(0.32, Math.max(this.shakeAmp, amp));
  }

  private addHitstop(sec: number): void {
    if (this.reducedMotion) return;
    this.hitstopRem = Math.max(this.hitstopRem, Math.min(0.045, sec));
  }

  /** Snappy elastic recoil (~160ms) when an invalid swap is attempted. Never locks input. */
  playInvalidSwap(swap: SwapMove): void {
    const dx = (swap.x2 - swap.x1) * CELL;
    const dy = (swap.y2 - swap.y1) * CELL;
    this.tileAnims.set(`${swap.x1},${swap.y1}`, {
      kind: 'invalid', fromDx: dx, fromDy: dy, t: 0, dur: 0.16, delay: 0, landedGlint: false,
    });
    this.tileAnims.set(`${swap.x2},${swap.y2}`, {
      kind: 'invalid', fromDx: -dx, fromDy: -dy, t: 0, dur: 0.16, delay: 0, landedGlint: false,
    });
    this.addShake(0.04);
  }

  /** Full Candy Crush-inspired turn juice sequence: swap arc, anticipation swell/flash, bursts, shockwaves, gravity drops, relic arcs & bolts, statue hit-react & victory flourishes. */
  playTurnJuice(
    swap: SwapMove,
    outcome: TurnOutcome,
    opts: {
      wickDelta: number;
      wardChanged: boolean;
      piercedWard: boolean;
      titheGain?: number;
      relicRow: (uid: number) => number;
    },
  ): void {
    // 1. Snappy curved-arc swap (~120ms) on the two swapped cells
    const sdx = (swap.x2 - swap.x1) * CELL;
    const sdy = (swap.y2 - swap.y1) * CELL;
    this.tileAnims.set(`${swap.x1},${swap.y1}`, {
      kind: 'swap', fromDx: sdx, fromDy: sdy, t: 0, dur: 0.12, delay: 0, landedGlint: false,
    });
    this.tileAnims.set(`${swap.x2},${swap.y2}`, {
      kind: 'swap', fromDx: -sdx, fromDy: -sdy, t: 0, dur: 0.12, delay: 0, landedGlint: false,
    });

    const clearedSteps = outcome.steps.filter((s) => s.cleared.length > 0);
    const affectedCols = new Set<number>();

    // 2. Per-cascade-step anticipation flash (~55ms) -> material burst + brass shockwave + shake + hitstop + combo callouts
    clearedSteps.forEach((step, idx) => {
      const baseDelay = idx * 0.125;
      const matchSize = step.cleared.length;
      const cascadeNum = idx + 1;

      // Compute centroid & dominant tile
      let cx = 0;
      let cy = 0;
      const counts = [0, 0, 0, 0, 0];
      for (const c of step.cleared) {
        cx += colToX(c.x);
        cy += boardRowToY(c.y);
        affectedCols.add(c.x);
        if (c.tile >= 0 && c.tile < 5) counts[c.tile]!++;
      }
      cx /= Math.max(1, matchSize);
      cy /= Math.max(1, matchSize);
      let domTile: TileType = 0;
      for (let t = 1; t < 5; t++) if (counts[t]! > counts[domTile]!) domTile = t as TileType;

      // Brief anticipation swell & warm bright flash (~55ms before pop)
      this.scheduledBeats.push({
        delay: baseDelay,
        run: () => {
          for (const c of step.cleared) {
            const x = colToX(c.x);
            const y = boardRowToY(c.y);
            this.vfx.spawnGlint(x, y, 0.56, VFX_COLORS.tilePrimary(c.tile), 0.11, 0.5, 1.35);
          }
        },
      });

      // Pop beat: material-matched burst particles + brass shockwave ring + shake + hitstop + candle flare + combo callout
      this.scheduledBeats.push({
        delay: baseDelay + 0.055,
        run: () => {
          const power = matchSize >= 5 ? 1.35 : matchSize === 4 ? 1.15 : 0.95;
          const perCell = matchSize >= 5 ? 7 : 5;
          for (const c of step.cleared.slice(0, 14)) {
            this.vfx.spawnTileBurst(colToX(c.x), boardRowToY(c.y), c.tile, perCell, power);
          }
          const ringScale = matchSize >= 5 ? 3.2 : matchSize === 4 ? 2.6 : 2.1;
          this.vfx.spawnShockwave(cx, cy, 0.58, VFX_COLORS.BRASS_GOLD, ringScale, 0.36);

          // Match-scaled camera micro-shake
          const shake = matchSize >= 5 ? 0.21 : matchSize === 4 ? 0.13 : 0.055;
          this.addShake(shake + Math.min(0.08, idx * 0.025));

          // Micro hitstop (25-42ms) on 4+/5+ matches or high cascades
          if (matchSize >= 5 || cascadeNum >= 4) this.addHitstop(0.042);
          else if (matchSize === 4 || cascadeNum === 3) this.addHitstop(0.028);

          // Candlelight flare + embers on big chains
          if (cascadeNum >= 2 || matchSize >= 4) {
            this.art?.triggerCandleFlare(cascadeNum >= 3 || matchSize >= 5 ? 1.45 : 0.85);
            const cp = this.art?.getCandlePos() ?? new THREE.Vector3(-6.0, 5.6, 1.8);
            this.vfx.spawnImpactSparks(cp.x, cp.y, cp.z, 7, 'candle');
          }

          // Floating combo callouts over upper-center board
          const calloutPos = new THREE.Vector3(cx * 0.45, Math.min(14.5, cy + 1.1), 0.6);
          if (cascadeNum >= 6) {
            this.emitCallout('combo', `CASCADE ×${cascadeNum}`, calloutPos, 6, 'RELIQUARY SURGE!');
          } else if (cascadeNum === 5) {
            this.emitCallout('combo', 'CASCADE ×5', calloutPos, 5, 'SANCTIFIED!');
          } else if (cascadeNum === 4) {
            this.emitCallout('combo', 'CASCADE ×4', calloutPos, 4, 'DEVOTIONAL!');
          } else if (cascadeNum === 3) {
            this.emitCallout('combo', 'CASCADE ×3', calloutPos, 3);
          } else if (cascadeNum === 2) {
            this.emitCallout('combo', 'CASCADE ×2', calloutPos, 2);
          } else if (matchSize >= 5) {
            this.emitCallout('combo', `${matchSize}-MATCH!`, calloutPos, 4, 'SURGE!');
          } else if (matchSize === 4) {
            this.emitCallout('combo', '4-MATCH!', calloutPos, 2);
          }
        },
      });
    });

    // 3. Gravity-accelerated tile drop + overshoot settle bounce in affected columns
    const dropDelay = Math.max(0.08, clearedSteps.length * 0.11);
    if (this.currentEnc && affectedCols.size > 0) {
      for (const c of affectedCols) {
        const h = this.currentEnc.board.columnHeight(c);
        for (let r = 0; r < h; r++) {
          const dropDist = 1.15 + Math.min(2.6, (h - r) * 0.24);
          this.tileAnims.set(`${c},${r}`, {
            kind: 'drop',
            fromDx: 0,
            fromDy: dropDist,
            t: 0,
            dur: 0.28 + r * 0.018,
            delay: dropDelay + r * 0.016,
            landedGlint: false,
          });
        }
      }
    }

    // 4. Glowing charge mote arcs flying from cleared cells -> charging 3D relics (triggering relic hop + emissive pulse)
    const chargeBase = Math.max(0.14, clearedSteps.length * 0.12);
    const seenChargeRelics = new Set<number>();
    let arcIdx = 0;
    for (const ev of outcome.moteEvents.slice(0, 14)) {
      if (ev.outcome === 'drunk' && ev.targetRelicUid !== undefined) {
        const uid = ev.targetRelicUid;
        const from = { x: colToX(ev.col), y: boardRowToY(0) + 0.3, z: 0.55 };
        const relicPos = this.art?.getRelicWorldPos(uid) ?? new THREE.Vector3(colToX(ev.col), shelfRowToY(ev.row ?? 0), 0.55);
        const isFirst = !seenChargeRelics.has(uid);
        seenChargeRelics.add(uid);
        this.vfx.spawnEnergyBolt(from, relicPos, {
          color: VFX_COLORS.tilePrimary(ev.tile),
          dur: 0.26,
          delay: chargeBase + arcIdx * 0.035,
          arcLift: 0.65,
          scale: 0.95,
          onArrive: () => {
            this.art?.triggerRelicPulse(uid, false);
            if (isFirst) this.vfx.spawnShockwave(relicPos.x, relicPos.y, relicPos.z + 0.12, VFX_COLORS.tilePrimary(ev.tile), 1.35, 0.26);
          },
        });
        arcIdx++;
      }
    }

    // 5. Discharging 3D relics -> luminous energy bolts to Enemy Statue / Ward / Candle + floating impact numbers
    const dischargeBase = chargeBase + Math.min(8, arcIdx) * 0.035 + 0.16;
    const statuePos = this.art?.getEnemyStatuePos() ?? new THREE.Vector3(6.45, 5.8, 1.0);
    const candlePos = this.art?.getCandlePos() ?? new THREE.Vector3(-6.0, 5.6, 1.8);

    outcome.dischargedRelicUids.slice(0, 5).forEach((uid, i) => {
      const delay = dischargeBase + i * 0.085;
      const relicPos = this.art?.getRelicWorldPos(uid) ?? new THREE.Vector3(0, shelfRowToY(opts.relicRow(uid)), 0.6);
      this.scheduledBeats.push({
        delay,
        run: () => {
          this.art?.triggerRelicPulse(uid, true);
          this.vfx.spawnShockwave(relicPos.x, relicPos.y, relicPos.z + 0.15, VFX_COLORS.BRASS_GOLD, 1.9, 0.34);
          this.vfx.spawnEnergyBolt(relicPos, statuePos, {
            color: VFX_COLORS.BRASS_GOLD,
            dur: 0.30,
            arcLift: 1.5,
            scale: 1.45,
            onArrive: () => {
              this.vfx.spawnImpactSparks(statuePos.x, statuePos.y, statuePos.z, 10, 'statue');
              this.vfx.spawnShockwave(statuePos.x, statuePos.y, statuePos.z + 0.1, VFX_COLORS.WARM_EMBER, 2.2, 0.32);
            },
          });
        },
      });
    });

    // Wick gain bolt to Candle
    if (opts.wickDelta > 0) {
      const srcPos = outcome.dischargedRelicUids[0] !== undefined
        ? (this.art?.getRelicWorldPos(outcome.dischargedRelicUids[0]) ?? new THREE.Vector3(0, shelfRowToY(1), 0.6))
        : new THREE.Vector3(0, boardRowToY(2), 0.6);
      this.scheduledBeats.push({
        delay: dischargeBase + 0.06,
        run: () => {
          this.vfx.spawnEnergyBolt(srcPos, candlePos, {
            color: VFX_COLORS.WARM_EMBER,
            dur: 0.32,
            arcLift: 1.2,
            scale: 1.2,
            onArrive: () => {
              this.art?.triggerCandleFlare(1.5);
              this.vfx.spawnImpactSparks(candlePos.x, candlePos.y, candlePos.z, 10, 'candle');
              this.emitCallout('wick', `+${opts.wickDelta} CANDLE`, candlePos, 3);
            },
          });
        },
      });
    }

    // 6. Enemy statue hit-react & stagger + Ward break/pierce + floating damage number
    const impactDelay = dischargeBase + Math.min(4, outcome.dischargedRelicUids.length) * 0.08 + 0.24;
    if (outcome.damageDealt > 0) {
      this.scheduledBeats.push({
        delay: impactDelay,
        run: () => {
          const intensity = outcome.damageDealt >= 25 ? 1.45 : outcome.damageDealt >= 12 ? 1.1 : 0.8;
          this.art?.triggerStatueHit(intensity);
          this.addShake(outcome.damageDealt >= 25 ? 0.20 : 0.11);
          this.vfx.spawnImpactSparks(statuePos.x, statuePos.y, statuePos.z, 16, 'statue');
          this.emitCallout(
            'damage',
            `-${outcome.damageDealt}`,
            new THREE.Vector3(statuePos.x - 0.8, statuePos.y + 0.8, statuePos.z),
            outcome.damageDealt >= 25 ? 5 : outcome.damageDealt >= 12 ? 3 : 2,
            opts.piercedWard ? 'PIERCED WARD!' : undefined,
          );
        },
      });
    }

    if (opts.wardChanged || opts.piercedWard) {
      const wardCol = this.currentEnc?.enemy.ward[0] ?? 3;
      const wardPos = new THREE.Vector3(colToX(wardCol), boardRowToY(0) + 0.4, 0.65);
      this.scheduledBeats.push({
        delay: impactDelay - 0.05,
        run: () => {
          this.art?.triggerWardShatter(wardCol);
          this.vfx.spawnImpactSparks(wardPos.x, wardPos.y, wardPos.z, 14, 'ward');
          this.vfx.spawnShockwave(wardPos.x, wardPos.y, wardPos.z, VFX_COLORS.WARD_SPARK, 2.0, 0.32);
          if (opts.wardChanged) {
            this.emitCallout('ward', 'WARD SHIFT!', wardPos, 3);
          }
        },
      });
    }

    // 7. Celebratory Checkpoint Clear / Victory golden crumble + gold-leaf embers + Tithe coin-arc
    if (outcome.won) {
      this.scheduledBeats.push({
        delay: impactDelay + 0.18,
        run: () => {
          this.playCelebrationFlourish(opts.titheGain ?? 0);
        },
      });
    }
  }

  /** Celebratory golden crumble, rising gold-leaf embers, and Tithe coin-arc on Checkpoint Clear / Victory. */
  playCelebrationFlourish(titheGain = 0): void {
    const statuePos = this.art?.getEnemyStatuePos() ?? new THREE.Vector3(6.45, 5.8, 1.0);
    this.art?.triggerStatueDefeat();
    this.art?.triggerCandleFlare(1.8);
    this.vfx.spawnShockwave(0, 9.2, 0.8, VFX_COLORS.BRASS_GOLD, 5.2, 0.65);
    this.vfx.spawnShockwave(statuePos.x, statuePos.y, statuePos.z, VFX_COLORS.BRASS_GOLD, 3.4, 0.55);
    this.vfx.spawnImpactSparks(0, 8.8, 0.8, 28, 'victory');
    this.vfx.spawnImpactSparks(statuePos.x, statuePos.y, statuePos.z, 20, 'victory');

    // Tithe coin-arc from enemy alcove toward lower-right Tithe counter
    const titheTarget = new THREE.Vector3(4.5, 4.2, 1.2);
    for (let i = 0; i < 5; i++) {
      this.vfx.spawnEnergyBolt(statuePos, titheTarget, {
        color: VFX_COLORS.BRASS_GOLD,
        dur: 0.42 + i * 0.04,
        delay: 0.08 + i * 0.06,
        arcLift: 1.8 + i * 0.2,
        scale: 1.05,
      });
    }
    if (titheGain > 0) {
      this.emitCallout('tithe', `+${titheGain} TITHE`, titheTarget, 4);
    }
  }

  private evalTileAnim(col: number, row: number): TileAnimOffset | null {
    const isSel = this.selectedTile !== null && this.selectedTile.col === col && this.selectedTile.row === row;
    const key = `${col},${row}`;
    const anim = this.tileAnims.get(key);
    if (!isSel && !anim) return null;

    const out = this.tmpAnim;
    out.dx = 0; out.dy = 0; out.dz = 0;
    out.sx = 1; out.sy = 1; out.sz = 1;
    out.rx = 0; out.ry = 0; out.rz = 0;

    if (isSel) {
      // Tactile lift + gentle living micro-tilt
      out.dz += 0.26;
      if (!this.reducedMotion) {
        out.rx = Math.sin(this.elapsed * 3.8) * 0.08;
        out.ry = Math.cos(this.elapsed * 3.1) * 0.09;
      }
    }

    if (anim) {
      if (anim.delay > 0) {
        if (anim.kind === 'drop') {
          out.dy += anim.fromDy;
        }
        return out;
      }
      const u = Math.min(1, anim.t / anim.dur);
      if (anim.kind === 'swap') {
        const ease = 1 - (1 - u) * (1 - u);
        out.dx += anim.fromDx * (1 - ease);
        out.dy += anim.fromDy * (1 - ease);
        if (!this.reducedMotion) {
          const arc = Math.sin(u * Math.PI);
          out.dz += arc * 0.34;
          const stretch = arc * 0.14;
          out.sx *= 1 + stretch;
          out.sy *= 1 - stretch * 0.65;
        }
      } else if (anim.kind === 'invalid') {
        if (!this.reducedMotion) {
          // Lunge toward neighbor then snap back with damped elastic recoil
          const lunge = u < 0.42 ? Math.sin((u / 0.42) * Math.PI * 0.5) * 0.36 : Math.cos(((u - 0.42) / 0.58) * Math.PI * 1.5) * Math.exp(-(u - 0.42) * 5.0) * 0.36;
          out.dx += anim.fromDx * lunge;
          out.dy += anim.fromDy * lunge;
          out.rz += Math.sin(u * Math.PI * 3) * (1 - u) * 0.12;
        }
      } else if (anim.kind === 'drop') {
        if (u < 0.68) {
          // Gravity-accelerated ease-in fall (t^2)
          const fu = u / 0.68;
          out.dy += anim.fromDy * (1 - fu * fu);
          if (!this.reducedMotion) {
            out.sy *= 1 + fu * 0.08;
            out.sx *= 1 - fu * 0.05;
          }
        } else if (!this.reducedMotion) {
          // Overshoot-and-settle damped landing bounce
          const bu = (u - 0.68) / 0.32;
          const bounce = Math.sin(bu * Math.PI) * Math.exp(-bu * 2.4);
          out.dy -= bounce * 0.12;
          out.sy *= 1 - bounce * 0.14;
          out.sx *= 1 + bounce * 0.12;
        }
      }
    }
    return out;
  }

    spawnTurnShards(outcome: TurnOutcome): void {
    for (const ev of outcome.moteEvents.slice(0, 36)) {
      if (ev.outcome === 'scour_silt' || ev.outcome === 'scour_grain') {
        // Kick the lazy texture load; sweeps are drawn as one instanced batch.
        this.art?.makeSaltSweep();
        const sy = ev.row !== undefined ? shelfRowToY(ev.row) : shelfRowToY(this.lastShelfRows - 1);
        this.fallingShards.push({ kind: 'sweep', tile: ev.tile, x: colToX(ev.col), z: 0.7, y: sy, startY: sy, endY: sy + 0.25, rx: 0, ry: 0, scale: 1.1, t: 0, duration: 0.7 });
      }
      const useArt = this.art?.ready ?? false;
      const x0 = colToX(ev.col) + (Math.random() - 0.5) * 0.16;
      if (useArt) {
        const sY = LIP_Y + 7.2 + Math.random() * 1.0;
        const eY = ev.row !== undefined ? shelfRowToY(ev.row) : shelfRowToY(this.lastShelfRows - 1);
        this.fallingShards.push({ kind: 'mote', tile: ev.tile, x: x0, z: 0.62, y: sY, startY: sY, endY: eY, rx: 0, ry: 0, scale: 1.6, t: 0, duration: 0.42 + Math.random() * 0.22 });
      } else {
        const startY = LIP_Y + 0.5 + Math.random() * 1.4;
        const endY = ev.row !== undefined ? shelfRowToY(ev.row) : shelfRowToY(this.lastShelfRows - 1);
        this.fallingShards.push({ kind: 'fallback', tile: ev.tile, x: x0, z: 0.52, y: startY, startY, endY, rx: 0, ry: 0, scale: 1, t: 0, duration: 0.42 + Math.random() * 0.22 });
      }
    }
    // Hard cap across overlapping turns so the shard batches never grow unbounded.
    if (this.fallingShards.length > 72) this.fallingShards.splice(0, this.fallingShards.length - 72);
    this.syncShardInstances();
  }

  private fallbackShards: THREE.InstancedMesh | null = null;
  private sweepShards: THREE.InstancedMesh | null = null;

  /** Rebuilds the instanced shard batches from the live falling-shard list. */
  private syncShardInstances(): void {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const motes: { tile: number; matrix: THREE.Matrix4 }[] = [];
    const fallback: FallingShard[] = [];
    const sweeps: FallingShard[] = [];
    for (const s of this.fallingShards) {
      if (s.kind === 'mote') {
        e.set(s.rx, s.ry, 0);
        q.setFromEuler(e);
        pos.set(s.x, s.y, s.z);
        scl.setScalar(s.scale);
        motes.push({ tile: s.tile, matrix: new THREE.Matrix4().compose(pos, q, scl) });
      } else if (s.kind === 'fallback') fallback.push(s);
      else sweeps.push(s);
    }
    this.art?.syncShardInstances(this.shardGroup, motes);

    if (!this.fallbackShards && fallback.length > 0) {
      const im = new THREE.InstancedMesh(
        new THREE.OctahedronGeometry(0.14, 0),
        new THREE.MeshStandardMaterial({ emissiveIntensity: 0.75, roughness: 0.2 }),
        72,
      );
      im.count = 0;
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.shardGroup.add(im);
      this.fallbackShards = im;
    }
    if (this.fallbackShards) {
      fallback.forEach((s, i) => {
        e.set(s.rx, s.ry, 0);
        q.setFromEuler(e);
        m.compose(pos.set(s.x, s.y, s.z), q, scl.setScalar(1));
        this.fallbackShards!.setMatrixAt(i, m);
        this.fallbackShards!.setColorAt(i, new THREE.Color(TILE_COLORS[s.tile]));
      });
      this.fallbackShards.count = fallback.length;
      this.fallbackShards.instanceMatrix.needsUpdate = true;
      if (this.fallbackShards.instanceColor) this.fallbackShards.instanceColor.needsUpdate = true;
    }

    const sweepTex = sweeps.length > 0 ? (this.art?.saltSweepTexture() ?? null) : null;
    if (!this.sweepShards && sweepTex) {
      const im = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ map: sweepTex, transparent: true, depthWrite: false }),
        72,
      );
      im.count = 0;
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.shardGroup.add(im);
      this.sweepShards = im;
    }
    if (this.sweepShards) {
      const list = sweepTex ? sweeps : [];
      list.forEach((s, i) => {
        m.compose(pos.set(s.x, s.y, s.z), q.identity(), scl.setScalar(s.scale));
        this.sweepShards!.setMatrixAt(i, m);
      });
      this.sweepShards.count = list.length;
      this.sweepShards.instanceMatrix.needsUpdate = true;
    }
  }

  private syncTiles(enc: Encounter): void {
    if (this.art?.syncTiles(enc, this.selectedTile, (c, r) => this.evalTileAnim(c, r))) {
      if (this.selectedTile) {
        this.selectionRing.visible = true;
        this.selectionRing.position.set(colToX(this.selectedTile.col), boardRowToY(this.selectedTile.row), 0.42);
      } else {
        this.selectionRing.visible = false;
      }
      return;
    }
    const counts = [0, 0, 0, 0, 0];
    for (let c = 0; c < SIM.COLUMNS; c++) {
      const h = enc.board.columnHeight(c);
      for (let r = 0; r < h; r++) {
        const t = enc.board.getTile(c, r);
        if (t < 0) continue;
        const idx = counts[t]!;
        counts[t] = idx + 1;
        this.dummy.position.set(colToX(c), boardRowToY(r), 0.12);
        const isSel = this.selectedTile && this.selectedTile.col === c && this.selectedTile.row === r;
        const scale = isSel ? 1.15 : 1.0;
        this.dummy.scale.set(scale, scale, scale);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.tileInstanced[t]!.setMatrixAt(idx, this.dummy.matrix);
      }
    }
    for (let t = 0; t < TILE_COUNT; t++) {
      this.tileInstanced[t]!.count = counts[t]!;
      this.tileInstanced[t]!.instanceMatrix.needsUpdate = true;
    }

    if (this.selectedTile) {
      this.selectionRing.visible = true;
      this.selectionRing.position.set(colToX(this.selectedTile.col), boardRowToY(this.selectedTile.row), 0.32);
    } else {
      this.selectionRing.visible = false;
    }
  }

  private clearGroup(g: THREE.Group): void {
    while (g.children.length > 0) {
      const child = g.children[0]!;
      g.remove(child);
    }
  }

  private syncShelf(enc: Encounter): void {
    if (this.art?.ready) {
      this.clearGroup(this.relicGroup);
      this.art.syncShelf(enc, this.selectedRelicUid);
      return;
    }
    this.clearGroup(this.shelfCellsGroup);
    this.clearGroup(this.relicGroup);
    this.clearGroup(this.siltGroup);

    const bandColors = ['#1a2e23', '#13241b', '#0d1913'];
    const cellGeo = new THREE.BoxGeometry(CELL - 0.06, CELL - 0.06, 0.24);
    const cellMats = bandColors.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.92, metalness: 0.05 }));

    for (let r = 0; r < enc.shelf.rows; r++) {
      const bandIdx = Math.min(2, Math.floor(r / 2));
      for (let c = 0; c < SIM.COLUMNS; c++) {
        const bay = new THREE.Mesh(cellGeo, cellMats[bandIdx]!);
        bay.position.set(colToX(c), shelfRowToY(r), -0.35);
        this.shelfCellsGroup.add(bay);
      }
    }

    // Relics as sculpted 3D polyomino blocks with Thirst maws, Charge rings, Sign crowns
    const blockGeo = new THREE.BoxGeometry(CELL - 0.14, CELL - 0.14, 0.42);
    const mawGeo = new THREE.CylinderGeometry(0.18, 0.10, 0.12, 10);
    const crownGeo = new THREE.OctahedronGeometry(0.14, 0);

    for (const inst of enc.shelf.relics) {
      const drowned = enc.shelf.isDrowned(inst, enc.turn);
      const isSelected = inst.uid === this.selectedRelicUid;
      const fillRatio = inst.thresholdLive > 0 ? Math.min(1, inst.charge / inst.thresholdLive) : 0;
      const bodyColor = this.relicBodyColor(inst);
      const bodyMat = new THREE.MeshStandardMaterial({
        color: drowned ? '#3b3735' : bodyColor,
        roughness: drowned ? 0.9 : 0.36,
        metalness: drowned ? 0.15 : 0.65,
        emissive: isSelected ? '#e8b954' : (fillRatio > 0 ? bodyColor : '#000000'),
        emissiveIntensity: isSelected ? 0.45 : fillRatio * 0.35,
      });

      const maws = relicMaws(inst);
      for (const cell of inst.footprintLive) {
        const m = new THREE.Mesh(blockGeo, bodyMat);
        m.position.set(colToX(cell.x), shelfRowToY(cell.y), 0.02);
        this.relicGroup.add(m);

        // Top-exposed maw funnel colored by thirst
        if (maws.some((mw) => mw.x === cell.x && mw.y === cell.y)) {
          const thirstTile = inst.def.thirst[0] ?? Tile.BONE;
          const mawMat = new THREE.MeshStandardMaterial({
            color: TILE_COLORS[thirstTile],
            emissive: TILE_COLORS[thirstTile],
            emissiveIntensity: 0.35 + fillRatio * 0.4,
            roughness: 0.25,
            metalness: 0.5,
          });
          const mawMesh = new THREE.Mesh(mawGeo, mawMat);
          mawMesh.position.set(colToX(cell.x), shelfRowToY(cell.y) + CELL * 0.34, 0.20);
          this.relicGroup.add(mawMesh);
        }
      }

      // Sign gem crown on anchor cell
      if (inst.def.sign !== -1 && inst.footprintLive[0]) {
        const c0 = inst.footprintLive[0];
        const signColor = TILE_COLORS[inst.def.sign];
        const signMat = new THREE.MeshStandardMaterial({
          color: signColor,
          emissive: signColor,
          emissiveIntensity: 0.5,
          roughness: 0.18,
        });
        const crown = new THREE.Mesh(crownGeo, signMat);
        crown.position.set(colToX(c0.x), shelfRowToY(c0.y), 0.34);
        this.relicGroup.add(crown);
      }
    }

    // Silt blocks & sediment grains
    const siltMat = new THREE.MeshStandardMaterial({ color: '#4c4640', roughness: 0.95, metalness: 0.05 });
    const grainMat = new THREE.MeshStandardMaterial({ color: '#b8945e', roughness: 0.8 });
    const grainGeo = new THREE.SphereGeometry(0.08, 6, 6);

    for (let c = 0; c < SIM.COLUMNS; c++) {
      const s = enc.shelf.silt[c] ?? 0;
      for (let i = 0; i < s; i++) {
        const row = enc.shelf.rows - 1 - i;
        const sb = new THREE.Mesh(new THREE.BoxGeometry(CELL - 0.04, CELL - 0.06, 0.52), siltMat);
        sb.position.set(colToX(c), shelfRowToY(row), 0.12);
        this.siltGroup.add(sb);
      }
      const grains = Math.min(4, enc.shelf.sediment[c] ?? 0);
      for (let g = 0; g < grains; g++) {
        const gm = new THREE.Mesh(grainGeo, grainMat);
        gm.position.set(colToX(c) - 0.24 + g * 0.16, shelfRowToY(enc.shelf.rows - 1) - 0.32, 0.38);
        this.siltGroup.add(gm);
      }
    }
  }

  private relicBodyColor(inst: RelicInstance): string {
    if (inst.def.tags.includes(Tag.HOLLOW)) return '#4d8a7b';
    if (inst.def.tags.includes(Tag.BLOOD)) return '#7c2535';
    if (inst.def.tags.includes(Tag.SALT)) return '#7c6fa0';
    if (inst.def.tags.includes(Tag.WAX)) return '#b88836';
    if (inst.def.tags.includes(Tag.IRON)) return '#667a8e';
    return '#b89b6e';
  }

  private syncWards(enc: Encounter): void {
    if (this.art?.syncWards(enc)) {
      this.clearGroup(this.wardGroup);
      return;
    }
    this.clearGroup(this.wardGroup);
    if (enc.enemy.ward.length === 0) return;
    const ironMat = new THREE.MeshStandardMaterial({
      color: '#505b69',
      roughness: 0.4,
      metalness: 0.85,
      emissive: '#3a4a5e',
      emissiveIntensity: 0.2,
    });
    const shutterGeo = new THREE.BoxGeometry(CELL - 0.08, 0.36, 0.52);
    for (const col of enc.enemy.ward) {
      const m = new THREE.Mesh(shutterGeo, ironMat);
      m.position.set(colToX(col), LIP_Y + 0.18, 0.36);
      this.wardGroup.add(m);
    }
  }

  private syncCandle(enc: Encounter): void {
    if (this.art?.syncCandle(enc)) return;
    const ratio = Math.max(0.08, enc.wicks / Math.max(1, enc.wicksMax));
    this.candleWax.scale.y = ratio;
    this.candleWax.position.y = 1.25 + (3.2 * ratio) / 2;
    this.candleFlame.position.y = 1.25 + 3.2 * ratio + 0.28;
    this.candleFlame.visible = enc.wicks > 0;
    this.candleLight.position.y = this.candleFlame.position.y + 0.2;
  }

  private syncEnemy(enc: Encounter): void {
    if (this.art?.ready) {
      this.art.syncEnemy(enc);
      this.ghostVeil.visible = false;
      if (this.art.hasActiveStatue()) return;
    }
    const hpRatio = Math.max(0, enc.enemy.hp / Math.max(1, enc.enemy.maxHp));
    this.enemyBust.scale.setScalar(0.88 + hpRatio * 0.22);
    this.ghostVeil.visible = enc.ghost !== null;
  }

  private syncPreview(enc: Encounter, preview: FallPreview | null): void {
    this.clearGroup(this.previewGroup);
    if (!preview || !preview.legal) return;

    const beamTopY = 7.36;
    const beamBotY = shelfRowToY(enc.shelf.rows - 1) - 0.44;
    const beamHeight = Math.max(0.5, beamTopY - beamBotY);
    const beamCenterY = (beamTopY + beamBotY) / 2;
    for (const colPrev of preview.columns) {
      const primaryTile = colPrev.shards[0]?.tile ?? Tile.BONE;
      const beamMat = new THREE.MeshBasicMaterial({
        color: TILE_COLORS[primaryTile],
        transparent: true,
        opacity: 0.26,
      });
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.28, beamHeight, 0.08), beamMat);
      beam.position.set(colToX(colPrev.col), beamCenterY, 0.5);
      this.previewGroup.add(beam);

      if (colPrev.overflowGrains > 0 || colPrev.ghostFed > 0) {
        const warnMat = new THREE.MeshBasicMaterial({
          color: colPrev.ghostFed > 0 ? '#9db4cc' : '#e0524a',
        });
        const pip = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), warnMat);
        pip.position.set(colToX(colPrev.col), shelfRowToY(enc.shelf.rows - 1) - 0.28, 0.55);
        this.previewGroup.add(pip);
      }
    }

    for (const drink of preview.mawDrinks) {
      const ringMat = new THREE.MeshBasicMaterial({
        color: drink.willDischarge ? '#ffe066' : '#7ef0c4',
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.04, 8, 20), ringMat);
      ring.position.set(colToX(drink.col), shelfRowToY(drink.row), 0.48);
      this.previewGroup.add(ring);
    }
  }

  private tick(rawDt: number): void {
    const dt = Math.min(0.05, rawDt || 0.016);
    if (rawDt > 0.001) this.lastFps = this.lastFps * 0.9 + (1 / rawDt) * 0.1;

    // Brief visual micro-hitstop (25-45ms on 4+/5+ matches & high cascades; never stalls input)
    let simDt = dt;
    if (this.hitstopRem > 0) {
      this.hitstopRem = Math.max(0, this.hitstopRem - dt);
      simDt = dt * 0.12;
    }
    this.elapsed += simDt;

    // Decay camera micro-shake
    if (this.shakeAmp > 0) {
      this.shakeTime += dt;
      this.shakeAmp = Math.max(0, this.shakeAmp - dt * 1.35);
    }

    // Smooth orbit damping + shake
    this.orbitYaw += (this.targetYaw - this.orbitYaw) * Math.min(1, dt * 10);
    this.orbitPitch += (this.targetPitch - this.orbitPitch) * Math.min(1, dt * 10);
    this.updateCameraLayout();

    // Process scheduled VFX beats
    for (let i = this.scheduledBeats.length - 1; i >= 0; i--) {
      const b = this.scheduledBeats[i]!;
      b.delay -= simDt;
      if (b.delay <= 0) {
        this.scheduledBeats.splice(i, 1);
        b.run();
      }
    }

    // Step per-tile animations & re-sync instanced tiles while any anim or selection is active
    let tilesDirty = this.selectedTile !== null;
    if (this.tileAnims.size > 0) {
      tilesDirty = true;
      for (const [key, anim] of this.tileAnims) {
        if (anim.delay > 0) {
          anim.delay -= simDt;
          continue;
        }
        anim.t += simDt;
        if (anim.kind === 'drop' && !anim.landedGlint && anim.t / anim.dur >= 0.68) {
          anim.landedGlint = true;
          const [cs, rs] = key.split(',');
          this.vfx.spawnGlint(colToX(Number(cs)), boardRowToY(Number(rs)) - 0.32, 0.36, VFX_COLORS.BRASS_GOLD, 0.18, 0.3, 0.85);
        }
        if (anim.t >= anim.dur) {
          this.tileAnims.delete(key);
        }
      }
    }
    if (tilesDirty && this.currentEnc) {
      this.syncTiles(this.currentEnc);
    }

    // Selection ring warm brass pulse
    if (this.selectionRing.visible) {
      const rs = 1.0 + Math.sin(this.elapsed * 6.5) * 0.06;
      this.selectionRing.scale.set(rs, rs, 1);
    }

    // Candle flame flicker + flare boost
    const flareBoost = this.art?.getCandleFlareBoost() ?? 0;
    const flick = 1.0 + Math.sin(this.elapsed * 14.3) * 0.09 + Math.cos(this.elapsed * 23.1) * 0.05 + flareBoost * 0.25;
    this.candleFlame.scale.set(1.0, flick, 1.0);
    this.candleLight.intensity = 17.0 + Math.sin(this.elapsed * 11.7) * 2.2 + flareBoost * 10.5;

    // Enemy bust gentle levitation
    this.enemyBust.rotation.y = Math.sin(this.elapsed * 0.8) * 0.28;
    this.enemyBust.position.y = 0.1 + Math.sin(this.elapsed * 1.9) * 0.08;

    // Dust motes drift + art animations + pooled VFX
    this.dustPoints.rotation.y = this.elapsed * 0.02;
    this.art?.tick(this.elapsed, simDt, this.reducedMotion);
    this.vfx.tick(simDt);

    // Animate falling shards (instanced batches, rebuilt once per frame while any are live)
    if (this.fallingShards.length > 0) {
      for (let i = this.fallingShards.length - 1; i >= 0; i--) {
        const s = this.fallingShards[i]!;
        s.t += dt / s.duration;
        if (s.t >= 1) {
          this.fallingShards.splice(i, 1);
        } else {
          const ease = s.t * s.t;
          s.y = s.startY + (s.endY - s.startY) * ease;
          if (s.kind !== 'sweep') {
            s.rx += dt * 8;
            s.ry += dt * 6;
          }
        }
      }
      this.syncShardInstances();
    }
  }
}
