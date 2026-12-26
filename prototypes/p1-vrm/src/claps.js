// Three claps. A clap is a sharp, wide-band burst out of near silence that is gone within ~0.1 s; a voice goes on after
// its loud start and a knock on the desk has little sound above 1 kHz.
const BLOCK_S = 0.005;
const GAP_S = [0.12, 0.9]; // between two claps
const AFTER_S = 0.45; // quiet after the third: applause and drums go on

export class ClapDetector {
  constructor(rate) {
    this.size = Math.round(rate * BLOCK_S);
    this.a = Math.exp((-2 * Math.PI * 1000) / rate); // one-pole split at 1 kHz
    this.low = 0; this.n = 0; this.total = 0; this.high = 0;
    this.floor = 1e-6; // energy of the room, above 1 kHz
    this.block = 0;
    this.hit = null; // burst being judged
    this.claps = []; // times of accepted claps, in blocks
  }

  /** Mono samples (-1..1); true once, when three claps have been heard. */
  feed(samples) {
    let found = false;
    for (const s of samples) {
      this.low = s + (this.low - s) * this.a;
      this.total += s * s;
      this.high += (s - this.low) ** 2;
      if (++this.n === this.size) {
        found = this.step(this.high / this.n, this.total / this.n) || found;
        this.n = 0; this.total = 0; this.high = 0;
      }
    }
    return found;
  }

  step(high, total) {
    const t = ++this.block;
    const sec = (blocks) => blocks * BLOCK_S;
    const loud = high > Math.max(1e-4, this.floor * 40);
    if (this.hit) {
      const h = this.hit;
      h.low = Math.min(h.low, high);
      if (high > h.peak) { h.peak = high; h.bright = high / total; }
      if (sec(t - h.at) >= 0.1) {
        const clap = high < h.peak * 0.05 && h.bright > 0.4;
        if (clap) {
          const gap = sec(h.at - (this.claps.at(-1) ?? -Infinity));
          if (gap > GAP_S[1]) this.claps = [];
          this.claps.push(h.at);
        } else {
          this.claps = [];
          this.floor = Math.max(this.floor, h.low); // it never got quiet: the room is this loud
        }
        this.hit = null;
      }
    } else if (loud) {
      // Too soon after the last sound: not a separate clap.
      if (this.claps.length && sec(t - this.claps.at(-1)) < GAP_S[0]) this.claps = [];
      this.hit = { at: t, peak: high, low: high, bright: high / total };
    } else {
      this.floor += (Math.max(high, 1e-7) - this.floor) * (high > this.floor ? 0.01 : 0.1);
    }
    if (this.claps.length === 3 && !this.hit && sec(t - this.claps[2]) > AFTER_S) { this.claps = []; return true; }
    return false;
  }
}
