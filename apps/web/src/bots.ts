// The homepage living room: three toy bots watching a retro TV together.
// Loaded lazily by main.ts after the page is up; the poster behind the canvas
// stays in place when WebGL is missing or the visitor prefers reduced motion.

import {
  BackSide,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Raycaster,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Object3D,
  type Texture,
} from 'three';
import {
  blob,
  BOTS,
  buildFigure,
  canvasTexture,
  clamp,
  INK,
  pick,
  rand,
  spring,
  still,
  toyBox,
  type BotName,
  type Figure,
  type Spring,
} from './bot-kit';
import { AGAIN, HELLO, MOMENTS, NAMES, NOTICE, type Exchange } from './bot-lines';
import { bag, FrameClock, MotionBudget, program } from './bot-program';
import { drawDrive, DRIVE_HEIGHT, type Screen, type Sighting } from './drive';

type Expression = 'normal' | 'happy' | 'wow' | 'sleepy' | 'asleep';
type Gaze = 'tv' | 'camera' | 'kernel' | Bot;

interface Bubble {
  el: HTMLDivElement;
  inner: HTMLSpanElement;
  hideAt: number;
}

interface Bot extends Figure {
  shadow: Mesh;
  shadowSize: [number, number];
  bubble: Bubble;
  headTop: number;
  yaw: Spring;
  pitch: Spring;
  tilt: Spring;
  sway: Spring;
  squash: Spring;
  tiltTarget: number;
  eyeX: number;
  eyeY: number;
  hopY: number;
  hopV: number;
  look: Gaze;
  expr: Expression;
  exprUntil: number;
  talkUntil: number;
  laughUntil: number;
  waveUntil: number;
  /** Taps in a row, and when the last one landed. */
  boops: number;
  boopAt: number;
  nextBlink: number;
  blinkAt: number;
  phase: number;
}

const EDGE = { light: '#1c1712', dark: '#aeb5cc' };
const HEART =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="heart" d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.6 1.2 4.4 2.6.8-1.4 2.3-2.6 4.4-2.6 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21Z"/></svg>';

/** Hops unless already in the air. */
const hop = (bot: Bot, v = 2.3) => {
  if (bot.hopY > 0.001) return;
  bot.hopV = v;
  bot.squash.v -= 2.5;
};

/**
 * The front face of a superellipsoid centred at depth z0, lifted just off its surface,
 * with UVs that stretch a picture across its full outline (rings from the centre out to the rim).
 */
function glassSkin(
  a: number,
  b: number,
  c: number,
  p: number,
  z0: number,
  rings = 28,
  around = 96,
): BufferGeometry {
  const RIM = 0.995;
  const LIFT = 0.004;
  const curve = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / p);
  const positions: number[] = [0, 0, z0 + c + LIFT];
  const uvs: number[] = [0.5, 0.5];
  for (let ring = 1; ring <= rings; ring++) {
    const r = RIM * (ring / rings) ** 0.6;
    for (let i = 0; i < around; i++) {
      const t = (i / around) * Math.PI * 2;
      const x = a * r * curve(Math.cos(t));
      const y = b * r * curve(Math.sin(t));
      const z = c * Math.max(1 - Math.abs(x / a) ** p - Math.abs(y / b) ** p, 0) ** (1 / p);
      // Lift along the surface normal so the picture never dips into the glass at the rim.
      const nx = (Math.sign(x) * Math.abs(x / a) ** (p - 1)) / a;
      const ny = (Math.sign(y) * Math.abs(y / b) ** (p - 1)) / b;
      const nz = Math.abs(z / c) ** (p - 1) / c;
      const len = Math.hypot(nx, ny, nz) || 1;
      positions.push(x + (nx / len) * LIFT, y + (ny / len) * LIFT, z0 + z + (nz / len) * LIFT);
      uvs.push(x / (2 * a) + 0.5, y / (2 * b) + 0.5);
    }
  }
  const index: number[] = [];
  const at = (ring: number, i: number) => 1 + (ring - 1) * around + (i % around);
  for (let i = 0; i < around; i++) index.push(0, at(1, i), at(1, i + 1));
  for (let ring = 1; ring < rings; ring++) {
    for (let i = 0; i < around; i++) {
      index.push(at(ring, i), at(ring + 1, i), at(ring + 1, i + 1));
      index.push(at(ring, i), at(ring + 1, i + 1), at(ring, i + 1));
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  return g;
}

/** A braided retro rug, one per theme, each drawn once. */
const rugTexture = ([outer, pale, deep]: [string, string, string]) =>
  canvasTexture(512, 512, (x) => {
    const rings: [string, number][] = [
      [outer, 22],
      [pale, 30],
      ['#f7b23e', 14],
      [deep, 34],
      [pale, 30],
      ['#e2482a', 12],
      [deep, 34],
      [pale, 40],
      ['#f7b23e', 12],
      [deep, 60],
    ];
    let r = 256;
    for (const [color, width] of rings) {
      x.beginPath();
      x.arc(256, 256, r, 0, Math.PI * 2);
      x.fillStyle = color;
      x.fill();
      x.lineWidth = 2;
      x.strokeStyle = 'rgba(28,23,18,0.18)';
      x.stroke();
      r -= width;
    }
  });

/** Starts the scene in the stage element; leaves the poster alone if WebGL is unavailable. */
export function startBots(stage: HTMLElement): void {
  const canvas = stage.querySelector('canvas');
  const layer = stage.querySelector<HTMLElement>('.bots-bubbles');
  if (!canvas || !layer) return;

  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'low-power',
    });
  } catch {
    return;
  }
  renderer.setClearColor(0x000000, 0);

  const root = document.documentElement;
  const deviceDark = matchMedia('(prefers-color-scheme: dark)');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : deviceDark.matches);

  const scene = new Scene();
  const camera = new PerspectiveCamera(26, 1, 0.1, 60);
  const LOOK = new Vector3(-0.28, 0.6, 0.1);
  const CAM_DIR = new Vector3(-1.1, 2.2, 8).normalize();
  const camBase = new Vector3();

  /* ---------- Materials ---------- */
  const kit = toyBox();
  const { outlineMat, toyMats, toy, part, glassMat, cocoa, tipGlow } = kit;

  /* ---------- Lights ---------- */
  const hemi = new HemisphereLight(0xffffff, 0xffffff, 1);
  const key = new DirectionalLight(0xffffff, 1);
  key.position.set(3.5, 6, 5);
  const rim = new DirectionalLight(0xffffff, 0.5);
  rim.position.set(-4, 3.5, -5);
  const tvLight = new PointLight(0xffffff, 1, 7, 2);
  scene.add(hemi, key, rim, tvLight);

  /* ---------- Soft shadows: cheap radial blobs instead of shadow maps ---------- */
  const shadowTex = canvasTexture(128, 128, (x) => {
    const g = x.createRadialGradient(64, 64, 4, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
  });
  const shadowMat = new MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.2,
  });
  function blobShadow(parent: Object3D, w: number, d: number): Mesh {
    const m = new Mesh(new PlaneGeometry(1, 1), shadowMat);
    m.rotation.x = -Math.PI / 2;
    m.scale.set(w, d, 1);
    m.position.y = 0.012;
    m.renderOrder = 1;
    parent.add(m);
    return m;
  }

  /* ---------- Rug ---------- */
  const rugDay = rugTexture(['#f2a46e', '#f6ead4', '#ecdcc0']);
  const rugNight = rugTexture(['#5b6796', '#6d78a3', '#4d5780']);
  rugDay.anisotropy = 4;
  rugNight.anisotropy = 4;
  const rug = new Group();
  rug.position.set(-0.15, 0, 0.2);
  scene.add(rug);
  const rugMat = new MeshLambertMaterial({ map: rugDay });
  const rugTop = new Mesh(new CircleGeometry(1, 72), rugMat);
  rugTop.rotation.x = -Math.PI / 2;
  rugTop.scale.set(2.35, 1.35, 1);
  rugTop.position.y = 0.006;
  const rugEdgeMat = new MeshBasicMaterial();
  const rugEdge = new Mesh(new CircleGeometry(1, 72), rugEdgeMat);
  rugEdge.rotation.x = -Math.PI / 2;
  rugEdge.scale.set(2.4, 1.4, 1);
  rug.add(rugEdge, rugTop);

  /* ---------- Retro TV with an animated screen ---------- */
  // The glass is about a sixth of the room. One texel per design unit
  // already oversamples this tiny picture, even on a high-density screen.
  const SW = 320;
  const SH = DRIVE_HEIGHT;
  const screenCanvas = document.createElement('canvas');
  screenCanvas.width = SW;
  screenCanvas.height = SH;
  const sctx = screenCanvas.getContext('2d')!;
  const screenTex = new CanvasTexture(screenCanvas);
  screenTex.colorSpace = SRGBColorSpace;
  screenTex.anisotropy = 4;
  const tvGroup = new Group();
  tvGroup.position.set(-1.8, 0, 0.45);
  tvGroup.rotation.y = 0.74;
  scene.add(tvGroup);
  const tv = {
    paused: false,
    night: false,
    flash: 9,
    scroll: 0,
    progress: 0,
    sighting: null as Sighting | null,
    acc: 1,
    light: new Color(),
    screenWorld: new Vector3(),
  };

  const legGeo = blob(0.09, 0.36, 0.09, 2.2, 16, 12);
  for (const [x, z] of [
    [-0.42, 0.24],
    [0.42, 0.24],
    [-0.38, -0.2],
    [0.38, -0.2],
  ] as const) {
    const leg = part(legGeo, cocoa, tvGroup, [x, 0.16, z], 0.02);
    leg.rotation.z = -Math.sign(x) * 0.22;
    leg.rotation.x = Math.sign(z) * 0.15;
  }
  part(blob(1.3, 0.98, 0.86, 4.2), toy('#fffaf0', 0.45, 0.6), tvGroup, [0, 0.8, 0]);
  // The picture is the front of the CRT glass itself: a skin laid over the glass's
  // superellipsoid, |x/a|^p + |y/b|^p + |z/c|^p = 1, out to its rim, so the image
  // bulges and rounds its corners exactly as the glass does.
  const GLASS = { w: 0.98, h: 0.76, d: 0.26, p: 4.5, z: 0.33 };
  part(blob(GLASS.w, GLASS.h, GLASS.d, GLASS.p), glassMat, tvGroup, [-0.1, 0.8, GLASS.z], 0.02);
  const screenGeo = glassSkin(GLASS.w / 2, GLASS.h / 2, GLASS.d / 2, GLASS.p, GLASS.z);
  // Offset toward the camera so the picture never sinks into the glass on low-precision GPUs.
  const screenMat = new MeshBasicMaterial({
    map: screenTex,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const screen = new Mesh(screenGeo, screenMat);
  screen.position.set(-0.1, 0.8, 0);
  tvGroup.add(screen);
  const knobGeo = blob(0.13, 0.13, 0.1, 2.2, 20, 14);
  part(knobGeo, toy('#e2482a'), tvGroup, [0.5, 0.98, 0.42], 0.018);
  part(knobGeo, toy('#f7b23e'), tvGroup, [0.5, 0.75, 0.42], 0.018);
  const grilleGeo = blob(0.12, 0.022, 0.03, 3, 12, 8);
  for (let i = 0; i < 3; i++) part(grilleGeo, cocoa, tvGroup, [0.5, 0.56 - i * 0.05, 0.43], false);
  // Rabbit ears
  part(blob(0.3, 0.12, 0.24, 2.2, 20, 12), cocoa, tvGroup, [0.05, 1.3, -0.02], 0.02);
  const earRodGeo = blob(0.035, 0.72, 0.035, 2.2, 10, 10);
  const earTipGeo = blob(0.09, 0.09, 0.09, 2, 14, 10);
  const earTipMat = toy('#f7b23e');
  tipGlow.push(earTipMat);
  const ears = [-1, 1].map((s) => {
    const arm = new Group();
    arm.position.set(0.05, 1.33, -0.02);
    arm.rotation.z = -s * 0.5;
    tvGroup.add(arm);
    part(earRodGeo, cocoa, arm, [0, 0.36, 0], 0.016);
    part(earTipGeo, earTipMat, arm, [0, 0.73, 0], 0.016);
    return arm;
  });
  kit.batchStatic(tvGroup);
  blobShadow(tvGroup, 1.9, 1.3);

  const TV_SCREEN: Screen = { width: SW, glass: true, pauseCard: '41:07' };
  function drawScreen(time: number): void {
    sctx.save();
    drawDrive(sctx, TV_SCREEN, time, tv);
    sctx.restore();
    screenTex.needsUpdate = true;
  }

  /* ---------- The three bots ---------- */
  const SPOTS: [BotName, [number, number, number]][] = [
    ['pip', [-0.38, 0, 0.42]],
    ['bun', [0.5, 0, -0.32]],
    ['mo', [1.34, 0, 0.34]],
  ];
  function makeBot([name, pos]: (typeof SPOTS)[number]): Bot {
    const figure = buildFigure(kit, BOTS[name]);
    const rootGroup = figure.root;
    rootGroup.position.set(...pos);
    scene.add(rootGroup);
    const { bw, bd, hh } = figure.size;
    const shadowSize: [number, number] = [bw * 1.5, bd * 1.6];
    const shadow = blobShadow(rootGroup, ...shadowSize);
    // Face the TV, but cheat toward the camera so their faces show.
    rootGroup.rotation.y =
      Math.atan2(tvGroup.position.x - pos[0], tvGroup.position.z - pos[2]) * 0.42;

    const el = document.createElement('div');
    el.className = 'bot-bubble';
    const inner = document.createElement('span');
    el.append(inner);
    layer!.append(el);

    const bot: Bot = {
      ...figure,
      shadow,
      shadowSize,
      bubble: { el, inner, hideAt: -1 },
      headTop: hh + 0.32,
      yaw: still(),
      pitch: still(),
      tilt: still(),
      sway: still(),
      squash: still(),
      tiltTarget: 0,
      eyeX: 0,
      eyeY: 0,
      hopY: 0,
      hopV: 0,
      look: 'tv',
      expr: 'normal',
      exprUntil: 0,
      talkUntil: 0,
      laughUntil: 0,
      waveUntil: 0,
      boops: 0,
      boopAt: -9,
      nextBlink: rand(0.5, 3),
      blinkAt: -9,
      phase: Math.random() * 10,
    };
    return bot;
  }
  const bots = SPOTS.map(makeBot);
  const [pip, bun, mo] = bots as [Bot, Bot, Bot];

  /* ---------- A popcorn kernel that occasionally escapes ---------- */
  const kernel = part(
    blob(0.08, 0.07, 0.08, 2, 14, 10),
    toy('#fffaf0', 0.6, 0.2),
    scene,
    [0, -5, 0],
    0.014,
  );
  const GRAVITY = 9;
  const kernelState = {
    live: false,
    v: new Vector3(),
    next: 3,
    floor: 0,
    onLand: null as (() => void) | null,
  };
  /** A kernel hops out of Bun's box and lands back in it. */
  function popKernel(): void {
    if (!bun.box || kernelState.live) return;
    bun.box.getWorldPosition(kernel.position);
    kernel.position.y += 0.2;
    kernelState.floor = kernel.position.y - 0.02;
    kernelState.v.set(rand(-0.25, 0.25), rand(2.4, 3), rand(0, 0.25));
    kernelState.live = true;
    if (bun.look === 'tv') bun.look = 'kernel';
  }
  /** Bun throws a kernel that arrives at `to` after `flight` seconds. */
  function throwKernel(to: Vector3, flight: number, onLand: () => void): void {
    if (!bun.box) return;
    bun.box.getWorldPosition(kernel.position);
    kernel.position.y += 0.2;
    kernelState.v
      .copy(to)
      .sub(kernel.position)
      .divideScalar(flight)
      .add(new Vector3(0, (GRAVITY * flight) / 2, 0));
    kernelState.floor = to.y;
    kernelState.onLand = onLand;
    kernelState.live = true;
  }

  /* ---------- Environment map: a warm studio, built procedurally ---------- */
  const envs = new Map<boolean, Texture>();
  function envFor(dark: boolean): Texture {
    const cached = envs.get(dark);
    if (cached) return cached;
    const s = new Scene();
    const geo = new SphereGeometry(10, 32, 16);
    const top = new Color(dark ? '#39405c' : '#fffaf0');
    const mid = new Color(dark ? '#1c1d24' : '#f6ead4');
    const low = new Color(dark ? '#0a0b0f' : '#ecdcc0');
    const colors: number[] = [];
    const p = geo.attributes.position!;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / 10;
      const c = y > 0 ? mid.clone().lerp(top, y) : mid.clone().lerp(low, -y);
      colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
    s.add(new Mesh(geo, new MeshBasicMaterial({ vertexColors: true, side: BackSide })));
    const panel = (
      w: number,
      h: number,
      [x, y, z]: [number, number, number],
      color: string,
      k: number,
    ) => {
      const m = new Mesh(
        new PlaneGeometry(w, h),
        new MeshBasicMaterial({ color: new Color(color).multiplyScalar(k), side: DoubleSide }),
      );
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      s.add(m);
    };
    panel(7, 4, [4, 6, 6], '#ffffff', dark ? 0.6 : 2.4);
    panel(4, 3, [-7, 1.5, 3], '#f7b23e', dark ? 1.6 : 1.2);
    if (dark) panel(5, 3, [-3, 4, -7], '#8fb6dc', 1.2);
    const pmrem = new PMREMGenerator(renderer);
    const texture = pmrem.fromScene(s, 0.04, 0.1, 100, { size: 64 }).texture;
    pmrem.dispose();
    s.traverse((object) => {
      if (object instanceof Mesh) {
        object.geometry.dispose();
        object.material.dispose();
      }
    });
    envs.set(dark, texture);
    return texture;
  }

  /* ---------- Theme ---------- */
  let tvBase = 1;
  function applyTheme(): void {
    const dark = isDark();
    const edge = dark ? EDGE.dark : EDGE.light;
    outlineMat.color.set(edge);
    rugEdgeMat.color.set(edge);
    shadowMat.color.set(dark ? '#030409' : INK);
    shadowMat.opacity = dark ? 0.5 : 0.2;
    cocoa.color.set(dark ? '#3a4157' : '#3e342a');
    rugMat.map = dark ? rugNight : rugDay;
    if (dark) {
      hemi.color.set('#cdd5ea');
      hemi.groundColor.set('#0a0b0f');
      hemi.intensity = 0.42;
      key.color.set('#f0f3ff');
      key.intensity = 0.4;
      rim.color.set('#8fb6dc');
      rim.intensity = 1.3;
      rugMat.color.set('#a3a8bd');
      tvBase = 10;
    } else {
      hemi.color.set('#fffaf0');
      hemi.groundColor.set('#ecdcc0');
      hemi.intensity = 0.62;
      key.color.set('#fff4e2');
      key.intensity = 0.75;
      rim.color.set('#fffaf0');
      rim.intensity = 0.45;
      rugMat.color.setRGB(1, 1, 1);
      tvBase = 3.5;
    }
    scene.environment = envFor(dark);
    for (const m of toyMats) m.envMapIntensity = dark ? 0.7 : 0.4;
  }

  /* ---------- Pointer: eyes follow the cursor anywhere on the page ---------- */
  const pointer = { x: 0, y: 0, at: -1e9 };
  const ray = new Raycaster();
  const ndc = new Vector2();
  const pointerPlane = new Plane(new Vector3(0, 0, 1), -2.2);
  const pointerWorld = new Vector3();
  let rect = canvas.getBoundingClientRect();
  addEventListener(
    'pointermove',
    (event) => {
      if (!running || event.pointerType === 'touch') return;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      pointer.at = performance.now();
    },
    { passive: true },
  );
  const ndcFrom = (cx: number, cy: number) =>
    ndc.set(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
  // Real controls work with touch, switch access and the keyboard. Their
  // bounds follow the projected resting positions, never the bouncing heads.
  const answer = stage.querySelector<HTMLElement>('.bot-answer')!;
  stage.setAttribute('aria-keyshortcuts', 'P');
  const choices = [null, ...bots].map((bot) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bot-target';
    button.setAttribute('aria-label', bot ? 'Tap ' + NAMES[bot.name] : 'Change TV scene');
    button.setAttribute('aria-describedby', 'bot-keys');
    stage.insertBefore(button, layer);
    button.addEventListener('click', () => {
      if (!playing) {
        playing = true;
        sync();
      }
      if (!running) return;
      interrupt();
      if (bot) {
        boop(bot);
        nextAt = time + rand(3.1, 4.2);
        answer.textContent = NAMES[bot.name] + ' says ' + bot.bubble.inner.textContent;
      } else {
        nextAt = time + television() + rand(1.1, 2.2);
        answer.textContent = 'On TV now, ' + tv.sighting;
      }
    });
    const center = (bot?.root ?? tvGroup).position.clone();
    center.y += bot ? bot.size.bh + 0.22 : 0.81;
    if (bot) center.z += 0.2;
    else center.z += 0.35;
    return { button, center, bot };
  });

  /* ---------- Behaviour ---------- */
  let time = 0;
  const queue: { at: number; fn: () => void }[] = [];
  const later = (delay: number, fn: () => void) => {
    const at = time + delay;
    let i = queue.length;
    while (i && queue[i - 1]!.at > at) i--;
    queue.splice(i, 0, { at, fn });
  };
  let nextAt = 0.9;
  let activeUntil = 0;
  const show = program();
  function interrupt(): void {
    // A tap takes the floor. Cancel stale replies, restore held props and
    // release a scripted pause, including one interrupted midway through.
    queue.length = 0;
    tv.paused = false;
    tv.acc = 1;
    activeUntil = time + 1.8;
    kernelState.onLand = null;
    for (const bot of bots) {
      bot.look = 'tv';
      bot.tiltTarget = 0;
      bot.expr = 'normal';
      bot.waveUntil = bot.laughUntil = bot.talkUntil = 0;
      bot.bubble.hideAt = -1;
      bot.bubble.el.classList.remove('is-on');
    }
  }
  let syncPulse = 0;

  function say(bot: Bot, text: string, duration = 1.6, loud = false): void {
    // A single readable bubble fits even on a folded phone.
    for (const other of bots) {
      if (other === bot || other.bubble.hideAt < 0) continue;
      other.bubble.el.classList.remove('is-on');
      other.bubble.hideAt = -1;
    }
    const { el, inner } = bot.bubble;
    const [before, after] = text.split('{heart}');
    inner.replaceChildren(before ?? '');
    if (after !== undefined) {
      inner.insertAdjacentHTML('beforeend', HEART);
      inner.append(after);
    }
    el.classList.toggle('is-loud', loud);
    el.classList.add('is-on');
    bot.bubble.hideAt = time + duration;
    bot.talkUntil = time + Math.min(duration * 0.7, 1.2);
    if (!loud && !bot.box) bot.waveUntil = time + 0.9;
  }
  const setExpr = (bot: Bot, expr: Expression, duration: number) => {
    bot.expr = expr;
    bot.exprUntil = time + duration;
  };
  const others = (...not: Bot[]) => bots.filter((b) => !not.includes(b));
  const byName = (name: BotName) => bots.find((b) => b.name === name)!;
  const lookAll = (gaze: Gaze) => bots.forEach((b) => (b.look = gaze));
  const say1 = (bot: Bot, draw: () => string, duration?: number, loud?: boolean) =>
    say(bot, draw(), duration, loud);

  /* ---------- Taps ---------- */
  const hello = new Map(bots.map((b) => [b, bag(HELLO[b.name as keyof typeof HELLO])]));
  const notice = new Map(bots.map((b) => [b, bag(NOTICE[b.name as keyof typeof NOTICE])]));
  const repeat = new Map(bots.map((b) => [b, bag(AGAIN[b.name as keyof typeof AGAIN])]));
  let lastTap: Bot | null = null;
  function boop(bot: Bot): void {
    // Quick taps on the same bot build into a little bit of their own.
    const streak = lastTap === bot && time - bot.boopAt < 2.2 ? bot.boops + 1 : 1;
    lastTap = bot;
    bot.boops = streak;
    bot.boopAt = time;
    hop(bot, 2.6 + Math.min(streak - 1, 3) * 0.2);
    bot.look = 'camera';
    if (streak === 1) {
      setExpr(bot, 'happy', 1.4);
      say1(bot, hello.get(bot)!, 1.5);
      if (Math.random() < 0.45) {
        const friend = pick(others(bot));
        later(1.4, () => {
          friend.look = bot;
          say1(friend, notice.get(friend)!, 1.4);
          setExpr(friend, 'happy', 1.2);
        });
        later(2.95, () => {
          if (friend.look === bot) friend.look = 'tv';
        });
      }
    } else {
      say1(bot, repeat.get(bot)!, 1.4);
      // Mo gets drier the more you tap; the others just get happier.
      setExpr(bot, bot === mo && streak >= 3 && streak <= 5 ? 'sleepy' : 'happy', 1.4);
      if (bot === bun && streak % 3 === 0) popKernel();
      if (streak % 5 === 0) {
        syncPulse = 1;
        for (const friend of others(bot)) {
          friend.look = bot;
          later(rand(0.14, 0.5), () => hop(friend, 1.7));
          later(1.7, () => (friend.look = 'tv'));
        }
      }
    }
    later(1.8, () => {
      if (bot.look === 'camera' && time - bot.boopAt >= 1.7) bot.look = 'tv';
    });
  }

  /* ---------- Idle beats: little scenes drawn from shuffled bags so they rarely repeat ---------- */
  const moment = Object.fromEntries(Object.entries(MOMENTS).map(([k, v]) => [k, bag(v)])) as Record<
    keyof typeof MOMENTS,
    () => string
  >;
  function television(): number {
    lastTap = null;
    const { sighting, dialogue } = show.tune();
    tv.sighting = sighting;
    stage.dataset.sighting = sighting;
    tv.progress = 0;
    tv.acc = 1;
    const observer = byName(dialogue.by);
    lookAll('tv');
    setExpr(observer, 'wow', 0.85);
    later(0.55, () => hop(observer, 1.45));
    later(0.75, () => chatBeat(dialogue));
    return 6.6;
  }
  function chatBeat(ex: Exchange): number {
    const speaker = byName(ex.by);
    const listener = byName(ex.to);
    const third = others(speaker, listener)[0]!;
    speaker.look = listener;
    later(0.3, () => say(speaker, ex.say, 1.8));
    later(0.6, () => (listener.look = speaker));
    later(1.0, () => (listener.tiltTarget = 0.14));
    later(2.2, () => {
      say(listener, ex.reply, 1.5);
      setExpr(listener, ex.gasp ? 'wow' : 'happy', 1.6);
      setExpr(speaker, 'happy', 1.2);
      listener.tiltTarget = 0;
      if (ex.gasp) hop(listener, 2);
      if (ex.pulse) syncPulse = 1;
    });
    later(2.6, () => {
      if (Math.random() < 0.5) hop(speaker, 1.6);
    });
    if (!ex.chime) {
      later(4.0, () => lookAll('tv'));
      return 4.4;
    }
    later(2.9, () => (third.look = listener));
    later(3.6, () => {
      say(third, ex.chime!, 1.5);
      setExpr(third, 'happy', 1.4);
      speaker.look = third;
      listener.look = third;
    });
    later(4.4, () => {
      for (const b of [speaker, listener]) b.laughUntil = time + 0.9;
    });
    later(5.6, () => lookAll('tv'));
    return 6;
  }
  function twistBeat(): number {
    tv.flash = 0;
    tv.night = !tv.night;
    const smug = Math.random() < 0.3;
    bots.forEach((b, i) => {
      b.look = 'tv';
      if (smug && b === mo) return;
      later(0.08 + i * 0.07, () => {
        hop(b, 2.7);
        setExpr(b, 'wow', 1.5);
      });
    });
    later(0.25, () => say1(pip, moment.gasp, 1.3, true));
    later(0.4, () => {
      if (!smug) return say1(mo, moment.puzzled, 1.2, true);
      mo.look = pip;
      setExpr(mo, 'happy', 1.4);
      say1(mo, moment.smug, 1.4);
    });
    later(1.8, () => {
      pip.look = mo;
      mo.look = bun;
      bun.look = pip;
      for (const b of bots) {
        setExpr(b, 'happy', 1.9);
        b.laughUntil = time + 1.5;
      }
      say1(bun, moment.laugh, 1.5);
    });
    later(3.8, () => lookAll('tv'));
    return 4.4;
  }
  function pauseBeat(): number {
    const asker = pick([mo, pip]);
    asker.look = 'camera';
    say1(asker, moment.pauseAsk, 1.4);
    later(1.0, () => {
      tv.paused = true;
      tv.acc = 1;
      syncPulse = 1;
      lookAll('tv');
    });
    later(1.5, () => {
      bun.look = asker;
      say1(bun, moment.pauseOk, 1.6);
    });
    later(3.3, () => {
      say1(asker, moment.pauseBack, 1.2);
      asker.look = 'tv';
      hop(asker, 1.8);
    });
    later(3.8, () => {
      tv.paused = false;
      syncPulse = 1;
      lookAll('tv');
    });
    return 4.8;
  }
  const tossTo = bag([pip, mo, pip, mo]);
  function tossBeat(): number {
    const catcher = tossTo();
    const caught = catcher === pip || Math.random() < 0.4;
    bun.look = catcher;
    say1(bun, moment.toss, 1.2);
    later(0.5, () => (catcher.look = bun));
    later(0.7, () => {
      const to = catcher.headPivot.getWorldPosition(new Vector3());
      if (caught) to.y += 0.1;
      else to.set(to.x + 0.45, 0.05, to.z + 0.35);
      catcher.look = 'kernel';
      throwKernel(to, 0.75, () => {
        catcher.look = 'camera';
        if (caught) {
          hop(catcher, 2);
          setExpr(catcher, 'happy', 1.4);
          say1(catcher, moment.caught, 1.3);
        } else {
          setExpr(catcher, 'wow', 1.2);
          say1(catcher, moment.missed, 1.3);
          later(0.6, () => (bun.laughUntil = time + 1));
        }
      });
    });
    later(3.6, () => lookAll('tv'));
    return 4;
  }
  const dozer = bag([mo, bun]);
  function dozeBeat(): number {
    const sleeper = dozer();
    const waker = sleeper === mo ? pip : pick([pip, mo]);
    setExpr(sleeper, 'asleep', 3);
    sleeper.tiltTarget = 0.24;
    later(0.9, () => say(sleeper, 'zzz', 1.6));
    later(1.9, () => {
      waker.look = sleeper;
      say(
        waker,
        pick([`${NAMES[sleeper.name]}?`, `psst, ${NAMES[sleeper.name]}`, 'wake up!']),
        1.3,
      );
    });
    later(3.0, () => {
      sleeper.tiltTarget = 0;
      hop(sleeper, 2.6);
      setExpr(sleeper, 'wow', 0.8);
      sleeper.look = waker;
      say1(sleeper, moment.wake, 1.3);
    });
    later(3.9, () => {
      const third = others(sleeper, waker)[0]!;
      third.look = sleeper;
      setExpr(third, 'happy', 1.2);
      setExpr(waker, 'happy', 1.2);
      third.laughUntil = time + 1;
      waker.laughUntil = time + 1;
    });
    later(5.0, () => lookAll('tv'));
    return 5.4;
  }
  function danceBeat(): number {
    const grump = Math.random() < 0.4;
    say1(pip, moment.dance, 1.3);
    setExpr(pip, 'happy', 3.6);
    later(0.5, () => {
      if (!grump) return;
      mo.look = pip;
      say1(mo, moment.notDancing, 1.2);
    });
    for (const round of [0, 1, 2]) {
      bots.forEach((b, i) => {
        if (grump && b === mo && round === 0) return;
        later(1.0 + round * 0.75 + i * 0.18, () => {
          hop(b, 1.9);
          setExpr(b, 'happy', 1);
        });
      });
    }
    later(3.4, () => {
      pip.look = bun;
      bun.look = mo;
      mo.look = pip;
      for (const b of bots) b.laughUntil = time + 1.1;
    });
    later(4.6, () => lookAll('tv'));
    return 5;
  }
  const greeter = bag(bots);
  function helloBeat(): number {
    const first = greeter();
    const second = pick(others(first));
    const third = others(first, second)[0]!;
    lookAll('camera');
    later(0.1, () => say1(first, hello.get(first)!, 1.3));
    later(1.5, () => say1(second, notice.get(second)!, 1.3));
    later(2.9, () => {
      say1(third, moment.hello, 1.5);
      for (const b of bots) setExpr(b, 'happy', 1.6);
    });
    later(4.5, () => lookAll('tv'));
    return 4.8;
  }
  const games = {
    twist: twistBeat,
    pause: pauseBeat,
    toss: tossBeat,
    doze: dozeBeat,
    dance: danceBeat,
    hello: helloBeat,
  };
  function nextBeat(): void {
    const beat = show.next();
    const duration =
      beat === 'tv' ? television() : beat === 'chat' ? chatBeat(show.exchange()) : games[beat]();
    nextAt = time + duration + rand(1.1, 3.6);
  }

  /* ---------- Per-frame update ---------- */
  const tmp = new Vector3();
  const lift = new Vector3(0, 0.32, 0);
  const camPos = new Vector3();
  const white = new Color(1, 1, 1);
  const tvNight = new Color('#8fb6dc');
  const tvDay = new Color('#f7b23e');
  function gazePoint(bot: Bot, out: Vector3): Vector3 {
    const gaze = bot.look;
    if (gaze === 'tv') return out.copy(tv.screenWorld).lerp(camera.position, 0.16);
    if (gaze === 'camera') return out.copy(camera.position);
    if (gaze === 'kernel') return kernel.getWorldPosition(out);
    return gaze.headPivot.getWorldPosition(out).add(lift);
  }
  const target = new Vector3();
  const eyeTarget = new Vector3();
  function updateBot(bot: Bot, dt: number, pointerOn: boolean): void {
    gazePoint(bot, target);
    eyeTarget.copy(target);
    if (pointerOn) {
      eyeTarget.copy(pointerWorld);
      if (bot.look === 'tv') target.lerp(pointerWorld, 0.28);
    }
    tmp.copy(target);
    bot.root.worldToLocal(tmp);
    const headY = bot.headPivot.position.y + 0.3;
    spring(bot.yaw, clamp(Math.atan2(tmp.x, tmp.z), -1.2, 1.2), 60, 10, dt);
    spring(
      bot.pitch,
      clamp(Math.atan2(tmp.y - headY, Math.hypot(tmp.x, tmp.z)), -0.35, 0.32),
      60,
      10,
      dt,
    );
    const laughing = bot.laughUntil > time;
    spring(bot.tilt, bot.tiltTarget + (laughing ? Math.sin(time * 20) * 0.08 : 0), 80, 9, dt);
    bot.body.rotation.y = bot.yaw.x * 0.28;
    bot.headPivot.rotation.y = bot.yaw.x * 0.72;
    bot.headPivot.rotation.x =
      -bot.pitch.x + (laughing ? Math.abs(Math.sin(time * 18)) * -0.06 : 0);
    bot.headPivot.rotation.z = bot.tilt.x + Math.sin(time * 0.9 + bot.phase) * 0.025;
    // Hop and squash
    if (bot.hopY > 0 || bot.hopV > 0) {
      bot.hopV -= 11 * dt;
      bot.hopY += bot.hopV * dt;
      if (bot.hopY <= 0) {
        bot.hopY = 0;
        bot.squash.v += -bot.hopV * 1.4;
        bot.hopV = 0;
      }
    }
    spring(bot.squash, 0, 140, 9, dt);
    const sq = clamp(bot.squash.x, -0.25, 0.25);
    const breathe = Math.sin(time * 2.1 + bot.phase) * 0.012;
    bot.body.position.y = bot.hopY;
    bot.body.scale.set(1 + sq * 0.5, 1 - sq + breathe, 1 + sq * 0.5);
    bot.body.rotation.z = laughing ? Math.sin(time * 22) * 0.04 : 0;
    const shrink = 1 - bot.hopY * 0.5;
    bot.shadow.scale.set(shrink * bot.shadowSize[0], shrink * bot.shadowSize[1], 1);
    // The antenna wobbles after the head
    spring(bot.sway, -bot.yaw.v * 0.07 + bot.hopV * 0.04, 90, 6, dt);
    bot.antenna.rotation.z = bot.sway.x + Math.sin(time * 1.6 + bot.phase) * 0.05;
    bot.antenna.rotation.x = -bot.hopV * 0.05;
    // Hands
    for (const { group, side, base } of bot.hands) {
      group.position.copy(base);
      if (bot.box) {
        group.position.y += Math.sin(time * 2.1 + bot.phase) * 0.008;
        continue;
      }
      const waving = bot.waveUntil > time && side === 1;
      group.position.y += waving
        ? 0.14 + Math.sin(time * 16) * 0.035
        : Math.sin(time * 2.1 + bot.phase + side) * 0.01;
      if (waving) group.position.z += 0.08;
      if (laughing) group.position.y += Math.abs(Math.sin(time * 18 + side)) * 0.05;
    }
    // Expression and blinking
    if (bot.exprUntil < time) bot.expr = 'normal';
    const happy = bot.expr === 'happy';
    const wow = bot.expr === 'wow';
    const lid = bot.expr === 'asleep' ? 0.12 : bot.expr === 'sleepy' ? 0.45 : 1;
    if (time > bot.nextBlink) {
      bot.blinkAt = time;
      bot.nextBlink = time + (Math.random() < 0.2 ? 0.28 : rand(2, 5.2));
    }
    const bt = (time - bot.blinkAt) / 0.16;
    const blink = bt >= 0 && bt <= 1 ? 1 - 0.92 * Math.sin(Math.PI * bt) : 1;
    // Eyes slide across the face screen toward what they look at
    tmp.copy(eyeTarget);
    bot.headPivot.worldToLocal(tmp);
    tmp.sub(bot.eyes.position);
    const ex = clamp(Math.atan2(tmp.x, Math.max(tmp.z, 0.05)) / 1.1, -1, 1) * 0.065;
    const ey = clamp(Math.atan2(tmp.y, Math.hypot(tmp.x, tmp.z)) / 0.7, -1, 1) * 0.035;
    const k = 1 - Math.exp(-16 * dt);
    bot.eyeX += (ex - bot.eyeX) * k;
    bot.eyeY += (ey - bot.eyeY) * k;
    for (const { pill, arc } of bot.eyeParts) {
      pill.visible = !happy;
      arc.visible = happy;
      pill.scale.set(wow ? 1.25 : 1, (wow ? 1.08 : 1) * Math.min(blink, lid), 1);
    }
    bot.eyes.position.x = bot.eyeX;
    bot.eyes.position.y = bot.eyesY + bot.eyeY;
    bot.mouth.position.x = bot.eyeX * 0.6;
    // Mouth
    const talking = bot.talkUntil > time;
    bot.talk.visible = talking;
    bot.oh.visible = !talking && wow;
    bot.smile.visible = !talking && !wow;
    if (talking)
      bot.talk.scale.set(1, 0.35 + Math.abs(Math.sin(time * 15 + Math.sin(time * 6))) * 0.95, 1);
    bot.smile.scale.setScalar(happy ? 1.3 : 1);
  }

  function update(dt: number): void {
    time += dt;
    if (time >= nextAt) nextBeat();
    while (queue.length && queue[0]!.at <= time) queue.shift()!.fn();
    // The camera drifts a touch with the pointer for depth
    const pointerOn = performance.now() - pointer.at < 3000;
    if (pointerOn) {
      ndcFrom(pointer.x, pointer.y);
      ndc.set(clamp(ndc.x, -2.5, 2.5), clamp(ndc.y, -2.5, 2.5));
      ray.setFromCamera(ndc, camera);
      if (!ray.ray.intersectPlane(pointerPlane, pointerWorld)) pointerWorld.copy(camera.position);
    }
    const dx = pointerOn ? clamp(ndc.x, -1, 1) : 0;
    const dy = pointerOn ? clamp(ndc.y, -1, 1) : 0;
    camPos.set(camBase.x + dx * 0.35, camBase.y + dy * 0.18, camBase.z);
    camera.position.lerp(camPos, 1 - Math.exp(-3 * dt));
    camera.lookAt(LOOK);

    // TV
    if (!tv.paused) {
      tv.scroll += dt * 40;
      tv.flash += dt;
      if (tv.sighting) {
        tv.progress += dt / 6.6;
        if (tv.progress >= 1) {
          tv.sighting = null;
          delete stage.dataset.sighting;
        }
      }
    }
    screen.localToWorld(tv.screenWorld.set(0, 0, GLASS.z + GLASS.d / 2));
    const flash = Math.max(0, 1 - tv.flash / 0.7);
    tv.light.copy(tv.night ? tvNight : tvDay).lerp(white, flash);
    tvLight.color.copy(tv.light);
    const flicker = 1 + Math.sin(time * 13) * Math.sin(time * 3.1) * 0.08;
    tvLight.intensity = tvBase * (tv.paused ? 0.45 : 1) * flicker * (1 + flash * 1.5);
    tmp.set(0, 0, 1.1).applyQuaternion(tvGroup.quaternion);
    tvLight.position.copy(tv.screenWorld).add(tmp);
    ears.forEach((ear, i) => (ear.rotation.x = Math.sin(time * 1.3 + i) * 0.05));

    // A sync pulse lights every antenna tip at once
    syncPulse = Math.max(0, syncPulse - dt * 1.2);
    for (const m of tipGlow) m.emissive.setRGB(1, 0.8, 0.45).multiplyScalar(syncPulse * 0.9);

    // Popcorn kernel
    if (!kernelState.live && time > kernelState.next && bun.talkUntil < time) popKernel();
    if (kernelState.live) {
      kernel.position.addScaledVector(kernelState.v, dt);
      kernel.position.y -= 0.5 * GRAVITY * dt * dt;
      kernelState.v.y -= GRAVITY * dt;
      kernel.rotation.x += dt * 8;
      kernel.rotation.z += dt * 5;
      if (kernel.position.y < kernelState.floor && kernelState.v.y < 0) {
        kernelState.live = false;
        kernel.position.y = -5;
        kernelState.next = time + rand(5, 9);
        const landed = kernelState.onLand;
        kernelState.onLand = null;
        if (landed) landed();
        else if (bun.look === 'kernel') {
          bun.look = 'tv';
          setExpr(bun, 'happy', 0.8);
        }
      }
    }

    for (const bot of bots) updateBot(bot, dt, pointerOn);
  }

  /* ---------- Bubbles follow heads ---------- */
  const projected = new Vector3();
  function placeBubbles(): void {
    const w = rect.width;
    const h = rect.height;
    for (const bot of bots) {
      const bubble = bot.bubble;
      if (bubble.hideAt !== -1 && time > bubble.hideAt) {
        bubble.el.classList.remove('is-on');
        bubble.hideAt = -1;
      }
      if (bubble.hideAt < 0) continue;
      bot.headPivot.getWorldPosition(projected);
      projected.y += bot.headTop;
      projected.project(camera);
      const half = bubble.inner.offsetWidth / 2 + 4;
      const x = clamp(((projected.x + 1) / 2) * w, half, w - half);
      const y = Math.max(((1 - projected.y) / 2) * h, bubble.inner.offsetHeight + 12);
      bubble.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  }

  const clock = new FrameClock();
  const motion = new MotionBudget();
  const constrained = navigator.hardwareConcurrency <= 4;
  let running = false;
  let playing = true;
  let onScreen = false;
  let available = true;
  let sizing = true;
  let themeDirty = true;
  let animation = 0;
  let painted = false;
  let lastPause = false;
  let dirtyRect = true;

  function resize(): void {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (!w || !h) return;
    sizing = false;
    const limit = constrained ? 260_000 : 520_000;
    const ratio = Math.min(devicePixelRatio || 1, 1.6, Math.sqrt(limit / (w * h)));
    renderer.setDrawingBufferSize(w, h, ratio);
    camera.aspect = w / h;
    const vHalf = Math.tan(MathUtils.degToRad(camera.fov / 2));
    const hHalf = vHalf * camera.aspect;
    const distance = Math.max(6.2, 2.85 / hHalf, 1.6 / vHalf);
    camBase.copy(LOOK).addScaledVector(CAM_DIR, distance);
    camera.position.copy(camBase);
    camera.updateProjectionMatrix();
    camera.lookAt(LOOK);
    camera.updateMatrixWorld();
    for (const { button, center, bot } of choices) {
      projected.copy(center).project(camera);
      button.style.left = (projected.x + 1) * 50 + '%';
      button.style.top = (1 - projected.y) * 50 + '%';
      button.style.width = (bot ? 15 : 22) + '%';
      button.style.height = (bot ? 31 : 37) + '%';
    }
    dirtyRect = true;
  }

  function tick(stamp: number): void {
    if (!running) return;
    const moving =
      time < activeUntil ||
      stamp - pointer.at < 450 ||
      kernelState.live ||
      bots.some(
        (bot) =>
          bot.hopY > 0 ||
          bot.hopV > 0 ||
          bot.talkUntil > time ||
          bot.waveUntil > time ||
          bot.laughUntil > time ||
          Math.abs(bot.yaw.v) > 0.3,
      );
    const fps = motion.target(stamp, moving);
    const dt = clock.take(stamp, fps);
    if (dt) {
      if (sizing) resize();
      if (dirtyRect) {
        rect = canvas!.getBoundingClientRect();
        dirtyRect = false;
      }
      if (themeDirty) {
        applyTheme();
        themeDirty = false;
      }
      // Substep springs after a late frame, but only render and upload once.
      const steps = Math.ceil(dt / 0.034);
      for (let i = 0; i < steps; i++) update(dt / steps);
      // The TV is a separate canvas texture. Keep uploads below the scene rate.
      const period = 1 / (fps === 60 && !constrained ? 30 : 15);
      tv.acc += dt;
      if (tv.paused !== lastPause || (!tv.paused && tv.acc >= period)) {
        tv.acc %= period;
        lastPause = tv.paused;
        drawScreen(tv.scroll / 40);
      }
      renderer.render(scene, camera);
      placeBubbles();
      if (!painted) {
        painted = true;
        stage.classList.add('is-live');
        if (!playing) return sync();
      }
    }
    animation = requestAnimationFrame(tick);
  }
  function sync(): void {
    const allowed = !calm.matches && available;
    if (!allowed) {
      stage.classList.remove('is-live');
      painted = false;
    }
    const want = allowed && !document.hidden && onScreen && (playing || !painted);
    if (running === want) return;
    running = want;
    if (want) {
      dirtyRect = true;
      motion.reset();
      clock.reset(performance.now());
      animation = requestAnimationFrame(tick);
    } else {
      cancelAnimationFrame(animation);
      pointer.at = -1e9;
    }
  }
  // Only handle the shortcut while a robot or the TV has focus.
  stage.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'p' || event.repeat || event.defaultPrevented) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    playing = !playing;
    answer.textContent = playing ? 'Robots playing' : 'Robots paused';
    sync();
  });
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    available = false;
    sync();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    available = true;
    envs.clear();
    themeDirty = sizing = true;
    tv.acc = 1;
    sync();
  });
  new ResizeObserver(() => {
    sizing = true;
  }).observe(stage);
  new IntersectionObserver(([entry]) => {
    onScreen = !!entry?.isIntersecting;
    sync();
  }).observe(stage);
  document.addEventListener('visibilitychange', sync);
  calm.addEventListener('change', sync);
  const themeChanged = () => {
    themeDirty = true;
  };
  deviceDark.addEventListener('change', themeChanged);
  new MutationObserver(themeChanged).observe(root, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  addEventListener(
    'scroll',
    () => {
      dirtyRect = true;
    },
    { passive: true },
  );
}
