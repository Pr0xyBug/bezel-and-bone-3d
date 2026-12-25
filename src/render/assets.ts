// Manifest-driven 3D GLB Asset Loader for HomeAI Artist integration.
// Automatically loads /assets/models/*.glb when present; gracefully uses procedural PBR meshes otherwise.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const MODEL_MANIFEST = {
  cabinet: {
    frame: './assets/models/cabinet_frame.glb',
    lip: './assets/models/cabinet_lip.glb',
    candle: './assets/models/candle_wick.glb',
    alcove: './assets/models/enemy_alcove.glb',
  },
  tiles: [
    './assets/models/tile_bone.glb',
    './assets/models/tile_salt.glb',
    './assets/models/tile_wax.glb',
    './assets/models/tile_iron.glb',
    './assets/models/tile_blood.glb',
  ],
  relicBodyPrefix: './assets/models/relic_body_',
  relicOrnamentPrefix: './assets/models/relic_',
  enemyPrefix: './assets/models/enemy_',
} as const;

export class ModelLibrary {
  private loader = new GLTFLoader();
  private cache = new Map<string, THREE.Object3D | null>();
  private loadedNames = new Set<string>();
  private availableModels: Set<string> | null = null;
  private manifestLoaded = false;

  private async ensureManifest(): Promise<void> {
    if (this.manifestLoaded) return;
    this.manifestLoaded = true;
    try {
      const r = await fetch('./assets/manifest.json');
      if (r.ok) {
        const j = (await r.json()) as { models?: string[] };
        this.availableModels = new Set(j.models ?? []);
        return;
      }
    } catch { /* ignore */ }
    this.availableModels = new Set();
  }

  async tryLoad(key: string, url: string): Promise<THREE.Object3D | null> {
    await this.ensureManifest();
    const filename = url.split('/').pop() ?? '';
    if (!this.availableModels || !this.availableModels.has(filename)) {
      this.cache.set(key, null);
      return null;
    }
    if (this.cache.has(key)) {
      const hit = this.cache.get(key);
      return hit ? hit.clone() : null;
    }
    try {
      const head = await fetch(url, { method: 'HEAD' });
      if (!head.ok) {
        this.cache.set(key, null);
        return null;
      }
      const gltf = await this.loader.loadAsync(url);
      this.cache.set(key, gltf.scene);
      this.loadedNames.add(key);
      return gltf.scene.clone();
    } catch {
      this.cache.set(key, null);
      return null;
    }
  }

  getLoadedGlbs(): string[] {
    return [...this.loadedNames].sort();
  }
}
