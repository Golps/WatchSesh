// Keep a fixed baseline and cover a different reproducible range on every CI build.
// An explicit starting seed always takes precedence for a local replay.
export function playbackSeeds(area: 'ROOM' | 'SYNC', baseline: number, extra: number): number[] {
  const start = process.env[`WATCHSESH_${area}_SEED`];
  const count = process.env[`WATCHSESH_${area}_SEEDS`];
  const first = Number(start ?? 1);
  const size = Number(count ?? (start === undefined ? baseline : 1));
  if (!Number.isSafeInteger(first) || first < 0 || first > 0xffff_ffff)
    throw new Error('Use a 32-bit unsigned starting seed.');
  if (!Number.isSafeInteger(size) || size < 1) throw new Error('Use a positive seed count.');
  const seeds = Array.from({ length: size }, (_, i) => (first + i) >>> 0);
  const sha = process.env['GITHUB_SHA'];
  if (start === undefined && count === undefined && sha && /^[a-f0-9]{40}$/i.test(sha)) {
    const offset = Number.parseInt(sha.slice(0, 8), 16);
    for (let i = 0; i < extra; i++) seeds.push((offset + i) >>> 0);
  }
  return seeds;
}
