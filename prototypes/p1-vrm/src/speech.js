// Plays real speech audio and drives the mouth from it (P1 level; P3 replaces the vowel guess with
// wLipSync). Openness follows the audio's loudness envelope, measured on the very buffer that is
// playing, so it stays in sync with what is heard. Vowel shapes come from the text: syllable peaks of
// the envelope are matched in order to the vowels of the sentence, and neighbouring vowels cross-fade.

const VOWELS = { a: 'aa', á: 'aa', e: 'ee', é: 'ee', ě: 'ee', i: 'ih', í: 'ih', y: 'ih', ý: 'ih',
  o: 'oh', ó: 'oh', u: 'ou', ú: 'ou', ů: 'ou' };
const FRAME = 0.01; // envelope resolution (s)

function vowelSequence(text) {
  const out = [];
  const lower = text.toLowerCase();
  for (let i = 0; i < lower.length; i += 1) {
    const v = VOWELS[lower[i]];
    if (!v) continue;
    // Diphthongs ou/au/eu are one syllable: keep the first vowel, skip the glide.
    if ((lower[i] === 'o' || lower[i] === 'a' || lower[i] === 'e') && lower[i + 1] === 'u') i += 1;
    out.push(v);
  }
  return out;
}

function analyse(buffer) {
  const data = buffer.getChannelData(0);
  const step = Math.round(buffer.sampleRate * FRAME);
  const n = Math.floor(data.length / step);
  const env = new Float32Array(n);
  for (let f = 0; f < n; f += 1) {
    let s = 0;
    for (let i = f * step; i < (f + 1) * step; i += 1) s += data[i] * data[i];
    env[f] = Math.sqrt(s / step);
  }
  const smoothEnv = env.map((_, f) => (env[Math.max(0, f - 1)] + env[f] + env[Math.min(n - 1, f + 1)]) / 3);
  const sorted = [...smoothEnv].sort((a, b) => a - b);
  const ref = sorted[Math.floor(sorted.length * 0.95)] || 1;
  const norm = smoothEnv.map((x) => Math.min(1, x / ref));
  const peaks = [];
  for (let f = 1; f < n - 1; f += 1) {
    if (norm[f] < 0.3) continue;
    let isMax = true;
    for (let k = Math.max(0, f - 6); k <= Math.min(n - 1, f + 6); k += 1) if (norm[k] > norm[f]) isMax = false;
    if (isMax && (!peaks.length || f - peaks[peaks.length - 1] >= 8)) peaks.push(f);
  }
  return { env: norm, peaks };
}

export class SpeechPlayer {
  constructor(life) {
    this.life = life;
    this.ctx = null;
    this.items = new Map();
    this.current = null;
    this.onEnd = null;
  }

  async load(name) {
    if (this.items.has(name)) return this.items.get(name);
    this.ctx ??= new AudioContext();
    const [audio, text] = await Promise.all([
      fetch(`./speech/${name}.wav`).then((r) => r.arrayBuffer()),
      fetch(`./speech/${name}.txt`).then((r) => r.text()),
    ]);
    const buffer = await this.ctx.decodeAudioData(audio);
    const { env, peaks } = analyse(buffer);
    const vowels = vowelSequence(text);
    const marks = peaks.map((f, i) => ({
      t: f * FRAME,
      v: vowels[Math.round((i * (vowels.length - 1)) / Math.max(1, peaks.length - 1))] ?? 'aa',
    }));
    const item = { name, text, buffer, env, marks, vowels: vowels.length, peaks: peaks.length };
    this.items.set(name, item);
    return item;
  }

  async play(name) {
    const item = await this.load(name);
    this.stop();
    await this.ctx.resume();
    const src = this.ctx.createBufferSource();
    src.buffer = item.buffer;
    // ?mute=1 (automated tests): same audio clock and timing, silent output.
    const gain = this.ctx.createGain();
    gain.gain.value = new URLSearchParams(location.search).get('mute') === '1' ? 0 : 1;
    src.connect(gain).connect(this.ctx.destination);
    if (this.tap) src.connect(this.tap); // recording: full volume even when the speakers are muted
    src.onended = () => {
      if (this.current?.src === src) this.finish();
    };
    src.start();
    this.current = { item, src, start: this.ctx.currentTime };
    return item;
  }

  /** Audio stream of everything spoken from now on (for screen recordings). */
  recordStream() {
    this.ctx ??= new AudioContext();
    if (!this.tap) {
      this.tap = this.ctx.createMediaStreamDestination();
      // Continuous silence: without samples between sentences the WebM muxer squeezed the timeline
      // (a 128 s run came out as an 84 s video with 35 s of audio).
      const silence = this.ctx.createConstantSource();
      silence.offset.value = 0;
      silence.connect(this.tap);
      silence.start();
      this.ctx.resume();
    }
    return this.tap.stream;
  }

  stop() {
    if (!this.current) return;
    const { src } = this.current;
    this.current = null;
    try { src.stop(); } catch { /* already stopped */ }
    this.life.setMouth(null, 0);
  }

  finish() {
    this.current = null;
    this.life.setMouth(null, 0);
    this.onEnd?.();
  }

  get speaking() { return Boolean(this.current); }

  /** Called every frame: mouth for what is audible right now. */
  update() {
    if (!this.current) return;
    const { item, start } = this.current;
    const t = this.ctx.currentTime - start - (this.ctx.outputLatency || 0);
    const f = Math.max(0, Math.min(item.env.length - 1, Math.floor(t / FRAME)));
    const energy = item.env[f];
    const open = Math.min(1, Math.max(0, (energy - 0.06) / 0.7)) ** 0.8;
    // Vowel shape: blend between the previous and next syllable peak.
    const marks = item.marks;
    let i = marks.findIndex((m) => m.t > t);
    if (i === -1) i = marks.length;
    const prev = marks[i - 1] ?? marks[0];
    const next = marks[i] ?? prev;
    const span = Math.max(0.05, (next?.t ?? 0) - (prev?.t ?? 0));
    const k = prev && next && prev !== next ? Math.min(1, Math.max(0, (t - prev.t) / span)) : 0;
    const blend = k * k * (3 - 2 * k);
    const weights = {};
    if (prev) weights[prev.v] = (weights[prev.v] ?? 0) + (1 - blend) * open;
    if (next) weights[next.v] = (weights[next.v] ?? 0) + blend * open;
    this.life.setMouth(weights, energy);
  }
}
