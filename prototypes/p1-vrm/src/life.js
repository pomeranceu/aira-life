// Procedural layers on top of the body clip, on three-vrm's normalized rig:
// breathing and micro motion, posture per situation and emotion, gaze with saccades and head follow,
// head motion while speaking, blinking, emotion expressions and visemes.
//
// Important: three's AnimationMixer only writes a bone when the mixed value changed since its last
// write. Layers must therefore never build on the bone's current value (that would accumulate frame
// after frame on held poses: the head turned 180 deg in the first P1 version). Each frame starts from
// the mixer's own last output (`mixerPose`) and the offsets are recomputed from scratch.
import * as THREE from 'three';
import { VRMExpression, VRMExpressionMorphTargetBind } from '@pixiv/three-vrm';

const deg = THREE.MathUtils.degToRad;
const damp = (current, target, rate, dt) => current + (target - current) * (1 - Math.exp(-rate * dt));
const smooth = (x) => x * x * (3 - 2 * x);
/** Follows `target` like a muscle: starts softly, arrives softly, never overshoots. `s` = {x, v}. */
const follow = (s, target, quick, dt) => {
  s.v += (quick * quick * (target - s.x) - 2 * quick * s.v) * Math.min(dt, 1 / 30);
  s.x += s.v * Math.min(dt, 1 / 30);
  return s.x;
};

// Neutral standing pose (degrees, Euler XYZ on the normalized rig). The model rests in a T-pose and the
// Mixamo "Female Standing Pose" file is a turned fashion pose (hips ~80 deg, one leg kicked back), so
// the neutral stance is defined here: arms relaxed slightly in front of the body, soft elbows, weight a
// little on the right leg, straight torso and head. Small motion comes from the procedural layer.
export const RELAXED = {
  hips: [0, 0, 1.5],
  spine: [0, 0, -1],
  chest: [0, 0, -0.5],
  head: [2, 0, 0],
  leftUpperLeg: [-3, 0, 1], rightUpperLeg: [0, 0, -1],
  leftLowerLeg: [6, 0, 0], leftFoot: [-3, 0, 0],
  leftUpperArm: [-8, 0, -72], rightUpperArm: [-8, 0, 72],
  leftLowerArm: [0, -14, 0], rightLowerArm: [0, 14, 0],
  leftHand: [0, -4, -6], rightHand: [0, 4, 6],
  leftThumbProximal: [0, -8, 0], rightThumbProximal: [0, 8, 0],
};
for (const side of ['left', 'right']) {
  const s = side === 'left' ? -1 : 1;
  for (const finger of ['Index', 'Middle', 'Ring', 'Little']) {
    RELAXED[`${side}${finger}Proximal`] = [0, 0, s * 12];
    RELAXED[`${side}${finger}Intermediate`] = [0, 0, s * 18];
    RELAXED[`${side}${finger}Distal`] = [0, 0, s * 10];
  }
}

/** The relaxed pose as a one-key clip, so the mixer cross-fades into it like into any other clip. */
export function relaxedClip(vrm, name = 'Neutral', overrides = {}) {
  // Every humanoid bone gets a key (identity where RELAXED says nothing): with full coverage the mixer
  // always has a target for each bone, so no bone is ever handed over to code without a cross-fade.
  const tracks = [];
  const bones = new Set();
  for (const bone of Object.keys(vrm.humanoid.humanBones)) {
    const node = vrm.humanoid.getNormalizedBoneNode(bone);
    if (!node || bone === 'leftEye' || bone === 'rightEye') continue; // eyes belong to look-at
    const e = overrides[bone] ?? RELAXED[bone] ?? [0, 0, 0];
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(deg(e[0]), deg(e[1]), deg(e[2])));
    tracks.push(new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, [0], q.toArray()));
    bones.add(bone);
  }
  // Hips height of the rest pose, horizontally centred like the in-place Mixamo clips.
  const hips = vrm.humanoid.getNormalizedBoneNode('hips');
  tracks.push(new THREE.VectorKeyframeTrack(`${hips.name}.position`, [0], (overrides.hipsPosition ?? [0, 1, 0]).map((v) => v * hips.position.y))); // in hip heights, so it fits every character
  const clip = new THREE.AnimationClip(name, 1, tracks);
  clip.userData = { humanBones: bones };
  return clip;
}

// Posture offsets in degrees (normalized rig: +X pitch = chin down/lean forward, +Y yaw = turn to the
// model's left, +Z roll = tilt towards the model's right). Kept small: these are attitudes, not poses.
const POSTURES = {
  neutral: {},
  listening: { head: [3, 0, 5], neck: [1, 0, 0], upperChest: [2, 0, 0] },
  thinking: { head: [-4, 4, -6], neck: [-1, 0, 0] },
  speaking: { head: [1, 0, 0] },
  happy: { head: [-2, 0, 4], upperChest: [-3, 0, 0] },
  // Sadness and anger live mostly in the face and shoulders: a strongly lowered head hides the face
  // under the fringe at close framing (seen in the live test), so the head moves only a little.
  sad: { head: [3, 0, -3], neck: [1, 0, 0], upperChest: [4, 0, 0], chest: [2, 0, 0],
    leftShoulder: [0, -5, -4], rightShoulder: [0, 5, 4] },
  angry: { head: [2, 0, 0], upperChest: [3, 0, 0], leftShoulder: [0, 0, 4], rightShoulder: [0, 0, -4] },
  // Disgust pulls the head back and away.
  disgust: { head: [-3, -7, -3], neck: [-1, -2, 0], upperChest: [-2, 0, 0] },
  confused: { head: [-2, 6, 11], neck: [0, 0, 2] },
  surprised: { head: [-5, 0, 0], upperChest: [-3, 0, 0], leftShoulder: [0, 0, 3], rightShoulder: [0, 0, -3] },
  relaxed: { head: [1, 0, 3], leftShoulder: [0, 0, -3], rightShoulder: [0, 0, 3] },
};
const POSTURE_BONES = ['head', 'neck', 'upperChest', 'chest', 'leftShoulder', 'rightShoulder'];

export const VISEMES = ['aa', 'ih', 'ou', 'ee', 'oh'];
// Maximum weight per mouth shape: wide open shapes are capped harder so speech never looks mechanical.
const VISEME_GAIN = { aa: 0.78, oh: 0.75, ou: 0.75, ee: 0.7, ih: 0.7 };
const FACE_EMOTIONS = ['happy', 'relaxed', 'sad', 'angry', 'disgust', 'surprised', 'thinking', 'confused'];
// Where the eyes go per emotion (offset of the gaze target, metres at the target distance).
const EMOTION_GAZE = { sad: [0, -0.08], disgust: [-0.1, 0.02] };
// Thinking: the eyes wander between "searching" spots and come back to the user now and then.
const THINK_SPOTS = [[0.24, 0.2, -6], [0.0, 0.0, 3], [-0.14, 0.22, 5], [0.2, -0.08, -4], [0.06, 0.26, -7], [0.0, 0.0, 2]];

export class Life {
  constructor(vrm, camera) {
    this.vrm = vrm;
    this.camera = camera;
    this.h = vrm.humanoid;
    this.time = 0;
    this.breath = true;
    this.autoBlink = true;
    this.lookMode = 'cursor';
    this.activity = 'idle';
    this.clipBones = new Set();
    this.emotion = 'neutral';
    this.intensity = 0.8;
    this.weights = new Map();
    this.holds = new Map();
    this.mouth = new Map(VISEMES.map((v) => [v, 0]));
    this.mouthTarget = new Map(VISEMES.map((v) => [v, 0]));
    this.speechEnergy = 0;
    this.blinkTimer = 2;
    this.blinkPhase = -1;
    this.doubleBlink = false;
    this.pointer = new THREE.Vector2(0, 0.1);
    this.gaze = new THREE.Vector3();
    this.saccade = new THREE.Vector2();
    this.saccadeTimer = 1;
    this.aversion = 0;
    this.aversionTimer = 4;
    this.lookTarget = new THREE.Object3D();
    vrm.scene.parent?.add(this.lookTarget);
    if (vrm.lookAt) vrm.lookAt.target = this.lookTarget;
    this.base = new Map();
    for (const [bone, e] of Object.entries(RELAXED)) {
      this.base.set(bone, new THREE.Quaternion().setFromEuler(new THREE.Euler(deg(e[0]), deg(e[1]), deg(e[2]))));
    }
    this.names = new Set(Object.keys(vrm.expressionManager?.expressionMap ?? {}));
    this.freeLips();
    // Same horizontal centring as the Neutral clip and the in-place Mixamo clips.
    this.hipsRest = this.h.getNormalizedBoneNode('hips').position.clone().setX(0).setZ(0);
    this.mixerPose = new Map();
    this.written = new Map();
    this.posture = Object.fromEntries(POSTURE_BONES.map((b) => [b, new THREE.Vector3()]));
    this.headTurn = { x: 0, v: 0 };
    this.headNod = { x: 0, v: 0 };
    this.chestTurn = { x: 0, v: 0 };
    this.breathing = { x: 0, v: 0 };
    this.breathAt = 0;
    this.breathLong = 4.6;
    this.breathDeep = 1;
    this.speechHead = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._v = new THREE.Vector3();
    this._head = new THREE.Vector3();
  }

  node(bone) {
    return this.h.getNormalizedBoneNode(bone);
  }

  setClipBones(bones) { this.clipBones = bones ?? new Set(); }

  setActivity(activity) { this.activity = activity; }

  /** `delight` = smiles, giggles (`giggle` 0..1, held.js) and blushes until it is switched off, whatever else would change her face (senses.js: held for a while). */
  setEmotion(name, intensity = this.intensity) {
    if (this.delight) [name, intensity] = ['relaxed', 0.8];
    this.emotion = name;
    this.intensity = intensity;
  }

  /** Mouth shapes for this frame (0..1 per viseme) and speech energy, from the speech player. */
  setMouth(weights, energy = 0) {
    this.talking = Boolean(weights);
    for (const v of VISEMES) this.mouthTarget.set(v, weights?.[v] ?? 0);
    this.speechEnergy = energy;
  }

  setViseme(name, value) {
    for (const v of VISEMES) this.mouthTarget.set(v, v === name ? value : 0);
  }

  hold(name, value) {
    if (value == null) this.holds.delete(name);
    else this.holds.set(name, value);
  }

  /** The bone's value as the mixer last produced it (see the note at the top of this file). */
  baseRotation(bone, n) {
    const written = this.written.get(bone);
    if (!written || !n.quaternion.equals(written)) this.mixerPose.set(bone, n.quaternion.clone());
    return this.mixerPose.get(bone);
  }

  update(dt) {
    this.time += dt;
    const t = this.time;
    const h = this.h;

    // 1. Start from the mixer output (or the relaxed pose for bones no clip drives).
    const start = new Map();
    for (const bone of Object.keys(h.humanBones)) {
      const n = this.node(bone);
      if (!n) continue;
      if (this.clipBones.has(bone)) {
        start.set(bone, this.baseRotation(bone, n));
      } else {
        start.set(bone, this.base.get(bone) ?? new THREE.Quaternion());
        if (bone === 'hips') n.position.copy(this.hipsRest);
      }
    }
    const offsets = new Map(); // bone -> Euler degrees [x, y, z]
    const add = (bone, x, y, z) => {
      const o = offsets.get(bone) ?? [0, 0, 0];
      o[0] += x; o[1] += y; o[2] += z;
      offsets.set(bone, o);
    };

    // 1a. Weight, sway, steps and her own small movements (flow.js).
    const held = this.held;
    const lifted = held && (held.busy || held.hit || held.dropped || held.bendTo || held.lowTo || held.bend > 0.02 || held.low > 0.02 || held.climbing > 0.02 || held.floating > 0.02 || held.state.pad?.air);
    this.lifted = Boolean(lifted);
    this.flow?.apply(start, dt, Boolean(this.standing?.()) && !lifted && !held?.seat, this.activity === 'idle' && this.lookMode === 'cursor');

    held?.sits(start, dt); // below the gestures: on a window she still nods, waves and writes

    // 1b. Gesture layer (P2): override gestures blend over the start rotations, additive ones rotate them.
    if (this.gestures) {
      this.gestures.update(dt);
      this.gestures.apply(start);
    }

    this.props?.pose(start, dt, this.lifted || Boolean(held?.busy || held?.aim || held?.climbing > 0.02 || held?.floating > 0.02)); // a notepad, a laptop, headphones

    held?.pose(start, dt);

    // Down out of boredom or with music on: the head goes with it, on her tummy the feet as well.
    this.humSway = damp(this.humSway ?? 0, Math.max(this.activity === 'tummy' ? 0.6 : 0, this.props?.groove ?? 0), 1.5, dt);
    if (this.humSway > 0.01) {
      const beat = this.time * 2.2;
      add('head', 2 * this.humSway * Math.sin(beat), 0, 5 * this.humSway * Math.sin(beat / 2));
      if (this.activity === 'tummy') { add('leftLowerLeg', 16 * this.humSway * Math.sin(beat / 2), 0, 0); add('rightLowerLeg', -16 * this.humSway * Math.sin(beat / 2), 0, 0); }
    }


    // 1c. A wide skirt: hanging arms stay outside it (a hand reaching forward or up is left alone).
    if (this.armsOut && !this.held?.busy && !this.held?.aim && !(this.held?.climbing > 0.02) && !(this.held?.floating > 0.02)) {
      for (const [bone, side] of [['leftUpperArm', 1], ['rightUpperArm', -1]]) {
        const q = start.get(bone);
        if (!q) continue;
        const d = new THREE.Vector3(side, 0, 0).applyQuaternion(q);
        const less = this.armsOut - Math.atan2(d.x * side, -d.y);
        const hanging = Math.max(0, -d.y) * Math.max(0, 1 - Math.abs(d.z) * 1.5);
        if (less > 0) start.set(bone, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), side * less * hanging * (1 - (this.props?.w ?? 0))).multiply(q));
      }
    }

    // 2. Breathing and micro motion: slow, small, never large enough to read as "moving".
    if (this.breath) {
      // In is quicker than out, no two breaths are the same, and before she speaks she takes one.
      if (this.activity === 'speaking' && this.breathed !== 'speaking') this.breathAt = Math.min(this.breathAt, 0.15);
      this.breathed = this.activity;
      this.breathAt += dt / this.breathLong;
      if (this.breathAt >= 1) {
        this.breathAt -= 1;
        this.breathLong = 3.8 + Math.random() * 1.6;
        this.breathDeep = Math.random() < 0.08 ? 1.9 : 0.85 + Math.random() * 0.35;
      }
      const p = this.breathAt;
      follow(this.breathing, (p < 0.4 ? smooth(p / 0.4) : 1 - smooth((p - 0.4) / 0.6)) * 2 * this.breathDeep - 1, 9, dt);
      const b = this.breathing.x;
      const s = Math.sin(t * 2 * Math.PI * 0.07);
      add('upperChest', b * 1.2, 0, 0);
      add('chest', b * 0.5, 0, 0);
      add('spine', 0, 0, s * 0.6);
      add('neck', -b * 0.4, 0, 0);
      add('leftShoulder', 0, 0, b * 0.6);
      add('rightShoulder', 0, 0, -b * 0.6);
      add('head', Math.sin(t * 0.31) * 0.8, Math.sin(t * 0.23 + 1) * 1.2, Math.sin(t * 0.17 + 2) * 0.8);
    }

    // 3. Posture of the situation plus the emotion, eased in over about half a second.
    const goal = {};
    for (const src of [POSTURES[this.activity] ?? {}, POSTURES[this.emotion] ?? {}]) {
      const w = src === POSTURES[this.emotion] ? this.intensity : 1;
      for (const [bone, e] of Object.entries(src)) {
        goal[bone] = goal[bone] ?? [0, 0, 0];
        for (let i = 0; i < 3; i += 1) goal[bone][i] += e[i] * w;
      }
    }
    for (const bone of POSTURE_BONES) {
      const g = goal[bone] ?? [0, 0, 0];
      const p = this.posture[bone];
      p.set(damp(p.x, g[0], 3, dt), damp(p.y, g[1], 3, dt), damp(p.z, g[2], 3, dt));
      add(bone, p.x, p.y, p.z);
    }

    // 4. Gaze: cursor or camera, saccades; looks away briefly while thinking or mid-speech.
    const head = h.getRawBoneNode('head');
    head.getWorldPosition(this._head);
    this.saccadeTimer -= dt;
    if (this.saccadeTimer <= 0) {
      this.saccade.set((Math.random() - 0.5) * 0.035, (Math.random() - 0.5) * 0.02);
      this.saccadeTimer = 0.5 + Math.random() * 2.0;
    }
    this.aversionTimer -= dt;
    // Gaze offset goal: thinking wanders between spots (with a matching head tilt), speaking glances
    // away briefly, emotions lower or turn the eyes; everything eases in.
    let goalX = 0;
    let goalY = 0;
    let goalTilt = 0;
    if (this.activity === 'thinking') {
      this.thinkTimer = (this.thinkTimer ?? 0) - dt;
      if (this.thinkTimer <= 0) {
        this.thinkSpot = ((this.thinkSpot ?? -1) + 1) % THINK_SPOTS.length;
        const back = THINK_SPOTS[this.thinkSpot][0] === 0;
        this.thinkTimer = back ? 0.7 + Math.random() * 0.5 : 1.3 + Math.random() * 1.4;
      }
      [goalX, goalY, goalTilt] = THINK_SPOTS[this.thinkSpot];
    } else if (this.activity === 'speaking' && this.aversionTimer < 0.8) {
      goalX = 0.12;
      goalY = 0.09;
    }
    const glance = this.flow?.glance;
    if (glance?.x) { goalX += glance.x; goalY += glance.y; }
    goalY += this.props?.eyes ?? 0; // down at what she writes or reads
    if (Math.abs(goalX - (this.goalX ?? 0)) > 0.3 && this.blinkPhase < 0) this.blinkTimer = Math.min(this.blinkTimer, 0.05); // people blink when they look elsewhere
    this.goalX = goalX;
    const eg = EMOTION_GAZE[this.emotion];
    if (eg) {
      goalX += eg[0] * this.intensity;
      goalY += eg[1] * this.intensity;
    }
    this.gazeOffset ??= new THREE.Vector3();
    this.gazeOffset.x = damp(this.gazeOffset.x, goalX, 5, dt);
    this.gazeOffset.y = damp(this.gazeOffset.y, goalY, 5, dt);
    this.gazeOffset.z = damp(this.gazeOffset.z, goalTilt, 1.5, dt);
    add('head', 0, 0, this.gazeOffset.z);
    if (this.aversionTimer <= 0) this.aversionTimer = 3 + Math.random() * 3;

    const target = this._v;
    const toCamera = this.lookMode === 'camera' || ['listening', 'speaking', 'thinking'].includes(this.activity);
    if (this.lookMode === 'cursor' && !toCamera) {
      target.set(this.pointer.x, this.pointer.y, 0.5).unproject(this.camera).sub(this.camera.position).normalize();
      target.multiplyScalar(this.camera.position.distanceTo(this._head) * 0.8).add(this.camera.position);
    } else {
      target.copy(this.camera.position);
    }
    target.x += this.saccade.x + this.gazeOffset.x;
    target.y += this.saccade.y + this.gazeOffset.y;
    this.gaze.x = damp(this.gaze.x, target.x, 12, dt);
    this.gaze.y = damp(this.gaze.y, target.y, 12, dt);
    this.gaze.z = damp(this.gaze.z, target.z, 12, dt);
    if (this.vrm.lookAt) this.vrm.lookAt.autoUpdate = this.lookMode !== 'off';
    if (this.lookMode !== 'off') {
      this.lookTarget.position.copy(this.gaze);
      const dir = this._v.copy(this.gaze).sub(this._head);
      const yaw = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(Math.atan2(dir.x, dir.z)), -30, 30);
      const pitch = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(Math.atan2(-dir.y, Math.hypot(dir.x, dir.z))), -15, 15);
      // The eyes are there first, then the head, and the chest comes last and only a little.
      const share = glance?.x ? 0.45 : 0.33;
      follow(this.headNod, pitch * share, 7, dt);
      follow(this.headTurn, yaw * share, 7, dt);
      follow(this.chestTurn, yaw * (glance?.x ? 0.18 : 0.08), 3.5, dt);
      add('chest', 0, this.chestTurn.x, 0);
      add('head', this.headNod.x, this.headTurn.x - this.chestTurn.x * 0.5, 0);
    }

    // 5. Head while speaking: small nods following the speech energy, slow sway.
    const e = this.speechEnergy;
    this.speechHead.x = damp(this.speechHead.x, e * 3.5, 6, dt);
    this.speechHead.y = damp(this.speechHead.y, e > 0.05 ? Math.sin(t * 0.9) * 2.5 : 0, 2, dt);
    this.speechHead.z = damp(this.speechHead.z, e > 0.05 ? Math.sin(t * 0.6 + 1) * 1.5 : 0, 2, dt);
    add('head', this.speechHead.x, this.speechHead.y, this.speechHead.z);

    // 6. Write: start rotation * offset (offsets are bounded, nothing accumulates between frames).
    for (const [bone, q0] of start) {
      const n = this.node(bone);
      const o = offsets.get(bone);
      n.quaternion.copy(q0);
      if (o) n.quaternion.multiply(this._q.setFromEuler(this._e.set(deg(o[0]), deg(o[1]), deg(o[2]))));
      const w = this.written.get(bone);
      if (w) w.copy(n.quaternion);
      else this.written.set(bone, n.quaternion.clone());
    }

    for (const bone of this.flow?.touch() ?? []) this.written.get(bone).copy(this.node(bone).quaternion);

    this.updateFace(dt);
  }

  /**
   * VRoid's emotions also shape the mouth (joy holds it wide open), and speech on top of that cannot be seen. For each
   * one the same mouth is added as a negative expression, "lips-<emotion>", which takes it away while she talks.
   */
  freeLips() {
    this.lipsOf = new Map();
    this.talk = 0;
    const em = this.vrm.expressionManager;
    for (const name of FACE_EMOTIONS) {
      const free = new VRMExpression(`lips-${name}`);
      for (const bind of em?.expressionMap[name]?.binds ?? []) {
        const mesh = bind.primitives?.[0];
        const names = mesh && (mesh.geometry.userData.targetNames ?? Object.keys(mesh.morphTargetDictionary ?? {}));
        const index = names?.indexOf(names[bind.index]?.replace('_ALL_', '_MTH_')) ?? -1;
        if (index >= 0 && index !== bind.index) free.addBind(new VRMExpressionMorphTargetBind({ primitives: bind.primitives, index, weight: -bind.weight }));
      }
      if (!free.binds.length) continue;
      em.registerExpression(free);
      this.lipsOf.set(name, free.expressionName);
    }
  }

  updateFace(dt) {
    const cute = this.flow?.cute ?? 0;
    const [mood, moved] = this.flow?.mood ?? [];
    if (this.blush) {
      const red = this.delight || this.shy || cute > 0.3; // `shy` = only the cheeks (senses.js: stroked)
      this.blush.opacity = damp(this.blush.opacity, red ? 1 : 0, red ? 1.2 : 0.5, dt); // stays red for a while after
      this.blush.visible = this.blush.opacity > 0.01;
    }
    const em = this.vrm.expressionManager;
    if (!em) return;
    this.talk = damp(this.talk, this.talking ? 1 : 0, 8, dt);
    for (const name of FACE_EMOTIONS) {
      if (!this.names.has(name)) continue;
      let goal = this.emotion === name ? this.intensity : 0;
      // While thinking, a mild thinking face that slowly comes and goes (never a frozen mask).
      if (name === 'thinking' && this.activity === 'thinking') {
        goal = Math.max(goal, 0.45 + 0.25 * Math.sin(this.time * 0.6));
      }
      // A giggle: only the eyes of the joy, its mouth is a wide open laugh.
      const giggle = this.delight ? this.giggle ?? 0 : 0;
      if (name === 'relaxed') goal *= 1 - 0.5 * giggle;
      if (name === 'relaxed') goal = Math.max(goal, 0.7 * cute);
      if (mood) goal = name === mood ? Math.max(goal, 0.85 * moved) : goal * (1 - moved);
      if (name === 'happy' && giggle) goal = 0.85 * giggle;
      const w = damp(this.weights.get(name) ?? 0, goal, name === 'happy' && giggle ? 12 : 5, dt);
      this.weights.set(name, w);
      const lips = this.lipsOf.get(name);
      if (lips) em.setValue(lips, w * (name === 'happy' && this.delight ? Math.max(this.talk, 0.8) : this.talk));
      em.setValue(name, lips ? w : w * (1 - 0.5 * this.talk)); // other faces: a weaker emotion while she talks
    }
    // Mouth: capped shapes, quick enough for the lips to meet between two syllables (60-80 ms).
    for (const v of VISEMES) {
      const goal = Math.max(this.mouthTarget.get(v), v === 'aa' ? cute * (1 - this.talk) : 0) * VISEME_GAIN[v] * (this.lipsOf.size ? 1 : 0.8); // AIRA's own face has bigger shapes
      const cur = this.mouth.get(v);
      const w = damp(cur, goal, goal > cur ? 34 : 28, dt);
      this.mouth.set(v, w);
      em.setValue(v, w);
    }
    let blink = 0;
    if (this.autoBlink) {
      this.blinkTimer -= dt;
      if (this.blinkPhase < 0 && this.blinkTimer <= 0) {
        this.blinkPhase = 0;
        this.doubleBlink = Math.random() < 0.15;
      }
      if (this.blinkPhase >= 0) {
        this.blinkPhase += dt;
        const p = this.blinkPhase;
        blink = p < 0.07 ? smooth(p / 0.07) : p < 0.11 ? 1 : Math.max(0, 1 - smooth((p - 0.11) / 0.14));
        if (p > 0.25) {
          this.blinkPhase = -1;
          if (this.doubleBlink) { this.doubleBlink = false; this.blinkTimer = 0.15; }
          else this.blinkTimer = 2.5 + Math.random() * 4;
        }
      }
    }
    em.setValue('blink', blink);
    for (const [name, value] of this.holds) em.setValue(name, value);
  }
}
