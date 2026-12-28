// Picked up with the mouse: wherever she was grabbed, she hangs by the middle of her head, swings as a pendulum when the mouse moves,
// flails and kicks. Let go, she turns upright while she falls (the fall itself is the window's, p4-overlay/main.js).
import * as THREE from 'three';

const G = 9.81;
const GYRATION = 0.35; // m, how much a body resists turning
const DAMPING = 1.6; // 1/s
const MASS_ABOVE_HIPS = 0.1; // m, centre of mass
const TILT = 60; // degrees from upright, further she does not turn
const TAP = 0.75; // s, one press of a button
const KNEES = 66; // degrees, at the lowest
const LEAN = 62;
const DOWN = 0.15; // s, from the first touch of the ground to the lowest point
const rad = THREE.MathUtils.degToRad;
const PARTS = { head: ['head', 'neck'], leftArm: ['leftUpperArm', 'leftLowerArm', 'leftHand'], rightArm: ['rightUpperArm', 'rightLowerArm', 'rightHand'],
  leftLeg: ['leftUpperLeg', 'leftLowerLeg', 'leftFoot'], rightLeg: ['rightUpperLeg', 'rightLowerLeg', 'rightFoot'], body: ['hips', 'spine', 'chest', 'upperChest'] };

export class Held {
  constructor({ state, scene, camera, canvas, shadow }) {
    Object.assign(this, { state, camera, canvas, shadow });
    this.swing = new THREE.Group();
    scene.add(this.swing);
    this.swing.add(state.vrm.scene);
    // The skirt does not feel her going down: a hard landing would throw it up to her waist.
    this.depth = new THREE.Object3D();
    scene.add(this.depth);
    const { humanoid, springBoneManager } = state.vrm;
    const body = new Map(Object.keys(humanoid.humanBones).map((b) => [humanoid.getRawBoneNode(b), b]));
    state.vrm.scene.updateMatrixWorld(true);
    const knee = this.raw('leftLowerLeg').getWorldPosition(new THREE.Vector3()).y - 0.05;
    this.gown = false; // a long dress: a raised knee would go through it
    for (const joint of springBoneManager?.joints ?? []) {
      let node = joint.bone;
      while (node && !body.has(node)) node = node.parent;
      if (body.get(node) !== 'hips') continue;
      if (!joint.center) joint.center = this.depth;
      if ((joint.child ?? joint.bone).getWorldPosition(new THREE.Vector3()).y < knee) this.gown = true;
    }
    springBoneManager?.reset();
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

  /** Where she hangs from now on (x, y on the page, CSS px) and the room she needs around that spot to swing (side, up, down). */
  grab(screenX, screenY) {
    const node = this.raw('head');
    const point = node.getWorldPosition(new THREE.Vector3());
    point.y += 0.1; // the head bone sits at the neck
    this.grip = { node, local: node.worldToLocal(point.clone()), at: point };
    this.mouse = { x: screenX, y: screenY, vx: 0, vy: 0, ax: 0, ay: 0 };
    this.wanted = { x: screenX, y: screenY };
    this.free = false;
    this.dropped = null;
    this.energy = 1;
    this.shadow.visible = false;
    this.perMetre = this.metre(point.z);
    const top = this.raw('head').getWorldPosition(new THREE.Vector3()).y + 0.4;
    const far = Math.max(top - point.y, point.y) + 0.2;
    const above = Math.min(far, top - point.y + 0.4);
    const r = this.canvas.getBoundingClientRect();
    const p = point.clone().project(this.camera);
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height, side: far * this.perMetre, up: above * this.perMetre, down: (far + 0.1) * this.perMetre };
  }

  move(screenX, screenY) { if (this.wanted) this.wanted = { x: screenX, y: screenY }; }

  release() { this.free = true; this.grip = null; this.dropped = { t: 0 }; }

  /** Her arm: the shoulder in her own part of the window (CSS px) and how far it reaches (px). */
  arm(side) {
    const shoulder = this.raw(`${side}UpperArm`).getWorldPosition(new THREE.Vector3());
    const { a, b } = this.lengths(side);
    const r = this.canvas.getBoundingClientRect();
    const p = shoulder.clone().project(this.camera);
    const { l = 0, t = 0 } = this.state.pad ?? {};
    return { x: r.left - l + ((p.x + 1) / 2) * r.width, y: r.top - t + ((1 - p.y) / 2) * r.height, reach: (a + b) * 0.95 * this.metre(shoulder.z) };
  }

  /** The finger towards a place on the page; `spot()` = its CSS px now, null = arm down. */
  point(side, spot) { if (spot) this.aim = { side, spot }; else if (this.aim) this.aim.spot = null; }

  tap() { this.tapped = 0; }

  /** Knees: 1 = down before a jump, 0 = up. */
  crouch(to) { this.bendTo = to; }

  /** Her feet have just touched the ground: the knees take the fall. */
  landed() { this.bendTo = 0.8; setTimeout(() => { this.bendTo = 0; }, 170); }

  /** Falls on the ground, `hard` 0-1: goes down on her knees, stays there the longer the harder it was, and gets up. */
  impact(hard) { this.hit = { hard: 0.2 + 0.8 * hard, t: 0 }; }

  /** How deep she is after a fall now (0-1); `hit.dizzy` = shakes her head while she gets up. */
  absorb(dt) {
    if (!this.hit) return 0;
    const { hard } = this.hit;
    const t = this.hit.t += dt;
    const stay = 0.1 + 0.75 * hard * hard;
    const up = 0.35 + 0.9 * hard;
    const k = THREE.MathUtils.clamp((t - DOWN - stay) / up, 0, 1);
    this.hit.dizzy = hard > 0.6 ? Math.sin(Math.PI * k) * hard : 0;
    if (k === 1) { this.hit = null; return 0; }
    const jolt = 0.12 * Math.exp(-9 * t) * Math.sin(38 * t); // the body shakes from the blow
    return hard * (Math.min(1, t / DOWN) * (1 - k * k * (3 - 2 * k)) + jolt);
  }

  /** Down to something low by `metres` (0 = up again): bends her knees and leans forward. Returns how far forward her shoulder goes. */
  stoop(metres) {
    const hips = this.state.vrm.humanoid.getNormalizedBoneNode('hips').position.y * this.state.vrm.scene.scale.x;
    let s = 0;
    while (s < 1 && 0.9 * hips * (1 - Math.cos(rad(KNEES * s))) + 0.45 * hips * (1 - Math.cos(rad(LEAN * s))) < metres) s += 0.05;
    this.lowTo = Math.min(1, s);
    return 0.45 * hips * Math.sin(rad(LEAN * this.lowTo));
  }

  /** Crouches, swings her arms, flies with one leg in front and gives in the knees when she lands. */
  jump(start, dt) {
    const to = this.bendTo ?? 0;
    this.bend = (this.bend ?? 0) + (to - (this.bend ?? 0)) * (1 - Math.exp(-(to ? 11 : 7) * dt));
    this.low = (this.low ?? 0) + ((this.lowTo ?? 0) - (this.low ?? 0)) * (1 - Math.exp(-5 * dt));
    const long = this.state.pad?.leap;
    this.leapt = long ? Math.min(1, (this.leapt ?? 0) + dt / long) : 0;
    this.air = (this.air ?? 0) + ((long ? 1 : 0) - (this.air ?? 0)) * (1 - Math.exp(-14 * dt));
    if (long) this.bendTo = 0;
    const hit = this.absorb(dt);
    const low = Math.max(this.low, hit * hit * 0.75); // from high up also forward, nearly on her hands
    const deep = Math.max(this.bend * 50, this.low * KNEES, hit * KNEES);
    const lean = low * LEAN;
    const kneel = !this.hit ? 0 : this.gown ? 1 : THREE.MathUtils.clamp((this.hit.hard - 0.45) / 0.2, 0, 1); // from high up she lands on one knee
    const hips = this.state.vrm.humanoid.getNormalizedBoneNode('hips').position.y;
    this.state.vrm.scene.position.y = deep < 0.5 ? 0 : -(1 - Math.cos(rad(deep))) * hips * 0.9 * this.state.vrm.scene.scale.x * (1 - this.air);
    this.depth.position.y = this.state.vrm.scene.position.y;
    this.depth.updateMatrixWorld();
    if (deep < 0.5 && this.air < 0.01) return;
    const euler = (x, z = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(x), 0, rad(z)));
    const blend = (bone, q, w) => { if (start.has(bone)) start.set(bone, start.get(bone).clone().slerp(q, w)); };
    const swing = (bone, x) => { if (start.has(bone)) start.set(bone, euler(x).multiply(start.get(bone))); };
    const w = Math.min(1, deep / 12) * (1 - this.air);
    blend('hips', euler(lean * 0.55), Math.min(1, low * 5));
    for (const side of ['left', 'right']) {
      const k = side === 'right' || this.gown ? kneel : 0; // the thigh hangs down, the shin lies behind
      const thigh = 0.4 * deep;
      const shin = Math.acos(THREE.MathUtils.clamp(2 * Math.cos(rad(deep)) - Math.cos(rad(thigh)), -0.1, 1)) / rad(1);
      const mix = (a, b) => a + (b - a) * k;
      blend(`${side}UpperLeg`, euler(-mix(deep, thigh) - lean * 0.55, (side === 'left' ? 1 : -1) * 8 * this.low), w);
      blend(`${side}LowerLeg`, euler(mix(2 * deep, thigh + shin)), w);
      blend(`${side}Foot`, euler(-mix(deep, 0.35 * shin)), w);
    }
    // In the air: pushed off and stretched, knees up in the middle, legs ready for the ground at the end.
    const k = this.leapt;
    const tuck = Math.sin(Math.PI * Math.min(1, k * 1.15)) ** 1.5;
    const a = this.air;
    blend('leftUpperLeg', euler(-8 - 62 * tuck, 3), a);
    blend('leftLowerLeg', euler(10 + 70 * tuck), a);
    blend('rightUpperLeg', euler(14 - 34 * tuck - 14 * k, -3), a);
    blend('rightLowerLeg', euler(12 + 62 * tuck), a);
    for (const side of ['left', 'right']) {
      blend(`${side}Foot`, euler(32 * (1 - k)), a);
      swing(`${side}UpperArm`, 38 * this.bend * (1 - a) - (30 + 45 * Math.sin(Math.PI * k)) * a - 48 * hit); // back before the jump, forward in it and to the ground after a fall
    }
    if (hit && this.hit && start.has('head')) start.set('head', start.get('head').clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(20 * hit), rad(16 * this.hit.dizzy * Math.sin(this.hit.t * 13)), 0))));
    if (start.has('spine')) start.set('spine', start.get('spine').clone().multiply(euler(22 * this.bend * (1 - a) + 10 * a + lean * 0.45)));
  }

  /** In the air on her own: knees bent, toes down, the body leans into the way and the legs stay behind. */
  fly(start, dt) {
    const up = Boolean(this.state.pad?.air) && !this.state.pad.leap && !this.grip && !this.dropped;
    this.flying = (this.flying ?? 0) + ((up ? 1 : 0) - (this.flying ?? 0)) * (1 - Math.exp(-6 * dt));
    const x = window.screenX + (this.state.pad?.l ?? 0);
    const speed = dt > 0 ? THREE.MathUtils.clamp((x - (this.wasAt ?? x)) / dt / 500, -1, 1) : 0;
    this.wasAt = x;
    this.drift = (this.drift ?? 0) + (speed - (this.drift ?? 0)) * (1 - Math.exp(-5 * dt));
    if (this.flying < 0.01) return;
    this.airTime = (this.airTime ?? 0) + dt;
    const sway = Math.sin(this.airTime * 2.6);
    const lean = this.drift * 14;
    const goal = { hips: [4, 0, -lean], leftUpperLeg: [-24 + 5 * sway, 0, 3 - lean], leftLowerLeg: [52 - 6 * sway, 0, 0], rightUpperLeg: [-6 - 5 * sway, 0, -3 - lean], rightLowerLeg: [26 + 6 * sway, 0, 0],
      leftFoot: [26, 0, 0], rightFoot: [30, 0, 0] };
    for (const [bone, a] of Object.entries(goal)) if (start.has(bone)) start.set(bone, start.get(bone).clone().slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(...a.map(rad))), this.flying));
  }

  /**
   * The finger goes to the place with a bent elbow (two bones, the elbow hangs down), waits just before it, pushes and lets go.
   * Pushing goes the way the arm points, as she stands turned to the thing.
   */
  aimArm(start, dt) {
    const { side, spot } = this.aim;
    const s = side === 'left' ? 1 : -1;
    this.aimed = Math.max(0, Math.min(1, (this.aimed ?? 0) + (spot ? dt / 0.6 : -dt / 0.7)));
    if (spot) this.aim.last = spot();
    else if (!this.aimed) { this.aim = this.tip = null; return; }
    const w = this.aimed * this.aimed * (3 - 2 * this.aimed);
    const human = this.state.vrm.humanoid;
    const [upper, lower, hand] = ['UpperArm', 'LowerArm', 'Hand'].map((b) => human.getNormalizedBoneNode(`${side}${b}`));
    const from = upper.getWorldPosition(new THREE.Vector3());
    const { a, b } = this.lengths(side);
    const r = this.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((this.aim.last.x - r.left) / r.width) * 2 - 1, 1 - ((this.aim.last.y - r.top) / r.height) * 2), this.camera);
    const place = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -from.z - (a + b) * 0.25), new THREE.Vector3());
    if (!place) return;
    // Relative to the shoulder, so that her own movement does not leave the finger behind.
    place.sub(from);
    if (this.tip?.side !== side) this.tip = { side, at: place.clone() };
    const t = this.tapped = Math.min(1, (this.tapped ?? 1) + dt / TAP);
    const ease = (x) => { const k = THREE.MathUtils.clamp(x, 0, 1); return k * k * (3 - 2 * k); };
    const push = ease((t - 0.2) / 0.25) * (1 - ease((t - 0.62) / 0.38)) - 0.35 * ease(t / 0.2) * (1 - ease((t - 0.2) / 0.2)); // a little back first
    this.tip.at.lerp(place, 1 - Math.exp(-6 * dt)); // from one thing to the next without a jerk
    const to = this.tip.at.clone().multiplyScalar(0.86 + 0.14 * push);
    const far = THREE.MathUtils.clamp(to.length(), Math.abs(a - b) + 0.02, (a + b) * 0.985);
    const along = to.clone().normalize();
    const down = new THREE.Vector3(0, -1, -0.25);
    down.addScaledVector(along, -down.dot(along)).normalize();
    const cos = THREE.MathUtils.clamp((a * a + far * far - b * b) / (2 * a * far), -1, 1);
    const elbow = along.clone().multiplyScalar(a * cos).addScaledVector(down, a * Math.sqrt(1 - cos * cos));
    const parent = upper.parent.getWorldQuaternion(new THREE.Quaternion());
    const q1 = new THREE.Quaternion().setFromUnitVectors(lower.position.clone().normalize(), elbow.clone().normalize().applyQuaternion(parent.clone().invert()));
    const world = parent.multiply(q1);
    const q2 = new THREE.Quaternion().setFromUnitVectors(hand.position.clone().normalize(), along.clone().multiplyScalar(far).sub(elbow).normalize().applyQuaternion(world.invert()));
    const blend = (bone, q) => { if (start.has(bone)) start.set(bone, start.get(bone).clone().slerp(q, w)); };
    const euler = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(x), rad(y), rad(z)));
    blend(`${side}UpperArm`, q1);
    blend(`${side}LowerArm`, q2);
    blend(`${side}Hand`, euler(0, 0, s * (8 - 14 * push))); // the wrist gives
    blend(`${side}IndexProximal`, euler(0, 0, s * (-6 + 6 * push)));
    blend(`${side}IndexIntermediate`, euler(0, 0, s * -8));
    blend(`${side}IndexDistal`, euler(0, 0, s * -4));
    for (const [finger, bend] of [['Middle', 58], ['Ring', 68], ['Little', 72]]) {
      blend(`${side}${finger}Proximal`, euler(0, 0, -s * bend));
      blend(`${side}${finger}Intermediate`, euler(0, 0, -s * 82));
      blend(`${side}${finger}Distal`, euler(0, 0, -s * 45));
    }
    // The body goes with it: leans to the thing a little, more when she pushes.
    for (const [bone, x] of [['spine', 4], ['chest', 3]]) if (start.has(bone)) start.set(bone, start.get(bone).clone().multiply(euler((x + 2 * push) * w, 0, 0)));
  }

  /** Metres: the upper arm, and from the elbow to the tip of the finger. */
  lengths(side) {
    const at = (bone) => this.raw(`${side}${bone}`)?.getWorldPosition(new THREE.Vector3());
    const [shoulder, elbow, hand, finger] = [at('UpperArm'), at('LowerArm'), at('Hand'), at('IndexDistal')];
    return { a: shoulder.distanceTo(elbow), b: elbow.distanceTo(hand) + (finger ? hand.distanceTo(finger) * 1.2 : 0.14) };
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
      const mass = this.raw('hips').getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(-Math.sin(this.angle), Math.cos(this.angle), 0).multiplyScalar(MASS_ABOVE_HIPS)).sub(now);
      const reach = Math.hypot(mass.x, mass.y);
      const pull = Math.hypot(m.ax, G + m.ay);
      const lean = Math.atan2(mass.x, -mass.y) - Math.atan2(-m.ax, G + m.ay);
      const steps = 4;
      for (let i = 0; i < steps; i += 1) {
        this.speed += (-pull * (reach / (reach * reach + GYRATION * GYRATION)) * Math.sin(lean + this.angle - s.rotation.z) - DAMPING * this.speed) * (dt / steps);
        this.speed = THREE.MathUtils.clamp(this.speed, -14, 14);
        this.angle += this.speed * (dt / steps);
        const over = Math.abs(this.angle) - rad(TILT);
        if (over > 0) { // never upside down: stopped softly, thrown back a little
          this.angle = Math.sign(this.angle) * (rad(TILT) + Math.min(over, rad(6)));
          if (this.speed * this.angle > 0) this.speed *= -0.25;
        }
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

  /** Dropped: her arms fly up and wheel, the legs first kick and then reach for the ground. */
  fall(start, dt) {
    const down = Boolean(this.dropped) && Boolean(this.state.pad?.air) && !this.hit;
    this.falling = (this.falling ?? 0) + ((down ? 1 : 0) - (this.falling ?? 0)) * (1 - Math.exp(-(down ? 14 : 9) * dt));
    if (!down && this.falling < 0.01) { this.dropped = null; return; }
    if (!this.dropped) return;
    const t = this.dropped.t += dt;
    const up = Math.min(1, t / 0.22); // the air takes the arms up
    const goal = { hips: [-6, 0, 0], spine: [-10, 0, 0], head: [16, 0, 0] }; // looks down where she is going to land
    for (const [side, s, shift] of [['left', 1, 0], ['right', -1, 2.2]]) {
      goal[`${side}UpperArm`] = [18 * Math.sin(t * 15 + shift), -s * (10 + 14 * Math.cos(t * 15 + shift)), s * (-30 + 78 * up + 14 * Math.cos(t * 15 + shift))];
      goal[`${side}LowerArm`] = [0, -s * (28 + 14 * Math.sin(t * 15 + shift)), s * 16];
      goal[`${side}Hand`] = [0, 0, s * 18];
      const kick = Math.sin(t * 11 + (s > 0 ? 0 : Math.PI)) * Math.exp(-2 * t);
      goal[`${side}UpperLeg`] = [(-34 - 24 * kick) * (this.gown ? 0.3 : 1), 0, s * 9];
      goal[`${side}LowerLeg`] = [48 + 26 * kick, 0, 0];
      goal[`${side}Foot`] = [6, 0, 0];
    }
    this.blend(start, goal, this.falling);
  }

  blend(start, goal, w) {
    for (const [bone, a] of Object.entries(goal)) {
      if (start.has(bone)) start.set(bone, start.get(bone).clone().slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(a[0]), rad(a[1]), rad(a[2]))), w));
    }
  }

  /**
   * Held by the head (life.js, `start` = rotations of this frame): at first she flails and kicks, never twice the same; tired, she
   * takes hold of her head with both hands and only her legs still swing, with a fit of kicking now and then or when she is shaken.
   */
  pose(start, dt) {
    this.fly(start, dt);
    this.fall(start, dt);
    this.jump(start, dt);
    if (this.aim) this.aimArm(start, dt);
    if (this.weight < 0.005) return;
    const t = this.time;
    const fit = Math.max(0, Math.sin(t * 1.1) * Math.sin(t * 0.37 + 1)) ** 3; // a fit of kicking every few seconds
    const e = Math.min(1, this.energy + 0.6 * fit);
    const smooth = (x) => { const k = THREE.MathUtils.clamp(x, 0, 1); return k * k * (3 - 2 * k); };
    const tired = smooth((0.72 - this.energy) / 0.3);
    const wave = (speed, shift) => 0.55 * Math.sin(t * speed + shift) + 0.3 * Math.sin(t * speed * 0.61 + shift * 2.3) + 0.25 * Math.sin(t * speed * 1.7 + shift * 0.7);
    const lag = THREE.MathUtils.clamp(this.speed * -7, -28, 28); // limbs trail behind the swing
    const goal = { spine: [3 + e * 9 * wave(5, 0), e * 10 * wave(3.7, 1), lag * 0.3], chest: [2, e * 8 * wave(3.7, 1.6), lag * 0.2],
      head: [e * 8 * wave(4.3, 2), e * 18 * wave(4.9, 3), lag * 0.4] };
    const hold = {};
    for (const [side, s, shift] of [['left', 1, 0], ['right', -1, 1.9]]) {
      goal[`${side}UpperArm`] = [e * 34 * wave(8, shift + 1), -s * (14 + e * 34 * wave(6.7, shift + 2)), s * (-50 + e * (52 + 46 * wave(8.6, shift))) + lag];
      goal[`${side}LowerArm`] = [0, -s * (20 + e * 42 * (1 + wave(10, shift + 0.8))), 0];
      goal[`${side}Hand`] = [0, 0, s * e * 28 * wave(11, shift)];
      const swing = Math.sin(t * (2.4 + 0.4 * s) + shift); // slowly, each leg on its own
      const kick = wave(8.4, s > 0 ? 0 : Math.PI);
      goal[`${side}UpperLeg`] = [(-8 - 6 * swing - e * e * (16 + 32 * kick)) * (this.gown ? 0.4 : 1), 0, s * (3 + e * 6) + lag * 0.7];
      goal[`${side}LowerLeg`] = [16 + 9 * swing + e * e * 34 * (1 + wave(8.4, (s > 0 ? 0 : Math.PI) - 0.9)), 0, 0];
      goal[`${side}Foot`] = [28 + 8 * swing, 0, 0]; // toes hang down
      const pull = 5 * Math.sin(t * 3.1 + shift);
      hold[`${side}UpperArm`] = [0, -s * (24 + pull), s * (52 + pull) + lag * 0.3];
      hold[`${side}LowerArm`] = [0, -s * 20, s * (104 + pull)];
      hold[`${side}Hand`] = [0, 0, s * 16];
    }
    this.blend(start, goal, this.weight);
    this.blend(start, hold, this.weight * tired * (1 - 0.8 * fit));
  }
}
