// Which vowel is heard, for any voice: 13 cepstral numbers per 10 ms and a small network (tools/vowels/train.py), trained on
// 17 voices (Gemini, Pocket, anime). It runs when the audio is queued, so the mouth knows a little ahead what comes.
const N = 720, F = 1024, BANDS = 24; // samples of a frame at 24 kHz, FFT size, mel bands: as in train.py
const RATE = 24000;
/** Order of the network's answers; the last one is a consonant or a pause. */
const SHAPES = ['aa', 'ee', 'ih', 'oh', 'ou'];

const mel = (f) => 2595 * Math.log10(1 + f / 700);
const inv = (m) => 700 * (10 ** (m / 2595) - 1);
const window_ = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
const edges = Array.from({ length: BANDS + 2 }, (_, i) => inv(mel(100) + ((mel(6000) - mel(100)) * i) / (BANDS + 1)));
const bank = Array.from({ length: BANDS }, (_, b) => Float64Array.from({ length: F / 2 + 1 }, (__, k) => {
  const f = (k * RATE) / F;
  return Math.max(0, Math.min((f - edges[b]) / (edges[b + 1] - edges[b]), (edges[b + 2] - f) / (edges[b + 2] - edges[b + 1])));
}));

function power(frame) {
  const re = new Float64Array(F), im = new Float64Array(F);
  for (let i = 0; i < N; i += 1) re[i] = frame[i] * window_[i];
  for (let i = 1, j = 0; i < F; i += 1) {
    let bit = F >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let len = 2; len <= F; len <<= 1) {
    const half = len >> 1;
    for (let k = 0; k < half; k += 1) {
      const c = Math.cos((-2 * Math.PI * k) / len), s = Math.sin((-2 * Math.PI * k) / len);
      for (let i = k; i < F; i += len) {
        const x = re[i + half] * c - im[i + half] * s, y = re[i + half] * s + im[i + half] * c;
        re[i + half] = re[i] - x; im[i + half] = im[i] - y; re[i] += x; im[i] += y;
      }
    }
  }
  return Float64Array.from({ length: F / 2 + 1 }, (_, k) => re[k] * re[k] + im[k] * im[k]);
}

export async function loadVowels() {
  const net = await (await fetch('./src/lipsync/vowels.json')).json();
  /** Probabilities [A, E, I, O, U, consonant] of one frame of N samples (24 kHz). */
  return (frame) => {
    const p = power(frame);
    const log = bank.map((b) => { let s = 1e-7; for (let k = 0; k < b.length; k += 1) s += b[k] * p[k]; return Math.log(s); });
    const x = net.mean.map((m, i) => {
      let c = 0;
      for (let b = 0; b < BANDS; b += 1) c += log[b] * Math.cos((Math.PI * (i + 1) * (b + 0.5)) / BANDS);
      return (c - m) / net.std[i];
    });
    const h = net.b1.map((b, j) => Math.tanh(x.reduce((s, v, i) => s + v * net.w1[i][j], b)));
    const e = net.b2.map((b, j) => Math.exp(h.reduce((s, v, i) => s + v * net.w2[i][j], b)));
    const sum = e.reduce((a, b) => a + b);
    return e.map((v) => v / sum);
  };
}

/** Mouth shapes for every 10 ms of one running voice, looked up by the time at which it is heard. */
export class MouthTrack {
  constructor(vowels) {
    this.vowels = vowels;
    this.clear();
  }

  clear() {
    this.frames = []; // [time, loudness in dB, probabilities]
    this.tail = new Float32Array(0);
    this.end = 0;
    this.peak = -30;
  }

  /** Audio that starts at `when` (s). A piece that follows the previous one is read across the seam. */
  add(data, rate, when, now) {
    if (rate !== RATE) return; // shortcut: every voice here speaks at 24 kHz, resample when one does not
    if (Math.abs(when - this.end) > 0.002) this.tail = new Float32Array(0);
    const all = new Float32Array(this.tail.length + data.length);
    all.set(this.tail);
    all.set(data, this.tail.length);
    const from = when - this.tail.length / RATE, step = RATE / 100;
    let i = 0;
    for (; i + N <= all.length; i += step) {
      const frame = all.subarray(i, i + N);
      let e = 1e-10;
      for (const v of frame) e += v * v;
      const db = 10 * Math.log10(e / N);
      this.peak = Math.max(db, this.peak - 0.02, -45); // the voice's own loud vowels, forgotten by 2 dB a second
      this.frames.push([from + (i + N / 2) / RATE, db - this.peak, db > -60 ? this.vowels(frame) : [0, 0, 0, 0, 0, 1]]);
    }
    this.tail = all.slice(i);
    this.end = when + data.length / RATE;
    const old = this.frames.findIndex((f) => f[0] > now - 2);
    if (old > 500) this.frames.splice(0, old);
  }

  /** { weights, energy } at time t: averaged over 50 ms, so single wrong guesses do not twitch. */
  at(t) {
    let lo = 0, hi = this.frames.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.frames[m][0] < t - 0.025) lo = m + 1; else hi = m; }
    const p = [0, 0, 0, 0, 0, 0];
    let open = 0, n = 0;
    for (; lo < this.frames.length && this.frames[lo][0] <= t + 0.025; lo += 1, n += 1) {
      const [, db, q] = this.frames[lo];
      const o = Math.min(1, Math.max(0, (db + 24) / 18)); // 24 dB under the loudest vowel the lips are closed
      open += o;
      for (let k = 0; k < 6; k += 1) p[k] += q[k] * o;
    }
    if (!n) return { weights: {}, energy: 0 };
    const weights = {};
    SHAPES.forEach((s, k) => { weights[s] = p[k] / n; }); // the consonant's share is what stays closed
    return { weights, energy: open / n };
  }
}
