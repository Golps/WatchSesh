import { expect } from '@playwright/test';
import { hostCurrentVideo, saveSettings, withExtension } from '../extension';
import { media, servePlayer, type Player } from './index';

/** Two independently installed extensions follow the same room and play real footage. */
export async function checkSharedPlayback(player: Player): Promise<void> {
  const options = { args: ['--autoplay-policy=no-user-gesture-required'] };
  const destination = player.guestUrl ?? player.watchUrl;
  await withExtension(async (host, hostId) => {
    await saveSettings(host, hostId, { name: 'Host' });
    await servePlayer(host, player);
    const first = await host.newPage();
    await first.goto(player.watchUrl);
    await first.locator('video').evaluate(async (video: HTMLVideoElement) => {
      await video.play();
      video.pause();
    });
    await first.evaluate(() => window.fixture.controls(true));
    await first.locator(player.controls).getByRole('button', { name: 'Watch together' }).click();
    const lobby = await hostCurrentVideo(first, 'Host');
    await expect(lobby.locator('#connect-panel')).toHaveAttribute('data-state', 'connected', {
      timeout: 20_000,
    });
    await withExtension(async (guest, guestId) => {
      await saveSettings(guest, guestId, { name: 'Guest' });
      await servePlayer(guest, { ...player, pages: new URL(destination).origin + '/**' });
      const second = await guest.newPage();
      await second.goto(lobby.url());
      await expect(second).toHaveURL(destination, { timeout: 20_000 });
      await expect(lobby.locator('#members li')).toHaveCount(2);
      const both = (paused: boolean, target: number) =>
        expect
          .poll(
            async () => {
              const [a, b] = await Promise.all([media(first), media(second)]);
              return (
                [a, b].every((v) => v.playable && v.paused === paused && v.pos >= target) &&
                Math.abs(a.pos - b.pos) < 0.6
              );
            },
            { timeout: 15_000, message: `Both videos reach ${target}s with paused=${paused}` },
          )
          .toBe(true);
      await both(true, 0);
      await lobby.bringToFront();
      const before = (await media(first)).pos;
      await lobby.locator('[data-control="forward"]').click();
      await both(true, before + 9.5);
      const target = (await media(first)).pos;
      expect(target).toBeLessThan(before + 10.5);
      if (player.id === 'netflix') {
        // Netflix only accepts seeks through its player session, in milliseconds.
        for (const page of [first, second]) {
          const ms = await page.locator('video').getAttribute('data-session-seek');
          expect(Math.abs(Number(ms) / 1000 - target)).toBeLessThan(0.5);
        }
      }
      await second.reload();
      await both(true, target - 0.5);
      const toggle = lobby.locator('[data-control="toggle"]');
      await expect(toggle).toHaveAccessibleName('Play for everyone');
      await toggle.click();
      await both(false, target + 0.5);

      if (player.id !== 'netflix' && player.id !== 'youtube') {
        // These services use the shared HTML5 adapter. Deliver the old player's
        // pause before the animation frame that normally finds the replacement.
        await second.bringToFront();
        const position = await second.locator('video').evaluate((old: HTMLVideoElement) => {
          const at = old.currentTime;
          old.replaceWith(old.cloneNode(false));
          old.pause();
          old.dispatchEvent(new Event('pause'));
          return at;
        });
        await both(false, position + 0.6);
        await lobby.bringToFront();
      }
      await expect(toggle).toHaveAccessibleName('Pause for everyone');
      await toggle.click();
      await both(true, target + 0.4);

      if (player.id === 'hulu') {
        await second.bringToFront();
        const pausedAt = (await media(first)).pos;
        await second.locator('#content-video-player').evaluate((old: HTMLVideoElement) => {
          const next = old.cloneNode(false) as HTMLVideoElement;
          next.removeAttribute('id');
          next.className = 'content-video-player';
          next.style.visibility = 'hidden';
          // Both #web-player-app and a nested .Player match the Hulu player.
          const inner = document.createElement('div');
          inner.className = 'Player';
          old.after(inner);
          inner.append(next);
        });
        const standby = second.locator('video.content-video-player');
        await expect
          .poll(() => standby.evaluate((v: HTMLVideoElement) => v.readyState))
          .toBeGreaterThanOrEqual(2);
        expect(await standby.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeLessThan(1);
        // Switch only styles after both decoders have loaded. No player event or
        // room command should be necessary to align the newly visible video.
        await standby.evaluate(async (v: HTMLVideoElement) => {
          // Let the observer finish handling the earlier insertion.
          await new Promise<void>((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          );
          document.getElementById('content-video-player')!.style.visibility = 'hidden';
          v.style.visibility = 'visible';
        });
        await expect
          .poll(() =>
            standby.evaluate(
              (v: HTMLVideoElement, pos) =>
                v.paused && !v.seeking && Math.abs(v.currentTime - pos) < 0.6,
              pausedAt,
            ),
          )
          .toBe(true);
      }
    }, options);
  }, options);
}
