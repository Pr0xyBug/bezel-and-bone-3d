// HomeAI Artist Phase 1 integration: cabinet/environment GLBs, instanced tiles/bezels/motes/silt,
// relic footprint bodies + ornaments with tag-based material tinting, reagents and CP1-CP3 enemy statues.
// Conventions (Artist): 1.0u = 1 cell, +Y up, +Z front; relics grounded at footprint bottom-centre (y = 0).
import * as THREE from 'three/webgpu';
import { SIM, Tag, TILE_COUNT, type TileType } from '../content/types';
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
  private siltParts: InstancedPart[] = [];
  private siltLocals: THREE.Matrix4[] = [];
  private grainParts: InstancedPart[] = [];
  private grainLocals: THREE.Matrix4[] = [];
  private moteTemplates: (THREE.Object3D | null)[] = [];

  private shutterMeshes: THREE.Object3D[] = [];
  private wardMeshes = new Map<number, THREE.Object3D>();
  private enemyStatues = new Map<string, THREE.Object3D>();
  private activeEnemy: string | null = null;
  private candleClock: THREE.Object3D | null = null;
  private flameSprite: THREE.Sprite | null = null;
  private flameTex: THREE.Texture | null = null;
  private flameFrame = 0;
  ready = false;

  constructor(host: ArtHost, models: ModelLibrary) {
    this.host = host;
    this.models = models;
    this.envGroup.name = 'artist-env';
    host.root.add(this.envGroup);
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
      this.template('reagents', 'reagent_marrow'),
      this.template('reagents', 'reagent_cabochon'),
      ...RELIC_BODIES.map((n) => this.template('relics', n)),
      ...RELIC_ORNAMENTS.map((n) => this.template('relics', `relic_${n}`)),
      ...ENEMY_STATUES.map((n) => this.template('enemies', `enemy_${n}`)),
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
    placeClone(env('env_chapel_backdrop'), g, [0, 0, -4.6]);
    placeClone(env('env_cabinet_frame'), g, [0, CABINET_Y, CABINET_Z]);
    placeClone(env('env_shelf_case'), g, [0, CABINET_Y, CABINET_Z]);
    placeClone(env('env_brass_lip'), g, [0, CABINET_Y + 6.2, 0]);
    placeClone(env('env_board_lattice'), g, [0, CABINET_Y + 6.7, 0]);
    placeClone(env('env_queue_rail'), g, [0, CABINET_Y + 15.55, 0.1]);
    this.candleClock = placeClone(env('env_candle_clock'), g, [-6.0, CABINET_Y, 1.8]);
    placeClone(env('env_enemy_alcove'), g, [6.45, CABINET_Y, 0.35]);

    // Museum lighting: warm key from the front, soft fill on the shelf, and a spot on the enemy alcove.
    const shelfFill = new THREE.PointLight('#ffd9a0', 26, 14, 1.6);
    shelfFill.position.set(0, 5.2, 5.5);
    g.add(shelfFill);
    const boardFill = new THREE.PointLight('#ffe6c0', 18, 16, 1.6);
    boardFill.position.set(0, 12.5, 6.0);
    g.add(boardFill);
    const alcoveSpot = new THREE.SpotLight('#ffe2b8', 60, 14, 0.42, 0.55, 1.2);
    alcoveSpot.position.set(6.45, CABINET_Y + 5.4, 3.2);
    alcoveSpot.target.position.set(6.45, CABINET_Y + 1.8, 0.4);
    g.add(alcoveSpot, alcoveSpot.target);
    const candleFill = new THREE.PointLight('#ffc98a', 10, 9, 1.6);
    candleFill.position.set(-6.0, 4.5, 4.5);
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
    for (const id of ENEMY_STATUES) {
      const t = this.templates.get(`enemies/enemy_${id}`);
      if (!t) continue;
      const s = t.clone(true);
      s.position.set(6.45, CABINET_Y + 0.96, 0.35 + 0.25);
      s.scale.setScalar(1.12);
      s.visible = false;
      g.add(s);
      this.enemyStatues.set(id, s);
    }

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

  syncTiles(enc: Encounter, selected: { col: number; row: number } | null): boolean {
    if (!this.ready) return false;
    const mats: THREE.Matrix4[][] = Array.from({ length: TILE_COUNT }, () => []);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    for (let c = 0; c < SIM.COLUMNS; c++) {
      const h = enc.board.columnHeight(c);
      for (let r = 0; r < h; r++) {
        const t = enc.board.getTile(c, r);
        if (t < 0 || t >= TILE_COUNT) continue;
        const isSel = selected && selected.col === c && selected.row === r;
        const s = isSel ? 1.15 : 1.0;
        pos.set(artColToX(c), artBoardRowToY(r), 0.2);
        scl.set(s, s, s);
        mats[t]!.push(m.clone().compose(pos, q, scl));
      }
    }
    for (let t = 0; t < TILE_COUNT; t++) {
      if (this.tileParts[t]!.length === 0) continue;
      setInstances(this.tileParts[t]!, mats[t]!, this.tileLocals[t]!);
    }
    return true;
  }

  syncShelf(enc: Encounter, selectedRelicUid: number | null): boolean {
    if (!this.ready) return false;
    const shelf = enc.shelf;

    // Shelf shutters cover rows not yet unlocked (rows index >= shelf.rows).
    for (let r = 0; r < this.shutterMeshes.length; r++) {
      this.shutterMeshes[r]!.visible = r >= shelf.rows;
    }

    // Relics
    for (const inst of shelf.relics) this.addRelic(inst, enc, inst.uid === selectedRelicUid);

    // Reagents
    for (const rg of shelf.reagents) {
      const id = String(rg.def.id).toLowerCase();
      const name = id.includes('cabochon') ? 'reagent_cabochon' : id.includes('marrow') ? 'reagent_marrow' : null;
      const t = name ? this.templates.get(`reagents/${name}`) : null;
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

    // Grown relics (kindle) that extend past the authored body: show brass cell plates for extra live cells.
    const authoredCount = base.length;
    if (cells.length > authoredCount) {
      // extra cells rendered as small plates at their live positions (world space, outside holder rotation)
    }

    // Ornament: Phase 1 sculpt for this relic id, mounted on the body's front face, centred on the footprint.
    const ornName = `relic_${inst.def.id}`;
    const orn = (RELIC_ORNAMENTS as readonly string[]).includes(inst.def.id)
      ? this.templates.get(`relics/${ornName}`)
      : null;
    if (orn) {
      const o = orn.clone(true);
      const ext = Math.min(bw, bh);
      const fit = Math.min(1, (ext * 0.78) / 0.7);
      o.scale.setScalar(fit);
      // Stand the ornament upright in front of the plaque, resting against the front face.
      // Ornaments are authored standing upright (base at y = 0). Tip them forward so they rest on the plaque's
      // front face (+Z) like a mounted museum piece, centred on the footprint.
      o.rotation.x = Math.PI / 2;
      const ornH = 0.6 * fit;
      o.position.set(0, ornH / 2, 0.33);
      holder.add(o);
    }

    // Sign gem on the anchor cell (front face), kept from the procedural slice for readability.
    this.host.relicGroup.add(pivot);
    void bw;
  }

  syncWards(enc: Encounter): boolean {
    if (!this.ready) return false;
    const ward = this.templates.get('env/env_ward_shutter');
    if (!ward) return false;
    for (const [, m] of this.wardMeshes) m.visible = false;
    for (const col of enc.enemy.ward) {
      let m = this.wardMeshes.get(col);
      if (!m) {
        m = ward.clone(true);
        // Ward shutter spans the board column; scale height to the 10-row lattice.
        m.position.set(artColToX(col), CABINET_Y + 6.7, 0.14);
        this.envGroup.add(m);
        this.wardMeshes.set(col, m);
      }
      m.visible = true;
    }
    return true;
  }

  syncEnemy(enc: Encounter): boolean {
    if (!this.ready) return false;
    const id = enc.enemy.def.id;
    const statue = this.enemyStatues.get(id) ?? null;
    for (const [k, s] of this.enemyStatues) s.visible = statue !== null && k === id;
    this.activeEnemy = statue ? id : null;
    // Procedural bust fallback for CP4-CP10 until Phase 2 statues land.
    this.host.alcoveGroup.visible = statue === null;
    if (statue) {
      const hpRatio = Math.max(0, enc.enemy.hp / Math.max(1, enc.enemy.maxHp));
      statue.scale.setScalar(0.94 + hpRatio * 0.06);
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
    // Wick tip sits at y_local 5.90 when full; the flame descends as wicks burn.
    const tipY = CABINET_Y + 1.35 + (5.9 - 1.35) * ratio;
    if (this.flameSprite) {
      this.flameSprite.position.y = tipY + 0.3;
      this.flameSprite.visible = enc.wicks > 0;
    }
    this.host.candleLight.position.set(-6.0, tipY + 0.5, 2.4);
    return true;
  }

  makeMote(tile: TileType): THREE.Object3D | null {
    if (!this.ready) return null;
    const t = this.moteTemplates[tile];
    if (!t) return null;
    const o = t.clone(true);
    o.scale.setScalar(1.6);
    return o;
  }

  tick(elapsed: number): void {
    if (!this.ready) return;
    if (this.flameTex && this.flameSprite) {
      const frame = Math.floor(elapsed * 14) % 64;
      if (frame !== this.flameFrame) {
        this.flameFrame = frame;
        const fx = frame % 8;
        const fy = Math.floor(frame / 8);
        this.flameTex.offset.set(fx / 8, (7 - fy) / 8);
      }
      const flick = 1 + Math.sin(elapsed * 13.1) * 0.06;
      this.flameSprite.scale.set(0.9 * flick, 0.9 * flick, 1);
    }
    const statue = this.activeStatue();
    if (statue) statue.rotation.y = Math.sin(elapsed * 0.6) * 0.22;
  }
}
