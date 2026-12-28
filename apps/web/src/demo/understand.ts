// Works out what a message means, right on the page: no server and no language model.
//
// Two scores are combined. Word vectors place words by meaning, so "halt the flick"
// lands near "stop the movie". Shared words and word pairs keep close calls apart,
// such as "can i pause it" and "who paused it".
import type { Topic } from './small-talk';

/** Words by meaning: `dims` signed bytes for each word. */
export interface WordMap {
  words: Map<string, number>;
  dims: number;
  data: Int8Array;
}

export interface Match {
  topic: Topic;
  score: number;
}

const SHORT: Record<string, string> = {
  u: 'you',
  ya: 'you',
  yall: 'you all',
  r: 'are',
  ur: 'your',
  y: 'why',
  n: 'and',
  im: 'i am',
  ive: 'i have',
  ill: 'i will',
  id: 'i would',
  youre: 'you are',
  youve: 'you have',
  theyre: 'they are',
  were: 'were',
  hes: 'he is',
  shes: 'she is',
  its: 'it is',
  thats: 'that is',
  theres: 'there is',
  whats: 'what is',
  wats: 'what is',
  wat: 'what',
  whos: 'who is',
  whose: 'who is',
  wheres: 'where is',
  hows: 'how is',
  whys: 'why is',
  whens: 'when is',
  whatre: 'what are',
  whered: 'where did',
  whatd: 'what did',
  whyd: 'why did',
  howd: 'how did',
  lets: 'let us',
  dont: 'do not',
  doesnt: 'does not',
  didnt: 'did not',
  isnt: 'is not',
  arent: 'are not',
  arnt: 'are not',
  wasnt: 'was not',
  wont: 'will not',
  cant: 'can not',
  cannot: 'can not',
  couldnt: 'could not',
  wouldnt: 'would not',
  shouldnt: 'should not',
  havent: 'have not',
  hasnt: 'has not',
  aint: 'is not',
  gonna: 'going to',
  gunna: 'going to',
  gotta: 'got to',
  wanna: 'want to',
  gimme: 'give me',
  lemme: 'let me',
  kinda: 'kind of',
  sorta: 'sort of',
  pls: 'please',
  plz: 'please',
  ppl: 'people',
  rn: 'right now',
  tmrw: 'tomorrow',
  tmr: 'tomorrow',
  bday: 'birthday',
  xmas: 'christmas',
  fav: 'favorite',
  favourite: 'favorite',
  colour: 'color',
  vid: 'video',
  pic: 'picture',
  sec: 'second',
  secs: 'seconds',
  min: 'minute',
  mins: 'minutes',
  mum: 'mom',
  bc: 'because',
  cuz: 'because',
  abt: 'about',
  thru: 'through',
  fwd: 'forward',
  wdym: 'what do you mean',
  hbu: 'how about you',
  wbu: 'what about you',
  thnx: 'thanks',
  thanx: 'thanks',
  tho: 'though',
  smth: 'something',
  advert: 'ad',
  adverts: 'ads',
  flick: 'movie',
  film: 'movie',
  thx: 'thanks',
  wsg: 'whats good',
  luv: 'love',
  dawg: 'bro',
  bruv: 'bro',
};
// Common in any sentence, so sharing one says little about its meaning.
const LIGHT = new Set(
  'a an the is are am was be to of in on at it this that and or so just like really very actually please i you me my your we us do does did can could would will have has got going there right now for with all ok okay oh um uh well guys bro ngl tbh lol omg hey some up'.split(
    ' ',
  ),
);
const OPENERS =
  /^(?:(?:hey|hi|hello|yo|ok|okay|oh|um|so|well|wait|omg|lol|guys|bro|dude|alex|emma|ravi|everyone|please|alright|ugh|ay|and|but)\s+)+/;

/** Lowercase words with contractions and chat slang written out. */
export function wordsOf(text: string): string[] {
  const plain = text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/\b(?:a?ha(?:ha)+h?|(?:lo){2,}l*|(?:he){2,}|(?:ja){2,}|lo+l+)\b/g, ' haha ')
    // "heyyyy" is "hey" and "sooo" is "so".
    .replace(/(\p{L})\1{2,}/gu, '$1');
  const words = plain.match(/[\p{L}\p{N}]+|\p{Extended_Pictographic}/gu) ?? [];
  return words.flatMap((word) => (Object.hasOwn(SHORT, word) ? SHORT[word]!.split(' ') : word));
}

/** Whether two words are one slip apart: a wrong, missing, extra or swapped letter. */
function oneSlip(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const restA = a.slice(i);
  const restB = b.slice(i);
  return (
    restA.slice(1) === restB.slice(1) ||
    restA.slice(1) === restB ||
    restA === restB.slice(1) ||
    (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2))
  );
}

// Words less alike than this count as unrelated.
const NEAR_FROM = 0.25;

// The least a match may score before a friend acts as if they understood.
const SURE = 0.38;
// Small words around a message, rarely the point of it.
const POLITE = new Set(
  'hello laugh yes no okay thanks sorry swear emoji wow why agree slang-bad'.split(' '),
);

interface Sentence {
  words: string[];
  weights: number[];
  total: number;
  pairs: Set<string>;
}

export function understanding(topics: readonly Topic[], map?: WordMap) {
  const examples = topics.flatMap((topic) =>
    topic.says.split('|').map((phrase) => ({ topic, words: wordsOf(phrase) })),
  );
  const uses = new Map<string, number>();
  for (const { words } of examples)
    for (const word of new Set(words)) uses.set(word, (uses.get(word) ?? 0) + 1);
  const known = [...uses.keys()].filter((word) => word.length > 2);
  const rarity = (word: string) =>
    Math.log(examples.length / (uses.get(word) ?? 1)) * (LIGHT.has(word) ? 0.5 : 1);

  function corrected(word: string): string {
    if (uses.has(word) || word.length < 4 || map?.words.has(word)) return word;
    return known.find((other) => other[0] === word[0] && oneSlip(word, other)) ?? word;
  }

  const nouns = new Map(
    examples
      .filter(
        ({ topic, words }) =>
          !topic.act && !POLITE.has(topic.id) && words.length === 1 && words[0]!.length > 3,
      )
      .map(({ topic, words }) => [words[0]!, topic]),
  );

  function read(words: string[]): Sentence {
    const weights = words.map(rarity);
    const pairs = new Set(words.slice(1).map((word, i) => words[i] + ' ' + word));
    return { words, weights, total: weights.reduce((a, b) => a + b, 0), pairs };
  }
  const learned = examples.map(({ topic, words }) => ({ topic, ...read(words) }));

  const lengths = new Map<number, number>();
  function alike(a: string, b: string): number {
    if (a === b) return 1;
    const i = map?.words.get(a);
    const j = map?.words.get(b);
    if (!map || i === undefined || j === undefined) return 0;
    const { data, dims } = map;
    const dot = (x: number, y: number) => {
      let sum = 0;
      for (let d = 0; d < dims; d++) sum += data[x * dims + d]! * data[y * dims + d]!;
      return sum;
    };
    const length = (x: number) => {
      let size = lengths.get(x);
      if (size === undefined) lengths.set(x, (size = Math.sqrt(dot(x, x)) || 1));
      return size;
    };
    return Math.max(0, (dot(i, j) / (length(i) * length(j)) - NEAR_FROM) / (1 - NEAR_FROM)) * 0.9;
  }

  function closest(words: string[]): Match | undefined {
    const said = read(words);
    if (!said.total) return;
    const near = said.words.map((word) => {
      const row = new Map<string, number>();
      for (const other of uses.keys()) {
        const score = alike(word, other);
        if (score > 0) row.set(other, score);
      }
      return row;
    });
    const best = new Map<Topic, number[]>();
    for (const example of learned) {
      let heard = 0;
      const covered = example.words.map(() => 0);
      near.forEach((row, i) => {
        let top = 0;
        example.words.forEach((word, j) => {
          const score = row.get(word) ?? 0;
          if (score > top) top = score;
          if (score > covered[j]!) covered[j] = score;
        });
        heard += top * said.weights[i]!;
      });
      if (!heard) continue;
      const matched = covered.reduce((sum, score, j) => sum + score * example.weights[j]!, 0);
      let score = Math.sqrt((heard / said.total) * (matched / example.total));
      let pairs = 0;
      for (const pair of said.pairs) if (example.pairs.has(pair)) pairs++;
      const most = Math.max(said.pairs.size, example.pairs.size);
      score = 0.9 * score + 0.1 * (most ? pairs / most : score);
      const scores = best.get(example.topic);
      if (scores) scores.push(score);
      else best.set(example.topic, [score]);
    }
    let match: Match | undefined;
    for (const [topic, scores] of best) {
      const [first = 0, second = 0] = scores.toSorted((a, b) => b - a);
      const score = first > 0.99 ? first : 0.75 * first + 0.25 * second;
      if (!match || score > match.score) match = { topic, score };
    }
    return match;
  }

  /** The clearest reading of a message, or nothing when no topic is close enough. */
  function understand(text: string): Topic | undefined {
    // One long run without vowels is a cat on the keyboard.
    if (/^[^\saeiouy\d]{5,}$/i.test(text.trim()) && !/^\s*(?:sh|hm|mm|br|pf)/i.test(text))
      return topics.find(({ id }) => id === 'gibberish');
    const readings = [text, ...text.split(/[.!?,;\n]+/)].flatMap((part) => {
      const words = wordsOf(part).map(corrected);
      const rest = words.join(' ').replace(OPENERS, '').split(' ');
      return rest.length < words.length ? [words, rest] : [words];
    });
    let best: Match | undefined;
    for (const words of readings) {
      const match = closest(words);
      if (!match || match.score < SURE) continue;
      // Said exactly as in an example, there is nothing to weigh up.
      if (match.score > 0.99 && words === readings[0]) return match.topic;
      match.score += weightOf(match.topic, words.length);
      if (!best || match.score > best.score) best = match;
    }
    if (best) return best.topic;
    // "My pizza just came out of the oven" is still about pizza.
    for (const word of wordsOf(text)) {
      const topic = nouns.get(word) ?? nouns.get(word.replace(/s$/, ''));
      if (topic) return topic;
    }
    return undefined;
  }
  return { understand };
}

/** "lol can we pause" is about pausing, and "hey, what movie is this" about the movie. */
function weightOf(topic: Topic, length: number): number {
  if (topic.id === 'crisis' || topic.id === 'emergency') return 1;
  if (topic.act) return 0.12;
  if (topic.id === 'nickname') return -0.5;
  if (POLITE.has(topic.id)) return -0.45;
  return Math.min(length, 6) * 0.02;
}

/** Reads words.ts: one word per entry, then two 4-bit numbers in every byte. */
export function unpack(source: { words: string; dims: number; data: string }): WordMap {
  const list = source.words.split(' ');
  const data = new Int8Array(list.length * source.dims);
  const bytes = atob(source.data);
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes.charCodeAt(i);
    data[i * 2] = (byte >> 4) - 8;
    data[i * 2 + 1] = (byte & 15) - 8;
  }
  return { words: new Map(list.map((word, i) => [word, i])), dims: source.dims, data };
}
