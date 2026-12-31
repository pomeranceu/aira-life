// How loud each voice speaks by itself, in dB (voiced parts, measured 2026-12-31: the cloud ones on voices/*.mp3, the local ones on
// a sentence from their server). They differ by 13 dB, so a change of character sounded as if the volume had been turned down.
const LEVEL = { Achernar: -16.7, Achird: -18, Algenib: -17.7, Algieba: -16.9, Alnilam: -14.9, Aoede: -17.4, Autonoe: -16.8, Callirrhoe: -15,
  Charon: -15.9, Despina: -12.9, Enceladus: -15.2, Erinome: -15.7, Fenrir: -16.6, Gacrux: -14.1, Iapetus: -17, Kore: -16.5, Laomedeia: -15.3,
  Leda: -16.2, Orus: -17.9, Puck: -17.9, Pulcherrima: -19.4, Rasalgethi: -16.3, Sadachbia: -17.9, Sadaltager: -17.5, Schedar: -20.8,
  Sulafat: -15, Umbriel: -16.8, Vindemiatrix: -15.8, Zephyr: -15.3, Zubenelgenubi: -16.5,
  'aira-female-reference': -20, jane: -23, eve: -23.9, anna: -21.6, azelma: -23,
  'anime-princess': -23.3, 'anime-calm': -22.6, 'anime-dreamy': -19.1, 'anime-shy': -26, 'anime-sweet': -24.9, 'anime-sister': -20.6 };
const WANTED = -15; // as Aira's own voice in the cloud

/** What brings this voice to the common loudness; only ever louder. */
export const voiceGain = (voice) => Math.max(1, 10 ** ((WANTED - (LEVEL[voice] ?? WANTED)) / 20));

/** Peaks above 0.8 are rounded off instead of cut (for a WaveShaper). */
export const softTop = () => Float32Array.from({ length: 4097 }, (_, i) => {
  const x = (i / 2048 - 1) * TOP;
  const a = Math.abs(x);
  return a < 0.8 ? x : Math.sign(x) * (0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2));
});
/** The shaper's curve covers this much; the signal goes in divided by it. */
export const TOP = 4;
