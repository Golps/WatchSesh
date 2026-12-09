// The show on screen: a synthwave drive at dusk, or under the stars after a plot twist.
// Drawn on a 2D canvas so it costs no download. The homepage TV (bots.ts) and the
// demo player (demo/) both play it.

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

export interface Drive {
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
