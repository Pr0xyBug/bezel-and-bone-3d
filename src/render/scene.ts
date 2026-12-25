// Bezel & Bone: The Reliquary Engine — 3D Reliquary Cabinet Scene
// Built on CampAIgn v0.40.1 kit3d (three/webgpu with WebGL2 fallback on software WebGPU adapters).
import * as THREE from 'three/webgpu';
import { createApp, type App } from '@campaign/engine/kit3d/app';
import { SIM, TILE_COLORS, TILE_COUNT, Tag, Tile, type PaletteDef, type SwapMove, type TileType } from '../content/types';
import type { Encounter, TurnOutcome } from '../sim/encounter';
import type { FallPreview } from '../sim/preview';
import { relicMaws, type RelicInstance } from '../sim/shelf';
import { ModelLibrary } from './assets';
import { ReliquaryArt, relicTagTint, type ArtHost } from './art';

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

export interface SceneCallbacks {
  onSelectBoardTile: (col: number, row: number) => void;
  onHoverBoardTile: (col: number, row: number) => void;
  onCommitSwap: (swap: SwapMove) => void;
  onSelectRelic: (uid: number | null) => void;
  onClickShelfCell: (col: number, row: number) => void;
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

  private constructor(app: App, callbacks: SceneCallbacks) {
    this.app = app;
    this.callbacks = callbacks;
    this.buildEnvironment();
    this.buildCabinet();
    this.buildTileInstancedMeshes();
    this.buildCandle();
    this.buildEnemyAlcove();
    this.buildPickPlanes();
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
    cam.position.set(
      Math.sin(this.orbitYaw) * r,
      centerY + Math.sin(this.orbitPitch) * r * 0.45,
      Math.cos(this.orbitYaw) * r,
    );
    cam.lookAt(0, centerY, 0);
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
    if (this.art?.syncTiles(enc, this.selectedTile)) {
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
    this.elapsed += dt;

    // Smooth orbit damping
    this.orbitYaw += (this.targetYaw - this.orbitYaw) * Math.min(1, dt * 10);
    this.orbitPitch += (this.targetPitch - this.orbitPitch) * Math.min(1, dt * 10);
    this.updateCameraLayout();

    // Candle flame flicker
    const flick = 1.0 + Math.sin(this.elapsed * 14.3) * 0.09 + Math.cos(this.elapsed * 23.1) * 0.05;
    this.candleFlame.scale.set(1.0, flick, 1.0);
    this.candleLight.intensity = 17.0 + Math.sin(this.elapsed * 11.7) * 2.2;

    // Enemy bust gentle levitation
    this.enemyBust.rotation.y = Math.sin(this.elapsed * 0.8) * 0.28;
    this.enemyBust.position.y = 0.1 + Math.sin(this.elapsed * 1.9) * 0.08;

    // Dust motes drift
    this.dustPoints.rotation.y = this.elapsed * 0.02;
    this.art?.tick(this.elapsed);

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
