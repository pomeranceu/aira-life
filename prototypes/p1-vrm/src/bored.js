// Left alone for a while she sits on a window (walk.js), lies down or sits on the floor; a word, a touch or a call and she is up again.
const AFTER = [150, 260]; // s of quiet before she gets bored
const REST = [420, 720]; // s until the next time
const STAYS = [70, 130]; // s down
const PERCH = [120, 300]; // s on a window
const POSES = ['lying', 'tummy', 'tummy', 'hugging', 'crossed', 'oneknee', 'elbows', 'leanback', 'wall'];
const between = ([a, b]) => a + Math.random() * (b - a);

export class Bored {
  constructor(core) {
    this.core = core;
    this.quiet = 0;
    this.after = between(AFTER);
    setInterval(() => this.tick(), 1000);
    window.addEventListener('aira-touch', (e) => { if (e.detail.kind !== 'stroke') this.up(); });
  }

  /** The user does not talk to her and she has nothing to do; a remark of her own does not count. */
  alone() {
    const { core } = this;
    const p = window.__p1;
    return !core.live?.hearing?.() && !core.bodyBusy && !core.walker?.walking && !p.overlay?.dragging && !p.life.held?.hit && !p.life.held?.seat && !p.pad?.giant
      && !document.documentElement.classList.contains('settings') && !document.hidden;
  }

  get talks() { return Boolean(this.core.speakingSince || this.core.live?.thinking); }

  /** The user said or wrote something. */
  called() { this.quiet = 0; this.up(); }

  tick() {
    const { core } = this;
    if (this.perched) { // only what she climbed on her own: where the user puts her, she stays
      if (!core.life.held?.seat) { this.perched = false; this.quiet = 0; this.after = between(REST); } else if ((this.left -= 1) <= 0 && !this.talks && !window.__p1.overlay?.dragging) core.walker.bridge.getDown();
      return;
    }
    if (!this.alone()) { this.quiet = 0; if (this.down) this.up(); return; }
    if (this.down) {
      if (core.posture !== this.down) { this.end(); return; } // something else moved her
      this.left -= 1;
      if (this.left <= 0) { if (this.down === 'lying' || this.down === 'tummy') this.wake(); else this.up(); }
      return;
    }
    this.quiet += 1;
    if (this.quiet < this.after || this.talks || core.posture || core.director.state !== 'idle' || localStorage.getItem('live-bored') === 'off') return;
    if (Math.random() < 0.5 && core.walker && localStorage.getItem('live-walk') !== 'off') { this.climb(); return; }
    this.settle();
  }

  /** Up on a window; with none free she settles down on the ground. */
  async climb() {
    this.quiet = 0;
    if (await this.core.walker.go('window')) { if (this.alone() && !this.talks && !this.core.posture) this.settle(); return; }
    this.perched = true;
    this.left = between(PERCH);
    this.core.mark('bored', { posture: 'window' });
  }

  settle() {
    const { core } = this;
    const can = POSES.filter((s) => core.hasTag(`state:${s}`));
    if (!can.length) return;
    this.left = between(STAYS);
    core.setPosture(can[Math.floor(Math.random() * can.length)]);
    this.down = core.posture; // in a long gown it may be another one
    core.sendState();
    core.director.react('relaxed', 0.6);
    core.mark('bored', { posture: this.down });
  }

  /** After lying down she sits up first, rubs her eyes and stretches. */
  wake() {
    this.down = 'crossed';
    this.left = 14;
    this.core.setPosture('crossed');
    this.core.sendState();
    setTimeout(() => { if (this.down === 'crossed') this.core.director.run(this.core.director.catalog.get('wake-up')); }, 3200);
  }

  up() {
    if (!this.down) return;
    const mine = this.core.posture === this.down;
    this.end();
    if (mine) { this.core.setPosture(null); this.core.sendState(); }
  }

  end() {
    this.down = null;
    this.quiet = 0;
    this.after = between(REST);
  }
}
