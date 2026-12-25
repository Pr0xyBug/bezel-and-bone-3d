// HomeAI Artist Phase 1 integration: cabinet/environment GLBs, instanced tiles/bezels/motes/silt,
// relic footprint bodies + ornaments with tag-based material tinting, reagents and CP1-CP3 enemy statues.
// Conventions (Artist): 1.0u = 1 cell, +Y up, +Z front; relics grounded at footprint bottom-centre (y = 0).
import * as THREE from 'three/webgpu';
import { SIM, Tag, TILE_COLORS, TILE_COUNT, Tile, type PaletteDef, type TileType } from '../content/types';
import { rotateCells } from '../content';
import type { Encounter } from '../sim/encounter';
import type { RelicInstance } from '../sim/shelf';
import {
  ENEMY_STATUES,
  ENV_MODELS,
  ModelLibrary,
  RELIC_BODIES,
  RELIC_ORNAMENTS,
  TILE_NAMES,
  extractParts,
  modelUrl,
  type MeshPart,
} from './assets';

export const ART_CELL = 1.0;
export const artColToX = (col: number): number => col - (SIM.COLUMNS - 1) / 2;
export const artBoardRowToY = (row: number): number => 8.4 + row * ART_CELL;
export const artShelfRowToY = (row: number): number => 6.9 - row * ART_CELL;

const CABINET_Y = 1.2;
const CABINET_Z = -0.45;

export interface TileAnimOffset {
  dx: number;
  dy: number;
  dz: number;
  sx: number;
  sy: number;
  sz: number;
  rx: number;
  ry: number;
  rz: number;
}

export interface ArtHost {
  root: THREE.Group;
  relicGroup: THREE.Group;
  shelfCellsGroup: THREE.Group;
  siltGroup: THREE.Group;
  wardGroup: THREE.Group;
  enemyGroup: THREE.Group;
  shardGroup: THREE.Group;
  tileInstanced: THREE.InstancedMesh[];
  fallbackCabinet: THREE.Object3D;
  candleGroup: THREE.Group;
  alcoveGroup: THREE.Group;
  benchFallback: THREE.Object3D | null;
  candleFlame: THREE.Mesh;
  candleLight: THREE.PointLight;
  ghostVeil: THREE.Mesh;
}

/** Tag → body tint (multiplied over the neutral brass / verdigris texture so sculpt detail survives). */
export function relicTagTint(inst: RelicInstance): THREE.Color {
  const tags = inst.def.tags;
  if (tags.includes(Tag.HOLLOW)) return new THREE.Color('#bfeede');
  if (tags.includes(Tag.BLOOD)) return new THREE.Color('#ff8a8a');
  if (tags.includes(Tag.SALT)) return new THREE.Color('#d8ccff');
  if (tags.includes(Tag.WAX)) return new THREE.Color('#ffd27a');
  if (tags.includes(Tag.IRON)) return new THREE.Color('#a9bdd6');
  if (tags.includes(Tag.BONE)) return new THREE.Color('#fff1d6');
  return new THREE.Color('#ffffff');
}

interface InstancedPart {
  mesh: THREE.InstancedMesh;
}

function makeInstanced(parts: MeshPart[], capacity: number, parent: THREE.Object3D): InstancedPart[] {
  return parts.map((p) => {
    const mesh = new THREE.InstancedMesh(p.geometry, p.material, capacity);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    parent.add(mesh);
    return { mesh };
  });
}

function setInstances(parts: InstancedPart[], matrices: THREE.Matrix4[], partLocals: THREE.Matrix4[]): void {
  const tmp = new THREE.Matrix4();
  parts.forEach((ip, pi) => {
    const local = partLocals[pi]!;
    for (let i = 0; i < matrices.length; i++) {
      tmp.multiplyMatrices(matrices[i]!, local);
      ip.mesh.setMatrixAt(i, tmp);
    }
    ip.mesh.count = matrices.length;
    ip.mesh.instanceMatrix.needsUpdate = true;
  });
}

function placeClone(template: THREE.Object3D, parent: THREE.Object3D, pos: [number, number, number], scale = 1): THREE.Object3D {
  const obj = template.clone(true);
  obj.position.set(pos[0], pos[1], pos[2]);
  if (scale !== 1) obj.scale.setScalar(scale);
  parent.add(obj);
  return obj;
}

function footprintKey(inst: RelicInstance): string {
  const hollow = inst.def.tags.includes(Tag.HOLLOW);
  const id = inst.def.footprintId.toLowerCase();
  if (hollow && (id === '1x1' || id === '1x2' || id === '1x3')) return `relic_body_hollow_${id}`;
  const key = `relic_body_${id}`;
  return (RELIC_BODIES as readonly string[]).includes(key) ? key : 'relic_body_1x1';
}

/** Shelf contents sit just in front of the shelf-case back panel (case front face ~ z -0.15). */
const SHELF_FRONT_Z = -0.08;

export class ReliquaryArt {
  private host: ArtHost;
  private models: ModelLibrary;
  private envGroup = new THREE.Group();
  private templates = new Map<string, THREE.Object3D>();
  private parts = new Map<string, MeshPart[]>();

  private tileParts: InstancedPart[][] = [];
  private tileLocals: THREE.Matrix4[][] = [];
  private bezelParts: InstancedPart[] = [];
  private bezelLocals: THREE.Matrix4[] = [];
  private dividerParts: InstancedPart[] = [];
  private dividerLocals: THREE.Matrix4[] = [];
  private spawnParts: InstancedPart[] = [];
  private spawnLocals: THREE.Matrix4[] = [];
  private boardShutterParts: InstancedPart[] = [];
  private boardShutterLocals: THREE.Matrix4[] = [];
  private siltParts: InstancedPart[] = [];
  private siltLocals: THREE.Matrix4[] = [];
  private grainParts: InstancedPart[] = [];
  private grainLocals: THREE.Matrix4[] = [];
  private moteTemplates: (THREE.Object3D | null)[] = [];

  private shutterMeshes: THREE.Object3D[] = [];
  private wardMeshes = new Map<number, THREE.Object3D>();
  private enemyStatues = new Map<string, THREE.Object3D>();
  private shadeEffigy: THREE.Object3D | null = null;
  private ghostGlass: THREE.Object3D | null = null;
  private pillarExtensions: THREE.Object3D[] = [];
  private shopCounter: THREE.Object3D | null = null;
  private wakeShelf: THREE.Object3D | null = null;
  private screenMode = 'battle';
  private activeEnemy: string | null = null;
  private candleClock: THREE.Object3D | null = null;
  private candleWaxNode: THREE.Object3D | null = null;
  private enemyAlcove: THREE.Object3D | null = null;
  private cabinetFrame: THREE.Object3D | null = null;
  private shelfCase: THREE.Object3D | null = null;
  private alcoveRimLight: THREE.PointLight | null = null;
  private shelfBadges: Array<{ x: number; y: number; z: number; kind: 'sign' | 'thirst' | 'charge'; tile: number; on: boolean }> = [];
  private badgeMeshes: THREE.InstancedMesh[] = [];
  private pipGeo = new THREE.BoxGeometry(0.14, 0.14, 0.08);
  private chargeBarGeo = new THREE.BoxGeometry(0.66, 0.08, 0.06);
  private pipMats = Array.from({ length: TILE_COUNT }, (_, idx) => {
    const hex = TILE_COLORS[idx as TileType];
    return new THREE.MeshStandardMaterial({
      color: hex,
      emissive: hex,
      emissiveIntensity: 0.55,
      roughness: 0.25,
      metalness: 0.2,
    });
  });
  private chargeBgMat = new THREE.MeshBasicMaterial({ color: '#1a1410' });
  private chargeFillMat = new THREE.MeshBasicMaterial({ color: '#f5cf6e' });
  private ghostPipMat = new THREE.MeshBasicMaterial({ color: '#8ad4c8', transparent: true, opacity: 0.85 });
  private wardClampMat = new THREE.MeshStandardMaterial({
    color: '#9aa8bc',
    emissive: '#4d658c',
    emissiveIntensity: 0.45,
    roughness: 0.28,
    metalness: 0.88,
  });
  private wardRailMat = new THREE.MeshBasicMaterial({ color: '#8ea8cc', transparent: true, opacity: 0.72 });
  private flameSprite: THREE.Sprite | null = null;
  private flameTex: THREE.Texture | null = null;
  private flameFrame = 0;
  private relicPivots = new Map<number, { pivot: THREE.Group; baseX: number; baseY: number; baseZ: number }>();
  private relicPulses = new Map<number, { t: number; dur: number; strong: boolean }>();
  private statueHitTimer = 0;
  private statueHitIntensity = 0;
  private statueDefeatTimer = 0;
  private statueBasePos = new THREE.Vector3(6.45, CABINET_Y + 2.35, 0.25);
  private wardKicks = new Map<number, number>();
  private candleFlareBoost = 0;
  ready = false;

  constructor(host: ArtHost, models: ModelLibrary) {
    this.host = host;
    this.models = models;
    this.envGroup.name = 'artist-env';
    host.root.add(this.envGroup);
  }

  /** Called after a lazily requested GLB arrives so the scene can re-sync. */
  onLazyLoaded: (() => void) | null = null;
  private lazyRequested = new Set<string>();
  private lazyPending = 0;

  /** Returns a lazily loaded template, or null while it streams in (requests it once). */
  private lazy(folder: string, name: string): THREE.Object3D | null {
    const key = `${folder}/${name}`;
    const hit = this.templates.get(key);
    if (hit) return hit;
    if (this.lazyRequested.has(key)) return null;
    this.lazyRequested.add(key);
    this.lazyPending++;
    void this.template(folder, name).then(() => {
      this.lazyPending--;
      this.onLazyLoaded?.();
    });
    return null;
  }

  lazySettled(): boolean {
    return this.lazyPending === 0;
  }

  private async template(folder: string, name: string): Promise<THREE.Object3D | null> {
    const key = `${folder}/${name}`;
    const cached = this.templates.get(key);
    if (cached) return cached;
    const t = await this.models.loadTemplate(modelUrl(folder, name));
    if (t) {
      this.templates.set(key, t);
      this.parts.set(key, extractParts(t));
    }
    return t;
  }

  private getParts(folder: string, name: string): MeshPart[] {
    return this.parts.get(`${folder}/${name}`) ?? [];
  }

  async load(): Promise<boolean> {
    const env = await Promise.all(ENV_MODELS.map((n) => this.template('env', n)));
    if (env.some((e) => !e)) return false;
    await Promise.all([
      ...TILE_NAMES.map((n) => this.template('tiles', `tile_${n}`)),
      ...TILE_NAMES.map((n) => this.template('tiles', `mote_${n}`)),
      this.template('tiles', 'prop_silt_row'),
      this.template('tiles', 'prop_sediment_grain'),
      ...RELIC_BODIES.map((n) => this.template('relics', n)),
    ]);
    this.buildEnvironment();
    this.buildInstanced();
    await this.buildFlame();
    this.hideFallbacks();
    this.ready = true;
    return true;
  }

  private buildEnvironment(): void {
    const g = this.envGroup;
    const env = (n: string) => this.templates.get(`env/${n}`)!;
    placeClone(env('env_workbench'), g, [0, 0, 0]);
    const backdrop = placeClone(env('env_chapel_backdrop'), g, [0, 0, -4.6]);
    // BB-M12: Do NOT place an opaque naveBack plane in front of env_chapel_backdrop.
    // The widened 62.10u backdrop already fills widescreen/orbit frustums; a plane at z=-5.25
    // sat in front of the carved stone wall (worldZ -5.35..-7.35) and hid the masonry + lancets.
    // A safety backer, if ever needed, must sit behind the whole backdrop (z <= -7.6).
    const naveSafety = new THREE.Mesh(
      new THREE.PlaneGeometry(72, 40),
      new THREE.MeshStandardMaterial({ color: '#241c17', roughness: 0.96, metalness: 0.02 }),
    );
    naveSafety.position.set(0, 10, -7.7);
    naveSafety.name = 'naveSafetyBacker';
    g.add(naveSafety);
    void backdrop;

    this.cabinetFrame = placeClone(env('env_cabinet_frame'), g, [0, CABINET_Y, CABINET_Z]);
    this.shelfCase = placeClone(env('env_shelf_case'), g, [0, CABINET_Y, CABINET_Z]);
    placeClone(env('env_brass_lip'), g, [0, CABINET_Y + 6.2, 0]);
    placeClone(env('env_board_lattice'), g, [0, CABINET_Y + 6.7, 0]);
    placeClone(env('env_queue_rail'), g, [0, CABINET_Y + 15.55, 0.1]);
    this.candleClock = placeClone(env('env_candle_clock'), g, [-6.0, CABINET_Y, 1.8]);
    this.candleWaxNode = this.candleClock.getObjectByName('wax_column') ?? null;
    if (!this.candleWaxNode) {
      this.candleClock.traverse((o) => {
        if (!this.candleWaxNode && /wax/i.test(o.name)) this.candleWaxNode = o;
      });
    }
    // Shift enemy alcove slightly back (z = 0.20) so it clears workbench props cleanly (BB-M07)
    this.enemyAlcove = placeClone(env('env_enemy_alcove'), g, [6.45, CABINET_Y, 0.2]);
    // Dark recessed velvet/charcoal backer inside the alcove so stone statues pop sharply (BB-A09/BB-M05)
    const alcoveBack = new THREE.Mesh(
      new THREE.PlaneGeometry(2.55, 4.4),
      new THREE.MeshStandardMaterial({ color: '#161113', roughness: 0.95, metalness: 0.05 }),
    );
    alcoveBack.position.set(0, 2.75, -0.18);
    this.enemyAlcove.add(alcoveBack);

    // Oblique museum lighting: eliminates dead-center specular hotspot (BB-M10/BB-A07) and strengthens candle hierarchy (BB-A06)
    const shelfFill = new THREE.PointLight('#ffd69a', 19, 15, 1.7);
    shelfFill.position.set(2.8, 5.2, 6.0);
    g.add(shelfFill);
    const boardKey = new THREE.PointLight('#ffdfba', 11, 18, 1.8);
    boardKey.position.set(-4.6, 13.8, 7.2);
    g.add(boardKey);
    const alcoveSpot = new THREE.SpotLight('#ffe4b8', 74, 15, 0.40, 0.50, 1.15);
    alcoveSpot.position.set(6.45, CABINET_Y + 5.6, 3.5);
    alcoveSpot.target.position.set(6.45, CABINET_Y + 2.0, 0.3);
    g.add(alcoveSpot, alcoveSpot.target);
    this.alcoveRimLight = new THREE.PointLight('#ffb96a', 18, 7, 1.6);
    this.alcoveRimLight.position.set(6.45, CABINET_Y + 3.1, -0.05);
    g.add(this.alcoveRimLight);
    const candleFill = new THREE.PointLight('#ffbe78', 14, 11, 1.5);
    candleFill.position.set(-6.0, 5.0, 4.2);
    g.add(candleFill);

    // Locked shelf rows (S4..S6 until bought) get brass shelf shutters.
    const shutter = env('env_shelf_shutter');
    for (let r = 0; r < SIM.SHELF_MAX_ROWS; r++) {
      const s = shutter.clone(true);
      // Artist: shutter at (0, 0.20 + row, 0.16) relative to the cabinet; shelf rows count from the bottom (S6 = 0).
      s.position.set(0, CABINET_Y + 0.2 + (SIM.SHELF_MAX_ROWS - 1 - r) * 1.0, CABINET_Z + 0.16);
      s.visible = false;
      g.add(s);
      this.shutterMeshes.push(s);
    }

    // Enemy statues stand on the alcove plinth (plinth top y_local = 0.96).
    // Phase 2: statues stream in lazily for the active checkpoint only (see ensureStatue).
    void ENEMY_STATUES;

    // Ghost veil: move the smoked-glass pane in front of the alcove statue.
    const veil = this.host.ghostVeil;
    veil.removeFromParent();
    veil.geometry = new THREE.BoxGeometry(2.1, 2.5, 0.04);
    (veil.material as THREE.MeshStandardMaterial).opacity = 0.2;
    veil.position.set(6.45, CABINET_Y + 0.96 + 1.25, 0.35 + 1.05);
    g.add(veil);
  }

  private buildInstanced(): void {
    const g = this.envGroup;
    const root = this.host.root;

    // Board cell bezels (7 x 10) — 2 draw calls.
    const bezel = this.getParts('env', 'env_cell_bezel');
    this.bezelLocals = bezel.map((p) => p.local);
    this.bezelParts = makeInstanced(bezel, SIM.COLUMNS * SIM.BOARD_MAX_ROWS, g);
    const bezels: THREE.Matrix4[] = [];
    for (let c = 0; c < SIM.COLUMNS; c++) {
      for (let r = 0; r < SIM.BOARD_MAX_ROWS; r++) {
        bezels.push(new THREE.Matrix4().makeTranslation(artColToX(c), CABINET_Y + 6.7 + r + 0.5, 0.04));
      }
    }
    setInstances(this.bezelParts, bezels, this.bezelLocals);

    // Board row shutters: CP1's onboarding board is 7x6 (shipped 2D CHECKPOINT_BOARD_ROWS = [6, 8, ...]).
    // The lattice art is 8 rows tall, so cells above a column's height are closed with brass shelf shutters
    // (one shutter per inactive cell) instead of leaving empty stained-glass gaps.
    const bshutter = this.getParts('env', 'env_shelf_shutter');
    this.boardShutterLocals = bshutter.map((p) => p.local);
    this.boardShutterParts = makeInstanced(bshutter, SIM.COLUMNS * SIM.BOARD_DEFAULT_ROWS, g);

    // Shelf dividers between the 7 shelf columns, 6 rows.
    const divider = this.getParts('env', 'env_shelf_divider');
    this.dividerLocals = divider.map((p) => p.local);
    this.dividerParts = makeInstanced(divider, (SIM.COLUMNS + 1) * SIM.SHELF_MAX_ROWS, g);
    const dividers: THREE.Matrix4[] = [];
    for (let i = 0; i <= SIM.COLUMNS; i++) {
      for (let r = 0; r < SIM.SHELF_MAX_ROWS; r++) {
        dividers.push(new THREE.Matrix4().makeTranslation(-SIM.COLUMNS / 2 + i, artShelfRowToY(r), CABINET_Z + 0.42));
      }
    }
    setInstances(this.dividerParts, dividers, this.dividerLocals);

    // Spawn bars above the board, one per column.
    const spawn = this.getParts('env', 'env_spawn_bar');
    this.spawnLocals = spawn.map((p) => p.local);
    this.spawnParts = makeInstanced(spawn, SIM.COLUMNS, g);
    setInstances(
      this.spawnParts,
      Array.from({ length: SIM.COLUMNS }, (_, c) => new THREE.Matrix4().makeTranslation(artColToX(c), CABINET_Y + 14.5, 0.22)),
      this.spawnLocals,
    );

    // Tiles: replace procedural instanced meshes with Artist tile GLBs (one InstancedMesh per primitive).
    for (let t = 0; t < TILE_COUNT; t++) {
      const parts = this.getParts('tiles', `tile_${TILE_NAMES[t]}`);
      const old = this.host.tileInstanced[t];
      if (parts.length === 0 || !old) {
        this.tileParts.push([]);
        this.tileLocals.push([]);
        continue;
      }
      old.visible = false;
      for (const p of parts) {
        const mat = p.material as THREE.MeshStandardMaterial;
        if (mat && mat.isMeshStandardMaterial) {
          mat.roughness = Math.max(mat.roughness ?? 0.3, 0.30);
          if (t === Tile.BLOOD) {
            mat.emissive = new THREE.Color('#8a1d2e');
            mat.emissiveIntensity = Math.max(mat.emissiveIntensity ?? 0, 0.34);
          }
        }
      }
      const inst = makeInstanced(parts, SIM.COLUMNS * SIM.BOARD_MAX_ROWS, root);
      this.tileParts.push(inst);
      this.tileLocals.push(parts.map((p) => p.local));
    }

    // Silt rows & sediment grains.
    const silt = this.getParts('tiles', 'prop_silt_row');
    this.siltLocals = silt.map((p) => p.local);
    this.siltParts = makeInstanced(silt, SIM.COLUMNS * SIM.SHELF_MAX_ROWS, this.host.siltGroup);
    const grain = this.getParts('tiles', 'prop_sediment_grain');
    this.grainLocals = grain.map((p) => p.local);
    this.grainParts = makeInstanced(grain, SIM.COLUMNS * 4, this.host.siltGroup);

    this.moteTemplates = TILE_NAMES.map((n) => this.templates.get(`tiles/mote_${n}`) ?? null);
  }

  private async buildFlame(): Promise<void> {
    try {
      const tex = await new THREE.TextureLoader().loadAsync('./assets/pictures/vfx/vfx_flame_flipbook.webp');
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.repeat.set(1 / 8, 1 / 8);
      tex.offset.set(0, 7 / 8);
      this.flameTex = tex;
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set(0.9, 0.9, 1);
      sprite.position.set(-6.0, CABINET_Y + 5.9 + 0.32, 1.8 + 0.05);
      this.envGroup.add(sprite);
      this.flameSprite = sprite;
    } catch {
      this.flameSprite = null;
    }
  }

  private hideFallbacks(): void {
    this.host.fallbackCabinet.visible = false;
    this.host.candleGroup.visible = false;
    this.host.alcoveGroup.visible = false;
    if (this.host.benchFallback) this.host.benchFallback.visible = false;
    this.host.shelfCellsGroup.visible = false;
  }

  // ---------------------------------------------------------------- per-state sync

  syncTiles(
    enc: Encounter,
    selected: { col: number; row: number } | null,
    getAnim?: (col: number, row: number) => TileAnimOffset | null,
  ): boolean {
    if (!this.ready) return false;
    const mats: THREE.Matrix4[][] = Array.from({ length: TILE_COUNT }, () => []);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const eu = new THREE.Euler();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    for (let c = 0; c < SIM.COLUMNS; c++) {
      const h = enc.board.columnHeight(c);
      for (let r = 0; r < h; r++) {
        const t = enc.board.getTile(c, r);
        if (t < 0 || t >= TILE_COUNT) continue;
        const isSel = selected && selected.col === c && selected.row === r;
        const anim = getAnim ? getAnim(c, r) : null;
        const s = isSel ? 1.12 : 1.0;
        if (anim) {
          pos.set(artColToX(c) + anim.dx, artBoardRowToY(r) + anim.dy, 0.2 + anim.dz);
          scl.set(s * anim.sx, s * anim.sy, s * anim.sz);
          eu.set(anim.rx, anim.ry, anim.rz);
          q.setFromEuler(eu);
        } else {
          pos.set(artColToX(c), artBoardRowToY(r), isSel ? 0.42 : 0.2);
          scl.set(s, s, s);
          q.identity();
        }
        mats[t]!.push(m.clone().compose(pos, q, scl));
      }
    }
    for (let t = 0; t < TILE_COUNT; t++) {
      if (this.tileParts[t]!.length === 0) continue;
      setInstances(this.tileParts[t]!, mats[t]!, this.tileLocals[t]!);
    }
    this.syncBoardShutters(enc);
    return true;
  }

  private syncBoardShutters(enc: Encounter): void {
    if (this.boardShutterParts.length === 0) return;
    const mats: THREE.Matrix4[] = [];
    const q = new THREE.Quaternion();
    const scl = new THREE.Vector3(1 / 7.02, 0.97, 1);
    for (let c = 0; c < SIM.COLUMNS; c++) {
      const h = enc.board.columnHeight(c);
      for (let r = Math.max(0, h); r < SIM.BOARD_DEFAULT_ROWS; r++) {
        // Shelf shutter spans x -3.51..3.51, y 0..1: centre it on the inactive cell.
        const pos = new THREE.Vector3(artColToX(c), artBoardRowToY(r) - 0.485, 0.2);
        mats.push(new THREE.Matrix4().compose(pos, q, scl));
      }
    }
    setInstances(this.boardShutterParts, mats, this.boardShutterLocals);
  }

  syncShelf(enc: Encounter, selectedRelicUid: number | null): boolean {
    if (!this.ready) return false;
    const shelf = enc.shelf;

    // Shelf shutters cover rows not yet unlocked (rows index >= shelf.rows).
    for (let r = 0; r < this.shutterMeshes.length; r++) {
      this.shutterMeshes[r]!.visible = r >= shelf.rows;
    }

    // Relics
    this.shelfBadges = [];
    this.relicPivots.clear();
    for (const inst of shelf.relics) this.addRelic(inst, enc, inst.uid === selectedRelicUid);
    this.flushShelfBadges();

    // Reagents
    for (const rg of shelf.reagents) {
      const id = String(rg.def.id).toLowerCase();
      const base = ['marrow', 'filings', 'rime', 'tallowdrop', 'cabochon'].find((n) => id.includes(n)) ?? null;
      const name = base ? (rg.fused ? `reagent_true_${base}` : `reagent_${base}`) : null;
      const t = name ? this.lazy('reagents', name) : null;
      const x = artColToX(rg.cell.x);
      const y = artShelfRowToY(rg.cell.y);
      if (t) {
        const o = t.clone(true);
        o.position.set(x, y - 0.22, SHELF_FRONT_Z + 0.3);
        o.scale.setScalar(1.1);
        this.host.relicGroup.add(o);
      } else {
        const mat = new THREE.MeshStandardMaterial({ color: '#d8c7a0', roughness: 0.35, metalness: 0.5 });
        const o = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10), mat);
        o.position.set(x, y, SHELF_FRONT_Z + 0.36);
        this.host.relicGroup.add(o);
      }
    }

    // Silt rows stack from the bottom of each column; sediment grains sit on the lowest open row.
    const siltM: THREE.Matrix4[] = [];
    const grainM: THREE.Matrix4[] = [];
    for (let c = 0; c < SIM.COLUMNS; c++) {
      const s = shelf.silt[c] ?? 0;
      for (let i = 0; i < s; i++) {
        const row = shelf.rows - 1 - i;
        const mtx = new THREE.Matrix4().makeTranslation(artColToX(c), artShelfRowToY(row) - 0.5, SHELF_FRONT_Z + 0.02);
        mtx.multiply(new THREE.Matrix4().makeScale(0.98, 3.6, 1.2));
        siltM.push(mtx);
      }
      const grains = Math.min(4, shelf.sediment[c] ?? 0);
      for (let gi = 0; gi < grains; gi++) {
        const row = Math.max(0, shelf.rows - 1 - s);
        grainM.push(new THREE.Matrix4().makeTranslation(artColToX(c) - 0.3 + gi * 0.2, artShelfRowToY(row) - 0.46, SHELF_FRONT_Z + 0.3));
      }
    }
    if (this.siltParts.length) setInstances(this.siltParts, siltM, this.siltLocals);
    if (this.grainParts.length) setInstances(this.grainParts, grainM, this.grainLocals);

    // BB-G03: On-shelf Ghost column & charge telegraphs so Ghost relics are never invisible
    if (enc.ghost) {
      for (const gr of enc.ghost.relics) {
        const cols = [...new Set(gr.footprintLive.map((c) => c.x))];
        const ratio = gr.thresholdLive > 0 ? Math.min(1, gr.charge / gr.thresholdLive) : 0;
        for (const col of cols) {
          const marker = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.12, 0.12), this.ghostPipMat);
          marker.position.set(artColToX(col), artShelfRowToY(shelf.rows - 1) - 0.44, SHELF_FRONT_Z + 0.52);
          this.host.relicGroup.add(marker);
          if (ratio > 0) {
            const fill = new THREE.Mesh(new THREE.BoxGeometry(0.80 * ratio, 0.14, 0.15), this.chargeFillMat);
            fill.position.set(artColToX(col) - (0.80 * (1 - ratio)) / 2, artShelfRowToY(shelf.rows - 1) - 0.44, SHELF_FRONT_Z + 0.55);
            this.host.relicGroup.add(fill);
          }
        }
      }
    }
    return true;
  }

  private addRelic(inst: RelicInstance, enc: Encounter, selected: boolean): void {
    const cells = inst.footprintLive;
    if (cells.length === 0) return;
    const drowned = enc.shelf.isDrowned(inst, enc.turn);
    const bodyName = footprintKey(inst);
    const body = this.templates.get(`relics/${bodyName}`);
    if (!body) return;

    const minX = Math.min(...cells.map((c) => c.x));
    const maxX = Math.max(...cells.map((c) => c.x));
    const minY = Math.min(...cells.map((c) => c.y));
    const maxY = Math.max(...cells.map((c) => c.y));
    const cx = (artColToX(minX) + artColToX(maxX)) / 2;
    const cy = (artShelfRowToY(minY) + artShelfRowToY(maxY)) / 2;

    const pivot = new THREE.Group();
    pivot.position.set(cx, cy, SHELF_FRONT_Z);
    const holder = new THREE.Group();
    // Sim rotation: (x, y) -> (-y, x) with y pointing down the shelf == clockwise on screen == negative Z rotation.
    holder.rotation.z = -(inst.rotation % 4) * (Math.PI / 2);
    pivot.add(holder);

    // Unrotated authored bounds (relative to def footprint).
    const base = inst.def.footprint;
    const bMinX = Math.min(...base.map((c) => c.x));
    const bMaxX = Math.max(...base.map((c) => c.x));
    const bMinY = Math.min(...base.map((c) => c.y));
    const bMaxY = Math.max(...base.map((c) => c.y));
    const bw = (bMaxX - bMinX + 1) * ART_CELL;
    const bh = (bMaxY - bMinY + 1) * ART_CELL;

    const clone = body.clone(true);
    // Body origin is footprint bottom-centre: shift so the unrotated footprint centre sits on the pivot.
    clone.position.set(0, -bh / 2, 0.02);
    const tint = relicTagTint(inst);
    const fillRatio = inst.thresholdLive > 0 ? Math.min(1, inst.charge / inst.thresholdLive) : 0;
    clone.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material as THREE.MeshStandardMaterial;
      const mat = src.clone();
      if (/body/i.test(src.name ?? '')) mat.color = mat.color.clone().multiply(tint).multiplyScalar(1.25);
      if (drowned) {
        mat.color = mat.color.clone().multiply(new THREE.Color('#6a6662'));
        mat.roughness = Math.min(1, (mat.roughness ?? 0.5) + 0.35);
      }
      if (selected || fillRatio > 0) {
        mat.emissive = new THREE.Color(selected ? '#e8b954' : tint);
        mat.emissiveIntensity = selected ? 0.38 : fillRatio * 0.22;
      }
      mesh.material = mat;
    });
    holder.add(clone);

    // Grown relics (kindle) that extend past the authored body: Phase 2 growth segments on the extra live cells.
    if (cells.length > base.length) {
      const signIdx = inst.def.sign;
      const segName = `relic_growth_segment_${signIdx >= 0 ? (TILE_NAMES[signIdx as TileType] ?? 'bone') : 'bone'}`;
      const seg = this.lazy('relics', segName);
      if (seg) {
        const authored = new Set(
          rotateCells(base, inst.rotation).map((c) => `${inst.origin.x + c.x},${inst.origin.y + c.y}`),
        );
        for (const c of cells) {
          if (authored.has(`${c.x},${c.y}`)) continue;
          const o = seg.clone(true);
          // BB-M02: Growth segments are authored upright (+Y up, +Z front, y 0..0.945). Keep upright facing +Z!
          o.rotation.set(0, 0, 0);
          o.position.set(artColToX(c.x) - cx, artShelfRowToY(c.y) - cy - 0.47, 0.02);
          pivot.add(o);
        }
      }
    }

    // Ornament: all 72 relic sculpts authored upright (+Y up, +Z front, y=0 base). Keep upright & centered (BB-M01)!
    const ornName = `relic_${inst.def.id}`;
    void RELIC_ORNAMENTS;
    const orn = this.lazy('relics', ornName);
    if (orn) {
      const o = orn.clone(true);
      const ext = Math.min(bw, bh);
      const fit = Math.min(1.05, (ext * 0.80) / 0.7);
      o.scale.setScalar(fit);
      o.rotation.set(0, 0, (inst.rotation % 4) * (Math.PI / 2));
      const box = new THREE.Box3().setFromObject(o);
      const ornH = Math.max(0.25, box.max.y - box.min.y);
      o.position.set(0, -ornH * 0.46, 0.34);
      holder.add(o);
    }

    // BB-A11: record glanceable Sign / Thirst / Charge markers; flushed as shared InstancedMeshes.
    {
      const lw = (maxX - minX + 1) * ART_CELL;
      const lh = (maxY - minY + 1) * ART_CELL;
      const baseY = cy - lh / 2 + 0.17;
      const z = SHELF_FRONT_Z + 0.62;
      // Lay Sign (round) + Thirst (square) + charge pips in one row centred on the plaque bottom.
      const marks: Array<{ kind: 'sign' | 'thirst'; tile: number }> = [];
      if (inst.def.sign >= 0 && inst.def.sign < TILE_COUNT) marks.push({ kind: 'sign', tile: inst.def.sign });
      for (const th of inst.def.thirst.slice(0, 2)) {
        if (th >= 0 && th < TILE_COUNT) marks.push({ kind: 'thirst', tile: th });
      }
      const slots = inst.thresholdLive > 0 ? Math.min(6, Math.max(1, inst.thresholdLive)) : 0;
      const filled = slots ? Math.round(fillRatio * slots) : 0;
      const markSpan = 0.20;
      const pipSpan = 0.085;
      const marksW = marks.length ? (marks.length - 1) * markSpan + 0.16 : 0;
      const pipsW = slots ? (slots - 1) * pipSpan + 0.06 : 0;
      const gap = marks.length && slots ? 0.06 : 0;
      const totalW = marksW + gap + pipsW;
      let x = cx - totalW / 2 + (marks.length ? 0.08 : 0);
      for (const m of marks) {
        this.shelfBadges.push({ x, y: baseY, z, kind: m.kind, tile: m.tile, on: true });
        x += markSpan;
      }
      if (slots) {
        let px = cx - totalW / 2 + marksW + gap + 0.03;
        for (let i = 0; i < slots; i++) {
          this.shelfBadges.push({ x: px, y: baseY, z, kind: 'charge', tile: -1, on: i < filled });
          px += pipSpan;
        }
      }
    }

    // Cracked Kindle relics carry the Phase 2 crack decal across the front face.
    if (inst.cracked) {
      const tex = this.vfxTex('vfx_crack_decal');
      if (tex) {
        const decal = new THREE.Mesh(
          new THREE.PlaneGeometry(bw * 0.92, bh * 0.92),
          new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
        );
        decal.position.set(0, 0, 0.62);
        holder.add(decal);
      }
    }

    // Sign gem on the anchor cell (front face), kept from the procedural slice for readability.
    this.host.relicGroup.add(pivot);
    this.relicPivots.set(inst.uid, {
      pivot,
      baseX: pivot.position.x,
      baseY: pivot.position.y,
      baseZ: pivot.position.z,
    });
    void bw;
  }


  private flushShelfBadges(): void {
    // BB-A11: one InstancedMesh per tile colour (no instanceColor dependency) so Sign/Thirst enamel reads crisply.
    if (this.badgeMeshes.length === 0) {
      const rimGeo = new THREE.CircleGeometry(0.125, 18);
      const signGeo = new THREE.CircleGeometry(0.094, 18);
      const thirstGeo = new THREE.BoxGeometry(0.16, 0.16, 0.02);
      const chargeGeo = new THREE.BoxGeometry(0.072, 0.072, 0.02);
      const mk = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
        const m = new THREE.InstancedMesh(geo, mat, 128);
        m.frustumCulled = false;
        m.renderOrder = 5;
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.badgeMeshes.push(m);
        return m;
      };
      const basic = (hex: string) => new THREE.MeshBasicMaterial({ color: hex, depthTest: false, toneMapped: false });
      mk(rimGeo, basic('#1a1008')); // 0 dark rim
      mk(rimGeo, basic('#f3d58a')); // 1 brass rim
      for (let t = 0; t < TILE_COUNT; t++) mk(signGeo, basic(TILE_COLORS[t as TileType] ?? '#e8e0ce')); // 2.. sign
      for (let t = 0; t < TILE_COUNT; t++) mk(thirstGeo, basic(TILE_COLORS[t as TileType] ?? '#e8e0ce')); // thirst
      mk(chargeGeo, basic('#ffe08a'));
      mk(chargeGeo, basic('#6b5436'));
    }
    const buckets: THREE.Matrix4[][] = this.badgeMeshes.map(() => []);
    const q = new THREE.Quaternion();
    const push = (bucket: number, x: number, y: number, z: number, sx = 1, sy = 1) => {
      buckets[bucket]!.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, 1)));
    };
    const SIGN0 = 2;
    const THIRST0 = 2 + TILE_COUNT;
    const CHARGE_ON = 2 + TILE_COUNT * 2;
    const CHARGE_OFF = CHARGE_ON + 1;
    for (const b of this.shelfBadges) {
      if (b.kind === 'charge') {
        push(b.on ? CHARGE_ON : CHARGE_OFF, b.x, b.y, b.z + 0.01);
        continue;
      }
      const tile = Math.max(0, Math.min(TILE_COUNT - 1, b.tile));
      if (b.kind === 'sign') {
        push(1, b.x, b.y, b.z, 1.08, 1.08);
        push(SIGN0 + tile, b.x, b.y, b.z + 0.01);
      } else {
        // Thirst is a square plaque with a dark outline so it reads apart from the round Sign.
        push(0, b.x, b.y, b.z, 0.92, 0.92);
        push(THIRST0 + tile, b.x, b.y, b.z + 0.01);
      }
    }
    this.badgeMeshes.forEach((mesh, i) => {
      const mats = buckets[i]!;
      for (let k = 0; k < mats.length; k++) mesh.setMatrixAt(k, mats[k]!);
      mesh.count = mats.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.visible = mats.length > 0;
      this.host.relicGroup.add(mesh);
    });
  }

  private vfxTextures = new Map<string, THREE.Texture | null>();

  /** Lazily loads a Phase 2 VFX texture the first time it is needed (never on the title screen). */
  private vfxTex(name: string): THREE.Texture | null {
    if (this.vfxTextures.has(name)) return this.vfxTextures.get(name) ?? null;
    this.vfxTextures.set(name, null);
    new THREE.TextureLoader().load(`./assets/pictures/vfx/${name}.webp`, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      this.vfxTextures.set(name, tex);
      this.onLazyLoaded?.();
    });
    return null;
  }

  /** Texture for the instanced salt-sweep batch (null until streamed in). */
  saltSweepTexture(): THREE.Texture | null {
    return this.vfxTex('vfx_salt_sweep');
  }

  /** Salt scour: a short salt-sweep decal over the scoured shelf cell. Returns null until the texture streams in. */
  makeSaltSweep(): THREE.Sprite | null {
    const tex = this.vfxTex('vfx_salt_sweep');
    if (!tex) return null;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sp.scale.set(1.1, 1.1, 1);
    return sp;
  }

  // Falling turn shards are drawn as instanced mote parts (2 primitives per mote GLB), so a full
  // 36-mote cascade costs at most 5 tiles x 2 = 10 draw calls instead of ~2 per mote.
  private shardMotes: { parts: InstancedPart[]; locals: THREE.Matrix4[] }[] = [];

  syncShardInstances(
    host: THREE.Object3D,
    motes: readonly { tile: number; matrix: THREE.Matrix4 }[],
  ): boolean {
    if (!this.ready) return false;
    if (this.shardMotes.length === 0) {
      for (let t = 0; t < TILE_NAMES.length; t++) {
        const parts = this.getParts('tiles', 'mote_' + TILE_NAMES[t]);
        this.shardMotes.push({ parts: makeInstanced(parts, 72, host), locals: parts.map((p) => p.local) });
      }
    }
    const byTile: THREE.Matrix4[][] = TILE_NAMES.map(() => []);
    for (const m of motes) (byTile[m.tile] ?? byTile[0]!).push(m.matrix);
    this.shardMotes.forEach((sm, t) => setInstances(sm.parts, byTile[t]!, sm.locals));
    return true;
  }

  /** Phase 2 props: pillar extensions above columns raised past row 8, shop counter, Wake shelf. */
  syncProps(enc: Encounter): void {
    if (!this.ready) return;
    const tall: number[] = [];
    for (let c = 0; c < SIM.COLUMNS; c++) if (enc.board.columnHeight(c) > SIM.BOARD_DEFAULT_ROWS) tall.push(c);
    if (tall.length > 0 && this.pillarExtensions.length === 0) {
      const t = this.lazy('env', 'env_pillar_extension');
      if (t) {
        for (let c = 0; c < SIM.COLUMNS; c++) {
          const p = t.clone(true);
          p.visible = false;
          this.envGroup.add(p);
          this.pillarExtensions.push(p);
        }
      }
    }
    this.pillarExtensions.forEach((p, c) => {
      const h = enc.board.columnHeight(c);
      p.visible = h > SIM.BOARD_DEFAULT_ROWS;
      // Extension is 2.48 tall, base at y=0: sit it on top of the 8-row lattice.
      p.position.set(artColToX(c), artBoardRowToY(SIM.BOARD_DEFAULT_ROWS) - 0.5, 0.02);
    });

    const wantShop = this.screenMode === 'shop';
    if (wantShop && !this.shopCounter) {
      const t = this.lazy('env', 'env_shop_counter');
      if (t) {
        const c = t.clone(true);
        c.position.set(-6.2, CABINET_Y, 2.1);
        c.rotation.y = 0.32;
        this.envGroup.add(c);
        this.shopCounter = c;
      }
    }
    if (this.shopCounter) this.shopCounter.visible = wantShop;
    if (this.candleClock) this.candleClock.visible = !wantShop;
    if (this.flameSprite) this.flameSprite.visible = !wantShop && enc.wicks > 0;

    const wantWake = this.screenMode === 'collection';
    if (wantWake && !this.wakeShelf) {
      const t = this.lazy('env', 'env_wake_shelf');
      if (t) {
        const w = t.clone(true);
        w.position.set(6.55, CABINET_Y, 1.3);
        w.rotation.y = -0.28;
        this.envGroup.add(w);
        this.wakeShelf = w;
      }
    }
    if (this.wakeShelf) this.wakeShelf.visible = wantWake;
    if (this.enemyAlcove) this.enemyAlcove.visible = !wantWake;
  }

  setScreenMode(mode: string): void {
    this.screenMode = mode;
  }

  syncWards(enc: Encounter): boolean {
    if (!this.ready) return false;
    const ward = this.templates.get('env/env_ward_shutter');
    if (!ward) return false;
    for (const [, m] of this.wardMeshes) m.visible = false;
    for (const col of enc.enemy.ward) {
      let m = this.wardMeshes.get(col);
      if (!m) {
        const grp = new THREE.Group();
        const wClone = ward.clone(true);
        grp.add(wClone);
        const lipClamp = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.28, 0.34), this.wardClampMat);
        lipClamp.position.set(0, -0.15, 0.34);
        grp.add(lipClamp);
        const topClamp = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.22, 0.30), this.wardClampMat);
        topClamp.position.set(0, 8.15, 0.32);
        grp.add(topClamp);
        const railGeo = new THREE.BoxGeometry(0.06, 8.3, 0.14);
        const leftRail = new THREE.Mesh(railGeo, this.wardRailMat);
        leftRail.position.set(-0.46, 4.0, 0.26);
        const rightRail = new THREE.Mesh(railGeo, this.wardRailMat);
        rightRail.position.set(0.46, 4.0, 0.26);
        grp.add(leftRail, rightRail);
        grp.position.set(artColToX(col), CABINET_Y + 6.7, 0.14);
        this.envGroup.add(grp);
        m = grp;
        this.wardMeshes.set(col, m);
      }
      m.visible = true;
    }
    return true;
  }

  private ensureStatue(id: string): THREE.Object3D | null {
    const have = this.enemyStatues.get(id);
    if (have) return have;
    const t = this.lazy('enemies', `enemy_${id}`);
    if (!t) return null;
    const s = t.clone(true);
    s.position.set(6.45, CABINET_Y + 0.96, 0.35 + 0.25);
    s.scale.setScalar(1.12);
    s.visible = false;
    this.envGroup.add(s);
    this.enemyStatues.set(id, s);
    return s;
  }

  syncEnemy(enc: Encounter): boolean {
    if (!this.ready) return false;
    const id = enc.enemy.def.id;
    this.ensureStatue(id);
    // Ghost fights: translucent shade effigy stands in front of the checkpoint statue.
    const wantWake = this.screenMode === 'collection';
    if (enc.ghost) {
      if (!this.shadeEffigy) {
        const t = this.lazy('enemies', 'enemy_shade_effigy');
        if (t) {
          const e = t.clone(true);
          e.position.set(6.45, CABINET_Y + 0.96, 0.72);
          e.scale.setScalar(1.24);
          e.traverse((o) => {
            const m = o as THREE.Mesh;
            if (!m.isMesh) return;
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            const cloned = mats.map((src) => {
              const c = src.clone() as THREE.MeshStandardMaterial;
              c.transparent = true;
              c.opacity = 0.68;
              c.depthWrite = false;
              c.emissive = new THREE.Color('#3c7a74');
              c.emissiveIntensity = 0.35;
              return c;
            });
            m.material = Array.isArray(m.material) ? cloned : cloned[0]!;
          });
          this.envGroup.add(e);
          this.shadeEffigy = e;
        }
      }
      if (!this.ghostGlass) {
        const t = this.lazy('env', 'env_ghost_glass');
        if (t) {
          const gg = t.clone(true);
          gg.position.set(0, CABINET_Y + 0.1, 0.64);
          gg.traverse((o) => {
            const m = o as THREE.Mesh;
            if (!m.isMesh) return;
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            const cloned = mats.map((src) => {
              const c = src.clone() as THREE.MeshStandardMaterial;
              if (/frame|brass|iron|trim/i.test(c.name ?? '')) return c;
              c.transparent = true;
              c.opacity = 0.16;
              c.color = new THREE.Color('#6a98a8');
              c.depthWrite = false;
              return c;
            });
            m.material = Array.isArray(m.material) ? cloned : cloned[0]!;
          });
          this.envGroup.add(gg);
          this.ghostGlass = gg;
        }
      }
    }
    if (this.shadeEffigy) this.shadeEffigy.visible = Boolean(enc.ghost) && !wantWake;
    if (this.ghostGlass) this.ghostGlass.visible = Boolean(enc.ghost);
    if (this.alcoveRimLight) {
      this.alcoveRimLight.color.set(enc.ghost ? '#7ad4cc' : enc.checkpointIndex === 9 ? '#ff7c4a' : '#ffb96a');
    }
    const statue = this.enemyStatues.get(id) ?? null;
    for (const [k, s] of this.enemyStatues) s.visible = statue !== null && k === id && !wantWake;
    this.activeEnemy = statue ? id : null;
    this.host.alcoveGroup.visible = statue === null && !wantWake;
    if (statue) {
      const hpRatio = Math.max(0, enc.enemy.hp / Math.max(1, enc.enemy.maxHp));
      statue.scale.setScalar(1.28 * (0.94 + hpRatio * 0.06));
    }
    return statue !== null;
  }

  hasActiveStatue(): boolean {
    return this.activeEnemy !== null;
  }

  activeStatue(): THREE.Object3D | null {
    return this.activeEnemy ? (this.enemyStatues.get(this.activeEnemy) ?? null) : null;
  }

  syncCandle(enc: Encounter): boolean {
    if (!this.ready || !this.candleClock) return false;
    const ratio = Math.max(0.08, enc.wicks / Math.max(1, enc.wicksMax));
    if (this.candleWaxNode) {
      this.candleWaxNode.scale.y = ratio;
    }
    const tipY = CABINET_Y + 1.18 + (5.9 - 1.18) * ratio;
    if (this.flameSprite) {
      this.flameSprite.position.y = tipY + 0.3;
      this.flameSprite.visible = enc.wicks > 0 && this.screenMode !== 'shop';
    }
    this.host.candleLight.position.set(-6.0, tipY + 0.5, 2.4);
    return true;
  }

  applyPalette(palette: PaletteDef): void {
    const accent = new THREE.Color(palette.tiles[Tile.WAX] ?? '#c89b4b');
    const trimTint = new THREE.Color('#ffffff').lerp(accent, 0.28);
    const applyTo = (obj: THREE.Object3D | null) => {
      if (!obj) return;
      obj.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          const sm = mat as THREE.MeshStandardMaterial & { __baseColor?: THREE.Color };
          if (!sm.isMeshStandardMaterial) continue;
          if (!sm.__baseColor) sm.__baseColor = sm.color.clone();
          sm.color.copy(sm.__baseColor).multiply(trimTint);
        }
      });
    };
    applyTo(this.cabinetFrame);
    applyTo(this.shelfCase);
    for (let idx = 0; idx < TILE_COUNT; idx++) {
      const hex = palette.tiles[idx as TileType];
      if (hex && this.pipMats[idx]) {
        this.pipMats[idx]!.color.set(hex);
        this.pipMats[idx]!.emissive.set(hex);
      }
    }
  }

  makeMote(tile: TileType): THREE.Object3D | null {
    if (!this.ready) return null;
    const t = this.moteTemplates[tile];
    if (!t) return null;
    const o = t.clone(true);
    o.scale.setScalar(1.6);
    return o;
  }

  getRelicWorldPos(uid: number): THREE.Vector3 | null {
    const entry = this.relicPivots.get(uid);
    if (!entry) return null;
    return new THREE.Vector3(entry.baseX, entry.baseY, entry.baseZ + 0.45);
  }

  getEnemyStatuePos(): THREE.Vector3 {
    const statue = this.activeStatue();
    if (statue) {
      return new THREE.Vector3(statue.position.x, statue.position.y + 1.4, statue.position.z + 0.8);
    }
    return new THREE.Vector3(6.45, 5.8, 1.0);
  }

  getCandlePos(): THREE.Vector3 {
    return new THREE.Vector3(-6.0, this.flameSprite ? this.flameSprite.position.y : 5.6, 1.8);
  }

  triggerRelicPulse(uid: number, isDischarge: boolean): void {
    this.relicPulses.set(uid, { t: 0, dur: isDischarge ? 0.44 : 0.28, strong: isDischarge });
  }

  triggerStatueHit(intensity = 1.0): void {
    this.statueHitTimer = 0.42;
    this.statueHitIntensity = Math.min(1.6, Math.max(0.4, intensity));
  }

  triggerStatueDefeat(): void {
    this.statueDefeatTimer = 1.1;
  }

  triggerWardShatter(col: number): void {
    this.wardKicks.set(col, 0.36);
  }

  triggerCandleFlare(boost = 1.0): void {
    this.candleFlareBoost = Math.min(2.0, Math.max(this.candleFlareBoost, boost));
  }

  getCandleFlareBoost(): number {
    return this.candleFlareBoost;
  }

  private setObjectEmissive(obj: THREE.Object3D, hex: number, intensity: number): void {
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        const sm = mat as THREE.MeshStandardMaterial & { __origEmissive?: THREE.Color; __origEmissiveInt?: number };
        if (!sm.isMeshStandardMaterial) continue;
        if (!sm.__origEmissive) {
          sm.__origEmissive = sm.emissive.clone();
          sm.__origEmissiveInt = sm.emissiveIntensity;
        }
        if (intensity <= 0.001) {
          sm.emissive.copy(sm.__origEmissive);
          sm.emissiveIntensity = sm.__origEmissiveInt ?? 0;
        } else {
          sm.emissive.setHex(hex);
          sm.emissiveIntensity = Math.max(sm.__origEmissiveInt ?? 0, intensity);
        }
      }
    });
  }

  tick(elapsed: number, dt = 0.016, reducedMotion = false): void {
    if (!this.ready) return;

    if (this.candleFlareBoost > 0) {
      this.candleFlareBoost = Math.max(0, this.candleFlareBoost - dt * 2.4);
    }
    if (this.flameTex && this.flameSprite) {
      const frame = Math.floor(elapsed * 14) % 64;
      if (frame !== this.flameFrame) {
        this.flameFrame = frame;
        const fx = frame % 8;
        const fy = Math.floor(frame / 8);
        this.flameTex.offset.set(fx / 8, (7 - fy) / 8);
      }
      const flick = 1 + Math.sin(elapsed * 13.1) * 0.06 + this.candleFlareBoost * 0.35;
      this.flameSprite.scale.set(0.9 * flick, 0.9 * flick * (1 + this.candleFlareBoost * 0.25), 1);
    }

    for (const [uid, pulse] of this.relicPulses) {
      pulse.t += dt;
      const entry = this.relicPivots.get(uid);
      if (pulse.t >= pulse.dur) {
        if (entry) {
          entry.pivot.position.set(entry.baseX, entry.baseY, entry.baseZ);
          entry.pivot.scale.set(1, 1, 1);
          this.setObjectEmissive(entry.pivot, 0x000000, 0);
        }
        this.relicPulses.delete(uid);
        continue;
      }
      if (entry) {
        const u = pulse.t / pulse.dur;
        const env = Math.sin(u * Math.PI);
        const bounce = reducedMotion ? 0 : Math.sin(u * Math.PI * 1.5) * Math.exp(-u * 3.2);
        const amp = pulse.strong ? 0.22 : 0.11;
        entry.pivot.position.set(
          entry.baseX,
          entry.baseY + Math.max(0, bounce) * amp,
          entry.baseZ + env * (pulse.strong ? 0.28 : 0.14),
        );
        const sc = 1 + (reducedMotion ? 0 : env * (pulse.strong ? 0.14 : 0.07));
        entry.pivot.scale.set(sc, sc, sc);
        this.setObjectEmissive(entry.pivot, pulse.strong ? 0xffd26a : 0xe8be63, env * (pulse.strong ? 1.15 : 0.65));
      }
    }

    for (const [col, rem] of this.wardKicks) {
      const next = rem - dt;
      const wm = this.wardMeshes.get(col);
      if (next <= 0) {
        if (wm) wm.position.z = 0.14;
        this.wardKicks.delete(col);
      } else {
        this.wardKicks.set(col, next);
        if (wm && !reducedMotion) {
          const u = next / 0.36;
          wm.position.z = 0.14 + Math.sin(u * Math.PI * 3) * u * 0.32;
        }
      }
    }

    const statue = this.activeStatue();
    if (statue) {
      if (this.statueBasePos.y === CABINET_Y + 2.35 && statue.position.y > 0) {
        this.statueBasePos.copy(statue.position);
      }
      let rotY = Math.sin(elapsed * 0.6) * 0.22;
      let rotZ = 0;
      let offX = 0;
      let offY = 0;
      if (this.statueHitTimer > 0) {
        this.statueHitTimer = Math.max(0, this.statueHitTimer - dt);
        const u = this.statueHitTimer / 0.42;
        if (!reducedMotion) {
          const wobble = Math.sin(u * Math.PI * 4.5) * u * this.statueHitIntensity;
          rotZ = wobble * 0.14;
          offX = wobble * 0.22;
          offY = Math.abs(wobble) * 0.1;
        }
        this.setObjectEmissive(statue, 0xf29f3d, u * 1.15 * this.statueHitIntensity);
        if (this.statueHitTimer === 0 && this.statueDefeatTimer === 0) {
          this.setObjectEmissive(statue, 0x000000, 0);
        }
      }
      if (this.statueDefeatTimer > 0) {
        this.statueDefeatTimer = Math.max(0, this.statueDefeatTimer - dt);
        const u = 1 - this.statueDefeatTimer / 1.1;
        this.setObjectEmissive(statue, 0xf4cf72, Math.sin(u * Math.PI) * 1.6);
        if (!reducedMotion) {
          offY += u * 0.35;
          rotY += u * 0.8;
        }
        if (this.statueDefeatTimer === 0) {
          this.setObjectEmissive(statue, 0x000000, 0);
        }
      }
      statue.rotation.y = rotY;
      statue.rotation.z = rotZ;
      statue.position.x = this.statueBasePos.x + offX;
      statue.position.y = this.statueBasePos.y + offY;
    }
  }
}
