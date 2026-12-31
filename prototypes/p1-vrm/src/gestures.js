// Gesture layer (P2): upper-body gestures on top of any base animation, standing or sitting.
//
// Two kinds, both blended inside Life.update (which starts every frame from the mixer's pose, so nothing
// accumulates):
//  - override ('gesture'): a clip or VRMA file. For the masked bones the gesture's own rotation is blended
//    over the base by weight x mask weight: arms follow the gesture fully, spine and head only partly so the
//    base posture (sitting, leaning) stays readable.
//  - additive ('additive'): keyframed offsets in degrees (nod, head shake, shrug, open palm). They are added
//    to whatever the base does, so the same nod works standing, sitting or while thinking.
// Envelopes are smoothstep in and out; a new gesture releases the running one from its current weight, so
// interrupting never jumps.
import * as THREE from 'three';
import { curve } from './flow.js';

const DEG = Math.PI / 180;
const smooth = (x) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'].flatMap((f) =>
  ['Metacarpal', 'Proximal', 'Intermediate', 'Distal'].map((s) => f + s));
const GROUPS = Object.fromEntries(['left', 'right'].map((side) => [`@${side}Arm`,
  [`${side}Shoulder`, `${side}UpperArm`, `${side}LowerArm`, `${side}Hand`, ...FINGERS.map((f) => side + f)]]));

/** Mask spec from the catalog ({bone or @group: weight}) -> Map(bone -> weight). */
export function expandMask(spec = {}) {
  const out = new Map();
  for (const [key, w] of Object.entries(spec)) for (const bone of GROUPS[key] ?? [key]) out.set(bone, w);
  return out;
}

const curves = new WeakMap();
/** Keys [[t, x, y, z], ...] as one flowing line. */
function sampleKeys(keys, t) {
  if (!curves.has(keys)) curves.set(keys, curve(keys.map(([at, ...v]) => [at, v])));
  return [t, ...curves.get(keys)(t)];
}

export class GestureLayer {
  constructor(vrm) {
    this.byNode = new Map(Object.keys(vrm.humanoid.humanBones)
      .map((b) => [vrm.humanoid.getNormalizedBoneNode(b)?.name, b]));
    this.active = [];
    this.log = [];
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
  }

  /**
   * Starts a gesture. `entry` is the catalog entry; `clip` (override) is an AnimationClip on the
   * normalized rig. Returns the running gesture.
   */
  play(entry, clip = null) {
    for (const g of this.active) this.release(g);
    const range = entry.range ?? [0, clip ? clip.duration : Math.max(...Object.values(entry.keys).map((k) => k.at(-1)[0]))];
    const speed = entry.speed ?? 1;
    const g = { entry, elapsed: 0, start: range[0], dur: (range[1] - range[0]) / speed, speed,
      fadeIn: entry.fadeIn ?? 0.3, fadeOut: entry.fadeOut ?? 0.4, weight: 0, scale: entry.scale ?? 1, release: null, soft: new Map(), ease: 1 };
    if (entry.layer === 'gesture') {
      const mask = expandMask(entry.maskSpec);
      g.tracks = [];
      for (const track of clip.tracks) {
        const [node, prop] = track.name.split('.');
        const bone = this.byNode.get(node);
        if (prop !== 'quaternion' || !mask.has(bone)) continue;
        g.tracks.push({ bone, w: mask.get(bone), interp: track.createInterpolant() });
      }
    }
    this.active.push(g);
    this.log.push({ t: +(performance.now() / 1000).toFixed(2), id: entry.id });
    return g;
  }

  /**
   * Fades a running gesture out from its current weight over its own fadeOut. (Using the newcomer's
   * fade-in was too short: a 0.15 s nod releasing a 75 deg palm turn spun the wrists at ~1100 deg/s.)
   */
  release(g) {
    if (!g.release) g.release = { from: g.weight, t: 0, dur: Math.max(0.3, g.fadeOut) };
  }

  stopAll() { for (const g of this.active) this.release(g); }

  get busy() { return this.active.some((g) => !g.release); }

  update(dt) {
    for (const g of this.active) {
      g.elapsed += dt;
      g.ease = 1 - Math.exp(-18 * dt);
      if (g.release) {
        g.release.t += dt;
        g.weight = g.release.from * (1 - smooth(g.release.t / g.release.dur));
      } else {
        g.weight = smooth(g.elapsed / g.fadeIn) * smooth((g.dur - g.elapsed) / g.fadeOut);
      }
    }
    this.active = this.active.filter((g) => (g.release ? g.release.t < g.release.dur : g.elapsed < g.dur));
  }

  /**
   * Applies the active gestures to this frame's start rotations (Map bone -> Quaternion). Entries are
   * replaced, never mutated: they are the mixer's cached pose.
   */
  apply(start) {
    for (const g of this.active) {
      if (g.weight <= 0) continue;
      const time = g.start + Math.min(g.elapsed, g.dur) * g.speed;
      if (g.tracks) {
        for (const { bone, w, interp } of g.tracks) {
          const base = start.get(bone);
          if (!base) continue;
          this._q.fromArray(interp.evaluate(time));
          // Recorded hands twitch by a few degrees here and there.
          const soft = g.soft.get(bone)?.slerp(this._q, g.ease) ?? this._q.clone();
          g.soft.set(bone, soft);
          start.set(bone, base.clone().slerp(soft, g.weight * w));
        }
      } else {
        // Offsets rotate about the parent's axes (pre-multiplied), so "arm forward" means forward whatever
        // the arm's own twist is. (Post-multiplying turned an upper-arm swing into a twist and the forearm
        // went sideways - seen in the first P2 contact sheet.)
        const s = g.weight * g.scale;
        for (const [bone, keys] of Object.entries(g.entry.keys)) {
          const base = start.get(bone);
          if (!base) continue;
          const [, x, y, z] = sampleKeys(keys, time);
          this._e.set(x * s * DEG, y * s * DEG, z * s * DEG);
          start.set(bone, this._q.setFromEuler(this._e).clone().multiply(base));
        }
      }
    }
  }
}
