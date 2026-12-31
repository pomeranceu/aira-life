// A skirt hangs from the waist and its springs pull it back to how it hung in the model file, so raised legs came out through it.
// Here every strand of it gets a new rest pose each frame: over the leg that pushes on its side, down from the knee, spread on the floor.
// The springs then swing it round that. Everything is counted in the space of her hips in the rest pose (upright, y up).
import * as THREE from 'three';
import { VRMSpringBoneCollider, VRMSpringBoneColliderShapePlane } from '@pixiv/three-vrm';

const V = (n) => Array.from({ length: n }, () => new THREE.Vector3());
const { smoothstep, clamp, lerp } = THREE.MathUtils;
const UP = new THREE.Vector3(0, 1, 0);
const [p, q, goal, base, off, dir, flat, normal, origin, head] = V(10);
const [turn, turn2, inverse] = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
const [toBody, floorMatrix, bodyTurn] = [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Quaternion()];

export class Skirt {
  /** Call while the character still stands in the rest pose of the file. */
  constructor(vrm) {
    this.vrm = vrm;
    const raw = (b) => vrm.humanoid.getRawBoneNode(b);
    const body = new Map(Object.keys(vrm.humanoid.humanBones).map((b) => [raw(b), b]));
    vrm.scene.updateMatrixWorld(true);
    this.hips = raw('hips');
    this.hipsRest = this.hips.matrixWorld.clone();
    this.legs = ['left', 'right'].map((side) => {
      const bones = ['UpperLeg', 'LowerLeg', 'Foot'].map((b) => raw(side + b));
      const rest = bones.map((b) => b.getWorldPosition(new THREE.Vector3()));
      return { bones, rest, now: V(3), dirRest: V(2).map((v, i) => v.subVectors(rest[i + 1], rest[i]).normalize()), dir: V(2), push: V(2), turn: new THREE.Quaternion(), shin: new THREE.Vector3() };
    });
    const [left, right] = this.legs;
    this.middle = left.rest[0].clone().add(right.rest[0]).multiplyScalar(0.5);
    this.across = left.rest[0].clone().sub(right.rest[0]).setY(0);
    this.half = this.across.length() / 2;
    this.across.normalize();
    this.size = left.rest[0].y / 0.9;
    this.strands = [];
    const known = new Map();
    const depth = (o) => { let n = 0; for (let a = o; a; a = a.parent) n += 1; return n; };
    const joints = [...(vrm.springBoneManager?.joints ?? [])].sort((a, b) => depth(a.bone) - depth(b.bone));
    for (const joint of joints) {
      let node = joint.bone.parent;
      while (node && !body.has(node) && !known.has(node)) node = node.parent;
      const parent = known.get(node) ?? null;
      if (!parent && node !== this.hips && !this.legs.some((l) => l.bones[0] === node)) continue; // many skirts hang by front and back from the thighs
      const headRest = joint.bone.getWorldPosition(new THREE.Vector3());
      const tailRest = joint.bone.localToWorld(joint.initialLocalChildPosition.clone());
      if (!parent && (tailRest.y > headRest.y || headRest.y < (left.rest[0].y + left.rest[1].y) / 2)) continue; // not something that hangs from her waist
      const s = { joint, parent, headRest, tailRest, length: headRest.distanceTo(tailRest), along: tailRest.clone().sub(headRest).normalize(),
        turnRest: joint.bone.getWorldQuaternion(new THREE.Quaternion()), above: joint.bone.parent.getWorldQuaternion(new THREE.Quaternion()), hang: new THREE.Vector3(),
        tail: new THREE.Vector3(), swing: new THREE.Quaternion(), out: tailRest.clone().sub(this.middle).setY(0).normalize() };
      s.left = clamp(0.5 + tailRest.clone().sub(this.middle).dot(this.across) / (2 * this.half), 0, 1);
      const beside = Math.min(...this.legs.map(({ rest }) => Math.hypot(tailRest.x - rest[0].x, tailRest.z - rest[0].z)));
      s.close = lerp(1.25, 0.35, smoothstep(beside / this.size, 0.13, 0.26)); // a narrow skirt goes with the thigh all round, a wide one only where it pushes
      s.root = new THREE.Quaternion(); // of what the first piece hangs on
      s.sway = parent?.sway ?? new THREE.Quaternion();
      known.set(joint.bone, s);
      this.strands.push(s);
    }
    if (!this.strands.length) return;
    this.floor = new VRMSpringBoneCollider(new VRMSpringBoneColliderShapePlane({ normal: UP.clone() }));
    vrm.scene.add(this.floor);
    const group = { colliders: [this.floor], name: 'floor' };
    for (const s of this.strands) {
      s.free = [group];
      s.all = s.joint.colliderGroups = [...s.joint.colliderGroups, group];
    }
  }

  /** After the pose of the body, before the springs. */
  update() {
    if (!this.strands.length) return;
    this.vrm.humanoid.update();
    this.hips.updateWorldMatrix(true, false);
    toBody.copy(this.hips.matrixWorld).invert().premultiply(this.hipsRest);
    bodyTurn.setFromRotationMatrix(floorMatrix.extractRotation(toBody));
    this.floor.updateWorldMatrix(false, false);
    floorMatrix.multiplyMatrices(toBody, this.vrm.scene.matrixWorld);
    normal.copy(UP).transformDirection(floorMatrix);
    origin.setFromMatrixPosition(floorMatrix);
    for (const leg of this.legs) {
      leg.bones.forEach((b, i) => { b.updateWorldMatrix(false, false); leg.now[i].setFromMatrixPosition(b.matrixWorld).applyMatrix4(toBody); });
      for (const i of [0, 1]) {
        leg.dir[i].subVectors(leg.now[i + 1], leg.now[i]).normalize();
        leg.push[i].copy(leg.dir[i]).setY(0);
      }
      leg.turn.copy(this.frame(leg.dir[0], turn)).multiply(this.frame(leg.dirRest[0], turn2).invert());
      leg.shin.copy(leg.dirRest[1]).applyQuaternion(leg.turn);
    }
    for (const s of this.strands) this.lay(s);
  }

  /** The cloth slides on a thigh that twists: its outside stays outside and what was in front comes on top. */
  frame(down, out) {
    p.copy(this.across).addScaledVector(down, -this.across.dot(down)).normalize();
    q.copy(down).negate();
    return out.setFromRotationMatrix(floorMatrix.makeBasis(p, q, off.crossVectors(p, q)));
  }

  /** Where the strand's end would lie if this leg carried it at rest height `y`; returns how much the leg does (0..1). */
  over(s, leg, y, out) {
    const [hip, knee, foot] = leg.rest;
    const reach = leg.push[0].length();
    const push = leg.push[0].dot(s.out);
    const carried = smoothstep(push + s.close * reach, 0.12, 0.6) * smoothstep(hip.y - y, -0.06 * this.size, 0.12 * this.size);
    if (!carried) return 0;
    const low = y < knee.y;
    const t = low ? (knee.y - y) / (knee.y - foot.y) : clamp((hip.y - y) / (hip.y - knee.y), 0, 1);
    base.lerpVectors(leg.rest[low ? 1 : 0], leg.rest[low ? 2 : 1], t);
    off.copy(s.tailRest).setY(y).sub(base);
    // Below the knee it follows the shin only where the shin pushes it, else it hangs.
    const follows = smoothstep(leg.push[1].dot(s.out), -0.35, 0.15);
    dir.copy(normal).negate().lerp(leg.dir[1], follows).normalize();
    turn.setFromUnitVectors(leg.shin, dir);
    const bend = 1 - turn.w ** 2;
    turn2.copy(leg.turn).slerp(turn.multiply(leg.turn), smoothstep(knee.y - y, -0.1 * this.size, 0.1 * this.size));
    // A wide gown sinks onto the leg, with some room for the knee.
    const wide = off.length();
    const room = (0.105 + 0.08 * bend * Math.exp(-(((y - knee.y) / (0.16 * this.size)) ** 2))) * this.size;
    off.multiplyScalar(lerp(1, Math.min(1, (room + 0.08 * Math.max(0, wide - room)) / wide), carried)).applyQuaternion(turn2);
    if (low) out.copy(leg.now[1]).addScaledVector(dir, t * knee.distanceTo(foot));
    else out.lerpVectors(leg.now[0], leg.now[1], t);
    out.add(off);
    return carried;
  }

  /** The strand's end for rest height `y` into `goal`: over the legs, and where nothing carries it just on from the piece above. */
  aim(s, y) {
    const a = this.over(s, this.legs[0], y, p) * s.left;
    const b = this.over(s, this.legs[1], y, q) * (1 - s.left);
    goal.copy(head).add(s.hang).multiplyScalar(1 - a - b).addScaledVector(p, a).addScaledVector(q, b);
    return a + b;
  }

  lay(s) {
    const { joint, parent } = s;
    s.hang.subVectors(s.tailRest, s.headRest);
    if (parent) head.copy(parent.tail);
    else {
      const { bone } = joint;
      bone.parent.updateWorldMatrix(true, false);
      head.copy(bone.position).applyMatrix4(bone.parent.matrixWorld).applyMatrix4(toBody);
      s.root.copy(bodyTurn).multiply(bone.parent.getWorldQuaternion(turn));
      s.sway.copy(s.root).multiply(inverse.copy(s.above).invert()); // how the thigh it hangs on has turned
    }
    s.hang.applyQuaternion(s.sway);
    const from = parent ? parent.y : s.headRest.y;
    s.y = from - (s.headRest.y - s.tailRest.y);
    const carried = this.aim(s, s.y);
    joint.colliderGroups = carried > 0.15 ? s.free : s.all; // a leg that carries it would only hold it on the wrong side
    if (carried) { // round a bent knee the way is longer: as far along the leg as the piece reaches
      let near = from;
      let far = from - 1.7 * s.length;
      for (let i = 0; i < 7; i += 1) {
        s.y = (near + far) / 2;
        this.aim(s, s.y);
        if (goal.distanceTo(head) < s.length) near = s.y; else far = s.y;
      }
    }
    dir.subVectors(goal, head).normalize();
    // On the floor it spreads outwards.
    const high = head.clone().sub(origin).dot(normal) - joint.settings.hitRadius;
    if (-dir.dot(normal) * s.length > high) {
      flat.copy(dir).addScaledVector(s.out, 0.6);
      flat.addScaledVector(normal, -flat.dot(normal)).normalize();
      const down = clamp(high / s.length, -0.5, 1);
      dir.copy(normal).multiplyScalar(-down).addScaledVector(flat, Math.sqrt(1 - down * down));
    }
    s.tail.copy(head).addScaledVector(dir, s.length);
    s.swing.setFromUnitVectors(s.along, dir);
    // Its turn against the piece above, as the springs keep it.
    if (parent) inverse.copy(parent.swing).multiply(s.above);
    else inverse.copy(s.root);
    joint._initialLocalRotation.copy(inverse.invert()).multiply(turn.copy(s.swing).multiply(s.turnRest));
    joint._initialLocalMatrix.compose(joint.bone.position, joint._initialLocalRotation, joint.bone.scale);
  }
}
