import type { BotName } from '../bot-kit';
import { TOPICS, type Act } from './small-talk';
import { understanding, unpack } from './understand';

type Friend = Exclude<BotName, 'pip'>;
type Beat = { who: Friend; line: string };

/** What a friend answers, and what they do with the movie. */
export interface Reply extends Beat {
  /** Play or pause, and where to move the movie to in seconds. */
  move?: { playing: boolean; to?: number };
  /** A second friend chiming in. */
  also?: Beat;
}

/** What the friends can see while they answer. */
export interface Moment {
  playing: boolean;
  /** Seconds into the clip, and how long it is. */
  at: number;
  length: number;
  /** The visitor's name in the room. */
  me: string;
  /** Whose message the visitor quoted. */
  to?: string;
}

// Reactions follow the footage. Never send a scripted reply as the visitor.
const scenes: { at: number; choices: Beat[] }[] = [
  {
    at: 5.7,
    choices: [
      { who: 'dot', line: 'I would not go up there.' },
      { who: 'mo', line: 'Look up in the rafters.' },
      { who: 'bun', line: 'How high up is he?' },
    ],
  },
  {
    at: 19.1,
    choices: [
      { who: 'bun', line: 'That thing barely fits through the door.' },
      { who: 'mo', line: 'Hang on. How many of those are there?' },
      { who: 'dot', line: 'Suddenly the rafters look pretty safe.' },
    ],
  },
];

const replies = {
  lost: [
    'Made it back.',
    'My Wi-Fi picked quite a moment.',
    'There you are. I lost you for a second.',
  ],
  ad: ['Ad on my end.', 'Got a commercial here.', 'Mine cut to an ad.'],
  buffering: [
    'Mine froze for a second.',
    'Still loading over here.',
    'Hang on, my picture stopped.',
  ],
  back: ['There it goes.', 'Picture’s back.', 'Caught up now.'],
  clear: ['Ad’s done.', 'Back to the movie.', 'That was the last one.'],
  // Asked to do what the movie is already doing.
  paused: [
    'Already paused. Take your time.',
    'It’s paused! We’ll wait.',
    'Still paused over here.',
  ],
  playing: ['Already rolling!', 'It’s playing! Eyes up.', 'We’re on it. It’s going.'],
  returned: ['Welcome back!', 'There you are.', 'We kept your spot warm.'],
  // Nobody understood, so nobody pretends to.
  answered: ['Ooh, okay.', 'Good answer.', 'I’ll allow it.', 'Noted!'],
  puzzled: [
    'Good question. Ask me after the robots.',
    'No idea! I’m only good at movies and snacks.',
    'You’ve stumped the whole couch.',
    'Hmm. Let me think about it till the credits.',
    'I’d have to look that one up.',
  ],
  distracted: [
    'Hang on, this part’s good.',
    'Sorry, I got distracted by a robot. Say again?',
    'You lost me, but I like your energy.',
    'Half my brain’s in that church right now.',
    'One sec, rope guy needs me.',
    'I heard “popcorn”. Was it popcorn?',
  ],
};

const FRIENDS: Record<string, Friend> = { alex: 'bun', emma: 'mo', ravi: 'dot' };
const STEP = 5;

const clock = (seconds: number) =>
  Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');

/** Where "go back 10 seconds", "skip" or "jump to 0:20" leads. */
function destination(text: string, act: Act, { at, length }: Moment): number | undefined {
  if (act === 'restart') return 0;
  if (act !== 'back' && act !== 'forward') return undefined;
  const mark = /\b(\d{1,2}):(\d{2})\b/.exec(text);
  const amount = Number(/\b(\d{1,3})\b/.exec(text)?.[1] ?? STEP);
  const to = mark
    ? Number(mark[1]) * 60 + Number(mark[2])
    : /\bto (?:second )?\d/i.test(text)
      ? amount
      : at + (act === 'back' ? -amount : amount);
  return Math.max(0, Math.min(to, length - 1));
}

export function ensemble(random = Math.random) {
  let { understand } = understanding(TOPICS);
  // What the last friend's line left open.
  let asked = false;
  let offered: Act | undefined;
  const bags = new Map<string, number[]>();
  const previous = new Map<string, number>();
  function draw<T>(key: string, options: readonly T[]): T {
    let bag = bags.get(key);
    if (!bag?.length) {
      bag = options.map((_, i) => i);
      bags.set(key, bag);
    }
    let index = Math.floor(random() * bag.length);
    if (bag.length > 1 && bag[index] === previous.get(key)) index = (index + 1) % bag.length;
    const selected = bag.splice(index, 1)[0]!;
    previous.set(key, selected);
    return options[selected]!;
  }
  const line = (key: keyof typeof replies) => draw(key, replies[key]);
  let lastSpoke: Friend | undefined;
  let nextLine = -Infinity;

  function scene(from: number, to: number, now: number): Beat | undefined {
    if (to <= from || to - from > 0.65 || now < nextLine) return;
    const cue = scenes.find((item) => from < item.at && to >= item.at);
    if (!cue) return;
    const beat = draw(String(cue.at), cue.choices);
    if (beat.who === lastSpoke) return;
    lastSpoke = beat.who;
    nextLine = now + 13_000;
    return beat;
  }

  function reply(text: string, moment: Moment): Reply {
    const { playing } = moment;
    const named = /\b(alex|emma|ravi)\b/i.exec(text)?.[1]?.toLowerCase();
    const quoted = Object.values(FRIENDS).find((friend) => friend === moment.to);
    const who =
      (named && FRIENDS[named]) || quoted || draw<Friend>('speaker', Object.values(FRIENDS));
    const wasAsked = asked;
    let topic = understand(text);
    if (offered && topic?.id === 'yes') topic = TOPICS.find(({ id }) => id === offered);
    offered = topic?.offer;

    const fill = (words: string) =>
      words
        .replace('{me}', moment.me)
        .replace('{at}', clock(moment.at))
        .replace('{left}', Math.max(1, Math.round(moment.length - moment.at)) + ' seconds')
        .replace('{clock}', () =>
          new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
        )
        .replace('{day}', () => new Date().toLocaleDateString('en', { weekday: 'long' }));
    const say = (answer: string): Reply => {
      asked = answer.endsWith('?');
      return { who, line: fill(answer) };
    };

    if (!topic) {
      if (text.includes('?')) return say(line('puzzled'));
      return say(line(wasAsked ? 'answered' : 'distracted'));
    }
    const { act, id, lines } = topic;
    if (act === 'pause' && !playing) return say(line('paused'));
    if (act === 'play' && playing) return say(line(id === 'returned' ? 'returned' : 'playing'));
    const answer = say(draw(id, lines));
    if (act) {
      const to = destination(text, act, moment);
      // Moving the movie leaves it paused if it was. Starting over plays it.
      const next = act === 'play' || act === 'restart' || (act !== 'pause' && playing);
      answer.move = { playing: next, ...(to === undefined ? {} : { to }) };
    } else if (topic.chorus && random() < 0.4) {
      const others = Object.values(FRIENDS).filter((friend) => friend !== who);
      answer.also = { who: draw('second ' + who, others), line: fill(draw(id, lines)) };
    }
    return answer;
  }

  return {
    line,
    scene,
    reply,
    /** Adds the word map, so other wordings land near the ones in small-talk.ts. */
    learn: (words: Parameters<typeof unpack>[0]) => {
      ({ understand } = understanding(TOPICS, unpack(words)));
    },
    quietUntil: (until: number) => {
      nextLine = until;
    },
  };
}
