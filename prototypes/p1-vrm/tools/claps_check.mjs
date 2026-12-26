// Self-check of the clap detector on synthetic sound: node tools/claps_check.mjs [speech.wav ...] (WAVs must not trigger it).
import { readFileSync } from 'node:fs';
import { ClapDetector } from '../src/claps.js';

const RATE = 48000;
let seed = 7;
const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };
const room = (sec, level = 0.002) => Float32Array.from({ length: sec * RATE }, () => noise() * level);
function burst(out, at, { amp = 0.5, tau = 0.01, tone = 0, echo = 0.1 } = {}) {
  for (let i = 0, k = Math.round(at * RATE); i < 0.4 * RATE && k + i < out.length; i++) {
    const t = i / RATE;
    const s = tone ? Math.sin(2 * Math.PI * tone * t) : noise();
    out[k + i] += s * amp * (Math.exp(-t / tau) + echo * Math.exp(-t / 0.08));
  }
  return out;
}
const hears = (x, rate = RATE) => { const d = new ClapDetector(rate); let n = 0; for (let i = 0; i < x.length; i += 128) n += d.feed(x.subarray(i, i + 128)); return n; };
const series = (times, o, level) => times.reduce((x, t) => burst(x, t, o), room(times.at(-1) + 1.5, level));
const check = (name, got, want) => { console.log(got === want ? 'ok  ' : 'FAIL', name, got); if (got !== want) process.exitCode = 1; };

check('three claps', hears(series([1, 1.4, 1.8])), 1);
check('three quick claps', hears(series([1, 1.2, 1.4])), 1);
check('three slow, quiet claps', hears(series([1, 1.7, 2.4], { amp: 0.12 })), 1);
check('three claps in a noisy room', hears(series([1, 1.4, 1.8], {}, 0.02)), 1);
check('three claps over a fan and hum', hears(series([2, 2.4, 2.8], { amp: 0.8 }, 0.05)), 1);
check('two claps', hears(series([1, 1.4])), 0);
check('applause', hears(series([1, 1.2, 1.4, 1.6, 1.8, 2, 2.2])), 0);
check('three knocks', hears(series([1, 1.4, 1.8], { tone: 180, tau: 0.03 })), 0);
check('claps too far apart', hears(series([1, 2.5, 4])), 0);
for (const f of process.argv.slice(2)) {
  const b = readFileSync(f), at = b.indexOf('data') + 8;
  const pcm = new Int16Array(b.buffer.slice(b.byteOffset + at, b.byteOffset + at + ((b.length - at) & ~1)));
  check(`speech ${f.slice(-6)}`, hears(Float32Array.from(pcm, (s) => s / 32768), b.readUInt32LE(24)), 0);
}
