// The toy bots themselves: their shapes, materials and faces. The homepage living
// room (bots.ts) poses them around the TV.

import {
  BackSide,
  BufferGeometry,
  CanvasTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type BotName = 'pip' | 'bun' | 'mo' | 'dot';
export type Spring = { x: number; v: number };

export const INK = '#1c1712';

export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)]!;
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const spring = (s: Spring, target: number, k: number, d: number, dt: number) => {
  s.v += (target - s.x) * k * dt;
  s.v *= Math.exp(-d * dt);
  s.x += s.v * dt;
};
export const still = (x = 0): Spring => ({ x, v: 0 });

/* ---------- Geometry: superellipsoids give soft toy-like volumes with clean normals ---------- */
export function blob(w: number, h: number, d: number, p = 2.6, ws = 40, hs = 28): BufferGeometry {
  const g = new SphereGeometry(1, ws, hs);
  const pos = g.attributes.position!;
  const nor = g.attributes.normal!;
  const a = w / 2;
  const b = h / 2;
  const c = d / 2;
  const e = 2 / p;
  const f = (v: number) => Math.sign(v) * Math.abs(v) ** e;
  const grad = (v: number, s: number) => (Math.sign(v) * Math.abs(v / s) ** (p - 1)) / s;
  for (let i = 0; i < pos.count; i++) {
    const x = f(pos.getX(i)) * a;
    const y = f(pos.getY(i)) * b;
    const z = f(pos.getZ(i)) * c;
    pos.setXYZ(i, x, y, z);
    const nx = grad(x, a);
    const ny = grad(y, b);
    const nz = grad(z, c);
    const len = Math.hypot(nx, ny, nz) || 1;
    nor.setXYZ(i, nx / len, ny / len, nz / len);
  }
  return g;
}

export function taper(g: BufferGeometry, h: number, k: number): BufferGeometry {
  const pos = g.attributes.position!;
  for (let i = 0; i < pos.count; i++) {
    const s = 1 + k * (pos.getY(i) / h);
    pos.setX(i, pos.getX(i) * s);
    pos.setZ(i, pos.getZ(i) * s);
  }
  return g;
}

export function canvasTexture(
  width: number,
  height: number,
  draw: (x: CanvasRenderingContext2D) => void,
): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/* ---------- Materials: glossy toy plastic with an inked outline ---------- */
const OUT = 0.026;

export type ToyBox = ReturnType<typeof toyBox>;

/** One scene's materials. Theme changes recolour the outline and retune every toy material. */
export function toyBox() {
  const outlineMat = new MeshBasicMaterial({ side: BackSide });
  const toyMats: MeshPhysicalMaterial[] = [];
  const toy = (hex: string, roughness = 0.38, clearcoat = 0.8) => {
    const m = new MeshPhysicalMaterial({
      color: hex,
      roughness,
      metalness: 0,
      clearcoat,
      clearcoatRoughness: 0.22,
    });
    toyMats.push(m);
    return m;
  };
  // Identical hands, feet and popcorn kernels share the expanded mesh.
  const outlines = new WeakMap<BufferGeometry, Map<number, BufferGeometry>>();
  function expand(source: BufferGeometry, t: number): BufferGeometry {
    const sizes = outlines.get(source) ?? new Map<number, BufferGeometry>();
    const known = sizes.get(t);
    if (known) return known;
    const g = source.clone();
    const pos = g.attributes.position!;
    const n = g.attributes.normal!;
    for (let i = 0; i < pos.count; i++) {
      pos.setXYZ(
        i,
        pos.getX(i) + n.getX(i) * t,
        pos.getY(i) + n.getY(i) * t,
        pos.getZ(i) + n.getZ(i) * t,
      );
    }
    sizes.set(t, g);
    outlines.set(source, sizes);
    return g;
  }
  function addOutline(mesh: Mesh, t = OUT): void {
    const outline = new Mesh(expand(mesh.geometry, t), outlineMat);
    outline.raycast = () => {};
    mesh.add(outline);
  }
  function part(
    geo: BufferGeometry,
    mat: Material,
    parent: Object3D,
    [x, y, z]: [number, number, number] = [0, 0, 0],
    outline: number | false = OUT,
  ): Mesh {
    const m = new Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    if (outline !== false) addOutline(m, outline);
    return m;
  }
  // Bake rigid toy parts in their group's local space once. The eyes, hands,
  // antenna and TV screen retain their own transforms and materials.
  function batchStatic(group: Group): void {
    const parts = group.children.filter(
      (node): node is Mesh => node instanceof Mesh && node.material instanceof MeshPhysicalMaterial,
    );
    if (parts.length < 2) return;
    const layers = new Map<Material, BufferGeometry[]>();
    for (const surface of parts) {
      surface.updateMatrix();
      for (const mesh of [surface, ...surface.children]) {
        if (!(mesh instanceof Mesh) || Array.isArray(mesh.material)) return;
        // Only the identity-transform outline lives directly on each surface.
        if (mesh !== surface && mesh.material !== outlineMat) return;
        const batch = layers.get(mesh.material) ?? [];
        batch.push(new BufferGeometry().copy(mesh.geometry).applyMatrix4(surface.matrix));
        layers.set(mesh.material, batch);
      }
    }
    const combined: Mesh[] = [];
    for (const [material, shapes] of layers) {
      const geometry = shapes.length === 1 ? shapes[0]! : mergeGeometries(shapes);
      if (!geometry) return;
      const mesh = new Mesh(geometry, material);
      if (material === outlineMat) mesh.raycast = () => {};
      combined.push(mesh);
    }
    group.remove(...parts);
    group.add(...combined);
  }
  return {
    batchStatic,
    outlineMat,
    toyMats,
    toy,
    part,
    glassMat: toy(INK, 0.2, 1),
    glowMat: new MeshBasicMaterial({ color: '#fffaf0' }),
    cheekMat: new MeshBasicMaterial({ color: '#f3a3a0', transparent: true, opacity: 0.9 }),
    cocoa: toy('#3e342a', 0.5, 0.5),
    /** Antenna tips and the like, which light up together on a sync pulse. */
    tipGlow: [] as MeshPhysicalMaterial[],
  };
}

/* ---------- The bots ---------- */
export interface BotSpec {
  name: BotName;
  color: string;
  body: [number, number, number];
  bodyP: number;
  head: [number, number, number];
  headP: number;
  face: [number, number];
  faceY: number;
  neck: number;
}

export const BOTS: Record<BotName, BotSpec> = {
  pip: {
    name: 'pip',
    color: '#e2482a',
    body: [0.6, 0.5, 0.52],
    bodyP: 2.5,
    head: [0.8, 0.62, 0.62],
    headP: 3.4,
    face: [0.62, 0.42],
    faceY: 0.02,
    neck: -0.02,
  },
  bun: {
    name: 'bun',
    color: '#f7b23e',
    body: [0.58, 0.46, 0.5],
    bodyP: 2.6,
    head: [0.9, 0.66, 0.64],
    headP: 5,
    face: [0.68, 0.46],
    faceY: 0,
    neck: -0.02,
  },
  mo: {
    name: 'mo',
    color: '#8fb6dc',
    body: [0.58, 0.66, 0.54],
    bodyP: 2.15,
    head: [0.72, 0.64, 0.64],
    headP: 2.3,
    face: [0.54, 0.36],
    faceY: 0.03,
    neck: -0.04,
  },
  dot: {
    name: 'dot',
    color: '#84ae8b',
    body: [0.56, 0.52, 0.5],
    bodyP: 2.2,
    head: [0.78, 0.7, 0.64],
    headP: 2.6,
    face: [0.58, 0.4],
    faceY: 0.02,
    neck: -0.03,
  },
};

/** A bot's moving parts, posed by whoever animates it. */
export interface Figure {
  name: BotName;
  root: Group;
  body: Group;
  headPivot: Group;
  eyes: Group;
  eyesY: number;
  eyeParts: { pill: Mesh; arc: Mesh }[];
  mouth: Group;
  smile: Mesh;
  talk: Mesh;
  oh: Mesh;
  hands: { group: Group; side: number; base: Vector3 }[];
  antenna: Group;
  /** Bun's popcorn box, held in its lap. */
  box: Group | null;
  /** Body width, body height, body depth, head height. */
  size: { bw: number; bh: number; bd: number; hh: number };
}

let shared: ReturnType<typeof sharedGeometry> | null = null;
function sharedGeometry() {
  return {
    eyePill: blob(0.11, 0.17, 0.035, 2.3, 20, 14),
    eyeArc: new TorusGeometry(0.052, 0.019, 8, 20, Math.PI),
    mouthArc: new TorusGeometry(0.045, 0.015, 8, 20, Math.PI),
    mouthPill: blob(0.1, 0.07, 0.03, 2.3, 16, 12),
    mouthO: new TorusGeometry(0.03, 0.014, 8, 18),
    cheek: blob(0.085, 0.045, 0.02, 2, 16, 10),
    hand: blob(0.15, 0.15, 0.15, 2, 20, 14),
    foot: blob(0.18, 0.1, 0.22, 2.2, 20, 12),
  };
}
const stemGeo = (h: number) => blob(0.035, h, 0.035, 2.2, 10, 10);

/** Builds a bot standing at its root's origin, facing +z. */
export function buildFigure(kit: ToyBox, spec: BotSpec): Figure {
  const geo = (shared ??= sharedGeometry());
  const { part, toy, glassMat, glowMat, cheekMat, cocoa, tipGlow } = kit;
  const mat = toy(spec.color);
  const root = new Group();
  const body = new Group();
  root.add(body);
  const [bw, bh, bd] = spec.body;
  part(blob(bw, bh, bd, spec.bodyP), mat, body, [0, bh / 2 + 0.07, 0]);
  for (const s of [-1, 1]) part(geo.foot, mat, body, [s * bw * 0.27, 0.05, bd * 0.34]);
  const hands = [-1, 1].map((side) => {
    const group = new Group();
    group.position.set(side * (bw / 2 + 0.03), bh * 0.5 + 0.07, 0.05);
    body.add(group);
    part(geo.hand, mat, group);
    return { group, side, base: group.position.clone() };
  });
  const headPivot = new Group();
  headPivot.rotation.order = 'YXZ';
  headPivot.position.set(0, bh + 0.07 + spec.neck, 0);
  body.add(headPivot);
  const [hw, hh, hd] = spec.head;
  part(blob(hw, hh, hd, spec.headP), mat, headPivot, [0, hh / 2, 0]);
  const [fw, fh] = spec.face;
  const faceZ = hd / 2 - 0.07;
  part(blob(fw, fh, 0.2, 3.4), glassMat, headPivot, [0, hh / 2 + spec.faceY, faceZ], 0.016);
  const front = faceZ + 0.104;
  const eyes = new Group();
  eyes.position.set(0, hh / 2 + spec.faceY + 0.035, front);
  headPivot.add(eyes);
  const eyeParts = [-1, 1].map((s) => {
    const g = new Group();
    g.position.x = s * fw * 0.2;
    eyes.add(g);
    const pill = new Mesh(geo.eyePill, glowMat);
    const arc = new Mesh(geo.eyeArc, glowMat);
    arc.visible = false;
    arc.position.y = -0.02;
    g.add(pill, arc);
    return { pill, arc };
  });
  const mouth = new Group();
  mouth.position.set(0, hh / 2 + spec.faceY - fh * 0.24, front - 0.005);
  headPivot.add(mouth);
  const smile = new Mesh(geo.mouthArc, glowMat);
  smile.rotation.z = Math.PI;
  smile.position.y = 0.025;
  const talk = new Mesh(geo.mouthPill, glowMat);
  talk.visible = false;
  const oh = new Mesh(geo.mouthO, glowMat);
  oh.visible = false;
  mouth.add(smile, talk, oh);
  for (const s of [-1, 1]) {
    const cheek = new Mesh(geo.cheek, cheekMat);
    cheek.position.set(s * fw * 0.33, hh / 2 + spec.faceY - fh * 0.12, front - 0.012);
    headPivot.add(cheek);
  }
  const antenna = new Group();
  antenna.position.set(0, hh - 0.02, 0);
  headPivot.add(antenna);

  let box: Group | null = null;
  if (spec.name === 'pip') {
    part(stemGeo(0.26), cocoa, antenna, [0, 0.13, 0], 0.016);
    const tipMat = toy('#f7b23e');
    tipGlow.push(tipMat);
    part(blob(0.13, 0.13, 0.13, 2, 18, 12), tipMat, antenna, [0, 0.3, 0], 0.018);
  }
  if (spec.name === 'bun') {
    const tipMat = toy('#e2482a');
    tipGlow.push(tipMat);
    for (const s of [-1, 1]) {
      const ear = part(
        blob(0.09, 0.2, 0.2, 2.4, 16, 12),
        tipMat,
        headPivot,
        [s * (hw / 2 + 0.02), hh / 2, 0],
        0.018,
      );
      ear.rotation.z = s * 0.1;
      const arm = new Group();
      arm.rotation.z = -s * 0.42;
      antenna.add(arm);
      part(stemGeo(0.3), cocoa, arm, [0, 0.14, 0], 0.015);
      part(blob(0.08, 0.08, 0.08, 2, 14, 10), tipMat, arm, [0, 0.3, 0], 0.016);
    }
    // A popcorn box in its lap
    box = new Group();
    box.position.set(0, bh * 0.42 + 0.07, bd / 2 + 0.06);
    body.add(box);
    const stripes = canvasTexture(256, 16, (x) => {
      for (let i = 0; i < 16; i++) {
        x.fillStyle = i % 2 ? '#fffaf0' : '#e2482a';
        x.fillRect(i * 16, 0, 16, 16);
      }
    });
    const boxMat = new MeshPhysicalMaterial({ map: stripes, roughness: 0.5, clearcoat: 0.4 });
    kit.toyMats.push(boxMat);
    part(taper(blob(0.3, 0.3, 0.24, 5, 32, 20), 0.15, 0.22), boxMat, box);
    const puff = toy('#fffaf0', 0.6, 0.2);
    const puffGeo = blob(0.09, 0.08, 0.09, 2, 14, 10);
    const puffs: [number, number, number][] = [
      [-0.08, 0.17, 0.02],
      [0.06, 0.18, -0.03],
      [0, 0.2, 0.05],
      [0.1, 0.16, 0.06],
      [-0.04, 0.22, -0.04],
      [-0.11, 0.15, -0.05],
    ];
    for (const p of puffs) part(puffGeo, puff, box, p, 0.014);
    for (const hand of hands) {
      hand.group.position.set(hand.side * 0.21, bh * 0.45 + 0.07, bd / 2 + 0.02);
      hand.base.copy(hand.group.position);
    }
  }
  if (spec.name === 'mo') {
    const stem = part(stemGeo(0.2), cocoa, antenna, [0, 0.08, 0], 0.015);
    stem.rotation.z = 0.05;
    const leafMat = toy('#84ae8b');
    tipGlow.push(leafMat);
    for (const s of [-1, 1]) {
      const leaf = part(
        blob(0.2, 0.06, 0.11, 2.2, 18, 10),
        leafMat,
        antenna,
        [s * 0.1, 0.2, 0],
        0.016,
      );
      leaf.rotation.z = s * 0.45;
    }
  }
  if (spec.name === 'dot') {
    // A springy stem with a marigold ring on top
    const stem = part(stemGeo(0.22), cocoa, antenna, [0, 0.1, 0], 0.015);
    stem.rotation.z = -0.06;
    const tipMat = toy('#f7b23e');
    tipGlow.push(tipMat);
    const ring = part(new TorusGeometry(0.075, 0.03, 12, 28), tipMat, antenna, [0, 0.3, 0], 0.016);
    ring.rotation.y = 0.5;
    for (const s of [-1, 1]) {
      part(
        blob(0.1, 0.1, 0.06, 2, 14, 10),
        cocoa,
        headPivot,
        [s * (hw / 2 + 0.01), hh / 2 + 0.02, 0],
        0.014,
      );
    }
  }

  kit.batchStatic(body);
  kit.batchStatic(headPivot);
  kit.batchStatic(antenna);
  if (box) kit.batchStatic(box);

  return {
    name: spec.name,
    root,
    body,
    headPivot,
    eyes,
    eyesY: eyes.position.y,
    eyeParts,
    mouth,
    smile,
    talk,
    oh,
    hands,
    antenna,
    box,
    size: { bw, bh, bd, hh },
  };
}
