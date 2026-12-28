// The mouse goes back and forth over her: stroking or tickling, not just passing by.
const TURN = 12; // px back before it counts as the other way
const LONG = 25; // px, a shorter way is only a shaking hand
const TIMES = 5; // ways over her...
const WITHIN = 2500; // ...in this many ms

export class Stroke {
  constructor() { this.axes = { x: null, y: null }; }

  /** Where the mouse is now and whether that is on her. True = she has just been stroked; counts again from the start then. */
  feed(x, y, on, now) {
    let found = false;
    for (const [axis, at] of [['x', x], ['y', y]]) {
      const a = this.axes[axis] ??= { from: at, far: at, on: false, ways: [] };
      a.on ||= on;
      if (Math.abs(at - a.from) >= Math.abs(a.far - a.from) && (at - a.from) * (a.far - a.from) >= 0) a.far = at;
      else if (Math.abs(at - a.far) >= TURN) {
        if (a.on && Math.abs(a.far - a.from) >= LONG) a.ways.push(now);
        Object.assign(a, { from: a.far, far: at, on });
      }
      a.ways = a.ways.filter((t) => now - t < WITHIN);
      found ||= a.ways.length >= TIMES;
    }
    if (found) this.stop();
    return found;
  }

  stop() { this.axes = { x: null, y: null }; }
}
