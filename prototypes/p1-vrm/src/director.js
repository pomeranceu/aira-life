// Situation-based animation control. The body plays one base clip at a time (plus a cross-fade), chosen
// from the catalog by state and context; full-body one-shots ('body' layer) return to the base when done.
// Upper-body and additive gestures run on the gesture layer over any base, also while sitting.
// Emotions change face and posture.
import * as THREE from 'three';
import { GESTURE_ALIASES, LOW_STATES, REACTIONS, RULES } from './catalog.js';

export class Director {
  constructor({ mixer, catalog, gestures, life }) {
    this.mixer = mixer;
    this.catalog = catalog;
    this.gestures = gestures;
    this.life = life;
    this.state = null;
    this.current = null; // { action, clip, entry }
    this.oneShot = null; // { action, kind, fadeOut }
    this.fades = new Map(); // action -> { weight, from, to, t, dur }
    this.time = 0;
    this.idleTime = 0;
    this.sinceAction = 0;
    this.walking = false; // the walk goes on while she listens, thinks or talks (walk.js)
    this.idleVariant = null;
    this.variantTimer = 0;
    this.variantCount = 0;
    this.backTimer = 0;
    this.backCount = 0;
    this.cues = [];
    this.cueClock = 0;
    this.lastSentenceGesture = -Infinity;
    this.log = [];
    mixer.addEventListener('finished', (e) => this.onFinished(e.action));
  }

  /**
   * Cross-fades the body to `clip`. once = play one time and hold the last frame.
   *
   * Weights are faded here, not with three's fadeIn/fadeOut/crossFadeTo: those always fade out from
   * weight 1, so a new request in the middle of a cross-fade made the outgoing pose jump (the live test
   * measured a 23 deg arm jump in one frame). Every active action moves linearly from its current weight
   * to its target over the same time, so the weights keep summing to 1 even when fades are interrupted.
   */
  play(clip, { fade = 0.6, once = false } = {}) {
    const action = this.mixer.clipAction(clip);
    if (this.current?.action === action && !once) return action;
    const first = this.fades.size === 0; // nothing on the body yet: start fully weighted, not from the T-pose
    const startWeight = first ? 1 : (this.fades.get(action)?.weight ?? 0);
    // A looping clip that is still fading out keeps its time, so returning to it does not jump.
    if (once || startWeight === 0) action.reset();
    action.enabled = true;
    action.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
    action.clampWhenFinished = once;
    action.setEffectiveTimeScale(1).setEffectiveWeight(startWeight).play();
    for (const [a, f] of this.fades) {
      if (a !== action) Object.assign(f, { from: f.weight, to: 0, t: 0, dur: fade });
    }
    this.fades.set(action, { weight: startWeight, from: startWeight, to: 1, t: 0, dur: fade });
    const prevBones = this.current?.clip.userData.humanBones ?? new Set();
    this.current = { action, clip };
    const bones = new Set([...clip.userData.humanBones, ...prevBones]);
    this.life.setClipBones(bones);
    clearTimeout(this.bonesTimer);
    this.bonesTimer = setTimeout(() => this.life.setClipBones(clip.userData.humanBones), (fade + 0.1) * 1000);
    this.log.push({ t: +(performance.now() / 1000).toFixed(2), clip: clip.name });
    return action;
  }

  pick(tag, usable, opts) { return this.catalog.pick(tag, this.time, usable, opts); }

  /** Standing and not busy standing up: full-body one-shots are authored standing. */
  get standing() { return this.state !== 'sitting' && !LOW_STATES.includes(this.state) && this.oneShot?.kind !== 'sitExit'; }

  setState(state) {
    if (state === this.state && !this.pendingState) return;
    const leavingSit = this.state === 'sitting' && state !== 'sitting';
    this.state = state;
    this.life.setActivity(state);
    this.idleTime = 0;
    this.variantTimer = 0;
    this.backTimer = 0;
    if (state !== 'speaking') this.cues = [];
    if (this.oneShot) this.oneShot = null;
    if (leavingSit) {
      const exit = this.pick('sit:exit', () => true, { ignoreCooldown: true });
      if (exit) {
        this.oneShot = { action: this.play(exit.clip, { fade: exit.fadeIn, once: true }), kind: 'sitExit', fadeOut: exit.fadeOut };
        return;
      }
    }
    this.enterBase(state);
  }

  enterBase(state, fade) {
    if (this.walking && ['idle', 'relaxed', 'listening', 'thinking', 'speaking'].includes(state)) return;
    const any = () => true;
    if (state === 'sitting') {
      const enter = this.pick('sit:enter', any, { ignoreCooldown: true });
      if (enter) this.play(enter.clip, { fade: fade ?? enter.fadeIn, once: true });
      return;
    }
    // Idle keeps its current stance variant; the other states pick their base from the catalog.
    const entry = (state === 'idle' && this.idleVariant) || this.pick(`state:${state}`, any, { ignoreCooldown: true })
      || this.catalog.get('neutral');
    this.play(entry.clip, { fade: fade ?? entry.fadeIn });
    this.current.entry = entry;
  }

  /** Emotion reaction: face + posture; an optional gesture tag. */
  react(emotion, intensity = 0.8) {
    const r = REACTIONS[emotion] ?? REACTIONS.neutral;
    this.life.setEmotion(r.expression ?? 'neutral', intensity);
    if (r.tag) this.perform(r.tag);
  }

  /**
   * Plays a gesture for `tag` (e.g. 'action:wave', 'sentence:question'). Full-body variants only while
   * standing; elsewhere an upper-body or additive variant of the same tag is used. Returns the entry id.
   */
  perform(tag, { force = false } = {}) {
    const key = GESTURE_ALIASES[tag] ?? tag;
    const usable = (e) => e.layer !== 'base' && (e.layer !== 'body' || (this.standing && this.state !== 'thinking'))
      && !(e.layer === 'gesture' && this.oneShot);
    const e = this.pick(key, usable, { ignoreCooldown: force });
    return e ? this.run(e) : null;
  }

  /** Plays one catalog entry (gesture, additive or full-body one-shot). Returns its id. */
  run(e) {
    this.log.push({ t: +(performance.now() / 1000).toFixed(3), run: e.id, layer: e.layer });
    if (e.layer === 'body') {
      this.gestures.stopAll();
      this.oneShot = { action: this.play(e.clip, { fade: e.fadeIn, once: true }), kind: e.id, fadeOut: e.fadeOut };
    } else {
      this.gestures.play(e, e.clip);
    }
    this.sinceAction = 0;
    return e.id;
  }

  /** Explicit request (UI, user command): ignores cooldowns. */
  gesture(kind) { return this.perform(kind, { force: true }); }

  /** Gesture cues for the speech that starts now: [{ tag, at (0..1), source }] over `duration` seconds. */
  speak(cues, duration) {
    this.cues = cues.map((c) => ({ ...c, t: c.at * duration }));
    this.cueClock = 0;
  }

  onFinished(action) {
    if (!this.oneShot || this.oneShot.action !== action) return;
    const { fadeOut } = this.oneShot;
    this.oneShot = null;
    this.enterBase(this.state, fadeOut);
  }

  /** Ends a running full-body one-shot (dance) now, back to the base of the current state. */
  stopOneShot() {
    if (this.oneShot) this.onFinished(this.oneShot.action);
  }

  /** Advances the weight fades; call before mixer.update. */
  updateWeights(dt) {
    for (const [action, f] of this.fades) {
      f.t = Math.min(f.dur, f.t + dt);
      f.weight = f.dur > 0 ? f.from + (f.to - f.from) * (f.t / f.dur) : f.to;
      action.setEffectiveWeight(f.weight);
      if (f.to === 0 && f.t >= f.dur) {
        action.stop();
        this.fades.delete(action);
      }
    }
  }

  update(dt) {
    this.time += dt;
    this.updateWeights(dt);
    // Speech cues: explicit tags always, sentence-type gestures at most every RULES.sentenceGap seconds.
    if (this.cues.length) {
      this.cueClock += dt;
      while (this.cues.length && this.cues[0].t <= this.cueClock) {
        const c = this.cues.shift();
        if (c.source === 'tag') this.perform(c.tag);
        else if (this.time - this.lastSentenceGesture >= RULES.sentenceGap && !this.gestures.busy && this.perform(c.tag)) {
          this.lastSentenceGesture = this.time;
        }
      }
    }
    if (this.auto === false || this.oneShot) return;
    if (this.state === 'listening' && !this.gestures.busy) {
      this.backTimer += dt;
      if (this.backTimer > RULES.backchannelEvery[this.backCount % RULES.backchannelEvery.length]) {
        this.perform('listen:backchannel');
        this.backTimer = 0;
        this.backCount += 1;
      }
    }
    if (this.state !== 'idle') return;
    this.idleTime += dt;
    this.sinceAction += dt;
    this.variantTimer += dt;
    if (this.variantTimer > RULES.idleVariantEvery[this.variantCount % RULES.idleVariantEvery.length]) {
      this.variantTimer = 0;
      this.variantCount += 1;
      const next = this.pick('idle:variant', (e) => e !== this.current?.entry, { ignoreCooldown: true });
      if (next) {
        this.idleVariant = next;
        this.enterBase('idle');
      }
    } else if (this.idleTime > RULES.idleActionAfter && this.sinceAction > RULES.idleActionCooldown) {
      this.perform('idle:action');
    }
  }
}
