// She walks along the bottom of the screen: the clip walks on the spot, the app moves the window (p4-overlay/main.js) at the
// speed of her feet. Gravity (always at the bottom, falls when dropped) is the app's as well.
import { $ } from './panel.js';

const STANDS = ['idle', 'relaxed', 'listening', 'speaking', 'thinking'];
const SIDE = 78; // degrees; a full 90 would hide her face
const FOOT_SPEED = 1.5; // m/s of "Walking.fbx" at 1 m hip height (measured on the standing foot, 2026-12-28)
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
    return Boolean(d) && !this.walking && STANDS.includes(d.state) && (asked || !d.oneShot && !p.overlay?.over) && !p.overlay?.dragging
      && !document.documentElement.classList.contains('settings') && (p.pad?.full[1] ?? $('stage').clientHeight) / p.pxPerMetre() > 1.2;
  }

  /** To a place on the screen (physical px): walks under it, jumps up, touches it, and goes back.
   * `card` = the thing cannot be seen: she takes out a card with its name beside her and taps that. `arrived(ok)` = her hand is there. */
  async point({ x: px, y: py, card, click = Boolean(card) }, arrived) {
    const p = window.__p1;
    if (!this.free(true) || localStorage.getItem('live-walk') === 'off') { arrived(false); return; }
    this.walking = true;
    const { director: d, life: { held } } = p;
    const look = p.life.lookMode;
    let { x: tx, y: ty, same, here, area } = await this.bridge.spot(px, py);
    const floor = area.y + area.height - here.height;
    // Beside the thing, on the side with room, so that she does not stand in front of it.
    const place = (side) => {
      const arm = held.arm(side);
      const y = Math.round(Math.min(floor, Math.max(area.y - 20, ty - arm.y + arm.reach * 0.3)));
      const up = Math.min(arm.reach * 0.96, Math.abs(ty - (y + arm.y)));
      const across = Math.max(Math.sqrt(arm.reach ** 2 - up ** 2), arm.reach * 0.85) * (side === 'right' ? 1 : -1);
      return { side, x: Math.round(tx + across - arm.x), y };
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
    let ok = true;
    if (same && Math.abs(to.x - here.x) > 40) ok = await this.to(to.x, 1.9);
    this.walking = true;
    if (ok) {
      d.auto = false;
      const spot = () => ({ x: tx - window.screenX, y: ty - window.screenY });
      const eyes = setInterval(() => { const s = spot(); p.pointer((s.x / innerWidth) * 2 - 1, 1 - (s.y / innerHeight) * 2); }, 50);
      held.point(to.side, spot);
      ok = await this.bridge.hop(to.x, to.y);
      const note = card && ok && this.mark('card', spot(), card);
      await wait(note ? 450 : 250);
      if (ok && click) {
        held.tap();
        await wait(170);
        this.mark('ring', spot());
        note?.classList.add('gone');
      }
      arrived(ok);
      await wait(click ? 650 : 3500);
      clearInterval(eyes);
      held.point(to.side, null);
      p.look(look);
      if (ok) await this.bridge.land();
      d.auto = true;
    } else arrived(false);
    this.walking = false;
    if (!ok || !this.free(true)) return; // the user took her: she stays where they put her
    if (same) { if (Math.abs(to.x - here.x) > 40) await this.to(here.x, 1.2); } else {
      this.walking = true;
      if (await this.bridge.hop(here.x, here.y)) await this.bridge.land();
      this.walking = false;
    }
  }

  mark(className, { x, y }, textContent = '') {
    const r = Object.assign(document.createElement('div'), { className, textContent });
    r.style.left = `${x}px`;
    r.style.top = `${y}px`;
    if (className === 'ring') r.onanimationend = () => r.remove(); else setTimeout(() => r.remove(), 1600);
    document.body.append(r);
    return r;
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
