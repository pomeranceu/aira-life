// The personality and voices that suit how a character looks (the user's wish, 2026-12-28). They are set when the character is
// chosen; what the user then picks stays until the next change of character. One the user added has none: nothing changes.
// [personality, English voice, Czech voice, Gemini voice]
export const NATURES = {
  'esper-zero': ['tsundere', 'anime-princess', 'aira-female-reference', 'Zephyr'],
  arielle: ['himedere', 'anime-princess', 'jane', 'Pulcherrima'],
  lilith: ['kuudere', 'anime-calm', 'eve', 'Gacrux'],
  'rika-yandere': ['yandere', 'anime-dreamy', 'anna', 'Achernar'],
  hackerka: ['tsundere', 'anime-calm', 'jane', 'Kore'],
  'victoria-rubin': ['deredere', 'anime-dreamy', 'azelma', 'Vindemiatrix'],
  'avatar-sample-a': ['oneesan', 'anime-sister', 'eve', 'Callirrhoe'],
  'avatar-sample-b': ['tsundere', 'anime-sister', 'anna', 'Kore'],
  flow: ['dandere', 'anime-shy', 'azelma', 'Erinome'],
  shino: ['deredere', 'anime-sweet', 'aira-female-reference', 'Aoede'],
  shuera: ['genki', 'anime-sweet', 'jane', 'Laomedeia'],
};

/** Where the voice panel (cloud.js, gemini.js) looks for the chosen voice. */
export const voiceKey = (lang, persona) => (lang === 'en' ? `live-voice-en-${persona}` : `live-voice-${lang}`);

export function giveNature(id) {
  if (!Object.hasOwn(NATURES, id)) return;
  const [persona, en, cs, gemini] = NATURES[id];
  localStorage.setItem('live-persona', persona);
  localStorage.setItem(voiceKey('en', persona), en);
  localStorage.setItem(voiceKey('cs'), cs);
  localStorage.setItem('live-voice', gemini);
}
