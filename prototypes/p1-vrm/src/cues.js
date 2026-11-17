// Gesture cues from a reply text (P2). Explicit [[action:name]] tags win; a sentence without a tag gets a
// cue from its type (question, list, negation, uncertainty, agreement, exclamation, plain statement).
// Positions are fractions of the spoken (tag-free) text, so the caller can map them onto the audio.

const TAG = /\[\[action:([a-z0-9_-]+)\]\]/gi;
// Whole Czech words (\b does not know letters with diacritics).
const word = (list) => new RegExp(`(?<!\\p{L})(${list})(?!\\p{L})`, 'iu');
const UNSURE = word('nevím|netuším|možná|těžko říct|kdo ví|asi');
const NEGATION = word('ne|nene|vůbec ne|to ne|bohužel ne|nemůžu|nemohu');
const AFFIRM = word('ano|jo|jasně|přesně|určitě|samozřejmě|souhlasím');
const LIST = word('za prvé|zaprvé|za druhé|zadruhé|jednak|nejdřív|nejdříve|potom|navíc|a také');

export function sentenceType(sentence) {
  const s = sentence.trim();
  const start = s.slice(0, 18);
  if (UNSURE.test(s)) return 'unsure';
  if (s.endsWith('?')) return 'question';
  if (NEGATION.test(start)) return 'negation';
  if (AFFIRM.test(start)) return 'affirm';
  if ((s.match(/,/g) ?? []).length >= 2 || LIST.test(s)) return 'list';
  if (s.endsWith('!')) return 'exclaim';
  return 'statement';
}

/** { text: spoken text without tags, cues: [{ tag, at (0..1), source: 'tag'|'sentence' }] } */
export function parseCues(input) {
  const tags = [];
  let text = '';
  let last = 0;
  // Joins the text around the tags without doubled spaces, so recorded positions stay exact.
  const append = (seg) => { text += /\s$/.test(text) ? seg.trimStart() : seg; };
  for (const m of input.matchAll(TAG)) {
    append(input.slice(last, m.index));
    tags.push({ tag: `action:${m[1].toLowerCase()}`, pos: text.trimEnd().length });
    last = m.index + m[0].length;
  }
  append(input.slice(last));
  text = text.trimEnd();
  const len = Math.max(1, text.length);
  const sentences = [...text.matchAll(/[^.!?…]+[.!?…]*/g)].filter((m) => m[0].trim())
    .map((m) => ({ s: m[0], start: m.index + (m[0].length - m[0].trimStart().length) }));
  // A tag belongs to the sentence before it ("Ahoj! [[action:wave]] ..." waves on "Ahoj"); a tag at the
  // very start belongs to the first sentence. The gesture starts with its sentence.
  const owner = (pos) => Math.max(0, sentences.findLastIndex((x) => x.start < pos));
  const cues = [];
  sentences.forEach((x, i) => {
    const own = tags.filter((t) => owner(t.pos) === i);
    const at = Math.min(1, x.start / len);
    if (own.length) for (const t of own) cues.push({ tag: t.tag, at, source: 'tag' });
    else cues.push({ tag: `sentence:${sentenceType(x.s)}`, at, source: 'sentence' });
  });
  return { text, cues };
}
