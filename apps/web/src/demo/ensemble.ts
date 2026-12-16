import type { BotName } from '../bot-kit';

type Friend = Exclude<BotName, 'pip'>;
type Beat = { who: Friend; line: string };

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
  welcome: ['Hey! Just getting settled.', 'You made it!', 'Hey, save me the corner seat.'],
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
    return undefined;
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
