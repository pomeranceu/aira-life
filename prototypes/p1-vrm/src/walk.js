// She walks along the bottom of the screen: the clip walks on the spot, the app moves the window (p4-overlay/main.js) at the
// speed of her feet. Gravity (always at the bottom, falls when dropped) is the app's as well.
import { $ } from './panel.js';

const STANDS = ['idle', 'relaxed', 'listening', 'speaking', 'thinking'];
const SIDE = 78; // degrees; a full 90 would hide her face
const THING = 52; // degrees towards a thing she presses or shows
const FOOT_SPEED = 1.5; // m/s of "Walking.fbx" at 1 m hip height (measured on the standing foot, 2026-12-28)
/** She may go to another screen on her own (settings). */
export const roams = () => localStorage.getItem('live-roam') !== 'off';
export const NO_SEAT = 'žádné okno na téhle obrazovce nemá horní okraj dost nízko, aby se nad něj vešla; pomůže nějaké okno zmenšit nebo stáhnout níž';
const STOPPED = 'něco pohyb zastavilo';
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

export class Walker {
  constructor(bridge) {
    this.bridge = bridge;
    this.walking = false;
  }

  /** Standing with nothing to do and seen whole; `asked` = the user wants it, so the mouse may be on her. */
  free(asked = false) {
    const p = window.__p1;
    const d = p?.director;
    return Boolean(d) && !this.walking && STANDS.includes(d.state) && (asked || !d.oneShot && !p.overlay?.over) && !p.overlay?.dragging && !p.life.held?.hit && !p.life.held?.seat && !p.pad?.giant
      && !document.documentElement.classList.contains('settings') && (p.pad?.full[1] ?? $('stage').clientHeight) / p.pxPerMetre() > 1.2;
  }

  /** To a place on the screen (physical px): reaches for it, or first walks there and jumps up when it is too far or too high, and goes back.
   * `more` = the next place comes right away: she stays in the air. `card` = the thing cannot be seen: she takes out a card with its name beside her and taps that. `arrived(ok)` = her hand is there. */
  async point({ x: px, y: py, card, click = Boolean(card), more = false }, arrived) {
    const p = window.__p1;
    const next = this.stay; // she is still up from the last one
    this.stay = null;
    clearTimeout(next?.timer);
    if (!next && !this.free(true) || localStorage.getItem('live-walk') === 'off') { next?.down(); arrived(false); return; }
    this.walking = true;
    const { director: d, life: { held } } = p;
    const look = next?.look ?? p.life.lookMode;
    let s = await this.bridge.spot(px, py);
    const start = next?.start ?? { ...s.here, area: s.from };
    if (!s.same && !roams()) { next?.down(); this.walking = Boolean(next); arrived(false); return; }
    if (!s.same) {
      if (next) { held.point(next.side, null); await this.bridge.land(); }
      if (!await this.cross(s.from, s.area, s.here)) { this.walking = false; arrived(false); return; }
      this.walking = true;
      s = await this.bridge.spot(px, py);
    }
    let { x: tx, y: ty } = s;
    const { here, area } = s;
    const floor = area.y + area.height - here.height;
    // Near enough: only the hand goes there. The window never slides with her standing still.
    const middle = here.x + here.width / 2;
    const near = [tx < middle ? 'right' : 'left'].find((side) => {
      const arm = held.arm(side);
      return Math.hypot(here.x + arm.x - tx, here.y + arm.y - ty) < arm.reach && (next || Math.abs(tx - middle) > arm.reach * 0.6);
    });
    if (next && !near && held.lowTo) { held.point(next.side, null); held.stoop(0); await wait(700); }
    // Beside the thing, on the side with room, so that she does not stand in front of it.
    const place = (side) => {
      const arm = held.arm(side);
      const y = Math.round(Math.min(floor, Math.max(area.y - 20, ty - arm.y + arm.reach * 0.3)));
      const up = Math.min(arm.reach * 0.96, Math.abs(ty - (y + arm.y)));
      const across = Math.max(Math.sqrt(arm.reach ** 2 - up ** 2), arm.reach * 0.6) * 0.88 * (side === 'right' ? 1 : -1);
      // Too low for her arm: she bends down to it, and stands a little farther because she leans forward.
      const low = Math.max(0, ty - (y + arm.y) - arm.reach * 0.75) / p.pxPerMetre();
      const forward = low > 0.03 ? held.stoop(low) * Math.sin(THING * Math.PI / 180) * p.pxPerMetre() * (side === 'right' ? 1 : -1) : 0;
      held.stoop(0);
      return { side, x: Math.round(tx + across + forward - arm.x), y, low: low > 0.03 ? low : 0 };
    };
    let to = place('right'); // facing the user, her right arm is on the left of the screen
    if (to.x + here.width > area.x + area.width + here.width * 0.3) to = place('left');
    if (card) {
      let arm = held.arm('right');
      const right = here.x + arm.x - arm.reach > area.x + 80;
      if (!right) arm = held.arm('left');
      tx = here.x + arm.x + arm.reach * (right ? -0.98 : 0.98);
      ty = here.y + arm.y - arm.reach * 0.2;
      to = { side: right ? 'right' : 'left', x: here.x, y: here.y };
    }
    if (near) to = { side: near, x: here.x, y: here.y };
    // She always turns to the thing, less when it is right in front of her.
    const own = Number($('turn').value);
    const facing = ({ x }) => own + THING * Math.max(-1, Math.min(1, (tx - x - here.width / 2) / (here.width * 0.35)));
    let ok = true;
    const standing = here.y >= floor - 5;
    if (standing && Math.abs(to.x - here.x) > 15) {
      if (next) held.point(next.side, null);
      ok = await this.to(to.x, 1.1, facing(to), Boolean(next));
    }
    this.walking = true;
    if (ok) {
      d.auto = false;
      const spot = () => ({ x: tx - window.screenX, y: ty - window.screenY });
      const eyes = setInterval(() => { const s = spot(); p.pointer((s.x / innerWidth) * 2 - 1, 1 - (s.y / innerHeight) * 2); }, 50);
      held.point(to.side, spot);
      const turned = this.turn(this.angle ?? own, facing(to));
      if (!near && !card && (!standing || to.y < floor - 5)) {
        if (standing) { held.crouch(0.7); await wait(260); held.crouch(0); }
        ok = await this.bridge.hop(to.x, to.y);
      }
      else {
        if (to.low) held.stoop(to.low);
        await wait(to.low ? 900 : next ? 250 : 500); // the arm goes there
      }
      await turned;
      const note = card && ok && this.card(spot(), card);
      await wait(note ? 450 : 200);
      if (ok && click) {
        held.tap();
        await wait(350); // the finger is down
        note?.classList.add('gone');
      }
      const down = async () => {
        const up = Boolean(p.pad?.air);
        this.stay = null;
        clearInterval(eyes);
        held.point(to.side, null);
        held.stoop(0);
        p.look(look);
        if (ok) await Promise.all([this.bridge.land().then(() => { if (up) held.landed(); }), this.turn(this.angle ?? own, own)]);
        else p.turn(own);
        this.angle = null;
        d.auto = true;
        this.walking = false;
        if (ok) await this.back(start);
      };
      if (ok && more) {
        await wait(330);
        clearInterval(eyes);
        this.stay = { start, look, down, side: to.side, timer: setTimeout(down, 4000) }; // the next one did not come
        arrived(ok);
        return;
      }
      arrived(ok);
      await wait(click ? 900 : 3500);
      await down();
      return;
    }
    arrived(false);
    this.walking = false;
  }

  /** Where the user had her, unless they have taken her meanwhile. */
  async back(start) {
    if (!this.free(true)) return;
    const { from, here } = await this.bridge.spot(NaN, NaN);
    if ((from.x !== start.area.x || from.y !== start.area.y) && !await this.cross(from, start.area, here)) return;
    if (Math.abs((await this.bridge.stage()).x - start.x) > 15) await this.to(start.x, 1);
    else await this.turn(this.angle ?? 0, Number($('turn').value));
  }

  /** From one screen to another: on foot to the edge, then a jump. */
  async cross(own, other, here) {
    const p = window.__p1;
    const { life: { held }, director: d } = p;
    const right = other.x + other.width / 2 > own.x + own.width / 2;
    const side = right ? SIDE : -SIDE;
    const edge = right ? own.x + own.width - here.width : own.x;
    if (Math.abs(edge - here.x) > 15) { if (!await this.to(edge, 1.4, side)) return false; } else await this.turn(this.angle ?? Number($('turn').value), side);
    this.walking = true;
    d.auto = false;
    held.crouch(1);
    await wait(380);
    const ok = await this.bridge.leap(right ? other.x : other.x + other.width - here.width);
    if (ok) held.landed(); else held.crouch(0);
    await wait(420);
    d.auto = true;
    this.walking = false;
    return ok;
  }

  card({ x, y }, textContent) {
    const r = Object.assign(document.createElement('div'), { className: 'card', textContent });
    r.style.left = `${x}px`;
    r.style.top = `${y}px`;
    setTimeout(() => r.remove(), 1600);
    document.body.append(r);
    return r;
  }

  /** In front of what the user does, and back after a while. */
  async getInWay() {
    if (Math.random() < 0.5 && this.free()) { this.go('giant'); return; }
    const s = await this.bridge.stage();
    if (!s.cursorHere && !roams()) { if (this.free()) await this.stroll(s); return; }
    if (!s.cursorHere || !this.free()) { this.bridge.set('block', true); return; } // another screen: the app puts her there
    await this.stroll(s);
  }

  /** To the middle of her own screen and back after a while. */
  async stroll(s) {
    if (!await this.to((s.left + s.right) / 2, 1.1)) return;
    await wait(8000);
    if (this.free()) await this.to(s.x);
  }

  /** Where the user or she herself wants to go (corelink.js: walk_right, step_left…). "" = done, else why not. */
  async go(kind, started, asked = false, gait = '') {
    const open = asked && this.settings?.shown(); // the settings stand in her way: they step aside and come back
    if (open) { this.settings.close(); await wait(300); }
    try { return await this.goes(kind, started, gait); } finally { if (open) this.settings.open(); }
  }

  async goes(kind, started = () => {}, gait = '') {
    const p = window.__p1;
    const { held } = p.life;
    if (kind === 'down' && !held.seat) return 'na žádném okně nesedí, už je dole';
    if (held.seat) { started(); const ok = await this.bridge.getDown(); if (kind === 'down') return ok ? '' : STOPPED; }
    for (let i = 0; i < 25 && !this.free(true); i += 1) await wait(200); // she gets up first
    if (!this.free(true)) return 'teď se hýbat nemůže';
    if (kind === 'flat') {
      started();
      held.impact(1, true);
      await wait(4500);
      return '';
    }
    if (kind === 'giant') {
      started();
      return await this.bridge.giant(held.hairLine()) ? '' : STOPPED;
    }
    if (kind === 'window') {
      const there = await this.bridge.findSeat(held.seatLine());
      if (!there) return NO_SEAT;
      started();
      // Low ones she jumps on, to the others she climbs.
      const { here } = await this.bridge.spot(NaN, NaN);
      if (this.bridge.climb && here.y - there.y > 0.55 * p.pxPerMetre()) return await this.climb(there, here) ? '' : STOPPED;
      held.crouch(0.7);
      await wait(260);
      held.crouch(0);
      return await this.bridge.sit(there) ? '' : STOPPED;
    }
    if (kind === 'screen') {
      const far = await Promise.all([this.bridge.spot(1e6, 0), this.bridge.spot(-1e6, 0)]);
      const other = far.find((s) => !s.same);
      if (!other) return 'druhý monitor není';
      started();
      return await this.cross(other.from, other.area, other.here).then(async (ok) => { if (ok) await this.turn(this.angle ?? 0, Number($('turn').value)); return ok; }) ? '' : STOPPED;
    }
    const s = await this.bridge.stage();
    const step = p.pxPerMetre() * 0.6;
    if (kind === 'step-right' && s.right - s.x < 15) kind = 'step-left'; // no room on that side: rather the other way than not at all
    else if (kind === 'step-left' && s.x - s.left < 15) kind = 'step-right';
    const x = { middle: (s.left + s.right) / 2, right: s.right, left: s.left, across: s.x - s.left > s.right - s.x ? s.left : s.right,
      'step-right': Math.min(s.right, s.x + step), 'step-left': Math.max(s.left, s.x - step) }[kind];
    if (Math.abs(x - s.x) < 15) return 'dál to nejde, už tam stojí';
    started();
    return await this.to(x, 1, Number($('turn').value), kind.startsWith('step'), gait) ? '' : STOPPED;
  }

  /** Goes under the window, turns to it, climbs up its front, turns round on its edge and sits down. */
  async climb(there, here) {
    const p = window.__p1;
    const { life: { held }, director: d } = p;
    const own = Number($('turn').value);
    const back = there.x > here.x ? 180 : -180;
    if (Math.abs(there.x - here.x) > 15) { if (!await this.to(there.x, 1, back)) return false; } else await this.turn(this.angle ?? own, back);
    this.walking = true;
    d.auto = false;
    const look = p.life.lookMode;
    p.look('off');
    // A window high above her: first a jump, so that her hands reach it.
    const now = (await this.bridge.spot(NaN, NaN)).here;
    const reach = there.bottom - 0.12 * now.height;
    let ok = true;
    if (now.y > reach) {
      held.crouch(1);
      await wait(320);
      held.crouch(0);
      held.climb(there);
      ok = await this.bridge.hop(there.x, Math.max(there.y, reach));
      held.climb(null);
    }
    if (ok) {
      held.climb(there);
      await wait(350); // takes hold of it
      ok = await this.bridge.climb(there, p.pxPerMetre());
    }
    if (ok) ok = await this.bridge.settle(there);
    held.climb(null);
    if (!ok && !p.overlay?.dragging) this.bridge.land();
    await this.turn(back, own);
    this.angle = null;
    p.look(look);
    if (!held.seat) d.auto = true;
    this.walking = false;
    return ok;
  }

  /** Walks to `x` (window's left edge); false when something interrupted her. `gait` = a way of walking from the catalog: with a `speed`
   * (m/s at 1 m hip height) the legs are its own (running, skipping), else it lies over the walk and goes with its steps. */
  async to(x, pace = 0.75, end = Number($('turn').value), step = false, gait = '') { // `end` = how she stands turned there, `step` = only a few steps aside, half turned
    const p = window.__p1;
    const d = p.director;
    const way = gait && p.catalog.get(gait);
    const { flow, gown } = p.life;
    const size = gown ? way?.gown ?? 1 : 1;
    pace = way?.pace ?? pace;
    const name = p.clipNames().find((n) => n === 'Mixamo: Walking');
    if (!name) return false;
    this.walking = true;
    const { x: from } = await this.bridge.stage();
    const look = p.life.lookMode;
    const own = Number($('turn').value);
    const side = step ? 50 : SIDE;
    d.auto = false;
    p.look('off');
    if (way?.speed) d.settle();
    const action = way?.speed ? d.current.action : p.clip(name);
    d.walking = true;
    if (!way?.speed) action.timeScale = pace;
    if (way) flow.play(way.clip, { scale: size, clock: way.speed ? undefined : () => (action.time / action.getClip().duration) % 1 });
    const hips = p.vrm.humanoid.getNormalizedBoneNode('hips').position.y * p.vrm.scene.scale.x;
    await this.turn(this.angle ?? own, x > from ? side : -side);
    const watch = setInterval(() => { if (d.current.action !== action) this.bridge.set('walk', false); }, 50); // she dances, sits down…
    const arrived = d.current.action === action && await this.bridge.walk(x, (way?.speed ? way.speed * size : FOOT_SPEED * pace) * hips * p.pxPerMetre());
    clearInterval(watch);
    d.walking = false;
    if (way) flow.release(0.5);
    // Her last steps turn her round; only then she stands.
    if (!way?.speed && d.current.action === action) { action.timeScale = Math.min(pace, 0.8); setTimeout(() => { if (d.current.action === action) d.enterBase(d.state, 0.6); }, 350); }
    await this.turn(x > from ? side : -side, end);
    p.look(look);
    d.auto = true;
    this.walking = false;
    return arrived;
  }

  async turn(from, to) {
    this.angle = to;
    if (Math.abs(to - from) < 2) return;
    const t0 = performance.now();
    for (let k = 0; k < 1;) {
      k = Math.min(1, (performance.now() - t0) / (Math.abs(to - from) * 7.5 + 250));
      window.__p1.turn(from + (to - from) * k * k * (3 - 2 * k));
      await wait(16);
    }
  }
}
