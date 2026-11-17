// Forearm twist bones. Humanoid clips rotate the hand, but the Biped twist bones of the forearm
// (driven by constraints in the game) stay still, so a rolled hand twists the wrist skin like a candy
// wrapper. This spreads the hand's roll about the forearm axis (+X in these bones) over the twist bones.
import * as THREE from 'three';

const X_AXIS = new THREE.Vector3(1, 0, 0);
const SHARES =[['ForeArm-Twist', 0.3], ['ForeArm-Twist1', 0.35]]; // cumulative ~65 % at mid forearm

export class TwistDriver {
  constructor(vrm) {
    this.sides = [];
    for (const [side, s] of [['left', 'L'], ['right', 'R']]) {
      const hand = vrm.humanoid.getRawBoneNode(`${side}Hand`);
      const bones = SHARES.map(([name, share]) => {
        const node = vrm.scene.getObjectByName(`Bone-${s}-${name}`);
        return node && { node, share, rest: node.quaternion.clone() };
      }).filter(Boolean);
      if (hand && bones.length) this.sides.push({ hand, handRest: hand.quaternion.clone(), bones });
    }
    this.q = new THREE.Quaternion();
    this.t = new THREE.Quaternion();
    this.enabled = true;
  }

  update() {
    if (!this.enabled) return;
    for (const { hand, handRest, bones } of this.sides) {
      // Twist part of the hand's rotation relative to rest, about its own +X (the forearm axis).
      const d = this.q.copy(handRest).invert().multiply(hand.quaternion);
      const angle = 2 * Math.atan2(d.x, d.w);
      const wrapped = Math.atan2(Math.sin(angle), Math.cos(angle));
      for (const b of bones) {
        b.node.quaternion.copy(b.rest).multiply(this.t.setFromAxisAngle(X_AXIS, wrapped * b.share));
      }
    }
  }
}
