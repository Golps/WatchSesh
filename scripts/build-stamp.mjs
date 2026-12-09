import { execFileSync } from 'node:child_process';

/** Only an unchanged checkout may claim a commit; other builds are explicitly local. */
export function buildStamp(cwd = process.cwd()) {
  try {
    const changed = execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (changed) return { commit: 'local', time: 0 };
    const [commit, time] = execFileSync('git', ['log', '-1', '--format=%h %ct'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .trim()
      .split(' ');
    return { commit, time: Number(time) };
  } catch {
    return { commit: 'local', time: 0 };
  }
}
