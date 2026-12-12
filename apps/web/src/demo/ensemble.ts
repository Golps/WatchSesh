import type { BotName } from '../bot-kit';
import type { Gesture } from './cams';

type Friend = Exclude<BotName, 'pip'>;
type Beat = { who: BotName; gesture?: Gesture; line?: string };

// Cues are tied to the silent 30s excerpt. Only one person responds to each
// moment. Change which moments get a response on the next pass.
const scenes: { at: number; choices: Beat[] }[] = [
  {
    at: 5.7,
    choices: [
      { who: 'bun', gesture: 'listen' },
      { who: 'dot', line: 'I would not go up there.' },
      { who: 'mo', gesture: 'listen' },
    ],
  },
  {
    at: 10.4,
    choices: [
      { who: 'mo', line: 'Look up in the rafters.' },
      { who: 'pip', gesture: 'listen' },
      { who: 'bun', line: 'How high up is he?' },
    ],
  },
  {
    at: 17.4,
    choices: [
      { who: 'dot', gesture: 'notice' },
      { who: 'mo', gesture: 'notice' },
      { who: 'bun', gesture: 'listen' },
      { who: 'pip', gesture: 'notice' },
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
  {
    at: 24.6,
    choices: [
      { who: 'pip', gesture: 'listen' },
      { who: 'mo', gesture: 'listen' },
      { who: 'dot', gesture: 'speak' },
    ],
  },
  {
    at: 28.1,
    choices: [
      { who: 'mo', gesture: 'amused' },
      { who: 'bun', gesture: 'amused' },
      { who: 'dot', gesture: 'listen' },
      { who: 'pip', gesture: 'listen' },
    ],
  },
];

const replies = {
  welcome: ['Hey! Just getting settled.', 'You made it!', 'Hey, save me the corner seat.'],
  video: ['Cameras on?', 'I’ll turn my camera on.', 'Anyone up for video?', 'Video tonight?'],
  paused: ['Take your time.', 'Good time for a refill.', 'I’ll wait here.'],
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
  laugh: ['I was trying to keep a straight face.', 'You started it 😂', 'Okay, that got me too.'],
  again: ['Back five seconds?', 'I missed it too.', 'One more look?'],
  title: ['Tears of Steel.', 'It’s a short film called Tears of Steel.'],
  thanks: ['Anytime.', 'Of course!', 'You got it.'],
  okay: ['I’m here.', 'Still with you.', 'All good here.'],
};

export function ensemble(random = Math.random) {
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
  let lastSpoke: BotName | null = null;
  let lastScene = -Infinity;
  let nextLine = -Infinity;
  let nextSmile = -Infinity;

  function scene(from: number, to: number, now: number): Beat | undefined {
    if (to <= from || to - from > 0.65 || now - lastScene < 1450) return;
    const cue = scenes.find((item) => from < item.at && to >= item.at);
    if (!cue) return;
    const beat = draw(String(cue.at), cue.choices);
    if (beat.line && (now < nextLine || beat.who === lastSpoke)) return;
    if (beat.gesture === 'amused') {
      if (now < nextSmile) return;
      nextSmile = now + 47_000;
    }
    if (beat.line) {
      lastSpoke = beat.who;
      nextLine = now + 13_000;
    }
    lastScene = now;
    return beat;
  }

  function reply(text: string, playing: boolean): Beat | undefined {
    const who = draw<Friend>('speaker', ['bun', 'mo', 'dot']);
    if (/\b(lol|haha+|lmao)\b|😂|🤣/i.test(text)) return { who, line: line('laugh') };
    if (/\b(hi|hello|hey|yo)\b/i.test(text)) return { who, line: line('welcome') };
    if (/\b(movie|title|film)\b/i.test(text) && text.includes('?'))
      return { who: 'mo', line: line('title') };
    if (/\b(again|rewind|back up)\b/i.test(text)) return { who, line: line('again') };
    if (/\b(thanks|thank you|ty)\b/i.test(text)) return { who, line: line('thanks') };
    if (!playing) return { who, line: line('paused') };
    if (/\b(there|ready|here|okay)\b/i.test(text)) return { who, line: line('okay') };
    // Don't invent an answer to arbitrary visitor messages.
    return { who, gesture: 'listen' };
  }

  return {
    line,
    scene,
    reply,
    quietUntil: (until: number) => {
      nextLine = until;
    },
  };
}
