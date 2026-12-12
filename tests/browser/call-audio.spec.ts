import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import type { Frame } from '@playwright/test';
import { fixtureOrigin, hostCurrentVideo, roomKey, saveSettings, withExtension } from './extension';
import { PLAYERS, servePlayer } from './players';

// A local WebRTC peer speaks the SFU signalling protocol and echoes the fake
// microphone. The extension captures, publishes, receives and plays real Opus.
test('Chrome can send and hear a voice inside the watch page, mute, and leave', async () => {
  test.setTimeout(65000);
  // Headless Chromium's default microphone can be silent. Feed a repeating
  // synthetic voiced sound so inbound energy proves delivery beyond RTP headers.
  const rate = 48000;
  const wave = Buffer.alloc(44 + rate * 2);
  wave.write('RIFF');
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24);
  wave.writeUInt32LE(rate * 2, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write('data', 36);
  wave.writeUInt32LE(rate * 2, 40);
  for (let i = 0; i < rate; i++) {
    const t = i / rate;
    const phase = 2 * Math.PI * 180 * t + 3 * Math.sin(2 * Math.PI * 3 * t);
    wave.writeInt16LE(Math.round(9000 * (Math.sin(phase) + 0.5 * Math.sin(3 * phase))), 44 + i * 2);
  }
  const microphone = test.info().outputPath('synthetic-voice.wav');
  await writeFile(microphone, wave);
  await withExtension(
    async (context, id) => {
      context.setDefaultTimeout(6500);
      const player = PLAYERS.find((each) => each.id === 'netflix')!;
      await servePlayer(context, player);
      const helper = await context.newPage();
      await helper.goto(`chrome-extension://${id}/popup.html`);
      await helper.locator('body').click({ position: { x: 1, y: 1 } });
      const relay = await helper.evaluateHandle(() => {
        const pc = new RTCPeerConnection({ iceServers: [] });
        pc.ontrack = ({ track }) => {
          const audio = document.createElement('audio');
          audio.srcObject = new MediaStream([track]);
          document.body.append(audio);
          void audio.play().catch(() => {});
        };
        return pc;
      });
      const base = fixtureOrigin();
      let callDocument: Frame | null = null;
      // Cloudflare is ICE-lite. This stand-in is a full browser peer, so give
      // it the local candidates that a second browser needs for loopback ICE.
      let published = false;
      let muted = false;
      await context.route(base + '/parties/rooms/*/call/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        let result: unknown = {};
        if (path.endsWith('/generate-ice-servers')) {
          callDocument = route.request().frame();
          await callDocument.evaluate(() => {
            const native = window.RTCPeerConnection;
            window.RTCPeerConnection = class extends native {
              constructor(config?: RTCConfiguration) {
                super(config);
                Object.assign(window, { testPeer: this });
              }
            };
            const NativeAudio = window.Audio;
            window.Audio = class extends NativeAudio {
              constructor(src?: string) {
                super(src);
                Object.assign(window, { testAudio: this });
              }
            };
          });
          result = { iceServers: [] };
        } else if (path.endsWith('/sessions/new')) result = { sessionId: 'local-session' };
        else if (path.endsWith('/state')) {
          const state = route.request().postDataJSON();
          published = !!state?.audio;
          muted = state?.muted ?? false;
        } else if (path.endsWith('/tracks/new')) {
          const request = route.request().postDataJSON();
          if (request.sessionDescription && callDocument) {
            await callDocument.waitForFunction(
              () =>
                (window as Window & { testPeer?: RTCPeerConnection }).testPeer
                  ?.iceGatheringState === 'complete',
              undefined,
              { timeout: 4000, polling: 50 },
            );
            request.sessionDescription = await callDocument.evaluate(() =>
              (
                window as Window & { testPeer: RTCPeerConnection }
              ).testPeer.localDescription!.toJSON(),
            );
          }
          result = await relay.evaluate(
            async (
              pc,
              body: {
                tracks: Array<{ mid?: string; trackName: string; sessionId?: string }>;
                sessionDescription?: RTCSessionDescriptionInit;
              },
            ) => {
              let outgoing: RTCRtpTransceiver | undefined;
              if (body.sessionDescription) {
                await pc.setRemoteDescription(body.sessionDescription);
                await pc.setLocalDescription(await pc.createAnswer());
              } else {
                outgoing = pc.addTransceiver(pc.getReceivers()[0]!.track, {
                  direction: 'sendonly',
                });
                await pc.setLocalDescription(await pc.createOffer());
              }
              if (pc.iceGatheringState !== 'complete')
                await new Promise<void>((resolve) => {
                  const check = () => {
                    if (pc.iceGatheringState === 'complete') {
                      pc.removeEventListener('icegatheringstatechange', check);
                      resolve();
                    }
                  };
                  pc.addEventListener('icegatheringstatechange', check);
                  check();
                });
              return {
                tracks: body.tracks.map((track) => ({ ...track, mid: outgoing?.mid ?? track.mid })),
                sessionDescription: pc.localDescription!.toJSON(),
                requiresImmediateRenegotiation: !!outgoing,
              };
            },
            request,
          );
        } else if (path.endsWith('/renegotiate')) {
          await relay.evaluate(
            (pc, sdp) => pc.setRemoteDescription(sdp),
            route.request().postDataJSON().sessionDescription,
          );
        }
        await route.fulfill({ json: result });
      });
      await saveSettings(context, id, { name: 'Voice viewer' });
      const page = await context.newPage();
      await page.goto(player.watchUrl);
      await page.locator('video').evaluate((el: HTMLVideoElement) => el.play());
      await page.getByRole('button', { name: 'Watch together', exact: true }).click();
      await hostCurrentVideo(page, 'Voice viewer');
      const chat = page.frameLocator('iframe[src*="chat.html"]');
      await chat.getByRole('button', { name: 'Join voice', exact: true }).click({ timeout: 40000 });
      const call = chat.frameLocator('iframe[src*="call.html"]');
      const mute = call.getByRole('button', { name: 'Mute', exact: true });
      await expect(mute).toHaveText('Mic on');
      await expect(call.getByRole('button', { name: 'Turn camera on' })).toHaveText('Video off');
      await expect(call.getByRole('button', { name: 'Leave call' })).toHaveText('Hang up');
      await expect.poll(() => published, { timeout: 15000 }).toBe(true);
      // One real echo track and up to eight additional silent callers.
      const roster = await helper.evaluateHandle(async (key) => {
        const storage = (
          globalThis as unknown as {
            chrome: {
              storage: {
                local: {
                  get(
                    key: string,
                  ): Promise<Record<string, { room: { members: Array<Record<string, unknown>> } }>>;
                  set(data: unknown): Promise<void>;
                };
              };
            };
          }
        ).chrome.storage.local;
        const sesh = (await storage.get(key))[key]!;
        const guest = {
          ...sesh.room.members[0],
          id: 'guest',
          name: 'guest',
          dropped: false,
          call: {
            audio: { sessionId: 'remote-session', trackName: 'voice' },
            video: null,
            muted: false,
          },
        };
        return async (count: number) => {
          const silent = Array.from({ length: count - 2 }, (_, i) => ({
            ...guest,
            id: `silent-${i}`,
            name: `Caller ${i + 3}`,
            call: { muted: true, audio: null, video: null },
          }));
          const members = [...sesh.room.members, guest, ...silent];
          await storage.set({ [key]: { ...sesh, room: { ...sesh.room, members } } });
        };
      }, roomKey());
      await roster.evaluate((show) => show(2));
      const energy = () =>
        relay.evaluate(async (pc) => {
          const stats = await pc.getStats();
          return (
            [...stats.values()].find((s) => s.type === 'inbound-rtp' && s.kind === 'audio')
              ?.totalAudioEnergy ?? 0
          );
        });
      await expect.poll(energy, { timeout: 10000 }).toBeGreaterThan(0);
      // The remote tile lights from the received audio track, independently of
      // the local microphone meter. Chromium may require an explicit audio tap.
      const unlock = call.getByRole('button', { name: 'Enable call audio' });
      if (await unlock.isVisible()) await unlock.click();
      await expect
        .poll(() => call.locator('.tile.speaking').filter({ hasText: 'guest' }).count(), {
          timeout: 10000,
        })
        .toBe(1);
      await expect(unlock).toBeHidden();
      await expect
        .poll(() =>
          callDocument?.evaluate(() => {
            const audio = (window as Window & { testAudio?: HTMLAudioElement }).testAudio;
            return audio && !audio.paused && audio.currentTime > 0;
          }),
        )
        .toBe(true);
      // Paging changes the visible cameras, never the voice connections.
      await roster.evaluate((show) => show(10));
      const pages = call.getByRole('group', { name: 'Call pages' });
      const next = pages.getByRole('button', { name: 'Next call page' });
      const tiles = call.locator('.tile');
      await expect(call.getByText('10 in call')).toBeVisible();
      await expect(tiles).toHaveCount(4);
      await next.click();
      await expect(pages).toHaveText('2 / 3');
      await expect(tiles.first()).toContainText('Caller 5');
      await expect(call.locator('.speaker')).toContainText('guest');
      await next.click();
      await expect(pages).toHaveText('3 / 3');
      await expect(tiles).toHaveCount(2);
      await expect(tiles.last()).toContainText('Caller 10');
      await call.getByRole('button', { name: 'Volume for each person' }).click();
      const voices = call.getByRole('region', { name: 'What you hear' });
      await expect(voices.getByRole('slider')).toHaveCount(9);
      await voices.getByRole('button', { name: 'Mute Caller 10' }).click();
      await expect(voices.getByRole('slider', { name: 'Caller 10 volume' })).toHaveValue('0');
      await call.getByRole('button', { name: 'Hide volume' }).click();
      await next.click();
      await expect(pages).toHaveText('1 / 3');
      await pages.getByRole('button', { name: 'Previous call page' }).click();
      await expect(pages).toHaveText('3 / 3');
      await roster.evaluate((show) => show(5));
      await expect(pages).toHaveText('2 / 2');
      await expect(tiles).toHaveCount(1);
      await roster.evaluate((show) => show(2));
      await expect(pages).toBeHidden();
      await expect(tiles).toHaveCount(2);
      await expect(call.locator('.tile.speaking').filter({ hasText: 'guest' })).toBeVisible();
      await roster.dispose();
      await page.bringToFront();
      await page.locator(player.player).evaluate((element) => element.requestFullscreen());
      await expect(chat.locator('.call-region')).toHaveClass(/ready/);
      await mute.click();
      await expect.poll(() => muted).toBe(true);
      await expect(call.getByRole('button', { name: 'Unmute' })).toHaveText('Muted');
      await page.evaluate(() => document.exitFullscreen());
      await call.getByRole('button', { name: 'Unmute', exact: true }).click();
      await expect.poll(() => muted).toBe(false);
      await call.getByRole('button', { name: 'Leave call' }).click();
      await expect.poll(() => published).toBe(false);
      await relay.evaluate((pc) => pc.close());
    },
    {
      args: [
        '--use-file-for-fake-audio-capture=' + microphone,
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--allow-loopback-in-peer-connection',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
      ],
    },
  );
});
