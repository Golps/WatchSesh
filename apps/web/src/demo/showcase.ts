// The website shares the extension’s chat and room rules. All state stays in memory.
import { DROP_OUT_AFTER, PLAYER_LIMIT, type ChatLine, type RoomView } from '@watchsesh/shared';
import type { BotName } from '../bot-kit';
import { dockWidthFor } from '../../../extension/src/overlay/geometry';
import {
  postPlacement,
  readGesture,
  readLayout,
} from '../../../extension/src/overlay/frame-messages';
import { countOnce } from '../hosted-analytics';
import { loadFilm } from '../film';
import { installHost } from './host';
import { DemoPlayback } from './playback';
import { ensemble, type Reply } from './ensemble';
import { movieControls } from './movie-controls';
import { avatars } from './people-portraits';
import { DemoScenarios, type DemoAction } from './scenarios';

const CODE = 'DEMO';
const ME = 'pip';
const NAMES: Record<BotName, string> = { pip: 'Maya', bun: 'Alex', mo: 'Emma', dot: 'Ravi' };
const PEOPLE = ['pip', 'bun', 'mo', 'dot'] as const;

type Interruption = 'buffering' | 'ad' | 'lost';

export async function startShowcase(
  stage: HTMLElement,
  interruptions?: (receive: (kind: Interruption) => void) => void,
): Promise<void> {
  const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
    stage.querySelector<T>(selector)!;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const compact = matchMedia('(max-width: 959px), (max-height: 480px)');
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
  const reveal = find<HTMLButtonElement>('.demo-open');
  const controls = find('.demo-controls');
  // This local browser must exist before extension storage is imported.
  const browser = installHost(handleMessage);
  const [{ updateSesh, emptySesh }, chatLog, { describeRoomChange }] = await Promise.all([
    import('../../../extension/src/sesh/state'),
    import('../../../extension/src/sesh/chat-log'),
    import('../../../extension/src/sesh/room-activity'),
  ]);
  const scenarios = new DemoScenarios();
  let room: RoomView;
  let lineId = 0;
  let started = false;
  let frozen = false;
  let pauseVersion = 0;
  let left = false;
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
  let desiredPlay = true;
  const timers: { due: number; run: () => void }[] = [];
  const schedule = (ms: number, run: () => void) => timers.push({ due: now + ms, run });
  const active = new Map<Interruption, number>();
  const cast = ensemble();
  let sceneId = 0;
  let turn = 0;
  let lastReply = -Infinity;
  let presses = 0;
  let answerDue = 0;

  function needsTap(): void {
    if (closed || frozen || left) return;
    tap.hidden = false;
    motion.hidden = true;
    sync();
  }
  // The excerpt begins at 7:57 in Tears of Steel (CC BY 3.0, Blender Foundation).
  // In the demo, chat and the movie controls both start at 0:00.
  const playback = new DemoPlayback(video, 0, unavailable, needsTap);
  const { paintClock, setPlayback, stopDragging } = movieControls(video, {
    toggle() {
      countOnce('demo-controls');
      ++presses;
      void command({ playing: !desiredPlay });
      if (active.size) describe();
      else note.textContent = '';
    },
    seek(seconds) {
      countOnce('demo-controls');
      ++presses;
      void command({ playing: desiredPlay, to: seconds });
    },
  });
  function unavailable(): void {
    if (closed) return;
    closed = true;
    sync();
    if (filmUrl) URL.revokeObjectURL(filmUrl);
    motion.hidden = tap.hidden = controls.hidden = true;
    chat.inert = reveal.disabled = false;
    restart.hidden = false;
    find('.demo-restart span').textContent = 'Reload page';
    status.textContent = 'Playback unavailable · Room preview';
    status.hidden = false;
  }

  function offline(id: string): boolean {
    return id === 'bun' && active.has('lost');
  }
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
  function respond({ who, line, also }: Reply, version: number): void {
    lastReply = now;
    cast.quietUntil(now + (also ? 7000 : 4800));
    say(who, line);
    if (!also) return;
    schedule(1100 + Math.random() * 900, () => {
      if (version !== turn || active.size) return;
      lastReply = now;
      say(also.who, also.line);
    });
  }
  // The word map is only worth downloading once somebody types. Without it,
  // friends still recognize the wordings in small-talk.ts.
  let learning: Promise<void> | undefined;
  const learn = () =>
    (learning ??= import('./words').then(
      ({ WORDS }) => cast.learn(WORDS),
      () => {},
    ));
  async function handleMessage(type: string, data: unknown): Promise<string | void> {
    if (type === 'sesh:chat') {
      countOnce('demo-chat');
      const { text, replyTo } = data as { text: string; replyTo?: string };
      const entry =
        replyTo && (await chatLog.chatLog.getValue()).entries.find((e) => e.id === replyTo);
      say(
        ME,
        text,
        entry && entry.kind === 'message'
          ? { id: entry.id, from: entry.from, name: entry.name, text: entry.text }
          : undefined,
      );
      const version = ++turn;
      void learn();
      if (frozen || closed || active.size) return;
      const pressed = presses;
      // Friends answer in the order the messages came in.
      answerDue = Math.max(now + 1200 + Math.random() * 750, answerDue + 400);
      schedule(answerDue - now, () => {
        if (active.size) return;
        const answer = cast.reply(text, {
          playing: desiredPlay,
          at: playback.position,
          length: video.duration || 0,
          me: room.members.find((m) => m.id === ME)?.name ?? NAMES[ME],
          to: entry && entry.kind === 'message' ? (entry.from ?? undefined) : undefined,
        });
        // Only the latest message gets an answer, but every request is carried out
        // unless the visitor has used the controls since.
        if (answer.move ? pressed !== presses : version !== turn) return;
        if (answer.move) void command(answer.move, answer.who);
        respond(answer, version);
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
      left = true;
      await browser.storage.local.set({ 'watchsesh-chat-open': false });
      pauseDemo(true);
      motion.hidden = tap.hidden = true;
      restart.hidden = false;
      restart.focus();
      note.textContent = 'You left the preview. Restart the demo to join again.';
    }
  }
  function commit(next: RoomView, replay = false): void {
    if (next === room) return;
    // Commit synchronously before queuing UI writes. A second gesture in the
    // same frame must see the first one, even while the chat log is updating.
    const old = room;
    room = next;
    if (!replay) void chatLog.appendActivity(CODE, describeRoomChange(old, next, ME));
    void updateSesh((state) => ({ ...state, room: next }));
  }
  function apply(action: DemoAction, replay = false): void {
    commit(scenarios.apply(room, action, now, playback.position), replay);
    align();
  }
  function align(): void {
    const line = room.timeline;
    const paused = seeking || line.rate === 0 || line.at > now;
    if (paused !== playback.paused) playback.setPaused(paused);
    setPlayback(desiredPlay, paused);
  }
  async function command(
    { playing, to: target }: NonNullable<Reply['move']>,
    by: BotName = ME,
  ): Promise<void> {
    if (closed || frozen) return;
    ++sceneId;
    desiredPlay = playing;
    const version = ++seekVersion;
    if (playing && video.ended && target === undefined) target = 0;
    const pos = target ?? video.currentTime;
    seeking = target !== undefined || video.seeking;
    apply({ kind: 'intent', id: by, playing, pos }, video.ended && target === 0);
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

  // Each interruption has a different owner. A recovery only clears that person's wait.
  function interrupt(kind: Interruption): void {
    if (closed || frozen) return;
    const ending = active.delete(kind);
    const loss = kind === 'lost';
    const ad = kind === 'ad';
    const id = loss ? 'bun' : ad ? 'dot' : 'mo';
    if (!ending) active.set(kind, now + (loss ? DROP_OUT_AFTER + 3500 : ad ? 8500 : 5200));
    if (loss) {
      apply({ kind: ending ? 'rejoin' : 'lost', id });
    } else {
      apply({ kind: 'wait', id, wait: ending ? null : ad ? 'ad' : 'buffering' });
    }
    const view = ++sceneId;
    if (ending) {
      if (!active.size) {
        schedule(750 + Math.random() * 500, () => {
          if (sceneId !== view || active.size || now - lastReply < 1800) return;
          say(id, cast.line(loss ? 'lost' : ad ? 'clear' : 'back'));
          lastReply = now;
        });
      }
    } else if (!loss) {
      schedule(ad ? 1150 : 2200, () => {
        if (view !== sceneId || !active.has(kind) || now - lastReply < 2200) return;
        say(id, cast.line(ad ? 'ad' : 'buffering'));
        lastReply = now;
      });
    }
    cast.quietUntil(now + 5500);
    describe();
  }
  function describe(): void {
    const events: string[] = [];
    if (active.has('lost')) events.push('Alex lost connection.');
    if (active.has('ad')) events.push('Ravi has an ad.');
    if (active.has('buffering')) events.push('Emma’s video is buffering.');
    const by = room.timeline.by;
    if (!desiredPlay)
      events.push((by === ME ? 'You' : NAMES[by as BotName]) + ' paused the movie.');
    else if (room.timeline.hold) events.push('The room is waiting.');
    else if (active.size) events.push('The others can keep watching.');
    else events.push('Everyone is back together.');
    note.textContent = events.join(' ');
  }

  function filmscript(): void {
    if (seeking || video.seeking || video.readyState < 2 || playback.paused) return;
    const frame = video.currentTime;
    const beat = active.size ? undefined : cast.scene(clipTime, frame, now);
    clipTime = frame;
    if (beat) say(beat.who, beat.line);
  }
  async function reset(): Promise<void> {
    ++seekVersion;
    scenarios.reset();
    active.clear();
    ++sceneId;
    ++turn;
    lastReply = -Infinity;
    cast.quietUntil(now + 3500);
    timers.length = 0;
    answerDue = 0;
    note.textContent = '';
    desiredPlay = true;
    seeking = false;
    stopDragging();
    clipTime = 0;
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
        avatar: avatars[id],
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
        pos: 0,
        at: now,
        rate: 1,
        hold: false,
        by: ME,
      },
    };
    await browser.storage.local.set({ 'watchsesh-chat-open': true, name: NAMES.pip });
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
  }

  function tick(stamp: number): void {
    if (!running) return;
    const elapsed = Math.max(0, Math.min(250, stamp - last));
    last = stamp;
    // Replay without replacing the room or discarding a chat draft.
    if (video.ended && !seeking && desiredPlay) void command({ playing: true, to: 0 });
    if (!video.ended) playback.update(elapsed / 1000);
    if (closed) return;
    // The room clock keeps working through deliberate holds. Decoding
    // stalls, autoplay refusal, hidden tabs and Pause demo suspend cues.
    if (playback.advancing) {
      now += elapsed;
      if (now >= scenarios.nextDeadline) apply({ kind: 'tick' });
      for (const [kind, until] of active) if (now >= until) interrupt(kind);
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
      lastFrame = stamp - ((stamp - lastFrame) % (1000 / 24));
      paintClock();
    }
    animation = requestAnimationFrame(tick);
  }
  function sync(): void {
    const wanted = started && visible && !closed && !frozen && tap.hidden && !document.hidden;
    if (running === wanted) return;
    running = wanted;
    playback.setActive(wanted);
    cancelAnimationFrame(animation);
    if (wanted) {
      last = lastFrame = performance.now();
      animation = requestAnimationFrame(tick);
    }
  }
  function pauseDemo(paused: boolean): void {
    if (paused) ++pauseVersion;
    frozen = paused;
    find('.demo-motion span').textContent = paused ? 'Resume demo' : 'Pause demo';
    motion.classList.toggle('is-frozen', paused);
    stage.classList.toggle('demo-paused', paused);
    controls.inert = chat.inert = reveal.disabled = paused;
    sync();
  }
  motion.addEventListener('click', () => pauseDemo(!frozen));
  restart.addEventListener('click', async () => {
    if (closed) {
      location.reload();
      return;
    }
    left = false;
    restart.disabled = true;
    pauseDemo(true);
    const restartPause = pauseVersion;
    try {
      await reset();
      if (started && !closed) await playback.seek(0);
      if (!closed) {
        // Restart does not clear the browser’s need for a play gesture.
        if (!started || playback.refused) tap.hidden = false;
        motion.hidden = !tap.hidden;
      }
      place();
      align();
      paintClock();
      // A newer pause, including reduced motion enabled during the seek, wins.
      if (pauseVersion === restartPause) pauseDemo(false);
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
  });

  // Resizing never remounts an iframe or starts over. A phone can open
  // into two columns while the chat draft and outstanding waits survive.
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
      const focused = document.activeElement;
      reveal.hidden = layout.kind === 'panel';
      box.classList.toggle('chat-closed', !reveal.hidden);
      if (focused === chat && !reveal.hidden) reveal.focus();
      if (focused === reveal && reveal.hidden && !chat.inert) chat.focus();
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
  chat.contentWindow!.addEventListener('focusin', () => void learn(), { once: true });
  // The desktop sidebar is narrow too. Only the outer page decides whether
  // chat should flow with the page. Observe content, never the frame viewport.
  const doc = chat.contentDocument!;
  const app = doc.getElementById('app')!;
  const fitChat = () => {
    if (!compact.matches) return;
    const dialog = doc.querySelector('dialog[open]');
    const sheet = dialog ? Math.max(dialog.scrollHeight, dialog.clientHeight) + 40 : 0;
    const height = Math.max(app.offsetHeight, sheet);
    if (height) chat.style.setProperty('--room-height', height + 4 + 'px');
  };
  // The frame height affects the observed stage. Commit after this resize
  // delivery so WebKit can measure both without a resize feedback loop.
  const contentSize = new ResizeObserver(() => requestAnimationFrame(fitChat));
  let observed: Element | null = null;
  const watchDialog = () => {
    const dialog = doc.querySelector('dialog[open]');
    if (dialog === observed) return;
    if (observed) contentSize.unobserve(observed);
    if (dialog) contentSize.observe(dialog);
    observed = dialog;
    fitChat();
  };
  const dialogs = new MutationObserver(watchDialog);
  const fitMode = () => {
    doc.documentElement.toggleAttribute('data-phone', compact.matches);
    dialogs.disconnect();
    contentSize.disconnect();
    observed = null;
    if (compact.matches) {
      contentSize.observe(app);
      dialogs.observe(doc.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['open'],
      });
      watchDialog();
      fitChat();
    }
  };
  compact.addEventListener('change', fitMode);
  fitMode();
  place();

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
      if (filmUrl) URL.revokeObjectURL(filmUrl);
    }
  });
  window.addEventListener('pageshow', () => {
    observer.unobserve(stage);
    observer.observe(stage);
  });
  calm.addEventListener('change', () => {
    if (closed || !calm.matches || !tap.hidden) return;
    // While the film downloads, keep chat usable and require a gesture to start.
    if (started) pauseDemo(true);
    else needsTap();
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
    const blob = await loadFilm(video.dataset.src!);
    if (closed) return;
    filmUrl = URL.createObjectURL(blob);
    video.src = filmUrl;
  } catch {
    return unavailable();
  }
  // The visitor may have left the room while the movie was loading.
  if (!frozen) motion.hidden = !tap.hidden;
  restart.hidden = controls.hidden = false;
  started = true;
  interruptions?.(interrupt);
  sync();
}
