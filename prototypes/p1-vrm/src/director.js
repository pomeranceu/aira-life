// Situation-based animation control: one body clip at a time (plus a cross-fade), chosen by state and
// context. Emotions change face and posture; gestures are one-shots that return to the state's base.
import * as THREE from 'three';
import { BASE, IDLE_RULES, ONE_SHOTS, REACTIONS } from './catalog.js';

export class Director {
  constructor({ mixer, findClip, life, relaxed }) {
    this.mixer = mixer;
    this.findClip = findClip;
    this.life = life;
    this.relaxed = relaxed;
    this.state = null;
    this.current = null; // { action, clip }
    this.oneShot = null; // { action, kind, fadeOut }
    this.pendingState = null;
    this.rotation = new Map();
    this.fades = new Map(); // action -> { weight, from, to, t, dur }
    this.idleTime = 0;
    this.sinceAction = 0;
    this.log = [];
    mixer.addEventListener('finished', (e) => this.onFinished(e.action));
  }

  pick(key, clips) {
    const usable = clips.filter((c) => this.findClip(c));
    if (!usable.length) return null;
    const i = this.rotation.get(key) ?? 0;
    this.rotation.set(key, i + 1);
    return this.findClip(usable[i % usable.length]);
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
    this.log.push({ t: performance.now(), clip: clip.name });
    return action;
  }

  setState(state) {
    if (state === this.state && !this.pendingState) return;
    const leavingSit = this.state === 'sitting' && state !== 'sitting';
    this.state = state;
    this.life.setActivity(state);
    this.idleTime = 0;
    if (this.oneShot) this.oneShot = null;
    if (leavingSit) {
      const exit = this.findClip(BASE.sitting.exit);
      if (exit) {
        this.oneShot = { action: this.play(exit, { fade: 0.5, once: true }), kind: 'sitExit', fadeOut: 0.7 };
        return;
      }
    }
    this.enterBase(state);
  }

  enterBase(state, fade) {
    const spec = BASE[state];
    if (state === 'sitting') {
      const enter = this.findClip(spec.enter);
      if (enter) this.play(enter, { fade: fade ?? spec.fadeIn, once: true });
      return;
    }
    const clip = this.pick(`base:${state}`, spec.clips) ?? this.relaxed;
    this.play(clip, { fade: fade ?? spec.fadeIn });
  }

  /** Emotion reaction: face + posture; an optional gesture plays once. */
  react(emotion, intensity = 0.8) {
    const r = REACTIONS[emotion] ?? REACTIONS.neutral;
    this.life.setEmotion(r.expression ?? 'neutral', intensity);
    if (r.gesture) this.gesture(r.gesture);
  }

  gesture(kind) {
    if (this.state === 'sitting') return false; // gestures are authored standing
    const spec = ONE_SHOTS[kind];
    const clip = spec && this.pick(`shot:${kind}`, spec.clips);
    if (!clip) return false;
    this.oneShot = { action: this.play(clip, { fade: spec.fadeIn, once: true }), kind, fadeOut: spec.fadeOut };
    this.sinceAction = 0;
    return true;
  }

  onFinished(action) {
    if (!this.oneShot || this.oneShot.action !== action) return;
    const { fadeOut, kind } = this.oneShot;
    this.oneShot = null;
    this.enterBase(kind === 'sitExit' ? this.state : this.state, fadeOut);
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
    this.updateWeights(dt);
    if (this.auto !== false && this.state === 'idle' && !this.oneShot) {
      this.idleTime += dt;
      this.sinceAction += dt;
      if (this.idleTime > IDLE_RULES.firstActionAfter && this.sinceAction > IDLE_RULES.cooldown) {
        this.gesture('idleAction');
      }
    }
  }
}
