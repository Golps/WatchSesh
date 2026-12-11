// "Your room, in sync": a looping demo of a sesh, played by the extension's real
// chat and call UI. The generated people play the session participants; this script plays the
// background (the room and its chat), the show, and a pointer for "you".
// Loaded by main.ts once the showcase is near the screen.

import type { RoomView } from '@watchsesh/shared';
import type { BotName } from '../bot-kit';
import { dockWidthFor } from '../../../extension/src/overlay/geometry';
import { installHost, type CallFeed } from './host';
import { DemoPlayback } from './playback';
import { stillCams } from './still-cams';

const CODE = 'SUNSET';
const ME = 'pip';
const NAMES: Record<BotName, string> = { pip: 'Maya', bun: 'Alex', mo: 'Emma', dot: 'Ravi' };
/** The demo plays at one of these sizes, in CSS pixels before scaling: a laptop's
 * browser window, or a phone's stacked view with the chat under the show. */
const WIDE = { width: 1280, height: 800 };
const STACKED = { width: 420, height: 740 };
const at = () => Date.now();
/** The film: Tears of Steel (CC BY 3.0, Blender Foundation). The clip is a stretch of it. */
const SHOW = { title: 'Tears of Steel', length: 12 * 60 + 14 };
/** Where the clip begins in the film, in seconds. */
const FILM_OFFSET = 477;
const CLIP = { start: 0 };
/** When, in the clip, the giant robot crashes in: the moment everyone reacts to. */
const BIG_MOMENT = 17.1;

export async function startShowcase(stage: HTMLElement): Promise<void> {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  const deviceDark = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : deviceDark.matches);

  /* ---------- The browser stand-in the chat and call frames run against ---------- */
  const feed: CallFeed = { me: null, members: [], speaking: [] };
  const feedListeners = new Set<() => void>();
  const publishFeed = () => feedListeners.forEach((listener) => listener());
  const browser = installHost(
    async (type, data) => {
      if (type === 'sesh:chat') say(ME, (data as { text: string }).text);
      return undefined;
    },
    {
      read: () => feed,
      watch: (listener) => {
        feedListeners.add(listener);
        return () => feedListeners.delete(listener);
      },
    },
  );

  // The extension's own background modules, writing to the stand-in storage.
  const [{ updateSesh, emptySesh }, chatLog, { describeRoomChange }, { createCams }] =
    await Promise.all([
      import('../../../extension/src/sesh/state'),
      import('../../../extension/src/sesh/chat-log'),
      import('../../../extension/src/sesh/room-activity'),
      import('./people-cams'),
    ]);

  // The browser wants a tap before it starts a video (iOS in Low Power Mode).
  const tap = stage.querySelector<HTMLButtonElement>('.demo-tap')!;
  const motion = stage.querySelector<HTMLButtonElement>('.demo-motion')!;
  let userPaused = false;
  const needsTap = () => {
    if (!userPaused && !stage.classList.contains('is-static')) {
      tap.hidden = false;
      motion.hidden = true;
    }
  };
  let made: Awaited<ReturnType<typeof createCams>> | null = null;
  try {
    made = await createCams(['pip', 'bun', 'mo', 'dot'], isDark(), needsTap);
  } catch {
    // WebGL/canvas capture is optional: the real chat still renders below.
  }
  const { cams, frame: paintCams, theme: themeCams } = made ?? stillCams();

  /* ---------- Stage ---------- */
  const viewport = stage.querySelector<HTMLElement>('.demo-viewport')!;
  const box = stage.querySelector<HTMLElement>('.demo-stage')!;
  const video = stage.querySelector<HTMLVideoElement>('.demo-show')!;
  const track = stage.querySelector<HTMLElement>('.demo-track i')!;
  const clock = stage.querySelector<HTMLElement>('.demo-time')!;
  const playIcon = stage.querySelector<HTMLElement>('.demo-play')!;
  const flashIcon = stage.querySelector<HTMLElement>('.demo-flash')!;
  const cursor = stage.querySelector<HTMLElement>('.demo-cursor')!;
  const chatFrame = stage.querySelector<HTMLIFrameElement>('.demo-chat')!;
  const status = stage.querySelector<HTMLElement>('.demo-status')!;
  const stopped = new AbortController();
  function staticPreview(message: string): void {
    stopped.abort();
    made?.setActive(false);
    motion.hidden = true;
    tap.hidden = true;
    video.pause();
    stage.classList.add('is-static');
    status.textContent = message;
    status.hidden = false;
    playIcon.classList.add('is-paused');
    cursor.classList.remove('is-on');
  }
  const playback = new DemoPlayback(
    video,
    FILM_OFFSET,
    () => {
      tap.hidden = true;
      staticPreview('Playback unavailable · Room preview');
    },
    needsTap,
  );
  tap.addEventListener('click', () => {
    tap.hidden = true;
    motion.hidden = false;
    motion.focus({ preventScroll: true });
    // Both start inside the tap, which is what lets the browser play them.
    playback.tapToPlay();
    made?.tapToPlay();
  });

  // The stage keeps its layout and scales to fit, so nothing is ever cropped.
  let STAGE = WIDE;
  box.style.setProperty('--dock', `${dockWidthFor(WIDE.width)}px`);
  function fit(): void {
    const stacked = viewport.closest('.window')!.clientWidth < 600;
    viewport.classList.toggle('is-stacked', stacked);
    STAGE = stacked ? STACKED : WIDE;
    box.style.transform = `scale(${viewport.clientWidth / STAGE.width})`;
  }
  new ResizeObserver(fit).observe(viewport);
  fit();

  /* ---------- Room state, written the way the background writes it ---------- */
  let room: RoomView;
  function member(id: BotName, onCamera = false) {
    return {
      id,
      name: NAMES[id],
      avatar: cams[id].avatar,
      avatarColor: null,
      joinedAt: at(),
      wait: null,
      dropped: false,
      call: onCamera
        ? {
            audio: { sessionId: id, trackName: 'mic' },
            video: { sessionId: id, trackName: 'cam' },
            muted: false,
          }
        : null,
    };
  }
  async function setRoom(change: (room: RoomView) => RoomView): Promise<void> {
    const next = { ...change(room), rev: room.rev + 1 };
    await chatLog.appendActivity(CODE, describeRoomChange(room, next, ME));
    room = next;
    await updateSesh((state) => ({ ...state, room: next }));
    syncFeed();
  }
  function join(id: BotName): Promise<void> {
    return setRoom((r) => ({ ...r, members: [...r.members, member(id)] }));
  }
  function goOnVideo(id: BotName): Promise<void> {
    return setRoom((r) => ({
      ...r,
      members: r.members.map((m) => (m.id === id ? member(id, true) : m)),
    }));
  }
  function setPlaying(by: BotName, playing: boolean): Promise<void> {
    room = { ...room, timeline: { ...room.timeline, pos: playback.position, at: at() } };
    return setRoom((r) => ({
      ...r,
      timeline: {
        ...r.timeline,
        seq: r.timeline.seq + 1,
        pos: playback.position,
        at: at(),
        rate: playing ? 1 : 0,
        by,
      },
    }));
  }
  let lineId = 0;
  function say(id: BotName, text: string): void {
    void chatLog.appendChatLine(CODE, {
      id: `line-${++lineId}`,
      from: id,
      name: NAMES[id],
      text,
      at: at(),
    });
    if (id !== ME) cams[id].talk(Math.min(2.2, 0.6 + text.length * 0.06));
  }

  // Who is on video, for the call frame: the bots with a camera on, once "you" joined.
  let inCall = false;
  function syncFeed(): void {
    feed.me = inCall ? { id: ME, name: NAMES.pip, video: cams.pip.track } : null;
    feed.members = inCall
      ? room.members
          .filter((m) => m.id !== ME && m.call?.video)
          .map((m) => ({ id: m.id, name: m.name, video: cams[m.id as BotName].track }))
      : [];
    publishFeed();
  }
  // The chat joins a call by saving the person's intent to.
  browser.storage.local.onChanged.addListener((changes) => {
    const intent = changes['watchsesh-call-intent'];
    if (!intent) return;
    inCall = !!intent.newValue;
    syncFeed();
  });
  // Talking lights the speaker's ring in the call.
  function speak(id: BotName, seconds: number): void {
    cams[id].talk(seconds);
    feed.speaking = [...feed.speaking.filter((each) => each !== id), id];
    publishFeed();
    later(seconds, () => {
      feed.speaking = feed.speaking.filter((each) => each !== id);
      publishFeed();
    });
  }

  /* ---------- Time: everything runs on one clock that stops off screen ---------- */
  let time = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const later = (seconds: number, fn: () => void) => timers.push({ at: time + seconds, fn });
  const wait = (seconds: number) =>
    new Promise<void>((resolve, reject) => {
      if (stopped.signal.aborted) return reject(stopped.signal.reason);
      const abort = () => reject(stopped.signal.reason);
      stopped.signal.addEventListener('abort', abort, { once: true });
      later(seconds, () => {
        stopped.signal.removeEventListener('abort', abort);
        resolve();
      });
    });

  /* ---------- "You": a pointer that uses the real chat ---------- */
  const chatDoc = () => chatFrame.contentDocument;
  async function pointAt(
    find: () => Element | null | undefined,
    press = true,
  ): Promise<HTMLElement | null> {
    const target = find() as HTMLElement | null | undefined;
    if (!target) return null;
    const frameBox = chatFrame.getBoundingClientRect();
    const stageBox = box.getBoundingClientRect();
    const scale = stageBox.width / STAGE.width;
    const r = target.getBoundingClientRect();
    const x = (frameBox.left - stageBox.left) / scale + r.left + r.width / 2;
    const y = (frameBox.top - stageBox.top) / scale + r.top + r.height / 2;
    cursor.classList.add('is-on');
    cursor.style.translate = `${x}px ${y}px`;
    await wait(0.75);
    if (press) {
      // The control under the pointer sinks the way a real press does.
      cursor.classList.add('is-pressing');
      target.classList.add('pressed');
      await wait(0.14);
      cursor.classList.remove('is-pressing');
      target.classList.remove('pressed');
    }
    return target;
  }
  async function typeMessage(text: string): Promise<void> {
    const input = (await pointAt(() =>
      chatDoc()?.querySelector('.composer input'),
    )) as HTMLInputElement | null;
    if (!input) return;
    for (let i = 1; i <= text.length; i++) {
      input.value = text.slice(0, i);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(0.055 + Math.random() * 0.05);
    }
    await wait(0.3);
    input.form?.requestSubmit();
  }

  /* ---------- The show ---------- */
  // Buffering and failed autoplay never advance a cue past the actual film.
  async function filmReaches(seconds: number): Promise<void> {
    while (!playback.reached(seconds)) await wait(0.04);
  }
  function paintClock(): void {
    const pos = playback.position;
    track.style.width = `${(pos / SHOW.length) * 100}%`;
    const m = Math.floor(pos / 60);
    clock.textContent = `${m}:${String(Math.floor(pos % 60)).padStart(2, '0')}`;
  }
  function setShowPaused(paused: boolean): void {
    playIcon.classList.toggle('is-paused', paused);
    playback.setPaused(paused);
  }

  /* ---------- The sesh, from the top ---------- */
  async function reset(): Promise<void> {
    inCall = false;
    feed.speaking = [];
    room = {
      rev: 1,
      code: CODE,
      service: 'youtube',
      createdAt: at(),
      control: 'everyone',
      hostId: ME,
      members: [member('pip'), member('bun')],
      timeline: {
        seq: 1,
        mediaId: 'tears-of-steel',
        title: SHOW.title,
        pos: CLIP.start + FILM_OFFSET,
        at: at(),
        rate: 1,
        hold: false,
        by: ME,
      },
    };
    await playback.seek(CLIP.start);
    setShowPaused(false);
    await browser.storage.local.set({ 'watchsesh-call-intent': null });
    syncFeed();
    await chatLog.clearChatLog();
    await chatLog.startChatLog(CODE);
    await updateSesh(() => ({
      ...emptySesh,
      link: 'live',
      membership: { code: CODE, memberId: ME, token: 'demo' },
      room,
    }));
    await chatLog.appendChatLine(CODE, {
      id: 'hello-1',
      from: 'bun',
      name: 'Alex',
      text: 'this is SO good 🍿',
      at: at() - 40_000,
    });
    await chatLog.appendChatLine(CODE, {
      id: 'hello-2',
      from: ME,
      name: 'Maya',
      text: 'told you',
      at: at() - 30_000,
    });
  }

  async function play(): Promise<void> {
    await wait(1.2);
    say('bun', 'the robots look so real');
    cams.bun.laugh(1.2);
    await wait(2);
    await join('mo');
    await wait(0.8);
    say('mo', 'hiii sorry I’m late');
    cams.mo.wave(1.2);
    await wait(1.8);
    say('mo', 'video? 🎥');
    await wait(0.6);
    await goOnVideo('mo');
    await wait(1.4);
    // The demo opts into video explicitly, just like the extension.
    await pointAt(() => chatDoc()?.querySelector('[data-action="join-video"]'));
    (chatDoc()?.querySelector('[data-action="join-video"]') as HTMLElement | null)?.click();
    cursor.classList.remove('is-on');
    await wait(1);
    speak('mo', 1.6);
    cams.mo.lookUp(2);
    await wait(0.6);
    await goOnVideo('bun');
    cams.bun.wave(1);
    speak('bun', 1.2);
    await wait(2);
    await join('dot');
    await wait(0.7);
    say('dot', 'made it!! what did I miss');
    await wait(1);
    await goOnVideo('dot');
    cams.dot.wave(1.4);
    speak('dot', 1.4);
    await wait(1.4);
    // The big moment in the film: everyone reacts at once, on video
    await filmReaches(BIG_MOMENT);
    for (const [i, id] of (['pip', 'bun', 'mo', 'dot'] as const).entries()) {
      later(0.08 + i * 0.09, () => {
        cams[id].feel('wow', 1.8);
        cams[id].hop();
      });
    }
    await wait(0.9);
    say('bun', 'WAIT');
    speak('bun', 0.8);
    await wait(0.7);
    say('dot', 'NO WAY');
    speak('dot', 0.8);
    await wait(1.4);
    // Mo pauses, and the whole room pauses with them
    await setPlaying('mo', false);
    setShowPaused(true);
    flashIcon.classList.remove('is-on');
    void flashIcon.offsetWidth;
    flashIcon.classList.add('is-on');
    speak('mo', 1.8);
    cams.mo.lookUp(3);
    await wait(1.4);
    say('mo', 'ok who saw that coming');
    cams.pip.laugh(1);
    cams.bun.laugh(1.4);
    await wait(1.4);
    await typeMessage('not me 😭 rewind?');
    await wait(1.6);
    // Bun really rewinds to before the crash, then the same moment plays again.
    const rewindTo = BIG_MOMENT - 3;
    await playback.seek(rewindTo);
    await setRoom((r) => ({
      ...r,
      timeline: {
        ...r.timeline,
        seq: r.timeline.seq + 1,
        pos: playback.position,
        at: at(),
        by: 'bun',
      },
    }));
    paintClock();
    status.textContent = 'Rewound to 8:11';
    status.hidden = false;
    await wait(1);
    status.hidden = true;
    await setPlaying('bun', true);
    setShowPaused(false);
    await filmReaches(BIG_MOMENT);
    for (const id of ['pip', 'bun', 'mo', 'dot'] as const) {
      cams[id].feel('wow', 1.5);
      cams[id].hop();
    }
    for (const id of ['pip', 'bun', 'mo', 'dot'] as const) cams[id].feel('happy', 1.2);
    await wait(4);
  }

  /* ---------- Run loop: only while on screen, visible, and motion is welcome ---------- */
  let running = false;
  let onScreen = false;
  let last = 0;
  let animationFrame = 0;
  function tick(): void {
    if (!running) return;
    const now = performance.now();
    // The script keeps real time through a slow frame; motion steps stay small.
    const elapsed = Math.min(0.25, (now - last) / 1000);
    const dt = Math.min(0.05, elapsed);
    last = now;
    playback.update(elapsed);
    if (stopped.signal.aborted) return;
    if (playback.advancing) time += elapsed;
    timers.sort((a, b) => a.at - b.at);
    while (timers.length && timers[0]!.at <= time) timers.shift()!.fn();
    paintCams(dt);
    paintClock();
    animationFrame = requestAnimationFrame(tick);
  }
  function sync(): void {
    const want =
      !userPaused && !stopped.signal.aborted && !calm.matches && !document.hidden && onScreen;
    made?.setActive(want);
    if (want && !running) {
      running = true;
      last = performance.now();
      animationFrame = requestAnimationFrame(tick);
      playback.setActive(true);
    } else if (!want) {
      running = false;
      cancelAnimationFrame(animationFrame);
      playback.setActive(false);
    }
  }

  function applyTheme(): void {
    const dark = isDark();
    void browser.storage.local.set({ theme: dark ? 'dark' : 'light' });
    themeCams(dark);
  }
  applyTheme();
  new MutationObserver(applyTheme).observe(root, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  deviceDark.addEventListener('change', applyTheme);

  await browser.storage.local.set({ name: 'Maya', 'watchsesh-chat-open': true });
  await reset();

  // The chat frame learns how it sits on the page, as the extension's watch page tells it.
  const place = () =>
    chatFrame.contentWindow?.postMessage(
      {
        source: 'watchsesh-page',
        controlled: true,
        docked: true,
        watchPage: true,
        playRefused: false,
      },
      '*',
    );
  chatFrame.addEventListener('load', place);
  chatFrame.src = '/demo/chat.html';
  await new Promise((resolve) => chatFrame.addEventListener('load', resolve, { once: true }));
  place();
  paintClock();
  if (!made || calm.matches) {
    staticPreview(!made ? 'Room preview · Animation unavailable' : 'Room preview · Reduced motion');
    return;
  }

  try {
    // This short, lazy-loaded clip is kept locally seekable: the host ignores
    // Range requests, which Safari needs to stream a video. No movie/clock
    // advances before it is available. A phone on a slow connection needs
    // its time for the whole clip, so the wait is generous.
    const response = await fetch(video.dataset.src!, {
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error('Demo film unavailable');
    video.src = URL.createObjectURL(await response.blob());
  } catch {
    staticPreview('Playback unavailable · Room preview');
    return;
  }

  new IntersectionObserver(([entry]) => {
    onScreen = !!entry?.isIntersecting;
    sync();
  }).observe(stage);
  document.addEventListener('visibilitychange', sync);
  const updateMotion = (): void => {
    motion.hidden = calm.matches || !tap.hidden || stopped.signal.aborted;
    sync();
  };
  updateMotion();
  calm.addEventListener('change', updateMotion);
  motion.addEventListener('click', () => {
    userPaused = !userPaused;
    motion.textContent = userPaused ? 'Resume demo' : 'Pause demo';
    sync();
  });
  stage.classList.add('is-live');

  try {
    for (;;) {
      await play();
      stage.classList.add('is-resetting');
      await wait(0.5);
      await reset();
      await wait(0.2);
      stage.classList.remove('is-resetting');
    }
  } catch (error) {
    if (!stopped.signal.aborted) throw error;
    timers.length = 0;
    stage.classList.remove('is-resetting');
  }
}
