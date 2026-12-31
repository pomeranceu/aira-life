// Plays real speech audio and drives the mouth from it (P1 level; P3 replaces the vowel guess with
// wLipSync). Openness follows the audio's loudness envelope, measured on the very buffer that is
// playing, so it stays in sync with what is heard. Vowel shapes come from the text: syllable peaks of
// the envelope are matched in order to the vowels of the sentence, and neighbouring vowels cross-fade.

import { voiceGain, softTop, TOP } from './loudness.js';
import { VISEME_OF } from './lipsync.js';
import { MouthTrack, loadVowels } from './vowels.js';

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

/**
 * Mouth source (?lips=…):
 *  - 'vowels' (default): vowels recognised in the queued audio itself, any voice (vowels.js); no delay needed.
 *  - 'wlipsync' (P3): vowels A I U E O and closed-mouth class S recognised from the audio itself
 *    with the profile of that voice (lipsync/<engine>-<lang>.json); openness = loudness. A voice without
 *    a profile falls back to 'rms' for its sentences.
 *  - 'rms': loudness -> 'aa' only (fallback named in the architecture when no profile is available).
 *  - 'text': P1 method, loudness + vowels guessed from the sentence text.
 */
const LIPS = new URLSearchParams(location.search).get('lips') ?? 'vowels';
// Loudness range of AIRA's voice for the wLipSync node, log10(RMS over its 64 ms analysis window),
// measured on four Pocket TTS sentences: pauses below -2.8, median -1.3..-1.9, peaks -0.8. The library
// default (-2.5..-1.5) would open the mouth fully for half of all speech, so it was open or shut.
const LIP_VOLUME = { min: -2.4, max: -0.85 };
// How far the mouth trails the audio entering the analysis (64 ms window, node smoothing, mouth damping),
// measured in P3 (docs/P3_REPORT.md). The audible audio is held back by this minus the device's own
// output latency, so mouth and sound line up. ?lipLead=<s> overrides it for measurements.
export const LIP_LEAD = Number(new URLSearchParams(location.search).get('lipLead') ?? 0.115);
// The P1 methods read the envelope from the buffer, so they can simply look ahead by the mouth damping
// time (Life.updateFace) instead of delaying the audio; measured lag without it: 35-60 ms.
const ENVELOPE_LOOKAHEAD = 0.04;
const TRACK_LOOKAHEAD = 0.045; // the mouth's damping in life.js, measured
const LIP_SMOOTHNESS = 0.035; // node smooth-damp time (library default 0.05)

// All her voices are 24 kHz. At the device's own rate every streamed chunk was resampled on its own and clicked at each seam
// (measured 2026-12-28 at 44.1 kHz: 3-40 clicks in 5 s of speech); now the whole output is resampled at once.
export const voiceContext = () => new AudioContext({ sampleRate: 24000 });

export class SpeechPlayer {
  constructor(life) {
    this.life = life;
    this.ctx = null;
    this.items = new Map();
    this.current = null;
    this.onEnd = null;
    this.mode = LIPS;
    this.track = null; // MouthTrack of the queued speech, once its small network is loaded
    if (LIPS === 'vowels') loadVowels().then((v) => { this.track = new MouthTrack(v); }, (err) => console.warn('[lips] loudness only', err));
    this.lipsNodes = new Map(); // "<engine>-<lang>" -> wLipSync node, or null when that voice has no profile
  }

  /**
   * wLipSync node for one voice (TTS engine + language, architecture 6.4a), created once. Null when the
   * voice has no calibrated profile (or wLipSync fails): that speech then uses the RMS fallback.
   * The profile may carry its own loudness range (`volume: {min, max}`), since voices differ in level.
   */
  async lipsFor(engine, lang) {
    const key = `${engine}-${lang}`;
    if (!this.lipsNodes.has(key)) {
      let node = null;
      try {
        const [{ createWLipSyncNode }, { profileUrl }] = await Promise.all([import('wlipsync'), import('./lipsync.js')]);
        const res = await fetch(profileUrl(engine, lang));
        if (!res.ok) throw new Error(`no lip-sync calibration for ${key}`);
        const profile = await res.json();
        node = await createWLipSyncNode(this.ctx, profile);
        node.minVolume = profile.volume?.min ?? LIP_VOLUME.min;
        node.maxVolume = profile.volume?.max ?? LIP_VOLUME.max;
        node.smoothness = LIP_SMOOTHNESS;
      } catch (err) {
        console.warn(`[p3] ${key}: wLipSync unavailable, RMS mouth instead`, err);
      }
      this.lipsNodes.set(key, node);
    }
    return this.lipsNodes.get(key);
  }

  /** Seconds the audio is held back: lead for the mouth minus what the device adds anyway. */
  get audioDelay() {
    if (this.mode === 'vowels') return 0;
    return Math.max(0, LIP_LEAD - (this.ctx?.outputLatency || 0));
  }

  async load(name) {
    if (this.items.has(name)) return this.items.get(name);
    this.ctx ??= voiceContext();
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

  /** Plays a speech file. `engine`/`lang` say whose voice it is (all demo files: Pocket TTS, Czech). */
  async play(name, { engine = 'pocket', lang = 'cs' } = {}) {
    const item = await this.load(name);
    this.stop();
    await this.ctx.resume();
    const lips = this.mode === 'wlipsync' ? await this.lipsFor(engine, lang) : null;
    const src = this.ctx.createBufferSource();
    src.buffer = item.buffer;
    this.connect(src, lips);
    src.onended = () => {
      // The delayed tail is still audible for audioDelay seconds.
      setTimeout(() => { if (this.current?.src === src) this.finish(); }, this.audioDelay * 1000 + 30);
    };
    src.start();
    // Mouth method for this sentence: wLipSync needs a calibrated profile for this voice, else RMS.
    const method = this.mode === 'vowels' ? 'text' : this.mode === 'wlipsync' && !lips ? 'rms' : this.mode;
    this.current = { item, src, start: this.ctx.currentTime, delay: this.audioDelay, lips, method, voice: `${engine}-${lang}` };
    return item;
  }

  /**
   * Routes one speech source: straight into the lip analysis, and through the shared output path
   * (delay by audioDelay -> volume -> speakers, + the recording tap). Used for files and for the
   * sentences streamed by the core (P5).
   */
  connect(src, lips, voice = document.getElementById('live-voice')?.value) {
    // The analysis sees the audio at once; what is heard (and recorded) is delayed by audioDelay.
    if (lips) src.connect(lips);
    const loud = this.ctx.createGain(); // after the lips: their profiles were made at the voice's own level
    loud.gain.value = voiceGain(voice) / TOP;
    src.connect(loud).connect(this.output().shaper);
  }

  /**
   * Stop / barge-in: the sources are stopped by the caller, but up to audioDelay of sound is still inside
   * the delay line; ramp the output down at once (5 ms) and back up once that tail has passed.
   */
  silenceNow() {
    if (!this.out) return;
    const g = this.out.gain.gain;
    const t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + 0.005);
    g.setValueAtTime(0, t + this.audioDelay + 0.02);
    g.linearRampToValueAtTime(this.level, t + this.audioDelay + 0.04); // never g.value: stopped twice in a row she stayed quiet for good
  }

  /** ?mute=1 (automated tests): same audio clock and timing, silent output. */
  get level() { return this.silent || new URLSearchParams(location.search).get('mute') === '1' ? 0 : 1; }

  /** Her voice off or on again (the button in her panel); music goes on. */
  setSilent(on) {
    this.silent = on;
    if (!this.out) return;
    const g = this.out.gain.gain;
    g.cancelScheduledValues(this.ctx.currentTime);
    g.setTargetAtTime(this.level, this.ctx.currentTime, 0.02);
  }

  /** The shared output path, created on first use. */
  output() {
    if (!this.out) {
      const delay = this.ctx.createDelay(1);
      delay.delayTime.value = this.audioDelay;
      const gain = this.ctx.createGain();
      gain.gain.value = this.level;
      const shaper = this.ctx.createWaveShaper();
      shaper.curve = softTop();
      shaper.connect(delay);
      delay.connect(gain).connect(this.ctx.destination);
      if (this.tap) delay.connect(this.tap); // recording: full volume even when the speakers are muted
      this.out = { shaper, delay, gain };
    }
    return this.out;
  }

  /** Audio stream of everything spoken from now on (for screen recordings). */
  recordStream() {
    this.ctx ??= voiceContext();
    if (!this.tap) {
      this.tap = this.ctx.createMediaStreamDestination();
      // Continuous silence: without samples between sentences the WebM muxer squeezed the timeline
      // (a 128 s run came out as an 84 s video with 35 s of audio).
      const silence = this.ctx.createConstantSource();
      silence.offset.value = 0;
      silence.connect(this.tap);
      silence.start();
      this.out?.delay.connect(this.tap);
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
    const { item, start, delay, lips, method } = this.current;
    if (method === 'wlipsync') {
      // Vowel weights from the node (one-hot, smooth-damped), openness from its loudness; S closes.
      // Gamma 0.7 and a partial S: with plain volume x (1 - S) the closed vowels e, i, u (quieter than a, o)
      // barely opened the mouth in the P3 stills.
      const w = lips.weights;
      const open = lips.volume ** 0.7 * (1 - 0.7 * (w.S ?? 0));
      const weights = {};
      for (const [name, viseme] of Object.entries(VISEME_OF)) weights[viseme] = (w[name] ?? 0) * open;
      this.life.setMouth(weights, lips.volume);
      return;
    }
    if (method === 'vowels') {
      const m = this.track.at(this.ctx.currentTime - delay - (this.ctx.outputLatency || 0) + TRACK_LOOKAHEAD);
      this.life.setMouth(m.weights, m.energy);
      return;
    }
    // Position in the buffer that is audible right now (P1 methods).
    const t = this.ctx.currentTime - start - delay - (this.ctx.outputLatency || 0) + ENVELOPE_LOOKAHEAD;
    // A streamed reply (P5) has no whole buffer: its loudness timeline comes with it (graph time).
    const energy = this.current.energyAt
      ? this.current.energyAt(t)
      : item.env[Math.max(0, Math.min(item.env.length - 1, Math.floor(t / FRAME)))];
    const open = Math.min(1, Math.max(0, (energy - 0.06) / 0.7)) ** 0.8;
    if (method === 'rms') {
      this.life.setMouth({ aa: open }, energy);
      return;
    }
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
