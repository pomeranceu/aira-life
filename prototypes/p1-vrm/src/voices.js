// Every voice the window offers. A label says who speaks; the value is what the service expects.

const group = (label, voices) => ({ label, voices });

// All 30 featured voices of Gemini; character from ai.google.dev/gemini-api/docs/speech-generation (2026-12-26).
export const GEMINI_VOICES = [
  group('Ženské', [['Leda', 'mladistvá'], ['Aoede', 'svěží'], ['Kore', 'rázná'], ['Zephyr', 'jasná'], ['Callirrhoe', 'pohodová'], ['Sulafat', 'hřejivá'],
    ['Achernar', 'jemná'], ['Autonoe', 'jasná'], ['Despina', 'hladká'], ['Erinome', 'čistá'], ['Gacrux', 'vyzrálá'], ['Laomedeia', 'veselá'],
    ['Pulcherrima', 'přímá'], ['Vindemiatrix', 'něžná']]),
  group('Mužské', [['Achird', 'přátelský'], ['Algenib', 'chraplavý'], ['Algieba', 'hladký'], ['Alnilam', 'rázný'], ['Charon', 'věcný'], ['Enceladus', 'zastřený'],
    ['Fenrir', 'vzrušivý'], ['Iapetus', 'čistý'], ['Orus', 'rázný'], ['Puck', 'veselý'], ['Rasalgethi', 'věcný'], ['Sadachbia', 'živý'],
    ['Sadaltager', 'znalý'], ['Schedar', 'vyrovnaný'], ['Umbriel', 'pohodový'], ['Zubenelgenubi', 'ležérní']]),
].map((g) => group(g.label, g.voices.map(([v, note]) => [v, `${v} · ${note}`])));

// Voices of the text models (services/tts, PRESETS), the ones the user kept (2026-12-26). AIRA's own voice speaks only
// Czech, so it is offered (and first) only while she speaks Czech; the rest speak both languages.
// Every label is "name · how she sounds" (the user's wish, 2026-12-28).
const BOTH = [['anna', 'Anna · běžný hlas'], ['azelma', 'Azelma · běžný hlas'], ['eve', 'Eve · běžný hlas'], ['jane', 'Jane · běžný hlas']];
// Made for the user with Qwen3-TTS VoiceDesign and picked from ten (2026-12-26); English only.
const ANIME = [['anime-shy', 'Hina · stydlivá'], ['anime-sweet', 'Momo · sladká'], ['anime-calm', 'Shizuka · klidná'], ['anime-princess', 'Reina · hrdá'], ['anime-dreamy', 'Yume · zasněná'], ['anime-sister', 'Nao · dospělá']];
export const LOCAL_VOICES = {
  cs: [group('Česky', [['aira-female-reference', 'Aira · původní česká'], ...BOTH])],
  en: [group('Anime (anglicky)', ANIME), group('Ostatní (anglicky)', BOTH)],
};

export function fillVoices(select, groups) {
  select.replaceChildren(...groups.map((g) => {
    const el = Object.assign(document.createElement('optgroup'), { label: g.label });
    el.append(...g.voices.map(([value, label]) => new Option(label, value)));
    return el;
  }));
}
