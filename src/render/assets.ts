// Manifest-driven 3D GLB Asset Loader for HomeAI Artist integration.
// Loads HomeAI Artist GLBs (EXT_texture_webp) listed in ./assets/manifest.json; missing entries fall back to procedural meshes.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const MODEL_ROOT = './assets/models/';

export const ENV_MODELS = [
  'env_board_lattice',
  'env_brass_lip',
  'env_cabinet_frame',
  'env_candle_clock',
  'env_cell_bezel',
  'env_chapel_backdrop',
  'env_enemy_alcove',
  'env_queue_rail',
  'env_shelf_case',
  'env_shelf_divider',
  'env_shelf_shutter',
  'env_spawn_bar',
  'env_ward_shutter',
  'env_workbench',
] as const;

export const TILE_NAMES = ['bone', 'salt', 'wax', 'iron', 'blood'] as const;

export const RELIC_BODIES = [
  'relic_body_1x1',
  'relic_body_1x2',
  'relic_body_1x3',
  'relic_body_1x4',
  'relic_body_2x1',
  'relic_body_2x2',
  'relic_body_3x1',
  'relic_body_4x1',
  'relic_body_hollow_1x1',
  'relic_body_hollow_1x2',
  'relic_body_hollow_1x3',
  'relic_body_l3',
  'relic_body_l5',
  'relic_body_p5',
  'relic_body_t4',
  'relic_body_t5',
] as const;

export const RELIC_ORNAMENTS = [
  'knuckle_nail',
  'ossuary_wick',
  'ossuary_nail',
  'stacked_choir',
  'brass_lectern',
  'hollow_span',
  'hollow_bishop',
  'creeping_rood',
  'iron_bramble',
  'saltbitten_censer',
  'grit_sieve',
  'tallow_stub',
] as const;

export const ENEMY_STATUES = ['rushlight', 'tallow_warden', 'pale_wake'] as const;

export function modelUrl(folder: string, name: string): string {
  return `${MODEL_ROOT}${folder}/${name}.glb`;
}

export interface MeshPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** Transform of the mesh relative to the GLB scene root. */
  local: THREE.Matrix4;
}

/** Flattens a loaded GLB scene into mesh parts (one per primitive material) in root space. */
export function extractParts(root: THREE.Object3D): MeshPart[] {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const parts: MeshPart[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const local = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (mats.length <= 1 || mesh.geometry.groups.length === 0) {
      parts.push({ geometry: mesh.geometry, material: mats[0]!, local });
      return;
    }
    for (const g of mesh.geometry.groups) {
      const geo = mesh.geometry.clone();
      geo.clearGroups();
      const index = geo.getIndex();
      if (index) {
        const arr = Array.from(index.array.slice(g.start, g.start + g.count));
        geo.setIndex(arr);
      }
      parts.push({ geometry: geo, material: mats[g.materialIndex ?? 0]!, local });
    }
  });
  return parts;
}

export class ModelLibrary {
  private loader = new GLTFLoader();
  private cache = new Map<string, Promise<THREE.Object3D | null>>();
  private loadedNames = new Set<string>();
  private availableModels: Set<string> | null = null;
  private manifestPromise: Promise<void> | null = null;

  private ensureManifest(): Promise<void> {
    if (!this.manifestPromise) {
      this.manifestPromise = (async () => {
        try {
          const r = await fetch('./assets/manifest.json');
          if (r.ok) {
            const j = (await r.json()) as { models?: string[] };
            this.availableModels = new Set(j.models ?? []);
            return;
          }
        } catch { /* ignore */ }
        this.availableModels = new Set();
      })();
    }
    return this.manifestPromise;
  }

  /** Returns the cached template scene (do not mutate) or null when unavailable. */
  loadTemplate(url: string): Promise<THREE.Object3D | null> {
    const hit = this.cache.get(url);
    if (hit) return hit;
    const p = (async () => {
      await this.ensureManifest();
      const filename = url.split('/').pop() ?? '';
      if (!this.availableModels || !this.availableModels.has(filename)) return null;
      try {
        const gltf = await this.loader.loadAsync(url);
        this.loadedNames.add(filename.replace(/\.glb$/, ''));
        return gltf.scene as THREE.Object3D;
      } catch (err) {
        console.warn('[models] failed to load', url, err);
        return null;
      }
    })();
    this.cache.set(url, p);
    return p;
  }

  async tryLoad(key: string, url: string): Promise<THREE.Object3D | null> {
    void key;
    const t = await this.loadTemplate(url);
    return t ? t.clone(true) : null;
  }

  getLoadedGlbs(): string[] {
    return [...this.loadedNames].sort();
  }
}
