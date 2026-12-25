// Bezel & Bone: The Reliquary Engine — Pooled Instanced 3D VFX Engine
// Dark-oak, brass, and candlelit gothic aesthetic. Zero per-particle allocations during gameplay.
import * as THREE from 'three/webgpu';
import { Tile, type TileType } from '../content/types';

// Material-matched gothic palettes (no garish neon)
const TILE_PARTICLE_COLORS: Record<TileType, [number, number]> = {
  [Tile.BONE]:  [0xefe4cc, 0xd4be94], // carved ivory splinters
  [Tile.SALT]:  [0xdce6f7, 0xb2c1e0], // pale alabaster / cool crystal shards
  [Tile.WAX]:   [0xf0b243, 0xf7d277], // warm amber / honey droplets
  [Tile.IRON]:  [0x8ca6be, 0xf09a42], // forged steel-blue + warm hot sparks
  [Tile.BLOOD]: [0xc42838, 0xe85664], // deep garnet / crimson motes
};

const BRASS_GOLD = 0xe8be63;
const WARM_EMBER = 0xf29f3d;
const STONE_DUST = 0x9b8f7e;
const WARD_SPARK = 0xdfb259;

interface Particle {
  active: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  gravity: number;
  drag: number;
  rx: number; ry: number; rz: number;
  vrx: number; vry: number;
  scale0: number;
  scaleEnd: number;
  t: number;
  dur: number;
  color: number;
}

interface ShockRing {
  active: boolean;
  x: number; y: number; z: number;
  scale0: number;
  scaleEnd: number;
  t: number;
  dur: number;
  color: number;
}

interface EnergyBolt {
  active: boolean;
  x0: number; y0: number; z0: number;
  cx: number; cy: number; cz: number;
  x1: number; y1: number; z1: number;
  t: number;
  dur: number;
  delay: number;
  scale: number;
  color: number;
  trailTimer: number;
  onArrive?: () => void;
}

interface GlintDisc {
  active: boolean;
  x: number; y: number; z: number;
  scale0: number;
  scaleEnd: number;
  t: number;
  dur: number;
  color: number;
}

const MAX_PARTICLES = 200;
const MAX_RINGS = 24;
const MAX_TRAILS = 160;
const MAX_GLINTS = 72;

export class ReliquaryVfx {
  readonly group = new THREE.Group();

  private particles: Particle[] = [];
  private rings: ShockRing[] = [];
  private bolts: EnergyBolt[] = [];
  private trails: Particle[] = [];
  private glints: GlintDisc[] = [];

  private particleMesh: THREE.InstancedMesh;
  private ringMesh: THREE.InstancedMesh;
  private trailMesh: THREE.InstancedMesh;
  private glintMesh: THREE.InstancedMesh;

  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private pos = new THREE.Vector3();
  private scl = new THREE.Vector3();
  private col = new THREE.Color();

  constructor() {
    this.group.name = 'reliquary_vfx';

    // 1. Material-matched burst particles (faceted crystal/splinter octahedron)
    const pGeo = new THREE.OctahedronGeometry(0.11, 0);
    const pMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
    this.particleMesh.count = 0;
    this.particleMesh.frustumCulled = false;
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.particleMesh);

    // 2. Expanding luminous brass shockwave rings
    // BB-A22: narrow band so tiles and shelf relic art stay legible through the ring.
    const rGeo = new THREE.RingGeometry(0.43, 0.50, 28);
    const rMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.52, // BB-A22: peak ring opacity ~0.48–0.55 (was 0.85)
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.ringMesh = new THREE.InstancedMesh(rGeo, rMat, MAX_RINGS);
    this.ringMesh.count = 0;
    this.ringMesh.frustumCulled = false;
    this.ringMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.ringMesh);

    // 3. Luminous energy bolt heads + trail motes
    const tGeo = new THREE.SphereGeometry(0.10, 8, 6);
    const tMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.trailMesh = new THREE.InstancedMesh(tGeo, tMat, MAX_TRAILS);
    this.trailMesh.count = 0;
    this.trailMesh.frustumCulled = false;
    this.trailMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.trailMesh);

    // 4. Landing glints & match anticipation flash discs
    const gGeo = new THREE.CircleGeometry(0.42, 16);
    const gMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.glintMesh = new THREE.InstancedMesh(gGeo, gMat, MAX_GLINTS);
    this.glintMesh.count = 0;
    this.glintMesh.frustumCulled = false;
    this.glintMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.glintMesh);

    // QA P2 / BB-A22: pre-allocate instanceColor BEFORE the first render so Three.js
    // compiles these materials with USE_INSTANCING_COLOR. Otherwise later setColorAt()
    // calls are ignored and every particle, ring, bolt, and glint renders flat white.
    const white = new THREE.Color(0xffffff);
    for (const mesh of [this.particleMesh, this.ringMesh, this.trailMesh, this.glintMesh]) {
      for (let i = 0; i < mesh.instanceMatrix.count; i++) mesh.setColorAt(i, white);
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push(this.blankParticle());
    }
    for (let i = 0; i < MAX_RINGS; i++) {
      this.rings.push({ active: false, x: 0, y: 0, z: 0, scale0: 0.3, scaleEnd: 2.0, t: 0, dur: 0.4, color: BRASS_GOLD });
    }
    for (let i = 0; i < MAX_TRAILS; i++) {
      this.trails.push(this.blankParticle());
    }
    for (let i = 0; i < MAX_GLINTS; i++) {
      this.glints.push({ active: false, x: 0, y: 0, z: 0, scale0: 0.5, scaleEnd: 1.2, t: 0, dur: 0.2, color: BRASS_GOLD });
    }
  }

  private blankParticle(): Particle {
    return {
      active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
      gravity: -8, drag: 0.96, rx: 0, ry: 0, rz: 0, vrx: 0, vry: 0,
      scale0: 1, scaleEnd: 0, t: 0, dur: 0.5, color: BRASS_GOLD,
    };
  }

  private allocParticle(pool: Particle[]): Particle {
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i]!.active) return pool[i]!;
    }
    // Steal oldest (largest t/dur)
    let best = pool[0]!;
    for (let i = 1; i < pool.length; i++) {
      if (pool[i]!.t / pool[i]!.dur > best.t / best.dur) best = pool[i]!;
    }
    return best;
  }

  /** Brief warm flash disc on a matched tile before pop (~55ms) or subtle glint on drop touchdown. */
  spawnGlint(x: number, y: number, z: number, color = BRASS_GOLD, dur = 0.16, scale0 = 0.55, scaleEnd = 1.25): void {
    let slot = this.glints.find((g) => !g.active) ?? this.glints[0]!;
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.scale0 = scale0;
    slot.scaleEnd = scaleEnd;
    slot.t = 0;
    slot.dur = Math.max(0.05, dur);
    slot.color = color;
  }

  /** Expanding luminous brass shockwave ring centered on a match cluster, discharge, or ward break. */
  spawnShockwave(x: number, y: number, z = 0.52, color = BRASS_GOLD, scaleEnd = 2.4, dur = 0.38): void {
    let slot = this.rings.find((r) => !r.active) ?? this.rings[0]!;
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.scale0 = 0.3;
    slot.scaleEnd = scaleEnd;
    slot.t = 0;
    slot.dur = Math.max(0.12, dur);
    slot.color = color;
  }

  /** Material-matched burst particles when a tile pops. */
  spawnTileBurst(x: number, y: number, tile: TileType, count = 7, power = 1.0): void {
    const pal = TILE_PARTICLE_COLORS[tile] ?? TILE_PARTICLE_COLORS[Tile.BONE];
    for (let i = 0; i < count; i++) {
      const p = this.allocParticle(this.particles);
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.55;
      const spd = (1.8 + Math.random() * 2.8) * power;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.28;
      p.y = y + (Math.random() - 0.5) * 0.28;
      p.z = 0.42 + Math.random() * 0.22;
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd + 1.2 * power;
      p.vz = 1.0 + Math.random() * 2.2;
      p.gravity = tile === Tile.BLOOD ? -5.5 : tile === Tile.SALT ? -6.5 : -9.8;
      p.drag = 0.94;
      p.rx = Math.random() * 6.28;
      p.ry = Math.random() * 6.28;
      p.rz = Math.random() * 6.28;
      p.vrx = (Math.random() - 0.5) * 14;
      p.vry = (Math.random() - 0.5) * 14;
      p.scale0 = (0.75 + Math.random() * 0.65) * Math.min(1.4, power);
      p.scaleEnd = 0.02;
      p.t = 0;
      p.dur = 0.34 + Math.random() * 0.26;
      p.color = i % 2 === 0 ? pal[0] : pal[1];
    }
  }

  /** Carved-stone & warm ember impact sparks on Enemy Statue hit or Ward shutter shatter. */
  spawnImpactSparks(x: number, y: number, z: number, count = 14, kind: 'statue' | 'ward' | 'candle' | 'victory' = 'statue'): void {
    for (let i = 0; i < count; i++) {
      const p = this.allocParticle(this.particles);
      const ang = Math.random() * Math.PI * 2;
      const spd = kind === 'victory' ? 1.2 + Math.random() * 2.6 : 2.2 + Math.random() * 3.8;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * (kind === 'victory' ? 4.8 : 0.7);
      p.y = y + (Math.random() - 0.5) * (kind === 'victory' ? 2.4 : 0.7);
      p.z = z + (Math.random() - 0.5) * 0.4;
      p.vx = Math.cos(ang) * spd;
      p.vy = kind === 'victory' ? 2.4 + Math.random() * 3.0 : Math.sin(ang) * spd + 1.5;
      p.vz = 1.2 + Math.random() * 2.0;
      p.gravity = kind === 'victory' || kind === 'candle' ? -1.4 : -9.2;
      p.drag = kind === 'victory' ? 0.97 : 0.94;
      p.rx = Math.random() * 6.28;
      p.ry = Math.random() * 6.28;
      p.rz = 0;
      p.vrx = (Math.random() - 0.5) * 12;
      p.vry = (Math.random() - 0.5) * 12;
      p.scale0 = kind === 'victory' ? 0.9 + Math.random() * 0.7 : 0.75 + Math.random() * 0.65;
      p.scaleEnd = 0.02;
      p.t = 0;
      p.dur = kind === 'victory' ? 0.85 + Math.random() * 0.65 : 0.36 + Math.random() * 0.32;
      if (kind === 'statue') p.color = i % 3 === 0 ? STONE_DUST : WARM_EMBER;
      else if (kind === 'ward') p.color = i % 2 === 0 ? WARD_SPARK : 0xf4dca0;
      else if (kind === 'candle') p.color = i % 2 === 0 ? WARM_EMBER : 0xffdf88;
      else p.color = i % 2 === 0 ? BRASS_GOLD : 0xffe49e;
    }
  }

  /** Curved luminous energy bolt or charge mote arc with trailing motes. */
  spawnEnergyBolt(
    from: { x: number; y: number; z: number },
    to: { x: number; y: number; z: number },
    opts: { color?: number; dur?: number; delay?: number; arcLift?: number; scale?: number; onArrive?: () => void } = {},
  ): void {
    const midX = (from.x + to.x) * 0.5 + (Math.random() - 0.5) * 0.8;
    const midY = Math.max(from.y, to.y) + (opts.arcLift ?? 1.2);
    const midZ = Math.max(from.z, to.z) + 1.1;
    this.bolts.push({
      active: true,
      x0: from.x, y0: from.y, z0: from.z,
      cx: midX, cy: midY, cz: midZ,
      x1: to.x, y1: to.y, z1: to.z,
      t: 0,
      dur: Math.max(0.14, opts.dur ?? 0.36),
      delay: Math.max(0, opts.delay ?? 0),
      scale: opts.scale ?? 1.25,
      color: opts.color ?? BRASS_GOLD,
      trailTimer: 0,
      onArrive: opts.onArrive,
    });
    if (this.bolts.length > 48) this.bolts.shift();
  }

  clear(): void {
    for (const p of this.particles) p.active = false;
    for (const r of this.rings) r.active = false;
    for (const t of this.trails) t.active = false;
    for (const g of this.glints) g.active = false;
    this.bolts.length = 0;
    this.particleMesh.count = 0;
    this.ringMesh.count = 0;
    this.trailMesh.count = 0;
    this.glintMesh.count = 0;
  }

  tick(dt: number): void {
    // 1. Update burst particles
    let pCount = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i]!;
      if (!p.active) continue;
      p.t += dt;
      if (p.t >= p.dur) {
        p.active = false;
        continue;
      }
      const u = p.t / p.dur;
      p.vy += p.gravity * dt;
      const damp = Math.pow(p.drag, dt * 60);
      p.vx *= damp;
      p.vy *= damp;
      p.vz *= damp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rx += p.vrx * dt;
      p.ry += p.vry * dt;

      const s = p.scale0 * (1 - u * u) + p.scaleEnd * u;
      this.e.set(p.rx, p.ry, p.rz);
      this.q.setFromEuler(this.e);
      this.pos.set(p.x, p.y, p.z);
      this.scl.setScalar(Math.max(0.01, s));
      this.m.compose(this.pos, this.q, this.scl);
      this.particleMesh.setMatrixAt(pCount, this.m);
      this.particleMesh.setColorAt(pCount, this.col.setHex(p.color));
      pCount++;
    }
    this.particleMesh.count = pCount;
    if (pCount > 0) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    }

    // 2. Update shockwave rings
    let rCount = 0;
    this.q.identity();
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i]!;
      if (!r.active) continue;
      r.t += dt;
      if (r.t >= r.dur) {
        r.active = false;
        continue;
      }
      const u = r.t / r.dur;
      const easeOut = 1 - (1 - u) * (1 - u);
      const s = r.scale0 + (r.scaleEnd - r.scale0) * easeOut;
      // Thin out as it nears end so it dissolves smoothly
      const fade = 1 - u * u;
      this.pos.set(r.x, r.y, r.z);
      this.scl.set(s, s, Math.max(0.05, fade));
      this.m.compose(this.pos, this.q, this.scl);
      this.ringMesh.setMatrixAt(rCount, this.m);
      this.col.setHex(r.color).multiplyScalar(fade);
      this.ringMesh.setColorAt(rCount, this.col);
      rCount++;
    }
    this.ringMesh.count = rCount;
    if (rCount > 0) {
      this.ringMesh.instanceMatrix.needsUpdate = true;
      if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
    }

    // 3. Update active energy bolts -> emit trail motes + draw head in trailMesh
    let tCount = 0;
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i]!;
      if (b.delay > 0) {
        b.delay -= dt;
        continue;
      }
      b.t += dt / b.dur;
      if (b.t >= 1) {
        b.onArrive?.();
        this.bolts.splice(i, 1);
        continue;
      }
      const u = b.t;
      const inv = 1 - u;
      const bx = inv * inv * b.x0 + 2 * inv * u * b.cx + u * u * b.x1;
      const by = inv * inv * b.y0 + 2 * inv * u * b.cy + u * u * b.y1;
      const bz = inv * inv * b.z0 + 2 * inv * u * b.cz + u * u * b.z1;

      // Render luminous bolt head
      if (tCount < MAX_TRAILS) {
        this.pos.set(bx, by, bz);
        this.scl.setScalar(b.scale * (0.9 + Math.sin(u * Math.PI) * 0.45));
        this.m.compose(this.pos, this.q, this.scl);
        this.trailMesh.setMatrixAt(tCount, this.m);
        this.trailMesh.setColorAt(tCount, this.col.setHex(b.color));
        tCount++;
      }

      // Drop trail motes along the curve
      b.trailTimer += dt;
      if (b.trailTimer >= 0.018) {
        b.trailTimer = 0;
        const tp = this.allocParticle(this.trails);
        tp.active = true;
        tp.x = bx + (Math.random() - 0.5) * 0.08;
        tp.y = by + (Math.random() - 0.5) * 0.08;
        tp.z = bz;
        tp.vx = (Math.random() - 0.5) * 0.4;
        tp.vy = (Math.random() - 0.5) * 0.4;
        tp.vz = 0;
        tp.gravity = 0;
        tp.drag = 0.92;
        tp.scale0 = b.scale * 0.65;
        tp.scaleEnd = 0.02;
        tp.t = 0;
        tp.dur = 0.22;
        tp.color = b.color;
      }
    }

    // Update trail motes
    for (let i = 0; i < this.trails.length; i++) {
      const p = this.trails[i]!;
      if (!p.active) continue;
      p.t += dt;
      if (p.t >= p.dur) {
        p.active = false;
        continue;
      }
      if (tCount >= MAX_TRAILS) continue;
      const u = p.t / p.dur;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const fade = 1 - u;
      this.pos.set(p.x, p.y, p.z);
      this.scl.setScalar(Math.max(0.02, p.scale0 * fade));
      this.m.compose(this.pos, this.q, this.scl);
      this.trailMesh.setMatrixAt(tCount, this.m);
      this.trailMesh.setColorAt(tCount, this.col.setHex(p.color).multiplyScalar(fade));
      tCount++;
    }
    this.trailMesh.count = tCount;
    if (tCount > 0) {
      this.trailMesh.instanceMatrix.needsUpdate = true;
      if (this.trailMesh.instanceColor) this.trailMesh.instanceColor.needsUpdate = true;
    }

    // 4. Update glint / anticipation flash discs
    let gCount = 0;
    for (let i = 0; i < this.glints.length; i++) {
      const g = this.glints[i]!;
      if (!g.active) continue;
      g.t += dt;
      if (g.t >= g.dur) {
        g.active = false;
        continue;
      }
      const u = g.t / g.dur;
      const fade = Math.sin(u * Math.PI);
      const s = g.scale0 + (g.scaleEnd - g.scale0) * u;
      this.pos.set(g.x, g.y, g.z);
      this.scl.setScalar(Math.max(0.05, s));
      this.m.compose(this.pos, this.q, this.scl);
      this.glintMesh.setMatrixAt(gCount, this.m);
      this.glintMesh.setColorAt(gCount, this.col.setHex(g.color).multiplyScalar(fade));
      gCount++;
    }
    this.glintMesh.count = gCount;
    if (gCount > 0) {
      this.glintMesh.instanceMatrix.needsUpdate = true;
      if (this.glintMesh.instanceColor) this.glintMesh.instanceColor.needsUpdate = true;
    }
  }
}

export const VFX_COLORS = {
  BRASS_GOLD,
  WARM_EMBER,
  STONE_DUST,
  WARD_SPARK,
  tilePrimary(tile: TileType): number {
    return (TILE_PARTICLE_COLORS[tile] ?? TILE_PARTICLE_COLORS[Tile.BONE])[0];
  },
};
