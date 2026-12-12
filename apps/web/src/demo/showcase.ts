// Local watch party. The real extension frames consume real room views, with
// an in-memory browser and prerecorded camera tracks instead of a server.
import { DROP_OUT_AFTER, PLAYER_LIMIT, type ChatLine, type RoomView } from '@watchsesh/shared';
import type { BotName } from '../bot-kit';
import { dockWidthFor } from '../../../extension/src/overlay/geometry';
import {
  postPlacement,
  readGesture,
  readLayout,
} from '../../../extension/src/overlay/frame-messages';
import { installHost, type CallFeed } from './host';
import { DemoPlayback } from './playback';
import { stillCams } from './still-cams';
import { DemoScenarios, type DemoAction } from './scenarios';

const CODE = 'DEMO';
const ME = 'pip';
const NAMES: Record<BotName, string> = { pip: 'Maya', bun: 'Alex', mo: 'Emma', dot: 'Ravi' };
const PEOPLE = ['pip', 'bun', 'mo', 'dot'] as const;
// The excerpt starts at 7:57 in Tears of Steel (CC BY 3.0, Blender Foundation).
const OFFSET = 477;
const IMPACT = 17.1;

export async function startShowcase(stage: HTMLElement): Promise<void> {
  const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
    stage.querySelector<T>(selector)!;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  const deviceDark = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : deviceDark.matches);
  const video = find<HTMLVideoElement>('.demo-show');
  const chat = find<HTMLIFrameElement>('.demo-chat');
  const box = find('.demo-stage');
  const status = find('.demo-status');
  const note = find('.demo-event');
  const tap = find<HTMLButtonElement>('.demo-tap');
  const motion = find<HTMLButtonElement>('.demo-motion');
  const restart = find<HTMLButtonElement>('.demo-restart');
  const scrub = find<HTMLInputElement>('.demo-track');
  const clock = find('.demo-time');
  const play = find<HTMLButtonElement>('.demo-play');
  const reveal = find<HTMLButtonElement>('.demo-open');
  const controls = find('.demo-controls');
  const tools = find('.demo-tools');
  const buttons = [...stage.querySelectorAll<HTMLButtonElement>('[data-case]')];
  const feed: CallFeed = { me: null, members: [], speaking: [] };
  const listeners = new Set<() => void>();
  const publishFeed = () => listeners.forEach((fn) => fn());
  const browser = installHost(handleMessage, {
    read: () => feed,
    watch: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  // Install the in-memory host before importing anything that uses extension storage.
  const [{ updateSesh, emptySesh }, chatLog, { describeRoomChange }] = await Promise.all([
    import('../../../extension/src/sesh/state'),
    import('../../../extension/src/sesh/chat-log'),
    import('../../../extension/src/sesh/room-activity'),
  ]);
  const scenarios = new DemoScenarios();
  let room: RoomView;
  let inCall = false;
  let callChosen = false;
  let lineId = 0;
  let started = false;
  let frozen = false;
  let visible = false;
  let running = false;
  let closed = false;
  let filmUrl = '';
  let animation = 0;
  let last = 0;
  let now = Date.now();
  let lastFrame = 0;
  let clipTime = 0;
  let seeking = false;
  let seekVersion = 0;
  let dragging = false;
  let desiredPlay = true;
  const timers: { due: number; run: () => void }[] = [];
  const schedule = (ms: number, run: () => void) => timers.push({ due: now + ms, run });
  const active = new Map<string, number>();
  const announced = new Set<string>();

  function needsTap(): void {
    if (closed || frozen) return;
    tap.hidden = false;
    motion.hidden = true;
    sync();
  }
  let made: Awaited<ReturnType<typeof import('./people-cams').createCams>> | null = null;
  if (!calm.matches) {
    try {
      const { createCams } = await import('./people-cams');
      made = await createCams(PEOPLE, isDark(), needsTap);
    } catch {
      // Keep the movie, controls and chat usable without canvas capture.
    }
  }
  const cameras = made ?? stillCams();
  const { cams } = cameras;
  const playback = new DemoPlayback(video, OFFSET, unavailable, needsTap);
  function unavailable(): void {
    if (closed) return;
    closed = true;
    sync();
    cameras.dispose();
    if (filmUrl) URL.revokeObjectURL(filmUrl);
    motion.hidden = tap.hidden = controls.hidden = tools.hidden = true;
    restart.hidden = false;
    restart.textContent = 'Reload page';
    status.textContent = 'Playback unavailable · Room preview';
    status.hidden = false;
  }

  function syncFeed(): void {
    feed.me = inCall ? { id: ME, name: NAMES.pip, video: cams.pip.track } : null;
    feed.members = inCall
      ? room.members
          .filter((m) => m.id !== ME && m.call?.video && !m.dropped && !offline(m.id))
          .map((m) => ({ id: m.id, name: m.name, video: cams[m.id as BotName].track }))
      : [];
    publishFeed();
  }
  function offline(id: string): boolean {
    return id === 'bun' && active.has('lost');
  }
  browser.storage.local.onChanged.addListener((changes) => {
    const intent = changes['watchsesh-call-intent'];
    if (!intent || !room) return;
    inCall = !!intent.newValue;
    syncFeed();
  });
  function say(id: BotName, text: string, quote?: ChatLine['replyTo']): void {
    if (offline(id)) return;
    void chatLog.appendChatLine(CODE, {
      id: 'demo-' + ++lineId,
      from: id,
      name: room.members.find((m) => m.id === id)?.name ?? NAMES[id],
      text,
      at: Date.now(),
      ...(quote ? { replyTo: quote } : {}),
    });
  }
  function speak(id: BotName, seconds: number): void {
    if (!inCall || offline(id)) return;
    cams[id].talk(seconds);
    feed.speaking = [id];
    publishFeed();
    schedule(seconds * 1000, () => {
      feed.speaking = feed.speaking.filter((other) => other !== id);
      publishFeed();
    });
  }
  async function handleMessage(type: string, data: unknown): Promise<string | void> {
    if (type === 'sesh:chat') {
      const { text, replyTo } = data as { text: string; replyTo?: string };
      const entry =
        replyTo && (await chatLog.chatLog.getValue()).entries.find((e) => e.id === replyTo);
      say(
        ME,
        text,
        entry && entry.kind === 'message'
          ? { id: entry.id, name: entry.name, text: entry.text }
          : undefined,
      );
      if (!frozen && !closed)
        schedule(1300, () => {
          if (!active.size) say('dot', desiredPlay ? 'Did you catch that?' : 'Ready when you are!');
        });
    } else if (type === 'sesh:profile') {
      const profile = data as Pick<RoomView['members'][number], 'name' | 'avatar' | 'avatarColor'>;
      commit({
        ...room,
        rev: room.rev + 1,
        members: room.members.map((m) =>
          m.id === ME
            ? { ...m, name: profile.name, avatar: profile.avatar, avatarColor: profile.avatarColor }
            : m,
        ),
      });
    } else if (type === 'demo:share') {
      const link = new URL('/#inside', location.origin).href;
      try {
        await navigator.clipboard.writeText(link);
        return 'Demo link copied';
      } catch {
        note.textContent = 'Share this demo link · ' + link;
        return 'See link below';
      }
    } else if (type === 'sesh:leave') {
      inCall = false;
      syncFeed();
      await browser.storage.local.set({
        'watchsesh-call-intent': null,
        'watchsesh-chat-open': false,
      });
      pauseDemo(true);
      motion.hidden = tap.hidden = true;
      restart.hidden = false;
      note.textContent = 'You left the preview. Restart the demo to join again.';
    }
  }
  function commit(next: RoomView): void {
    if (next === room) return;
    // Commit synchronously before queuing UI writes. A second gesture in the
    // same frame must see the first one, even while the chat log is updating.
    const old = room;
    room = next;
    void chatLog.appendActivity(CODE, describeRoomChange(old, next, ME));
    void updateSesh((state) => ({ ...state, room: next }));
    syncFeed();
  }
  function apply(action: DemoAction): void {
    commit(scenarios.apply(room, action, now, playback.position));
    align();
  }
  function align(): void {
    const line = room.timeline;
    const paused = seeking || line.rate === 0 || line.at > now;
    if (paused !== playback.paused) playback.setPaused(paused);
    // A deliberate pause during a wait must override the scheduled resume.
    play.classList.toggle('is-paused', !desiredPlay);
    const label = desiredPlay ? 'Pause movie' : 'Play movie';
    if (play.getAttribute('aria-label') !== label) play.setAttribute('aria-label', label);
  }
  async function command(playing: boolean, target?: number): Promise<void> {
    if (closed || frozen) return;
    desiredPlay = playing;
    const version = ++seekVersion;
    if (playing && video.ended && target === undefined) target = 0;
    const pos = target ?? video.currentTime;
    seeking = target !== undefined || video.seeking;
    apply({ kind: 'intent', id: ME, playing, pos: OFFSET + pos });
    const seq = room.timeline.seq;
    if (seeking) {
      try {
        await playback.seek(pos);
      } catch {
        return unavailable();
      }
      if (version !== seekVersion || closed) return;
      clipTime = video.currentTime;
      seeking = false;
    }
    apply({ kind: 'ready', seq });
    paintClock();
  }

  // Scenarios have different owners so an ad can overlap a stall or a
  // reconnect. A second press resolves just that person's interruption.
  function experiment(kind: string): void {
    if (closed || frozen) return;
    const ending = active.delete(kind);
    const loss = kind === 'lost';
    const ad = kind === 'ad';
    const id = loss ? 'bun' : ad ? 'dot' : 'mo';
    if (!ending) active.set(kind, now + (loss ? DROP_OUT_AFTER + 3500 : ad ? 8500 : 5200));
    if (loss) {
      apply({ kind: ending ? 'rejoin' : 'lost', id });
      syncFeed();
    } else {
      apply({ kind: 'wait', id, wait: ending ? null : ad ? 'ad' : 'buffering' });
    }
    const control = buttons.find((button) => button.dataset.case === kind)!;
    control.setAttribute('aria-pressed', String(!ending));
    control.textContent = ending
      ? loss
        ? 'Connection loss'
        : ad
          ? 'Ad break'
          : 'Buffering'
      : loss
        ? 'Reconnect Alex'
        : ad
          ? 'End Ravi’s ad'
          : 'Recover Emma';
    if (ending) {
      if (!active.size) {
        cams[id].feel('relief', 1.5);
        schedule(650, () => {
          if (!active.size) cams.pip.feel('happy', 1.2);
        });
      }
      if (loss) say('bun', 'Back now. What did I miss?');
      else if (!active.size) say(id, ad ? 'Ad’s over!' : 'Got it, thanks for waiting.');
    } else if (loss) {
      cams.pip.feel('disconnect', 1.4);
      schedule(950, () => {
        if (active.has(kind)) cams.dot.lookUp(1.3);
      });
    } else if (ad) {
      cams.dot.lookUp(1.35);
      say('dot', 'Quick ad on my end.');
    } else {
      cams.mo.feel('buffering', 1.55);
      schedule(620, () => {
        if (active.has(kind)) cams.pip.lookUp(1.1);
      });
    }
    describe();
  }
  function describe(): void {
    const events: string[] = [];
    if (active.has('lost')) events.push('Alex lost connection.');
    if (active.has('ad')) events.push('Ravi has an ad.');
    if (active.has('buffering')) events.push('Emma’s video is buffering.');
    if (!desiredPlay) events.push('You paused the movie.');
    else if (room.timeline.hold) events.push('The room is waiting.');
    else if (active.size) events.push('The others can keep watching.');
    else events.push('Everyone is back together.');
    note.textContent = events.join(' ');
  }

  function filmscript(): void {
    if (seeking || video.seeking || video.readyState < 2 || playback.paused) return;
    const frame = video.currentTime;
    // Only react to a scene the viewer actually saw. Scrubbing past it
    // doesn't trigger lines, and a replay has a different response.
    if (clipTime < IMPACT && frame >= IMPACT && frame < IMPACT + 0.65 && !active.size) {
      const replay = announced.has('impact');
      announced.add('impact');
      if (!replay) {
        cams.pip.feel('surprise', 1.35);
        cams.dot.lookUp(1.1);
        schedule(400, () => {
          if (!active.size && !seeking && video.currentTime >= IMPACT) cams.mo.laugh(1.55);
        });
        schedule(1400, () => {
          if (active.size || seeking || video.currentTime < IMPACT) return;
          say('bun', 'Wait, did you see that?');
          speak('bun', 1.5);
        });
      } else {
        cams.bun.laugh(1.6);
        cams.mo.lookUp(1.25);
      }
    }
    clipTime = frame;
  }
  function introduce(): void {
    schedule(900, () => {
      if (!active.size) say('mo', 'Video?');
      commit({
        ...room,
        rev: room.rev + 1,
        members: room.members.map((m) =>
          m.id === ME
            ? m
            : {
                ...m,
                call: {
                  audio: { sessionId: m.id, trackName: 'mic' },
                  video: { sessionId: m.id, trackName: 'cam' },
                  muted: false,
                },
              },
        ),
      });
    });
    schedule(2350, () => {
      // Never reverse the visitor's explicit choice or move their focus.
      if (callChosen || inCall || !made || box.classList.contains('chat-closed')) return;
      chat.contentDocument?.querySelector<HTMLButtonElement>('[data-action="join-video"]')?.click();
    });
    schedule(3300, () => {
      if (inCall && !active.size) {
        cams.mo.feel('happy', 1.25);
        speak('dot', 1.3);
      }
    });
    schedule(6100, () => {
      if (!active.size && desiredPlay && video.currentTime < IMPACT) {
        say('dot', 'I love this part.');
        cams.bun.lookUp(1.4);
      }
    });
  }
  async function reset(): Promise<void> {
    ++seekVersion;
    scenarios.reset();
    active.clear();
    announced.clear();
    timers.length = 0;
    note.textContent = '';
    desiredPlay = true;
    inCall = callChosen = seeking = dragging = false;
    clipTime = 0;
    feed.speaking = [];
    buttons.forEach((button) => {
      button.setAttribute('aria-pressed', 'false');
      button.textContent = button.dataset.label!;
    });
    room = {
      rev: 1,
      code: CODE,
      service: 'youtube',
      createdAt: now,
      control: 'everyone',
      hostId: 'bun',
      playerLimit: PLAYER_LIMIT,
      members: PEOPLE.map((id) => ({
        id,
        name: NAMES[id],
        avatar: cams[id].avatar,
        avatarColor: null,
        joinedAt: now,
        wait: null,
        dropped: false,
        call: null,
      })),
      timeline: {
        seq: 1,
        mediaId: 'tears-of-steel',
        title: 'Tears of Steel',
        pos: OFFSET,
        at: now,
        rate: 1,
        hold: false,
        by: ME,
      },
    };
    for (const cam of Object.values(cams)) cam.feel('neutral', 0);
    syncFeed();
    await browser.storage.local.set({
      'watchsesh-call-intent': null,
      'watchsesh-chat-open': true,
      name: NAMES.pip,
    });
    await chatLog.clearChatLog();
    await chatLog.startChatLog(CODE);
    await updateSesh(() => ({
      ...emptySesh,
      link: 'live',
      membership: { code: CODE, memberId: ME, token: 'demo' },
      room,
    }));
    say('bun', 'Everyone ready?');
    say('dot', 'Popcorn acquired 🍿');
    say(ME, 'I’ve got the remote!');
    introduce();
  }

  function paintClock(): void {
    if (dragging) return;
    const seconds = Math.floor(video.currentTime);
    const display = '0:' + String(seconds).padStart(2, '0');
    if (clock.textContent !== display) clock.textContent = display;
    const value = Math.round(video.currentTime * 10) / 10;
    if (scrub.valueAsNumber !== value) scrub.valueAsNumber = value;
  }
  function tick(stamp: number): void {
    if (!running) return;
    const elapsed = Math.max(0, Math.min(250, stamp - last));
    last = stamp;
    // Replay without replacing the room or discarding a chat draft.
    if (video.ended && !seeking && desiredPlay) void command(true, 0);
    if (!video.ended) playback.update(elapsed / 1000);
    if (closed) return;
    // The room clock keeps working through deliberate holds. Decoding
    // stalls, autoplay refusal, hidden tabs and Pause demo suspend cues.
    if (playback.advancing) {
      now += elapsed;
      if (now >= scenarios.nextDeadline) apply({ kind: 'tick' });
      for (const [kind, until] of active) if (now >= until) experiment(kind);
      if (playback.paused && !seeking && room.timeline.rate && now >= room.timeline.at) align();
      for (let i = 0; i < timers.length;) {
        const timer = timers[i]!;
        if (timer.due > now) i++;
        else {
          timers.splice(i, 1);
          timer.run();
        }
      }
      filmscript();
    }
    if (stamp - lastFrame >= 1000 / 24) {
      cameras.frame((stamp - lastFrame) / 1000);
      lastFrame = stamp - ((stamp - lastFrame) % (1000 / 24));
      paintClock();
    }
    animation = requestAnimationFrame(tick);
  }
  function sync(): void {
    const wanted = started && visible && !closed && !frozen && tap.hidden && !document.hidden;
    if (running === wanted) return;
    running = wanted;
    made?.setActive(wanted);
    playback.setActive(wanted);
    cancelAnimationFrame(animation);
    if (wanted) {
      last = lastFrame = performance.now();
      animation = requestAnimationFrame(tick);
    }
  }
  function pauseDemo(paused: boolean): void {
    frozen = paused;
    motion.textContent = paused ? 'Resume demo' : 'Pause demo';
    controls.inert = tools.inert = chat.inert = reveal.inert = paused;
    sync();
  }
  motion.addEventListener('click', () => pauseDemo(!frozen));
  restart.addEventListener('click', async () => {
    if (closed) {
      location.reload();
      return;
    }
    restart.disabled = true;
    pauseDemo(true);
    try {
      await reset();
      if (started && !closed) await playback.seek(0);
      if (!closed) {
        motion.hidden = !started;
        tap.hidden = started;
      }
      place();
      align();
      paintClock();
      pauseDemo(false);
    } catch {
      unavailable();
    } finally {
      restart.disabled = false;
    }
  });
  tap.addEventListener('click', () => {
    tap.hidden = true;
    motion.hidden = false;
    motion.focus({ preventScroll: true });
    sync();
    playback.tapToPlay();
    made?.tapToPlay();
  });
  play.addEventListener('click', () => {
    void command(!desiredPlay);
    if (active.size) describe();
    else note.textContent = '';
  });
  find('.demo-back').addEventListener(
    'click',
    () => void command(desiredPlay, Math.max(0, video.currentTime - 5)),
  );
  video.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(video.duration)) scrub.max = String(video.duration);
  });
  scrub.addEventListener('input', () => {
    dragging = true;
    clock.textContent = '0:' + String(Math.floor(scrub.valueAsNumber)).padStart(2, '0');
  });
  scrub.addEventListener('change', () => {
    dragging = false;
    void command(desiredPlay, Math.min(scrub.valueAsNumber, Number(scrub.max) - 0.1));
  });
  const stopDragging = () => {
    dragging = false;
  };
  scrub.addEventListener('pointercancel', stopDragging);
  scrub.addEventListener('blur', stopDragging);
  for (const button of buttons) {
    button.dataset.label = button.textContent!.trim();
    button.addEventListener('click', () => experiment(button.dataset.case!));
  }

  // Resizing never remounts an iframe or starts over. A phone can open
  // into two columns while the call, draft and outstanding waits survive.
  let preferred: number | null = null;
  let grab = 0;
  const fit = () => {
    const dock = dockWidthFor(box.clientWidth, preferred);
    if (dock) box.style.setProperty('--dock', Math.max(300, dock) + 'px');
  };
  new ResizeObserver(fit).observe(box);
  const place = (revealChat = false) =>
    postPlacement(chat, {
      controlled: true,
      docked: true,
      watchPage: true,
      playRefused: false,
      revealChat,
    });
  reveal.addEventListener('click', () => place(true));
  window.addEventListener('message', (event) => {
    const layout = readLayout(event, chat);
    if (layout?.kind === 'panel' || layout?.kind === 'launcher') {
      reveal.hidden = layout.kind === 'panel';
      box.classList.toggle('chat-closed', !reveal.hidden);
    }
    const drag = readGesture(event, chat);
    if (!drag || !box.clientWidth) return;
    if (drag.start) {
      grab = drag.dx;
      return;
    }
    if (drag.pointer || drag.dx) {
      const dock = chat.offsetWidth - drag.dx + (drag.pointer ? grab : 0);
      preferred = Math.max(300, Math.min(dock, box.clientWidth / 2));
      fit();
    }
  });
  function applyTheme(): void {
    const dark = isDark();
    void browser.storage.local.set({ theme: dark ? 'dark' : 'light' });
    cameras.theme(dark);
  }
  applyTheme();
  new MutationObserver(applyTheme).observe(root, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  deviceDark.addEventListener('change', applyTheme);
  await reset();
  await new Promise<void>((resolve) => {
    chat.addEventListener('load', () => resolve(), { once: true });
    chat.src = '/demo/chat.html';
  });
  place();
  chat.contentDocument?.addEventListener(
    'click',
    (event) => {
      const button = (event.target as Element | null)?.closest('button');
      if (button && event.isTrusted) callChosen = true;
    },
    true,
  );

  // Muted local blob playback keeps Safari seeking without a paid Worker
  // request per seek. Nothing contacts a live room or requests media devices.
  const observer = new IntersectionObserver(([entry]) => {
    visible = !!entry?.isIntersecting;
    sync();
  });
  observer.observe(stage);
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pagehide', (event) => {
    visible = false;
    sync();
    if (!event.persisted) {
      observer.disconnect();
      closed = true;
      cameras.dispose();
      if (filmUrl) URL.revokeObjectURL(filmUrl);
    }
  });
  window.addEventListener('pageshow', () => {
    observer.unobserve(stage);
    observer.observe(stage);
  });
  calm.addEventListener('change', () => {
    if (calm.matches && started) pauseDemo(true);
  });
  if (calm.matches) {
    restart.hidden = false;
    status.textContent = 'Room preview · Reduced motion';
    status.hidden = false;
    tap.hidden = false;
    await new Promise<void>((resolve) => {
      tap.addEventListener('click', () => resolve(), { once: true });
    });
    status.hidden = true;
  }
  try {
    const response = await fetch(video.dataset.src!, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error();
    const blob = await response.blob();
    if (closed) return;
    filmUrl = URL.createObjectURL(blob);
    video.src = filmUrl;
  } catch {
    return unavailable();
  }
  motion.hidden = restart.hidden = controls.hidden = tools.hidden = false;
  started = true;
  sync();
}
