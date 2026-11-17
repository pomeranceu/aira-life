// Procedural layers on top of the clip: relaxed base pose, breathing, sway, head follow,
// blinking, gaze with saccades, emotions and visemes. All on three-vrm's normalized rig.
import * as THREE from 'three';

const deg = THREE.MathUtils.degToRad;
const damp = (current, target, rate, dt) => current + (target - current) * (1 - Math.exp(-rate * dt));

// Relaxed standing pose used when no clip drives a bone (the model's rest pose is a T-pose).
const RELAXED = {
  leftUpperArm: [0, 0, -68], rightUpperArm: [0, 0, 68],
  leftLowerArm: [0, -12, 0], rightLowerArm: [0, 12, 0],
  leftHand: [0, 0, -6], rightHand: [0, 0, 6],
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
export function relaxedClip(vrm) {
  const tracks = [];
  for (const [bone, e] of Object.entries(RELAXED)) {
    const node = vrm.humanoid.getNormalizedBoneNode(bone);
    if (!node) continue;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(deg(e[0]), deg(e[1]), deg(e[2])));
    tracks.push(new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, [0], q.toArray()));
  }
  const clip = new THREE.AnimationClip('Relaxed', 1, tracks);
  clip.userData = { humanBones: new Set(Object.keys(RELAXED)) };
  return clip;
}

export const EMOTIONS = ['neutral', 'happy', 'relaxed', 'sad', 'angry', 'surprised', 'thinking', 'confused'];
export const VISEMES = ['aa', 'ih', 'ou', 'ee', 'oh'];
const VOWEL_TO_VISEME = { a: 'aa', á: 'aa', e: 'ee', é: 'ee', ě: 'ee', i: 'ih', í: 'ih', y: 'ih', ý: 'ih', o: 'oh', ó: 'oh', u: 'ou', ú: 'ou', ů: 'ou' };

export class Life {
  constructor(vrm, camera) {
    this.vrm = vrm;
    this.camera = camera;
    this.time = 0;
    this.breath = true;
    this.autoBlink = true;
    this.lookMode = 'cursor';
    this.clipBones = new Set();
    this.emotion = 'neutral';
    this.intensity = 0.8;
    this.weights = new Map();
    this.holds = new Map();
    this.visemeTargets = new Map(VISEMES.map((v) => [v, 0]));
    this.blinkTimer = 2;
    this.blinkPhase = -1;
    this.doubleBlink = false;
    this.pointer = new THREE.Vector2(0, 0.1);
    this.gaze = new THREE.Vector3();
    this.saccade = new THREE.Vector2();
    this.saccadeTimer = 1;
    this.speech = null;
    this.lookTarget = new THREE.Object3D();
    vrm.scene.parent?.add(this.lookTarget);
    if (vrm.lookAt) vrm.lookAt.target = this.lookTarget;
    this.base = new Map();
    for (const [bone, e] of Object.entries(RELAXED)) {
      this.base.set(bone, new THREE.Quaternion().setFromEuler(new THREE.Euler(deg(e[0]), deg(e[1]), deg(e[2]))));
    }
    this.names = new Set(Object.keys(vrm.expressionManager?.expressionMap ?? {}));
    this.hipsRest = vrm.humanoid.getNormalizedBoneNode('hips').position.clone();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._v = new THREE.Vector3();
    this._head = new THREE.Vector3();
  }

  node(bone) {
    return this.vrm.humanoid.getNormalizedBoneNode(bone);
  }

  setClipBones(bones) {
    this.clipBones = bones ?? new Set();
  }

  setEmotion(name, intensity = this.intensity) {
    this.emotion = name;
    this.intensity = intensity;
  }

  say(text) {
    // Rough timeline for the demo only (real lip sync comes from audio in P3).
    const steps = [];
    for (const ch of text.toLowerCase()) {
      if (VOWEL_TO_VISEME[ch]) steps.push({ v: VOWEL_TO_VISEME[ch], d: 0.13 });
      else if (/[a-zščřžďťň]/.test(ch)) steps.push({ v: null, d: 0.06 });
      else if (ch === ' ' || ch === ',') steps.push({ v: null, d: 0.12 });
    }
    this.speech = { steps, i: 0, t: 0 };
  }

  setViseme(name, value) {
    for (const v of VISEMES) this.visemeTargets.set(v, v === name ? value : 0);
  }

  update(dt) {
    this.time += dt;
    const t = this.time;
    const h = this.vrm.humanoid;

    // 1. Base pose for bones the clip does not drive.
    for (const bone of Object.keys(h.humanBones)) {
      if (this.clipBones.has(bone)) continue;
      const n = this.node(bone);
      if (!n) continue;
      n.quaternion.copy(this.base.get(bone) ?? this._q.identity());
      if (bone === 'hips') n.position.copy(this.hipsRest);
    }

    // 2. Breathing, sway and micro head motion (added on top of whatever the clip did).
    if (this.breath) {
      const b = Math.sin(t * 2 * Math.PI * 0.22);
      const s = Math.sin(t * 2 * Math.PI * 0.11);
      this.addRot('upperChest', b * 1.6, 0, 0);
      this.addRot('chest', b * 0.8, 0, 0);
      this.addRot('spine', 0, 0, s * 0.8);
      this.addRot('neck', -b * 0.6, Math.sin(t * 0.37) * 1.2, 0);
      this.addRot('leftShoulder', 0, 0, b * 0.8);
      this.addRot('rightShoulder', 0, 0, -b * 0.8);
      if (!this.clipBones.has('hips')) this.addRot('hips', 0, s * 1.2, 0);
    }

    // 3. Gaze: target in front of the face, cursor or camera, with saccades; head follows partly.
    const head = h.getRawBoneNode('head');
    head.getWorldPosition(this._head);
    this.saccadeTimer -= dt;
    if (this.saccadeTimer <= 0) {
      this.saccade.set((Math.random() - 0.5) * 0.04, (Math.random() - 0.5) * 0.025);
      this.saccadeTimer = 0.4 + Math.random() * 1.8;
    }
    const target = this._v;
    if (this.lookMode === 'cursor') {
      // Point on the cursor ray at 80 % of the camera-head distance: works for close and far framing.
      target.set(this.pointer.x, this.pointer.y, 0.5).unproject(this.camera).sub(this.camera.position).normalize();
      target.multiplyScalar(this.camera.position.distanceTo(this._head) * 0.8).add(this.camera.position);
    } else {
      target.copy(this.camera.position);
    }
    target.x += this.saccade.x;
    target.y += this.saccade.y;
    this.gaze.x = damp(this.gaze.x, target.x, 14, dt);
    this.gaze.y = damp(this.gaze.y, target.y, 14, dt);
    this.gaze.z = damp(this.gaze.z, target.z, 14, dt);
    if (this.vrm.lookAt) this.vrm.lookAt.autoUpdate = this.lookMode !== 'off';
    if (this.lookMode !== 'off') {
      this.lookTarget.position.copy(this.gaze);
      const dir = this._v.copy(this.gaze).sub(this._head);
      const yaw = THREE.MathUtils.clamp(Math.atan2(dir.x, dir.z), deg(-35), deg(35));
      const pitch = THREE.MathUtils.clamp(Math.atan2(-dir.y, Math.hypot(dir.x, dir.z)), deg(-20), deg(20));
      this.headYaw = damp(this.headYaw ?? 0, yaw * 0.35, 4, dt);
      this.headPitch = damp(this.headPitch ?? 0, pitch * 0.3, 4, dt);
      this.addRot('head', THREE.MathUtils.radToDeg(this.headPitch), THREE.MathUtils.radToDeg(this.headYaw), 0);
    }

    // 4. Face: emotion, visemes, blink.
    const em = this.vrm.expressionManager;
    if (!em) return;
    for (const name of ['happy', 'relaxed', 'sad', 'angry', 'surprised', 'thinking', 'confused']) {
      if (!this.names.has(name)) continue;
      const goal = this.emotion === name ? this.intensity : 0;
      const w = damp(this.weights.get(name) ?? 0, goal, 7, dt);
      this.weights.set(name, w);
      em.setValue(name, w);
    }

    if (this.speech) {
      const s = this.speech;
      s.t += dt;
      while (s.i < s.steps.length && s.t >= s.steps[s.i].d) {
        s.t -= s.steps[s.i].d;
        s.i += 1;
      }
      const cur = s.steps[s.i];
      for (const v of VISEMES) this.visemeTargets.set(v, cur && cur.v === v ? 0.9 : 0);
      if (s.i >= s.steps.length) this.speech = null;
    }
    for (const v of VISEMES) {
      const w = damp(this.weights.get(v) ?? 0, this.visemeTargets.get(v), 22, dt);
      this.weights.set(v, w);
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
        blink = p < 0.06 ? p / 0.06 : p < 0.1 ? 1 : Math.max(0, 1 - (p - 0.1) / 0.12);
        if (p > 0.22) {
          this.blinkPhase = this.doubleBlink ? -0.0001 : -1;
          if (this.doubleBlink) { this.doubleBlink = false; this.blinkPhase = -1; this.blinkTimer = 0.12; }
          else this.blinkTimer = 2 + Math.random() * 4;
        }
      }
    }
    em.setValue('blink', blink);
    for (const [name, value] of this.holds) em.setValue(name, value);
  }

  /** Test hook: keep an expression at a fixed weight (null releases it). */
  hold(name, value) {
    if (value == null) this.holds.delete(name);
    else this.holds.set(name, value);
  }

  addRot(bone, x, y, z) {
    const n = this.node(bone);
    if (!n) return;
    this._q.setFromEuler(this._e.set(deg(x), deg(y), deg(z)));
    n.quaternion.multiply(this._q);
  }
}
