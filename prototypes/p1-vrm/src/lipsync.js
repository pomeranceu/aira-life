// Lip sync from audio (P3): wLipSync (MIT, port of uLipSync) recognises the vowels A I U E O from MFCC
// features of the very audio that is playing. Its WASM is used twice:
//  - live, inside wLipSync's AudioWorklet node (createWLipSyncNode), fed by the speech source;
//  - offline here (MfccEngine), running the identical code path block by block. That is how the Czech
//    profile is calibrated (MFCC of AIRA's own voice, Pocket TTS) and how accuracy is measured, so profile
//    and runtime can never disagree about the features.
const WASM_URL = './vendor/wlipsync/dist/wlipsync.wasm';
const MFCC_NUM = 12;

/**
 * One calibrated profile per TTS engine + language (architecture 6.4a): every voice has its own MFCC.
 * Today only pocket-cs exists; a missing profile makes the speech player fall back to RMS.
 */
export const profileUrl = (engine, lang) => `./src/lipsync/${engine}-${lang}.json`;
/** Profile phoneme name -> VRM viseme. */
export const VISEME_OF = { A: 'aa', I: 'ih', U: 'ou', E: 'ee', O: 'oh' };

/** wLipSync's processing, offline: same WASM, same ring buffer, `execute` every `blockSize` samples. */
export class MfccEngine {
  static async create() {
    const module = await WebAssembly.compileStreaming(fetch(WASM_URL));
    return new MfccEngine(module);
  }

  constructor(module) {
    this.memory = new WebAssembly.Memory({ initial: 4 });
    this.x = new WebAssembly.Instance(module, { env: { memory: this.memory } }).exports;
  }

  /** Same steps as wLipSync's audio-processor.js (raw calibration data -> precompute). */
  loadProfile(p) {
    const ptr = this.x.load_profile(p.targetSampleRate, p.sampleCount, p.melFilterBankChannels, p.compareMethod,
      p.mfccs.length, p.mfccDataCount, p.useStandardization ? 1 : 0);
    const view = new DataView(this.memory.buffer, ptr, p.mfccs.length * p.mfccDataCount * MFCC_NUM * 4);
    let o = 0;
    for (const m of p.mfccs) for (const d of m.mfccCalibrationDataList) for (const v of d.array) { view.setFloat32(o, v, true); o += 4; }
    this.x.precompute_profile();
    this.profile = p;
  }

  /**
   * Runs `samples` (mono Float32Array at `rate`) through the pipeline. Returns one frame per execute:
   * { t: end time of the analysed block (s), index, name, volume (RMS), mfcc[12] }.
   */
  analyse(samples, rate, blockSize = 512) {
    this.x.set_input(rate);
    const size = this.x.get_input_buffer_size();
    const ring = new Float32Array(this.memory.buffer, this.x.get_input_buffer(), size);
    ring.fill(0);
    const volume = new DataView(this.memory.buffer, this.x.get_volume_ptr(), 4);
    const frames = [];
    let idx = 0;
    for (let i = 0; i < samples.length; i += 1) {
      ring[idx] = samples[i];
      idx = (idx + 1) % size;
      if ((i + 1) % blockSize === 0) {
        const index = this.x.execute(idx);
        const mfcc = Array.from(new Float32Array(this.memory.buffer, this.x.mfccOut.value, MFCC_NUM));
        frames.push({ t: (i + 1) / rate, index, name: this.profile.mfccs[index]?.name, volume: volume.getFloat32(0, true), mfcc });
      }
    }
    return frames;
  }
}

/**
 * Profile that only exists to make `execute` run (calibration needs the MFCC, not the scores).
 * It has 12 entries on purpose: wLipSync's execute() copies `mfccCount` (= number of profile entries)
 * coefficients into mfccOut, not MFCC_NUM, so fewer entries means fewer coefficients.
 */
export function dummyProfile(params) {
  return { ...params, mfccNum: MFCC_NUM, mfccDataCount: 1,
    mfccs: Array.from({ length: MFCC_NUM }, () => ({ name: '-', mfccCalibrationDataList: [{ array: Array(MFCC_NUM).fill(0) }] })) };
}

/**
 * Vowel nuclei of a recording: frames whose loudness is at least `share` of the recording's 95th
 * percentile (vowels carry most of the energy; consonants and pauses fall below).
 */
export function nucleusFrames(frames, share = 0.55) {
  const vols = frames.map((f) => f.volume).sort((a, b) => a - b);
  const ref = vols[Math.floor(vols.length * 0.95)] || 1;
  return frames.filter((f) => f.volume >= ref * share);
}

/** Evenly spaced pick of `n` items (deterministic). */
export function spread(items, n) {
  if (items.length <= n) return items;
  return Array.from({ length: n }, (_, i) => items[Math.floor((i * items.length) / n)]);
}

/**
 * wLipSync profile from calibration MFCC per name ({ A: [mfcc...], ..., S: [...] }), always 12 entries
 * (see dummyProfile: with fewer entries the runtime would compare fewer coefficients). Each name gets
 * `parts[name]` entries, made from consecutive slices of its frames (different words of the recording).
 */
export function buildProfile(byName, params, parts, count = 24) {
  const entries = [];
  for (const [name, list] of Object.entries(byName)) {
    const k = parts[name] ?? 1;
    for (let p = 0; p < k; p += 1) entries.push({ name, list: list.slice(Math.floor((p * list.length) / k), Math.floor(((p + 1) * list.length) / k)) });
  }
  if (entries.length !== MFCC_NUM) throw new Error(`profile needs ${MFCC_NUM} entries, got ${entries.length}`);
  count = Math.min(count, ...entries.map((e) => e.list.length)); // every entry needs the same count
  return {
    ...params, mfccNum: MFCC_NUM, mfccDataCount: count,
    mfccs: entries.map(({ name, list }) => ({ name, mfccCalibrationDataList: spread(list, count).map((array) => ({ array })) })),
  };
}

/** Quiet but not silent frames (consonants, breath, word edges) - the "closed mouth" class S. */
export function consonantFrames(frames, from = 0.08, to = 0.3) {
  const vols = frames.map((f) => f.volume).sort((a, b) => a - b);
  const ref = vols[Math.floor(vols.length * 0.95)] || 1;
  return frames.filter((f) => f.volume >= ref * from && f.volume < ref * to);
}
