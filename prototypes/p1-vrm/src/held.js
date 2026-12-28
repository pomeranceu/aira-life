// Picked up with the mouse: she hangs by the very spot that was grabbed, swings as a pendulum when the mouse moves,
// flails and kicks. Let go, she turns upright while she falls (the fall itself is the window's, p4-overlay/main.js).
import * as THREE from 'three';

const G = 9.81;
const GYRATION = 0.35; // m, how much a body resists turning
const DAMPING = 1.6; // 1/s
const MASS_ABOVE_HIPS = 0.1; // m, centre of mass
const HANGS_BY_CLOTHES = -0.3; // m, the same when she is held by the body: the legs hang, she does not turn over
const rad = THREE.MathUtils.degToRad;
const PARTS = { head: ['head', 'neck'], leftArm: ['leftUpperArm', 'leftLowerArm', 'leftHand'], rightArm: ['rightUpperArm', 'rightLowerArm', 'rightHand'],
  leftLeg: ['leftUpperLeg', 'leftLowerLeg', 'leftFoot'], rightLeg: ['rightUpperLeg', 'rightLowerLeg', 'rightFoot'], body: ['hips', 'spine', 'chest', 'upperChest'] };

export class Held {
  constructor({ state, scene, camera, canvas, shadow }) {
    Object.assign(this, { state, camera, canvas, shadow });
    this.swing = new THREE.Group();
    scene.add(this.swing);
    this.swing.add(state.vrm.scene);
    this.weight = 0; // of the hanging pose
    this.angle = this.speed = this.time = 0;
    this.energy = 0;
    this.grip = null;
  }

  raw(bone) { return this.state.vrm.humanoid.getRawBoneNode(bone); }

  /** CSS px of one metre at that depth. */
  metre(z) { return (this.state.pad?.full[1] ?? this.canvas.clientHeight) / (2 * Math.tan(rad(this.camera.fov / 2)) * Math.abs(this.camera.position.z - z)); }

  /** What is under the mouse: the world point in her plane, the nearest bone and the part of the body. */
  at(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2), this.camera);
    const point = new THREE.Vector3();
    ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -this.raw('hips').getWorldPosition(new THREE.Vector3()).z), point);
    let best = { distance: Infinity };
    for (const [part, bones] of Object.entries(PARTS)) {
      const joints = bones.map((b) => this.raw(b)).filter(Boolean);
      joints.forEach((node, i) => {
        const a = node.getWorldPosition(new THREE.Vector3());
        const b = (joints[i + 1] ?? node).getWorldPosition(new THREE.Vector3());
        if (part === 'head' && i === 0) a.y += 0.1; // the head bone sits at the neck
        const near = new THREE.Line3(a.setZ(point.z), b.setZ(point.z)).closestPointToPoint(point, true, new THREE.Vector3());
        const distance = near.distanceTo(point);
        if (distance < best.distance) best = { part, node, distance };
      });
    }
    return { point, ...best };
  }

  /** Room (CSS px) she needs around the window to swing: { l, t, r, b }. */
  grab(clientX, clientY, screenX, screenY) {
    const { point, part, node } = this.at(clientX, clientY);
    this.part = part;
    this.grip = { node, local: node.worldToLocal(point.clone()), at: point };
    this.mouse = { x: screenX, y: screenY, vx: 0, vy: 0, ax: 0, ay: 0 };
    this.wanted = { x: screenX, y: screenY };
    this.free = false;
    this.energy = 1;
    this.shadow.visible = false;
    this.perMetre = this.metre(point.z);
    const top = this.raw('head').getWorldPosition(new THREE.Vector3()).y + 0.4;
    const far = Math.max(top - point.y, point.y) + 0.2;
    const above = part.endsWith('Leg') ? far : Math.min(far, top - point.y + 0.4);
    return { side: far * this.perMetre, up: above * this.perMetre, down: (far + 0.1) * this.perMetre };
  }

  move(screenX, screenY) { if (this.wanted) this.wanted = { x: screenX, y: screenY }; }

  release() { this.free = true; this.grip = null; }

  /** Her arm: the shoulder in her own part of the window (CSS px) and how far it reaches (px). */
  arm(side) {
    const at = (bone) => this.raw(`${side}${bone}`).getWorldPosition(new THREE.Vector3());
    const [shoulder, elbow, hand] = [at('UpperArm'), at('LowerArm'), at('Hand')];
    const r = this.canvas.getBoundingClientRect();
    const p = shoulder.clone().project(this.camera);
    const { l = 0, t = 0 } = this.state.pad ?? {};
    return { x: r.left - l + ((p.x + 1) / 2) * r.width, y: r.top - t + ((1 - p.y) / 2) * r.height, reach: (shoulder.distanceTo(elbow) + elbow.distanceTo(hand) * 1.5) * this.metre(shoulder.z) };
  }

  /** Straight arm towards a place on the page; `spot()` = its CSS px now, null = arm down. */
  point(side, spot) { if (spot) this.aim = { side, spot }; else if (this.aim) this.aim.spot = null; }

  tap() { this.tapped = 0; }

  aimArm(start) {
    const { side, spot } = this.aim;
    this.aimed = Math.max(0, Math.min(1, (this.aimed ?? 0) + (spot ? 0.09 : -0.07)));
    if (spot) this.aim.last = spot();
    else if (!this.aimed) { this.aim = null; return; }
    const upper = this.state.vrm.humanoid.getNormalizedBoneNode(`${side}UpperArm`);
    const lower = this.state.vrm.humanoid.getNormalizedBoneNode(`${side}LowerArm`);
    const from = upper.getWorldPosition(new THREE.Vector3());
    const r = this.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((this.aim.last.x - r.left) / r.width) * 2 - 1, 1 - ((this.aim.last.y - r.top) / r.height) * 2), this.camera);
    const to = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -from.z - 0.08), new THREE.Vector3());
    if (!to) return;
    const turn = upper.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    const q = new THREE.Quaternion().setFromUnitVectors(lower.position.clone().normalize(), to.sub(from).normalize().applyQuaternion(turn));
    const w = this.aimed * this.aimed * (3 - 2 * this.aimed);
    this.tapped = Math.min(1, (this.tapped ?? 1) + 0.07);
    const poke = Math.sin(this.tapped * Math.PI) * 38; // the elbow bends and straightens: a tap
    start.set(`${side}UpperArm`, (start.get(`${side}UpperArm`) ?? new THREE.Quaternion()).clone().slerp(q, w));
    start.set(`${side}LowerArm`, (start.get(`${side}LowerArm`) ?? new THREE.Quaternion()).clone().slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rad((side === 'left' ? -1 : 1) * (4 + poke)), 0)), w));
    start.set(`${side}Hand`, (start.get(`${side}Hand`) ?? new THREE.Quaternion()).clone().slerp(new THREE.Quaternion(), w));
  }

  get busy() { return Boolean(this.grip) || this.weight > 0.01; }

  /** After the body is posed for this frame. */
  update(dt) {
    if (!this.busy || dt <= 0) return;
    const s = this.swing;
    this.time += dt;
    this.weight += ((this.grip ? 1 : 0) - this.weight) * (1 - Math.exp(-(this.grip ? 9 : 7) * dt));
    if (this.grip) {
      const m = this.mouse;
      const k = 1 - Math.exp(-18 * dt);
      for (const [p, v, a, sign] of [['x', 'vx', 'ax', 1], ['y', 'vy', 'ay', -1]]) {
        const speed = m[v] + (sign * (this.wanted[p] - m[p]) / dt / this.perMetre - m[v]) * k;
        m[a] += (THREE.MathUtils.clamp((speed - m[v]) / dt, -45, 45) - m[a]) * k;
        m[v] = speed;
        m[p] = this.wanted[p];
      }
      this.energy = Math.min(1, Math.max(0.3, this.energy - 0.22 * dt) + (Math.abs(this.speed) * 0.15 + Math.hypot(m.ax, m.ay) * 0.06) * dt);
      const { node, local, at } = this.grip;
      node.updateWorldMatrix(true, false);
      const now = node.localToWorld(local.clone());
      const mass = this.raw('hips').getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(-Math.sin(this.angle), Math.cos(this.angle), 0).multiplyScalar(this.part === 'body' ? HANGS_BY_CLOTHES : MASS_ABOVE_HIPS)).sub(now);
      const reach = Math.hypot(mass.x, mass.y);
      const pull = Math.hypot(m.ax, G + m.ay);
      const lean = Math.atan2(mass.x, -mass.y) - Math.atan2(-m.ax, G + m.ay);
      const steps = 4;
      for (let i = 0; i < steps; i += 1) {
        this.speed += (-pull * (reach / (reach * reach + GYRATION * GYRATION)) * Math.sin(lean + this.angle - s.rotation.z) - DAMPING * this.speed) * (dt / steps);
        this.speed = THREE.MathUtils.clamp(this.speed, -14, 14);
        this.angle += this.speed * (dt / steps);
      }
      // The grabbed spot stays under the mouse whatever the body does.
      const inside = s.worldToLocal(now);
      s.rotation.z = this.angle;
      s.position.copy(at).sub(inside.applyAxisAngle(new THREE.Vector3(0, 0, 1), this.angle)).setZ(0);
    } else {
      const upright = Math.round(this.angle / (2 * Math.PI)) * 2 * Math.PI;
      this.speed += (-130 * (this.angle - upright) - 22 * this.speed) * dt;
      this.angle += this.speed * dt;
      s.rotation.z = this.angle;
      s.position.multiplyScalar(Math.exp(-10 * dt));
      if (this.weight <= 0.01) {
        this.angle = this.speed = this.weight = 0;
        s.rotation.z = 0;
        s.position.set(0, 0, 0);
        this.shadow.visible = true;
      }
    }
  }

  /** Flailing arms and kicking legs over whatever the body was doing (life.js, `start` = rotations of this frame). */
  pose(start) {
    if (this.aim) this.aimArm(start);
    if (this.weight < 0.005) return;
    const t = this.time;
    const e = this.energy;
    const lag = THREE.MathUtils.clamp(this.speed * -7, -28, 28); // limbs trail behind the swing
    const goal = { spine: [3 + e * 7 * Math.sin(t * 6), e * 8 * Math.sin(t * 4.3), lag * 0.3], chest: [2, e * 6 * Math.sin(t * 4.3 + 0.6), lag * 0.2],
      head: [e * 7 * Math.sin(t * 5.1), e * 16 * Math.sin(t * 6.7), lag * 0.4] };
    for (const [side, s, shift] of [['left', 1, 0], ['right', -1, 1.9]]) {
      if (this.part === `${side}Arm`) {
        Object.assign(goal, { [`${side}UpperArm`]: [0, 0, s * 80], [`${side}LowerArm`]: [0, 0, 0], [`${side}Hand`]: [0, 0, 0] });
      } else {
        goal[`${side}UpperArm`] = [e * 30 * Math.cos(t * 10 + shift), -s * (12 + e * 28 * Math.cos(t * 8.3 + shift)), s * (-52 + e * (48 + 34 * Math.sin(t * 11 + shift))) + lag];
        goal[`${side}LowerArm`] = [0, -s * (18 + e * 32 * (1 + Math.sin(t * 13 + shift))), 0];
        goal[`${side}Hand`] = [0, 0, s * e * 25 * Math.sin(t * 13 + shift)];
      }
      if (this.part === `${side}Leg`) {
        Object.assign(goal, { [`${side}UpperLeg`]: [0, 0, 0], [`${side}LowerLeg`]: [3, 0, 0] });
      } else {
        const kick = Math.sin(t * 9.5 + (s > 0 ? 0 : Math.PI));
        goal[`${side}UpperLeg`] = [-10 - e * (14 + 26 * kick), 0, s * (3 + e * 5) + lag * 0.7];
        goal[`${side}LowerLeg`] = [16 + e * 30 * (1 - Math.sin(t * 9.5 + (s > 0 ? 0.9 : Math.PI + 0.9))), 0, 0];
      }
      goal[`${side}Foot`] = [28, 0, 0]; // toes hang down
    }
    const w = this.weight;
    for (const [bone, a] of Object.entries(goal)) {
      if (start.has(bone)) start.set(bone, start.get(bone).clone().slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(a[0]), rad(a[1]), rad(a[2]))), w));
    }
  }
}
