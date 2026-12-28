// She walks along the bottom of the screen: the clip walks on the spot, the app moves the window (p4-overlay/main.js) at the
// speed of her feet. Gravity (always at the bottom, falls when dropped) is the app's as well.
import { $ } from './panel.js';

const EVERY = [60, 180]; // s of standing between two walks
const QUIET = 15; // s without a word before she sets off
const FAR = 500; // px; a shorter walk looked like half a step
const SIDE = 78; // degrees; a full 90 would hide her face
const FOOT_SPEED = 1.5; // m/s of "Walking.fbx" at 1 m hip height (measured on the standing foot, 2026-12-28)
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

export class Walker {
  /** `mayWalk(quiet)`: allowed now, nobody has spoken for `quiet` seconds. */
  constructor(bridge, mayWalk) {
    this.bridge = bridge;
    this.walking = false;
    this.rest();
    setInterval(() => {
      if (performance.now() < this.next || !mayWalk(QUIET) || !this.free()) return;
      this.rest();
      this.stroll();
    }, 1000);
  }

  rest() { this.next = performance.now() + (EVERY[0] + Math.random() * (EVERY[1] - EVERY[0])) * 1000; }

  /** Standing with nothing to do, seen whole, and the user does not have the mouse on her. */
  free() {
    const p = window.__p1;
    const d = p?.director;
    return Boolean(d) && !this.walking && d.state === 'idle' && !d.oneShot && !p.overlay?.over && !p.overlay?.dragging
      && !document.documentElement.classList.contains('settings') && $('stage').clientHeight / p.pxPerMetre() > 1.2;
  }

  /** Somewhere else on this screen, at least a few steps away. */
  async stroll() {
    const s = await this.bridge.stage();
    const room = s.right - s.left;
    const options = [s.left + Math.random() * room, s.left, s.right].filter((x) => Math.abs(x - s.x) >= Math.min(FAR, room / 2));
    if (options.length) await this.to(options[0]);
  }

  /** In front of what the user does, and back after a while. */
  async getInWay() {
    const s = await this.bridge.stage();
    if (!s.cursorHere || !this.free()) { this.bridge.set('block', true); return; } // another screen: the app puts her there
    if (!await this.to((s.left + s.right) / 2, 1.1)) return;
    await wait(8000);
    if (this.free()) await this.to(s.x);
  }

  /** Walks to `x` (window's left edge); false when something interrupted her. */
  async to(x, pace = 0.75) {
    const p = window.__p1;
    const d = p.director;
    const name = p.clipNames().find((n) => n === 'Mixamo: Walking');
    if (!name) return false;
    this.walking = true;
    const { x: from } = await this.bridge.stage();
    const look = p.life.lookMode;
    const own = Number($('turn').value);
    d.auto = false;
    p.look('off');
    const action = p.clip(name);
    d.walking = true;
    action.timeScale = pace;
    const hips = p.vrm.humanoid.getNormalizedBoneNode('hips').position.y * p.vrm.scene.scale.x;
    await this.turn(own, x > from ? SIDE : -SIDE);
    const watch = setInterval(() => { if (d.current.action !== action) this.bridge.set('walk', false); }, 50); // she dances, sits down…
    const arrived = d.current.action === action && await this.bridge.walk(x, FOOT_SPEED * hips * p.pxPerMetre() * pace);
    clearInterval(watch);
    d.walking = false;
    if (d.current.action === action) d.enterBase(d.state, 0.4);
    await this.turn(x > from ? SIDE : -SIDE, own);
    p.look(look);
    d.auto = true;
    this.walking = false;
    return arrived;
  }

  async turn(from, to) {
    const t0 = performance.now();
    for (let k = 0; k < 1;) {
      k = Math.min(1, (performance.now() - t0) / 350);
      window.__p1.turn(from + (to - from) * k * k * (3 - 2 * k));
      await wait(16);
    }
  }
}
