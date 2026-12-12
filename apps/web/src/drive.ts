// The show on screen: a synthwave drive at dusk, or under the stars after a plot twist.
// Drawn on the homepage TV without downloading any extra media.

const INK = '#1c1712';

const DAY = {
  sky: ['#3a1d2a', '#e2482a', '#f7b23e'],
  sun: ['#fff4c2', '#f7b23e', '#e2482a'],
  hills: ['#9c2f1b', '#5a1f17'],
  ground: '#2a1410',
  grid: '#f7b23e',
};
const NIGHT = {
  sky: ['#0b1026', '#24305e', '#8fb6dc'],
  sun: ['#fffaf0', '#cfe0f2', '#8fb6dc'],
  hills: ['#1d2a52', '#121a38'],
  ground: '#0a0d1f',
  grid: '#f3a3a0',
};

/** The picture is drawn this many units tall; its width follows the screen's shape. */
export const DRIVE_HEIGHT = 248;
const HORIZON = 132;

export type Sighting =
  | 'comet'
  | 'balloon'
  | 'ufo'
  | 'birds'
  | 'rainbow'
  | 'plane'
  | 'fireworks'
  | 'cloud'
  | 'kite'
  | 'blimp';

export interface Drive {
  sighting?: Sighting | null;
  /** Fraction of this appearance, from 0 to 1. */
  progress?: number;
  night: boolean;
  /** How far the road has rolled; advance it while the show plays. */
  scroll: number;
  paused: boolean;
  /** Seconds since the last plot twist; the screen flashes white just after one. */
  flash: number;
}

export interface Screen {
  /** Units wide; the picture is always DRIVE_HEIGHT tall. */
  width: number;
  /** Scanlines, vignette and glare, for a CRT. */
  glass: boolean;
  /** While paused, a pause card with this clock time; null leaves pausing to the caller. */
  pauseCard: string | null;
}

export function roundRect(
  x: CanvasRenderingContext2D,
  rx: number,
  ry: number,
  w: number,
  h: number,
  r: number,
): void {
  if (x.roundRect) x.roundRect(rx, ry, w, h, r);
  else x.rect(rx, ry, w, h);
}

const starsFor = new Map<number, (readonly [number, number, number])[]>();
function stars(width: number) {
  let list = starsFor.get(width);
  if (!list) {
    list = Array.from(
      { length: Math.round(34 * (width / 320)) },
      (_, i) => [(i * 97 + 13) % width, (i * 53 + 5) % (HORIZON - 30), i] as const,
    );
    starsFor.set(width, list);
  }
  return list;
}

const CREAM = '#fff9dc';
const GOLD = '#ffc64d';
const RED = '#fa563c';
const ICE = '#8be4fa';
const rainbow = [RED, GOLD, '#87e2b1', ICE, '#c29cfb'];
const shapes = new Map<string, Path2D>();

/** Only literal paths below are cached. Moving a drawing never rebuilds it. */
function paint(x: CanvasRenderingContext2D, path: string, fill: string, edge = INK): void {
  let shape = shapes.get(path);
  if (!shape) {
    shape = new Path2D(path);
    shapes.set(path, shape);
  }
  if (fill) {
    x.fillStyle = fill;
    x.fill(shape);
  }
  if (edge) {
    x.strokeStyle = edge;
    x.stroke(shape);
  }
}

/** The caller owns the clock. Pausing the picture also holds every wing and spark. */
function sighting(x: CanvasRenderingContext2D, width: number, kind: Sighting, p: number): void {
  if (!(p > 0 && p < 1)) return;
  x.save();
  x.lineJoin = 'round';
  x.lineCap = 'round';
  x.lineWidth = 3;
  x.globalAlpha = Math.min(1, p * 9, (1 - p) * 9);
  const sweep = (width + 40) * p - 20;
  const turn = p * Math.PI * 2;
  const sway = Math.sin(turn);
  switch (kind) {
    case 'comet':
      x.translate(sweep, 18 + p * 72);
      x.rotate(0.24);
      paint(x, 'M0 -10 Q-40 -12 -126 3 Q-50 0 0 11Z', GOLD, '');
      paint(x, 'M-24 -15 L-77 -14 M-38 13 L-91 12', '', ICE);
      paint(x, 'M0 -24 Q4 -4 23 0 Q4 4 0 24 Q-4 4 -23 0 Q-4 -4 0 -24Z', CREAM);
      break;
    case 'balloon':
      x.translate(width * (0.3 + 0.36 * p), 118 - 98 * p + 4 * sway);
      x.rotate(0.09 * sway);
      paint(x, 'M-11 17 L-6 37 H6 L11 17', '', INK);
      paint(x, 'M-10 32 H10 L8 44 H-8Z', GOLD);
      paint(x, 'M-10 23 C-68 -48 68 -48 10 23Z', RED);
      paint(x, 'M-4 22 C-27 -43 27 -43 4 22Z', CREAM, '');
      break;
    case 'ufo': {
      const hover = Math.sin(Math.PI * p);
      x.translate(width / 2 + (0.5 - p) ** 3 * width * 4, 46 + 7 * Math.sin(3 * turn));
      x.rotate(0.15 * sway);
      const beam = 40 * hover * hover;
      x.beginPath();
      x.moveTo(0, 4);
      x.lineTo(beam, 118);
      x.lineTo(-beam, 118);
      x.fillStyle = 'rgba(159,255,209,0.45)';
      x.fill();
      paint(x, 'M-21 0 C-20 -34 20 -34 21 0Z', ICE);
      paint(x, 'M-12 -10 Q-9 -17 -4 -17', '', CREAM);
      paint(x, 'M-43 2 Q0 -20 43 2 Q36 16 0 16 Q-36 16 -43 2Z', CREAM);
      paint(x, 'M-38 5 Q0 -3 38 5 Q25 17 0 16 Q-25 17 -38 5Z', '#524570');
      x.fillStyle = GOLD;
      for (let i = -1; i <= 1; i++) x.fillRect(20 * i - 4, 6, 8, 5);
      break;
    }
    case 'birds':
      for (let i = -1; i <= 1; i++) {
        const cx = sweep - Math.abs(i) * 42;
        const cy = 51 + i * 23 + 7 * sway;
        const wing = 8 * Math.sin(turn * 4 + i) - 4;
        x.beginPath();
        x.moveTo(cx - 18, cy + wing);
        x.quadraticCurveTo(cx - 7, cy + wing * 0.6 - 7, cx, cy);
        x.quadraticCurveTo(cx + 7, cy + wing * 0.6 - 7, cx + 18, cy + wing);
        x.lineWidth = 8;
        x.strokeStyle = INK;
        x.stroke();
        x.lineWidth = 4;
        x.strokeStyle = CREAM;
        x.stroke();
      }
      break;
    case 'rainbow':
      x.lineWidth = 10;
      for (let i = 0; i < rainbow.length; i++) {
        x.strokeStyle = rainbow[i]!;
        x.beginPath();
        x.arc(width / 2, 127, 106 - 9 * i, Math.PI, Math.PI * (1 + Math.min(1, p * 2.6)));
        x.stroke();
      }
      break;
    case 'plane':
      x.translate(sweep, 75 - p * 49 + 5 * sway);
      x.rotate(-0.17 + 0.08 * Math.cos(turn));
      paint(x, 'M-44 5 H-148 M-58 13 H-98', '', CREAM);
      paint(x, 'M-7 -4 L-21 -24 H-6 L15 -4Z', RED);
      paint(x, 'M-34 5 L-42 -17 H-29 L-18 -8 H25 Q45 0 25 9 H-13Z', CREAM);
      paint(x, 'M-4 2 L-24 23 H-5 L15 2Z', GOLD);
      x.fillStyle = INK;
      x.fillRect(15, -5, 10, 7);
      x.scale(1, 0.78 + 0.22 * Math.cos(turn * 8));
      paint(x, 'M39 -15 V15', '', CREAM);
      break;
    case 'fireworks':
      for (let i = 0; i < 3; i++) {
        const age = (p - i * 0.25) * 2;
        if (age <= 0 || age >= 1) continue;
        x.save();
        x.translate(width * (i === 0 ? 0.24 : i === 1 ? 0.76 : 0.48), 42 + 31 * age ** 2);
        x.globalAlpha *= Math.sin(age * Math.PI);
        x.strokeStyle = i === 0 ? GOLD : i === 1 ? ICE : CREAM;
        x.lineWidth = 5;
        const radius = 49 * (1 - (1 - age) ** 3);
        x.beginPath();
        for (let j = 0; j < 10; j++) {
          const angle = (j * Math.PI) / 5;
          const dx = radius * Math.sin(angle);
          const dy = radius * Math.cos(angle);
          x.moveTo(dx * age, dy * age);
          x.lineTo(dx, dy);
        }
        x.stroke();
        x.restore();
      }
      break;
    case 'cloud':
      x.translate(width - sweep, 51 + 5 * sway);
      paint(
        x,
        'M-31 15 A15 15 0 0 1 -30 -15 A23 23 0 0 1 15 -18 Q30 -23 33 -10 A13 13 0 0 1 33 16Z',
        CREAM,
      );
      paint(x, 'M-29 9 H25 Q39 9 40 -1', '', '#b9dfef');
      break;
    case 'kite':
      x.translate(width * (0.27 + p * 0.46) + 17 * sway, 45 + 9 * Math.sin(2 * turn));
      x.rotate(0.3 + 0.21 * sway);
      paint(x, 'M0 24 Q-19 45 3 60 T0 103', '', CREAM);
      paint(x, 'M-21 37 L-4 47 V34 L-21 46Z M-1 67 L16 75 V62 L-1 78Z', RED);
      paint(x, 'M0 -26 L24 -6 L0 30 L-24 -6Z', GOLD);
      paint(x, 'M0 -26 V-6 H24Z M0 -6 H-24 L0 30Z', RED);
      break;
    case 'blimp':
      x.translate(width - sweep, 48 + 7 * sway);
      x.rotate(0.06 * sway);
      paint(x, 'M-18 10 H13 V27 H-14Z', ICE);
      paint(x, 'M25 0 L50 -25 V25Z', RED);
      paint(x, 'M43 0 C-62 -71 -84 66 43 0Z', GOLD);
      paint(x, 'M-43 -1 Q-27 16 37 0 Q-23 6 -40 -7Z', CREAM, '');
      break;
  }
  x.restore();
}

/**
 * Draws one frame of the show; the caller scales the context to its canvas.
 */
export function drawDrive(
  x: CanvasRenderingContext2D,
  screen: Screen,
  time: number,
  drive: Drive,
): void {
  const SW = screen.width;
  const SH = DRIVE_HEIGHT;
  const c = drive.night ? NIGHT : DAY;
  x.clearRect(0, 0, SW, SH);

  // Sky
  const sky = x.createLinearGradient(0, 0, 0, HORIZON);
  sky.addColorStop(0, c.sky[0]!);
  sky.addColorStop(0.62, c.sky[1]!);
  sky.addColorStop(1, c.sky[2]!);
  x.fillStyle = sky;
  x.fillRect(0, 0, SW, HORIZON);
  x.fillStyle = '#fffaf0';
  for (const [sx, sy, i] of stars(SW)) {
    x.globalAlpha = (drive.night ? 0.5 : 0.18) + 0.4 * (0.5 + 0.5 * Math.sin(time * 2.6 + i * 1.7));
    x.fillRect(sx, sy, i % 3 ? 1.6 : 2.6, i % 3 ? 1.6 : 2.6);
  }
  x.globalAlpha = 1;

  // A striped sun sitting on the horizon, with a soft halo
  const sunX = SW / 2;
  const sunY = HORIZON - 6;
  const halo = x.createRadialGradient(sunX, sunY, 30, sunX, sunY, 110);
  halo.addColorStop(0, drive.night ? 'rgba(207,224,242,0.35)' : 'rgba(255,214,120,0.45)');
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = halo;
  x.fillRect(0, 0, SW, HORIZON);
  x.save();
  x.beginPath();
  x.arc(sunX, sunY, 54, Math.PI, 0);
  x.clip();
  const sun = x.createLinearGradient(0, sunY - 54, 0, sunY);
  sun.addColorStop(0, c.sun[0]!);
  sun.addColorStop(0.5, c.sun[1]!);
  sun.addColorStop(1, c.sun[2]!);
  x.fillStyle = sun;
  x.fillRect(sunX - 54, sunY - 54, 108, 54);
  // Slats drift down through the sun
  x.globalCompositeOperation = 'destination-out';
  const drift = (time * 6) % 9;
  for (let y = sunY - 30 + drift; y < sunY; y += 9)
    x.fillRect(sunX - 60, y, 120, 1.2 + (y - (sunY - 30)) * 0.12);
  x.restore();

  if (drive.sighting) sighting(x, SW, drive.sighting, drive.progress ?? 0);

  // Two ranges of hills, sliding at different speeds
  const range = (base: number, amp: number, len: number, speed: number, color: string) => {
    x.fillStyle = color;
    x.beginPath();
    x.moveTo(0, HORIZON + 1);
    for (let px = 0; px <= SW + 6; px += 6) {
      const t = px + drive.scroll * speed;
      const peak = Math.abs(Math.sin(t / len)) * amp + Math.sin(t / (len * 0.37)) * amp * 0.25;
      x.lineTo(px, base - peak);
    }
    x.lineTo(SW, HORIZON + 1);
    x.closePath();
    x.fill();
  };
  range(HORIZON, 26, 52, 0.12, c.hills[0]!);
  range(HORIZON, 14, 30, 0.3, c.hills[1]!);

  // Ground with a perspective grid racing toward us
  x.fillStyle = c.ground;
  x.fillRect(0, HORIZON, SW, SH - HORIZON);
  x.strokeStyle = c.grid;
  x.lineWidth = 1.2;
  x.globalAlpha = 0.85;
  x.beginPath();
  const fan = Math.ceil(SW / 2 / 64) + 10;
  for (let i = -fan; i <= fan; i++) {
    x.moveTo(sunX + i * 6, HORIZON);
    x.lineTo(sunX + i * 64, SH);
  }
  const phase = (drive.scroll * 0.045) % 1;
  for (let i = 0; i < 12; i++) {
    const z = (i + 1 - phase) / 12;
    const y = HORIZON + (SH - HORIZON) * z * z;
    x.moveTo(0, y);
    x.lineTo(SW, y);
  }
  x.stroke();
  x.globalAlpha = 1;
  const glow = x.createLinearGradient(0, HORIZON, 0, HORIZON + 26);
  glow.addColorStop(0, drive.night ? 'rgba(143,182,220,0.55)' : 'rgba(247,178,62,0.6)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = glow;
  x.fillRect(0, HORIZON, SW, 26);

  // The road and its dashes
  x.fillStyle = drive.night ? '#14193a' : '#3a1d17';
  x.beginPath();
  x.moveTo(sunX - 4, HORIZON);
  x.lineTo(sunX + 4, HORIZON);
  x.lineTo(sunX + 96, SH);
  x.lineTo(sunX - 96, SH);
  x.closePath();
  x.fill();
  x.fillStyle = '#fffaf0';
  for (let i = 0; i < 8; i++) {
    const z0 = ((i + phase * 2) % 8) / 8;
    const z1 = Math.min(1, z0 + 0.05);
    const y0 = HORIZON + (SH - HORIZON) * z0 * z0;
    const y1 = HORIZON + (SH - HORIZON) * z1 * z1;
    const w0 = 0.6 + z0 * 3.2;
    const w1 = 0.6 + z1 * 3.2;
    x.beginPath();
    x.moveTo(sunX - w0, y0);
    x.lineTo(sunX + w0, y0);
    x.lineTo(sunX + w1, y1);
    x.lineTo(sunX - w1, y1);
    x.closePath();
    x.fill();
  }

  // A little convertible cruising away from us, swaying in its lane
  const carX = sunX + Math.sin(time * 0.7) * 14;
  const carY = 196 + Math.abs(Math.sin(time * 9)) * (drive.paused ? 0 : 0.8);
  x.fillStyle = 'rgba(0,0,0,0.35)';
  x.beginPath();
  x.ellipse(carX, carY + 26, 44, 5, 0, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = INK;
  roundRect(x, carX - 36, carY + 12, 14, 14, 4);
  roundRect(x, carX + 22, carY + 12, 14, 14, 4);
  x.fill();
  x.fillStyle = '#e2482a';
  x.beginPath();
  roundRect(x, carX - 42, carY, 84, 22, 9);
  x.fill();
  x.fillStyle = '#fffaf0';
  x.beginPath();
  roundRect(x, carX - 26, carY - 12, 52, 14, 6);
  x.fill();
  x.fillStyle = '#8fb6dc';
  x.beginPath();
  roundRect(x, carX - 21, carY - 9, 42, 8, 4);
  x.fill();
  x.fillStyle = INK;
  x.fillRect(carX - 14, carY + 9, 28, 6);
  // Tail lights glow
  for (const s of [-1, 1]) {
    const lx = carX + s * 31;
    const lg = x.createRadialGradient(lx, carY + 7, 1, lx, carY + 7, 14);
    lg.addColorStop(0, 'rgba(255,240,200,1)');
    lg.addColorStop(0.3, 'rgba(255,90,60,0.9)');
    lg.addColorStop(1, 'rgba(255,60,40,0)');
    x.fillStyle = lg;
    x.fillRect(lx - 14, carY - 7, 28, 28);
  }

  if (drive.paused && screen.pauseCard !== null) {
    x.fillStyle = 'rgba(28,23,18,0.55)';
    x.fillRect(0, 0, SW, SH);
    x.fillStyle = '#fffaf0';
    x.beginPath();
    roundRect(x, sunX - 28, 70, 20, 66, 6);
    roundRect(x, sunX + 8, 70, 20, 66, 6);
    x.fill();
    x.font = '700 22px Allo, system-ui, sans-serif';
    x.textAlign = 'center';
    x.fillText(screen.pauseCard, SW / 2, 176);
  }
  if (screen.glass) {
    // Scanlines, vignette and glass glare
    x.fillStyle = 'rgba(0,0,0,0.08)';
    for (let y = (time * 30) % 3; y < SH; y += 3) x.fillRect(0, y, SW, 1);
    const vignette = x.createRadialGradient(SW / 2, SH / 2, 80, SW / 2, SH / 2, 215);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,0.42)');
    x.fillStyle = vignette;
    x.fillRect(0, 0, SW, SH);
    x.fillStyle = 'rgba(255,255,255,0.08)';
    x.beginPath();
    x.moveTo(30, 0);
    x.lineTo(120, 0);
    x.lineTo(40, SH);
    x.lineTo(-50, SH);
    x.closePath();
    x.fill();
  }
  if (drive.flash < 0.6) {
    x.fillStyle = `rgba(255,250,240,${1 - drive.flash / 0.6})`;
    x.fillRect(0, 0, SW, SH);
  }
}
