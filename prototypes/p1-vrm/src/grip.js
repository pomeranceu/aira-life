// Hands that really hold something (props.js): the thing has its place before her body, a hand goes to one spot of it and the arm follows.
// Everything is in "body space": she faces +Z, her left is +X, metres. A hand at rest has its fingers along X (left +, right -), the palm
// down (-Y) and the thumb to +Z, like the bones of a VRM 1.0 in its T-pose.
import * as THREE from 'three';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const X = V(1, 0, 0);
const Z = V(0, 0, 1);
const FINGERS = ['Index', 'Middle', 'Ring', 'Little'];
const JOINTS = ['Proximal', 'Intermediate', 'Distal'];
const THUMB = ['ThumbMetacarpal', 'ThumbProximal', 'ThumbDistal'];
const TRUNK = ['hips', 'spine', 'chest', 'upperChest'];
const basis = (x, y, z) => Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));

export class Hand {
  constructor(vrm, side) {
    Object.assign(this, { side, s: side === 'left' ? 1 : -1 });
    const scale = vrm.scene.scale.x;
    // VRM 0.x bones are written facing -Z, the poses are not (avatar.js, faceForward).
    const old = vrm.meta?.metaVersion === '0' ? -1 : 1;
    this.bones = new Map();
    const names = ['LowerArm', 'Hand', ...THUMB, ...FINGERS.flatMap((f) => JOINTS.map((j) => f + j))];
    for (const n of names) {
      const p = vrm.humanoid.getNormalizedBoneNode(side + n)?.position;
      if (p) this.bones.set(n, V(old * p.x, p.y, old * p.z).multiplyScalar(scale));
    }
    this.whole = names.every((n) => this.bones.has(n)); // otherwise she cannot hold anything
    if (!this.whole) return;
    this.upper = this.bones.get('LowerArm').length();
    this.lower = this.bones.get('Hand').length();
    this.size = this.bones.get('MiddleProximal').length(); // wrist to knuckle
    this.knuckle = this.bones.get('MiddleProximal');
  }

  /** The tip of a finger with its joints bent by `curl` degrees, in the hand. */
  tip(finger, curl) {
    const turn = Q();
    const at = V();
    JOINTS.forEach((j, i) => { at.add(this.bones.get(finger + j).clone().applyQuaternion(turn)); turn.multiply(this.bend(curl[i])); });
    return at.add(this.bones.get(`${finger}Distal`).clone().applyQuaternion(turn));
  }

  bend(deg) { return Q().setFromAxisAngle(Z, -this.s * THREE.MathUtils.degToRad(deg)); }

  /** Rotations of the thumb that bring its tip to a point of the hand. */
  thumb(to) {
    const [a, b, c] = THUMB.map((n) => this.bones.get(n));
    const turns = [Q(), Q(), Q()];
    const end = c.clone().multiplyScalar(1.1);
    for (let k = 0; k < 24; k += 1) {
      for (const i of [2, 1, 0]) {
        const before = Q();
        const from = a.clone();
        if (i > 0) { before.multiply(turns[0]); from.add(b.clone().applyQuaternion(before)); }
        if (i > 1) { before.multiply(turns[1]); from.add(c.clone().applyQuaternion(before)); }
        const rest = [b.clone().add(c.clone().add(end.clone().applyQuaternion(turns[2])).applyQuaternion(turns[1])), c.clone().add(end.clone().applyQuaternion(turns[2])), end.clone()][i];
        const want = to.clone().sub(from).applyQuaternion(before.invert()).normalize();
        const full = Q().setFromUnitVectors(rest.applyQuaternion(turns[i]).normalize(), want).multiply(turns[i]);
        turns[i].slerp(full, [0.5, 0.35, 0.2][i]);
        const most = [0.75, 0.9, 0.9][i]; // rad, no joint goes further
        const angle = turns[i].angleTo(Q());
        if (angle > most) turns[i].slerp(Q(), 1 - most / angle);
      }
    }
    return turns;
  }

  /** The hand with the fingers along `along` and the palm looking to `palm`. */
  turned(along, palm) {
    const x = along.clone().normalize();
    const y = palm.clone().addScaledVector(x, -palm.dot(x)).normalize().negate();
    x.multiplyScalar(this.s);
    return basis(x, y, x.clone().cross(y));
  }

  /** Arm, hand and fingers into the rotations of this frame: the wrist to `wrist`, with weight `w`. */
  reach(start, shoulder, wrist, turn, { curl, thumb }, w) {
    const { side, s, upper, lower } = this;
    const set = (bone, q) => { const old = start.get(side + bone); if (old) start.set(side + bone, old.clone().slerp(q, w)); };
    const parent = [...TRUNK, `${side}Shoulder`].reduce((q, b) => (start.has(b) ? q.multiply(start.get(b)) : q), Q());
    const to = wrist.clone().sub(shoulder);
    const far = THREE.MathUtils.clamp(to.length(), Math.abs(upper - lower) + 0.02, (upper + lower) * 0.985);
    to.normalize();
    const out = V(0.45 * s, -1, -0.45); // where the elbow goes
    out.addScaledVector(to, -out.dot(to)).normalize();
    const cos = THREE.MathUtils.clamp((upper * upper + far * far - lower * lower) / (2 * upper * far), -1, 1);
    const elbow = to.clone().multiplyScalar(upper * cos).addScaledVector(out, upper * Math.sqrt(1 - cos * cos));
    const fore = to.multiplyScalar(far).sub(elbow).normalize();
    const arm = elbow.normalize();
    // The elbow is a hinge: the upper arm turns so that it bends the right way.
    const z = fore.clone().addScaledVector(arm, -fore.dot(arm)).normalize();
    const x = arm.multiplyScalar(s);
    const y = z.clone().cross(x);
    const q1 = basis(x, y, z);
    const x2 = fore.multiplyScalar(s);
    const q2 = basis(x2, y, x2.clone().cross(y));
    const roll = q2.clone().invert().multiply(turn);
    const angle = 2 * Math.atan2(roll.x, roll.w);
    q2.multiply(Q().setFromAxisAngle(X, 0.65 * Math.atan2(Math.sin(angle), Math.cos(angle)))); // the forearm turns with the hand
    set('UpperArm', parent.invert().multiply(q1));
    set('LowerArm', q1.clone().invert().multiply(q2));
    set('Hand', q2.clone().invert().multiply(turn));
    FINGERS.forEach((f, i) => JOINTS.forEach((j, k) => set(f + j, this.bend(curl[i][k]))));
    THUMB.forEach((n, i) => set(n, thumb[i]));
  }
}
