// What the homepage bots say. Keep lines short: a bubble never wraps.
//
// Pip: front, tomato. The excitable one. Hypes everything, hearts, gasps.
// Bun: middle, marigold. The cozy host with the popcorn. Giggles, keeps everyone together.
// Mo: right, blue. Dry, tall, always has a theory. Secretly the softest.

import type { BotName } from './bot-kit';

type Cast = 'pip' | 'bun' | 'mo';

/** First tap on a bot. */
export const HELLO: Record<Cast, string[]> = {
  pip: [
    'hi!!',
    'boop!',
    'hey you!',
    'join us?',
    'you came!',
    'sit with us!',
    'hiii',
    "I'm Pip!",
    'eee, a visitor',
    'we saved a spot',
    'wave back!',
    'that tickles!',
    'best seat is here',
    'ok I am SO hyped',
    'bring a friend!',
    'you look cozy',
  ],
  bun: [
    'hehe',
    'popcorn?',
    'want some?',
    "I'm Bun!",
    'hello friend',
    'room for four!',
    'grab a cushion',
    "I'll press play",
    'cozy mode: on',
    'extra butter?',
    'boop back!',
    'snack break?',
    "I'm the host",
    'no spoilers pls',
    'pull up a seat',
    'one kernel left',
  ],
  mo: [
    'hm?',
    'oh. hi.',
    "I'm Mo.",
    "I'm watching",
    'got a theory',
    "it's the twin",
    'shh, plot',
    "I've seen this",
    'hey. sit.',
    "don't tell Pip",
    'subtitles on?',
    'trust me on this',
    'called it, btw',
    'mind the antenna',
    "you're early",
    'nice to see you',
  ],
};

/** Tapping the same bot again quickly. Each line is the next tap in a row. */
export const AGAIN: Record<Cast, string[]> = {
  pip: ['again!', 'wheee!', 'higher!', 'one more!', 'best game ever'],
  bun: ['hehe, stop', 'careful, snacks!', 'oops, popcorn', 'ok ok, hi!', 'you win'],
  mo: ['yes?', 'still here', "I'm watching...", 'ok, last one', '...fine. boop.'],
};

/** Another bot noticing the tap. */
export const NOTICE: Record<Cast, string[]> = {
  pip: ['my turn!', 'boop me too!', 'they like you!', 'hey, me next'],
  bun: ['say hi back!', 'aww', 'they like you', 'be nice, hehe'],
  mo: ['show-offs', 'so loud', 'ok, cute', 'I was fine here'],
};

export interface Exchange {
  by: Cast;
  to: Cast;
  say: string;
  reply: string;
  /** The third bot chimes in after the reply. */
  chime?: string;
  /** Every antenna lights up, the way a room syncs. */
  pulse?: boolean;
  /** The listener gasps instead of smiling. */
  gasp?: boolean;
}

export const EXCHANGES: Exchange[] = [
  // Pip starts
  { by: 'pip', to: 'bun', say: 'did you see that?', reply: 'again!' },
  { by: 'pip', to: 'mo', say: '{heart} this part', reply: "it's ok", chime: 'Mo cried' },
  { by: 'pip', to: 'bun', say: 'snack check!', reply: 'all stocked' },
  { by: 'pip', to: 'mo', say: "who's your fave?", reply: 'the sunset' },
  { by: 'pip', to: 'bun', say: 'best night ever', reply: 'every friday' },
  { by: 'pip', to: 'mo', say: 'are we synced?', reply: 'to the frame', pulse: true },
  { by: 'pip', to: 'mo', say: 'what did he say?', reply: 'subtitles, Pip' },
  { by: 'pip', to: 'bun', say: 'scoot over!', reply: 'no room!', chime: 'take mine' },
  { by: 'pip', to: 'mo', say: "I'm not crying", reply: 'sure' },
  { by: 'pip', to: 'bun', say: 'look, the sky!', reply: 'so pretty' },
  { by: 'pip', to: 'mo', say: 'shh!', reply: 'I said nothing' },
  { by: 'pip', to: 'bun', say: 'can I have one?', reply: 'just one' },
  { by: 'pip', to: 'mo', say: 'high five!', reply: 'ok, one' },
  { by: 'pip', to: 'bun', say: 'every week?', reply: 'every week' },
  { by: 'pip', to: 'mo', say: 'you saw that, right?', reply: 'I saw', chime: 'we all saw' },
  // Bun starts
  { by: 'bun', to: 'pip', say: 'popcorn?', reply: 'always' },
  { by: 'bun', to: 'mo', say: 'who is that?', reply: 'the twin' },
  { by: 'bun', to: 'pip', say: 'cozy enough?', reply: 'so cozy' },
  { by: 'bun', to: 'mo', say: 'more butter?', reply: 'never enough' },
  { by: 'bun', to: 'pip', say: 'room for one more', reply: 'invite them!' },
  { by: 'bun', to: 'mo', say: 'seen this one?', reply: 'twice', chime: 'no spoilers!' },
  { by: 'bun', to: 'pip', say: 'I made snacks', reply: "you're the best" },
  { by: 'bun', to: 'mo', say: 'I spilled a bit', reply: 'a bit?' },
  { by: 'bun', to: 'pip', say: 'everyone synced?', reply: 'yep!', pulse: true },
  { by: 'bun', to: 'mo', say: 'you ok, Mo?', reply: "it's dusty" },
  { by: 'bun', to: 'pip', say: 'next pick is yours', reply: 'a comedy!' },
  { by: 'bun', to: 'mo', say: 'tea or cocoa?', reply: 'cocoa' },
  { by: 'bun', to: 'pip', say: 'blanket?', reply: 'yes please' },
  // Mo starts
  { by: 'mo', to: 'pip', say: 'one more ep?', reply: 'obviously' },
  { by: 'mo', to: 'bun', say: 'called it', reply: 'no way', gasp: true },
  { by: 'mo', to: 'pip', say: 'wait, rewind', reply: 'ok ok' },
  { by: 'mo', to: 'bun', say: 'I have a theory', reply: 'here we go', chime: 'tell me!' },
  { by: 'mo', to: 'bun', say: 'pass the popcorn', reply: 'say please' },
  { by: 'mo', to: 'pip', say: "you're loud", reply: "I'm EXCITED" },
  { by: 'mo', to: 'bun', say: 'this music, wow', reply: 'right?' },
  { by: 'mo', to: 'pip', say: "it's the twin", reply: 'no spoilers!', chime: 'too late' },
  { by: 'mo', to: 'bun', say: 'good pick, Bun', reply: 'I know' },
  { by: 'mo', to: 'pip', say: 'sit still, Pip', reply: 'I AM still' },
  { by: 'mo', to: 'bun', say: 'plot hole', reply: 'shh' },
  { by: 'mo', to: 'pip', say: "don't look yet", reply: 'what? why?', gasp: true },
  { by: 'mo', to: 'bun', say: 'cozy night', reply: 'the best kind' },
  { by: 'mo', to: 'pip', say: 'watch the road', reply: 'whoa', gasp: true },
];

/** Lines for the bigger moments, each drawn without repeats. */
export const MOMENTS = {
  gasp: ['!!', 'no way!', 'WHAT', 'nooo', 'omg'],
  puzzled: ['?!', 'huh', 'wait what', 'hm!'],
  smug: ['called it', 'told you', 'knew it'],
  laugh: ['ha ha ha', 'hehe', 'I spilled!', 'my popcorn!'],
  pauseAsk: ['brb, pause?', 'snack run, pause?', 'one sec, pause!', 'hold on, pause?'],
  pauseOk: ['paused for all 3', 'paused for everyone', "we'll wait!", 'take your time'],
  pauseBack: ['back! play', 'ok, back!', 'missed me?', 'ready!'],
  toss: ['catch!', 'think fast!', 'heads up!', 'one for you'],
  caught: ['nom!', 'got it!', 'mm, salty', 'again!'],
  missed: ['hey!', 'rude.', 'missed me', 'bonk'],
  dance: ['this song!', 'dance break!', 'ooh, a bop', 'turn it up!'],
  notDancing: ['not dancing', "I don't dance", 'nope'],
  wake: ['awake!', 'I saw it all', 'just resting', 'not asleep'],
  hello: ['join us?', 'got a code?', 'bring snacks!', 'come watch!'],
} satisfies Record<string, string[]>;

export const NAMES: Record<BotName, string> = { pip: 'Pip', bun: 'Bun', mo: 'Mo', dot: 'Dot' };
