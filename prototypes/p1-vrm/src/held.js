// Picked up with the mouse: grabbed by an arm she hangs by that hand, anywhere else by the middle of her head, swings as a pendulum when the mouse moves,
// squirms a little. Let go, she turns upright while she falls (the fall itself is the window's, p4-overlay/main.js).
import * as THREE from 'three';
import { EDGE, seatHeight } from './ledge.js';

const G = 9.81;
const GYRATION = 0.35; // m, how much a body resists turning
const DAMPING = 1.6; // 1/s
const MASS_ABOVE_HIPS = 0.1; // m, centre of mass
const TILT = 60; // degrees from upright, further she does not turn
const TAP = 0.75; // s, one press of a button
const KNEES = 66; // degrees, at the lowest
const LEAN = 62;
const DOWN = 0.15; // s, from the first touch of the ground to the lowest point
const FLAT = 1.7; // s on her belly after a fall from very high up
const PRONE = 0.15; // m, height of her hips then
const RIDE = 2.5; // m/s, mean speed of the mouse: swung about like on a ride
const rad = THREE.MathUtils.degToRad;
const PARTS = { head: ['head', 'neck'], leftArm: ['leftUpperArm', 'leftLowerArm', 'leftHand'], rightArm: ['rightUpperArm', 'rightLowerArm', 'rightHand'],
  leftLeg: ['leftUpperLeg', 'leftLowerLeg', 'leftFoot'], rightLeg: ['rightUpperLeg', 'rightLowerLeg', 'rightFoot'], body: ['hips', 'spine', 'chest', 'upperChest'] };

const STRIDE = 0.5; // m she gets up with one hold of each hand (the same in p4-overlay/main.js)
const WALL = 0.33; // m from her middle to the window she climbs
const PUSH = 0.3; // s, a kick
const UP = new THREE.Vector3(0, 1, 0);
const HOLDS = 0.62; // how much of a stride a hand or foot stays where it is
const CROSS = ['crossed', 'mirrored'];
const STAYS = { crossed: [16, 26], mirrored: [16, 26], swinging: [7, 6], kicking: [11, 9] }; // s on a window: at least, and up to so much more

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
    this.unit = this.raw('leftUpperLeg').getWorldPosition(new THREE.Vector3()).distanceTo(this.raw('leftLowerLeg').getWorldPosition(new THREE.Vector3())) / 0.4;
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

  /** The height of the edge under her. Lying or on the floor her hips are low, but on the window she sits as if from standing. */
  seatY() {
    const { humanoid, scene } = this.state.vrm;
    const { hips, leftUpperLeg } = humanoid.normalizedRestPose;
    return seatHeight((hips.position[1] + leftUpperLeg.position[1]) * scene.scale.x, this.unit);
  }

  /** Where she sits on the edge of a window: px from the top of her own part of the window. */
  seatLine() {
    const r = this.canvas.getBoundingClientRect();
    const y = this.seatY();
    let { camera } = this;
    const { lowCamera, cameraMove, standingView: view } = this.state;
    if (view && (lowCamera || cameraMove)) { // the camera is down at the floor with her: as it will be when she is up
      camera = camera.clone();
      camera.position.copy(view.position);
      camera.lookAt(view.target);
      camera.updateMatrixWorld();
    }
    const above = this.state.pad?.t ?? (parseFloat(document.documentElement.style.getPropertyValue('--up')) || 0); // the settings are taller than she is
    return r.top - above + ((1 - new THREE.Vector3(0, y, EDGE * this.unit).project(camera).y) / 2) * r.height;
  }

  /** How far below the top of her part of the window her hair starts, 0-1. */
  hairLine() {
    const { full: [, height], top = 0, t = 0 } = this.state.pad ?? { full: [0, this.canvas.clientHeight] };
    const r = this.canvas.getBoundingClientRect();
    const head = this.raw('head').getWorldPosition(new THREE.Vector3());
    return (r.top - t + ((1 - head.setY(head.y + 0.26).project(this.camera).y) / 2) * r.height) / (height + top);
  }

  /** Where she hangs from now on (x, y on the page, CSS px) and the room she needs around that spot to swing (side, up, down). `side` = by that hand. */
  grab(screenX, screenY, clientY, side = null) {
    const node = this.raw(side ? `${side}Hand` : 'head');
    const point = node.getWorldPosition(new THREE.Vector3());
    if (!side) point.y += 0.1; // the head bone sits at the neck
    this.hand = null;
    this.grip = { node, local: node.worldToLocal(point.clone()), at: point };
    this.mouse = { x: screenX, y: screenY, vx: 0, vy: 0, ax: 0, ay: 0 };
    this.wanted = { x: screenX, y: screenY };
    this.free = false;
    this.dropped = null;
    this.energy = 1;
    this.rush = 0;
    this.riding = 0;
    this.shadow.visible = false;
    this.perMetre = this.metre(point.z);
    const top = this.raw('head').getWorldPosition(new THREE.Vector3()).y + 0.4;
    let far = Math.max(top - point.y, point.y) + 0.2;
    let above = Math.min(far, top - point.y + 0.4);
    const r = this.canvas.getBoundingClientRect();
    const p = point.clone().project(this.camera);
    if (side) {
      const at = (bone) => this.raw(`${side}${bone}`).getWorldPosition(new THREE.Vector3());
      const [shoulder, elbow] = [at('UpperArm'), at('LowerArm')];
      const long = shoulder.distanceTo(elbow) + elbow.distanceTo(point);
      // The hand first comes to the mouse, that much higher (m) than it was.
      this.hand = { side, long, below: shoulder.y - point.y, start: screenY, off: (r.top + ((1 - p.y) / 2) * r.height - clientY) / this.perMetre, up: 0, hang: 0 };
      far = shoulder.y + long + 0.2;
      above = 0.5;
    }
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height, side: far * this.perMetre, up: above * this.perMetre, down: (far + 0.1) * this.perMetre };
  }

  move(screenX, screenY) { if (this.wanted) this.wanted = { x: screenX, y: screenY }; }

  /** Let go. Held by the hand her body hangs lower than she stands: returns by how much (px), the window goes there. */
  release() {
    this.free = true;
    this.grip = null;
    this.dropped = { t: 0 };
    if (!this.hand) return undefined;
    this.hand = null;
    const { x, y } = this.swing.position;
    this.shift = { x, y, sx: window.screenX, sy: window.screenY, t: 0 };
    return { x: x * this.perMetre, y: -y * this.perMetre };
  }

  /** From where it is to `to` without a jerk: gets going and stops softly, about 2 / `rate` s. */
  soft(name, to, rate, dt) {
    const s = (this.softs ??= {})[name] ??= { x: 0, v: 0 };
    const w = 2 * rate;
    const d = s.x - to;
    const c = (s.v + w * d) * dt;
    const e = Math.exp(-w * dt);
    s.v = (s.v - w * c) * e;
    s.x = to + (d + c) * e;
    if (Math.abs(s.x - to) < 1e-4 && Math.abs(s.v) < 1e-3) { s.x = to; s.v = 0; }
    return s.x;
  }

  /** Sits on the edge of a window (p4-overlay/main.js) or not any more; `falls` = it went away under her. */
  sit(on, falls = false) {
    this.seat = on;
    if (on) this.aside = Math.random() < 0.5 ? 1 : -1; // to which side she turns her knees
    this.state.director.auto = !on;
    this.sitting = this.gown ? { name: 'swinging', next: 'kicking', left: 10 } : { name: 'crossed', left: 12 };
    if (on) this.dropped = null;
    else if (falls) this.dropped = { t: 0 };
  }

  /**
   * Her shins hang from the knees like pendulums (`x` deg forward, `v` deg/s). Now and then a muscle gives one a push, mostly in turns, each
   * time a little different, sometimes she lets them swing out. `fun` 0-1 = she kicks for fun, else they only dangle.
   */
  dangle(dt, fun) {
    const d = this.dangling ??= { left: { x: 0, v: 0, t: 1, power: 0 }, right: { x: 0, v: 0, t: 1, power: 0 }, side: 'left', wait: 0.5 };
    const between = (a, b) => a + (b - a) * Math.random();
    if ((d.wait -= dt) <= 0) {
      if (Math.random() < 0.9) d.side = d.side === 'left' ? 'right' : 'left';
      const rests = Math.random() < 0.65 - 0.5 * fun;
      Object.assign(d[d.side], { t: 0, power: (between(0.08, 0.3) + fun * between(0.45, 0.9)) * (this.gown ? 0.6 : 1) });
      d.wait = rests ? between(1, 2.2) : between(0.47, 0.64); // about half a swing
    }
    const steps = Math.ceil(dt / 0.01);
    for (const leg of [d.left, d.right]) {
      for (let i = 0; i < steps; i += 1) {
        const h = dt / steps;
        leg.t += h;
        const push = leg.t < PUSH ? 2300 * leg.power * Math.sin(Math.PI * leg.t / PUSH) : 0;
        const wall = Math.min(0, leg.x + 9) * -160; // the calves meet the window
        leg.v += (push + wall - 32 * leg.x - (leg.x < -9 ? 9 : 1.7) * leg.v) * h;
        leg.x += leg.v * h;
      }
    }
    return d;
  }

  /** How the window under her moves (m/s) sets her legs and body swinging (deg): they stay behind and come after. */
  ride(dt) {
    const { l = 0, t = 0 } = this.state.pad ?? {};
    const at = { x: window.screenX + l, y: window.screenY + t };
    const perMetre = this.metre(0);
    const r = this.under ??= { at, v: { x: 0, y: 0 }, side: { x: 0, v: 0 }, kick: { x: 0, v: 0 } };
    if (dt <= 0) return r;
    for (const [k, pull, gain] of [['x', r.side, 34], ['y', r.kick, 30]]) {
      const speed = THREE.MathUtils.clamp((at[k] - r.at[k]) / dt / perMetre, -5, 5);
      const change = (speed - r.v[k]) * (1 - Math.exp(-16 * dt)); // the window goes in whole px
      r.v[k] += change;
      pull.v += -(k === 'x' ? change : -change) * gain * 5 - (42 * pull.x + 3.6 * pull.v) * dt;
      pull.x = THREE.MathUtils.clamp(pull.x + pull.v * dt, -38, 38);
    }
    r.at = at;
    return r;
  }

  /**
   * On the edge of a window, thighs forward, shins down over it, hands on the edge. She never keeps one way of sitting: mostly one
   * leg over the other, now and then the other one, or both side by side for a while and then she kicks them for fun (in a long
   * dress only side by side); meanwhile she leans back or looks down over the edge. When the window moves, her legs and body swing. A giant: looks out over the edge
   * of the screen, comes up, waves with one hand and has the other one on the edge.
   */
  sits(start, dt) {
    this.seated = this.soft('seated', this.seat && !this.grip ? 1 : 0, 6.5, dt);
    const giant = this.state.pad?.giant;
    this.huge = this.soft('huge', giant ? 1 : 0, 6, dt);
    this.idleTime = (this.idleTime ?? 0) + dt;
    const t = this.idleTime;
    const ride = this.ride(dt);
    if (this.seated > 0.001) {
      const now = this.sitting;
      now.left -= dt;
      if (now.left <= 0) {
        const stay = (name) => STAYS[name][0] + Math.random() * STAYS[name][1];
        const other = CROSS.find((n) => n !== now.name && (now.name !== 'kicking' || Math.random() < 0.5)) ?? CROSS[0];
        if (now.next) Object.assign(now, { name: now.next, next: null, left: stay(now.next) });
        else if (now.name === 'kicking') Object.assign(now, { name: 'swinging', next: this.gown ? 'kicking' : other, left: this.gown ? stay('swinging') : 1 + 4 * Math.random() ** 2 }); // the legs come to rest first
        else if (CROSS.includes(now.name) && Math.random() < 0.6) Object.assign(now, { name: 'swinging', next: other, left: 3.4 + 4 * Math.random() ** 2 }); // both feet down for a moment
        else Object.assign(now, { name: 'swinging', next: 'kicking', left: stay('swinging') });
        this.crossing = 2.5 + 0.8 * Math.random(); // s to put one leg over the other, she is in no hurry
      }
      now.lean ??= { to: null, left: 8 };
      if ((now.lean.left -= dt) <= 0) now.lean = now.lean.to ? { to: null, left: 7 + 9 * Math.random() } : { to: Math.random() < 0.5 ? 'back' : 'down', left: 4 + 4 * Math.random() };
      const w = {};
      for (const name of CROSS) {
        const u = (this.crossed ??= { crossed: 0, mirrored: 0 });
        const to = now.name === name && !this.gown ? 1 : 0;
        u[name] = this.seated < 0.05 ? to : THREE.MathUtils.clamp(u[name] + (to ? 1 : -1) * dt / (this.crossing ?? 2.8), 0, 1);
        w[name] = THREE.MathUtils.smootherstep(u[name], 0, 1);
      }
      w.swinging = 1 - w.crossed - w.mirrored;
      for (const name of ['back', 'down']) w[name] = this.soft(`leans ${name}`, now.lean.to === name && now.name !== 'kicking' ? 1 : 0, 3, dt);
      // While a leg goes over she leans on the other hip and glances down at it.
      const [liftR, liftL] = CROSS.map((name) => 4 * w[name] * (1 - w[name]));
      const breeze = Math.sin(t * 0.9) + 0.4 * Math.sin(t * 0.53 + 1);
      const shifts = Math.sin(t * 0.23) ** 3; // now and then from one hip to the other
      const fun = this.soft('kicks', now.name === 'kicking' && now.left > 2 ? 1 : 0, 1.8, dt); // she gets into it slowly and lets it die out
      const legs = this.dangle(dt, fun);
      // Knees a little to one side and the face to the user: straight from the front nobody sees that her legs bend. In a long dress they are close together.
      const aside = (this.aside ?? 1) * (this.gown ? 30 : 12);
      const [apart, together] = [legs.left.x - legs.right.x, legs.left.x + legs.right.x]; // the body goes along with them
      const goal = {
        hips: [-4 * w.back + 3 * w.down, aside, 1.3 * breeze + 0.035 * fun * apart + 3 * (liftL - liftR) + 2.5 * shifts - 0.12 * ride.side.x],
        // Her arms are short: she sits a little hunched, the shoulders come down and the palms reach the edge; the face stays up.
        spine: [17 - 15 * w.back + 9 * w.down - 0.05 * fun * together, 0.05 * fun * apart - 0.35 * aside, -1.3 * breeze - 4 * (liftL - liftR) - 4 * shifts - 0.16 * ride.side.x],
        chest: [17 - 13 * w.back + 5 * w.down + 0.12 * ride.kick.x, 0.05 * fun * apart - 0.35 * aside, -0.1 * ride.side.x],
        neck: [-13 + 9 * w.back + 9 * w.down, 5 * Math.sin(t * 0.37) - 0.15 * aside, 0],
        head: [-12 + 10 * w.back + 12 * w.down + 0.04 * fun * together + 5 * fun * Math.sin(t * 0.7) + 9 * (liftL + liftR), (6 + 9 * w.down) * Math.sin(t * 0.29 + 2) - 0.15 * aside, 2 * Math.sin(t * 0.47) + 5 * fun * Math.sin(t * 1.1) + 0.3 * ride.side.x],
      };
      for (const [side, s, over, under] of [['left', 1, 'mirrored', 'crossed'], ['right', -1, 'crossed', 'mirrored']]) {
        const { x, v } = legs[side];
        const free = w.swinging + 0.5 * w[over] + 0.1 * w[under]; // how far the shin can swing
        const lift = 4 * w[over] * (1 - w[over]); // in an arc over the other knee
        goal[`${side}UpperLeg`] = [-80 - 15 * lift - 10 * w[over] + 2 * w[under] - 0.16 * free * x - 0.12 * ride.kick.x, 0, s * ((this.gown ? 0 : 4) * w.swinging - 17 * w[over] - 5 * w[under]) + 0.12 * ride.side.x];
        goal[`${side}LowerLeg`] = [76 - 30 * lift - 8 * w[over] + 2 * w[under] - free * x - ride.kick.x, 0, ride.side.x * (1 - 0.6 * (w[over] + w[under]))];
        goal[`${side}Foot`] = [24 + free * THREE.MathUtils.clamp(0.05 * v, -9, 14), 0, 0];
      }
      this.blend(start, goal, this.seated);
      for (const side of ['left', 'right']) this.rest(start, side, w.back);
    }
    if (giant) this.peeks = (this.peeks ?? 0) + dt; else if (this.huge < 0.01) this.peeks = 0;
    if (this.huge > 0.001) {
      const p = this.peeks;
      const ease = (x) => { const k = THREE.MathUtils.clamp(x, 0, 1); return k * k * (3 - 2 * k); };
      const spies = 1 - ease((p - 2.3) / 0.8); // while only her eyes are out she looks from side to side
      const up = ease((p - 2.6) / 0.9);
      const waves = ease((p - 4.2) / 0.7) * ease((7.4 - p) / 0.8);
      const goal = { spine: [6, 0, 2 * Math.sin(t * 0.8)], neck: [4, 6 * spies * Math.sin(p * 2.6), 0],
        head: [2 + 3 * spies, 13 * spies * Math.sin(p * 2.6), 7 * Math.sin(t * 0.8) * (1 - spies) + 6 * waves] };
      for (const [side, s] of [['left', 1], ['right', -1]]) {
        const hi = s < 0 ? waves : 0;
        goal[`${side}UpperArm`] = [-10 - 8 * hi, 0, s * (-54 - 8 * (1 - up) + 24 * hi)];
        goal[`${side}LowerArm`] = [0, s * (-140 + 26 * hi), 0];
        goal[`${side}Hand`] = [0, 0, s * (8 * Math.sin(t * 3 + s) * (1 - hi)) + 24 * hi * Math.sin(p * 9)];
      }
      this.blend(start, goal, this.huge);
    }
  }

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

  /** Falls on the ground, `hard` 0-1: goes down on her knees, stays there the longer the harder it was, and gets up. `flat` = flat on her belly first. */
  impact(hard, flat = false) { this.hit = { hard: flat ? 1 : 0.2 + 0.8 * hard, t: 0, flat }; }

  /** How deep she is after a fall now (0-1); `hit.dizzy` = shakes her head while she gets up. */
  absorb(dt) {
    if (!this.hit) return 0;
    const { hard } = this.hit;
    const t = this.hit.t += dt;
    const stay = 0.1 + 0.75 * hard * hard + (this.hit.flat ? FLAT : 0);
    const up = 0.35 + 0.9 * hard;
    const k = THREE.MathUtils.clamp((t - DOWN - stay) / up, 0, 1);
    this.hit.dizzy = hard > 0.6 ? Math.sin(Math.PI * k) * hard : 0;
    if (k === 1) { this.hit = null; return 0; }
    const jolt = 0.12 * Math.exp(-9 * t) * Math.sin(38 * t); // the body shakes from the blow
    return hard * (Math.min(1, t / DOWN) * (1 - k * k * (3 - 2 * k)) + jolt);
  }

  /** Flat on her belly, seen from the side, arms and legs thrown out; they bounce once. Then over her knees up (absorb). */
  splat(start) {
    if (!this.hit?.flat) return;
    const { t } = this.hit;
    const ease = (x) => { const k = THREE.MathUtils.clamp(x, 0, 1); return k * k * (3 - 2 * k); };
    const w = Math.min(1, t / DOWN) ** 2 * (1 - ease((t - DOWN - FLAT) / 0.7));
    const after = Math.max(0, t - DOWN);
    const bounce = Math.exp(-7 * after) * Math.abs(Math.sin(after * 14)) * (after > 0 ? 1 : 0);
    const twitch = Math.sin(after * 9) * ease((after - 0.8) / 0.2) * (1 - ease((after - 1.3) / 0.2)); // a leg stirs before she gets up
    const goal = { spine: [-6 * bounce, 0, 0], chest: [-8 * bounce, 0, 0], neck: [-10, -25, 0], head: [-14 - 12 * bounce, -52, 0] }; // the cheek on the ground, the face to the user
    for (const [side, s] of [['left', 1], ['right', -1]]) {
      goal[`${side}UpperArm`] = [0, s * 14 * bounce, s * (s > 0 ? 58 : 34)];
      goal[`${side}LowerArm`] = [0, 0, s * (s > 0 ? 18 : 42)];
      goal[`${side}Hand`] = [0, 0, 0];
      goal[`${side}UpperLeg`] = [4, 0, s * 13];
      goal[`${side}LowerLeg`] = [4 + 55 * bounce + (s < 0 ? 14 * Math.max(0, twitch) : 0), 0, 0];
      goal[`${side}Foot`] = [58, 0, 0];
    }
    this.blend(start, goal, w);
    const prone = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), rad(83)));
    if (start.has('hips')) start.set('hips', start.get('hips').clone().slerp(prone, w));
    const { scene, humanoid } = this.state.vrm;
    const down = PRONE + 0.07 * bounce - humanoid.getNormalizedBoneNode('hips').position.y * scene.scale.x;
    scene.position.y += (down - scene.position.y) * w;
    scene.position.x = 0.14 * w; // her feet reach further than her hands: both inside the window
    this.depth.position.y = scene.position.y;
    this.depth.updateMatrixWorld();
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
    this.bend = this.soft('bend', to, to ? 11 : 7, dt);
    this.low = this.soft('low', this.lowTo ?? 0, 5, dt);
    const long = this.state.pad?.leap;
    this.leapt = long ? Math.min(1, (this.leapt ?? 0) + dt / long) : 0;
    this.air = this.soft('air', long ? 1 : 0, 14, dt);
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
    const up = Boolean(this.state.pad?.air) && !this.state.pad.leap && !this.state.pad.giant && !this.grip && !this.dropped && !this.seat;
    this.flying = this.soft('flying', up ? 1 : 0, 6, dt);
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

  /** Turns of the upper and the lower arm that bring its end to `to` (from the shoulder), the elbow towards `out`; third = the lower arm in the world then. */
  twoBones(side, to, a, b, out, limb = ['UpperArm', 'LowerArm', 'Hand']) {
    const [upper, lower, hand] = limb.map((bone) => this.state.vrm.humanoid.getNormalizedBoneNode(`${side}${bone}`));
    const far = THREE.MathUtils.clamp(to.length(), Math.abs(a - b) + 0.02, (a + b) * 0.985);
    const along = to.clone().normalize();
    out.addScaledVector(along, -out.dot(along)).normalize();
    const cos = THREE.MathUtils.clamp((a * a + far * far - b * b) / (2 * a * far), -1, 1);
    const elbow = along.clone().multiplyScalar(a * cos).addScaledVector(out, a * Math.sqrt(1 - cos * cos));
    const parent = upper.parent.getWorldQuaternion(new THREE.Quaternion());
    const q1 = new THREE.Quaternion().setFromUnitVectors(lower.position.clone().normalize(), elbow.clone().normalize().applyQuaternion(parent.clone().invert()));
    const world = parent.multiply(q1);
    const q2 = new THREE.Quaternion().setFromUnitVectors(hand.position.clone().normalize(), along.multiplyScalar(far).sub(elbow).normalize().applyQuaternion(world.clone().invert()));
    return [q1, q2, world.multiply(q2)];
  }

  /**
   * Down from the window with an umbrella (p4-overlay/main.js: `pad.umbrella` = 'open' while she sits, then 'float'): her right hand takes it
   * out from behind her, swings it up closed and opens it over her head; then she hangs under it by
   * that hand as a pendulum: the canopy goes first, the body comes after and the legs last; dropping she pulls her knees up, and the canopy
   * catching the air stretches her. Over the ground (`pad.floor`) she looks down and reaches for it. `brolly` = for props.js.
   */
  floats(start, dt) {
    const on = this.grip ? null : this.state.pad?.umbrella;
    const b = this.brolly ??= { t: 0, open: 0, out: 0, angle: 0, tilt: 0 };
    if (on && !this.umbrella) b.t = 0;
    if (!on && this.umbrella === 'float' && !this.grip) this.landed();
    this.umbrella = on;
    b.t += dt;
    const w = this.soft('umbrella', on ? 1 : 0, on ? 6 : 2.6, dt);
    const f = this.soft('floating', on === 'float' ? 1 : 0, 5, dt);
    b.open = THREE.MathUtils.clamp(b.open + (on && b.t > 1.2 ? dt / 0.4 : on ? 0 : -dt / 0.45), 0, 1);
    b.out = THREE.MathUtils.clamp(b.out + (on ? (b.t > 0.3 ? dt / 0.2 : 0) : b.open ? 0 : -dt / 0.25), 0, 1);
    this.floating = w;
    const { scene } = this.state.vrm;
    if (w < 0.002) { if (this.hang) { this.hang = null; scene.position.x = 0; } return; }
    const sway = this.soft('sway', this.drift ?? 0, 3, dt);
    const t = this.time2 = (this.time2 ?? 0) + dt;
    const perMetre = this.metre(0) * this.unit;
    const y = window.screenY + (this.state.pad?.t ?? 0);
    const h = this.hang ??= { at: y, go: 0, down: 0, x: 0, vx: 0, y: 0, vy: 0 }; // x = rad from straight down, y = -1 knees up, 1 stretched
    const [go, down] = [(500 * (this.drift ?? 0)) / perMetre, h.down + (THREE.MathUtils.clamp((y - h.at) / perMetre / Math.max(dt, 0.001), -3, 3) - h.down) * (1 - Math.exp(-12 * dt))];
    h.vx += (on === 'float' ? -4.2 * (go - h.go) : 0) - (10 * h.x + 1.9 * h.vx) * dt;
    h.vy += (on === 'float' ? -20 * (down - h.down) : 0) - (40 * h.y + 5 * h.vy) * dt;
    h.x = THREE.MathUtils.clamp(h.x + h.vx * dt, -0.3, 0.3);
    h.y = THREE.MathUtils.clamp(h.y + h.vy * dt, -1, 1);
    Object.assign(h, { at: y, go, down });
    const swing = h.x / rad(1);
    const [tuck, pull] = [Math.max(0, -h.y), Math.max(0, h.y)];
    const near = on === 'float' ? THREE.MathUtils.smoothstep(0.4 - (this.state.pad.floor - y) / perMetre, 0, 0.35) : this.umbrella === 'open' ? 0 : 1;
    const reach = this.soft('reach', near, 5, dt);
    const late = this.soft('legs late', swing, 2.2, dt) - swing;
    const n = (rate, shift) => (Math.sin(t * rate + shift) + 0.6 * Math.sin(t * rate * 1.63 + 2 * shift + 1)) / 1.6; // never the same twice
    const knees = this.gown ? 0.4 : 1;
    const land = (a, ready) => a + (ready - a) * reach;
    this.blend(start, {
      hips: [3 + 3 * n(0.9, 0) + 6 * pull, land(18 + 12 * n(0.5, 2), 0), swing], spine: [5 * tuck - 4 * pull, 0, -0.35 * swing], chest: [-2 - 3 * pull, 0, -0.2 * swing],
      neck: [4 * reach, 0, -0.15 * swing], head: [land(4 - 12 * pull + 10 * tuck, 20), land(-12 + 6 * n(0.6, 4), 0), -0.3 * swing],
      leftUpperLeg: [land((-30 + 8 * n(1.25, 0) + 24 * pull - 34 * tuck) * knees, -14), 0, land(-3, 1) + late], leftLowerLeg: [land(58 + 10 * n(1.1, 1) + 24 * tuck - 42 * pull, 20), 0, 0],
      rightUpperLeg: [land((2 + 6 * n(1.05, 3) + 4 * pull - 26 * tuck) * knees, -6), 0, -1 + late], rightLowerLeg: [land(20 + 9 * n(1.2, 5) + 36 * tuck - 12 * pull, 14), 0, 0],
      leftFoot: [land(30 + 5 * n(1.3, 2) + 8 * pull, 6), 0, 0], rightFoot: [land(34 + 5 * n(1.15, 4) + 6 * pull, 10), 0, 0],
      leftUpperArm: [0, -8 - 10 * tuck, land(-52 + 7 * n(0.95, 1) + 46 * tuck - 10 * pull, -40) + 0.9 * late], leftLowerArm: [0, -24 - 8 * n(1.4, 3) - 14 * tuck, 0], leftHand: [0, 0, 14 + 8 * n(1.6, 0)],
    }, f);
    // It is the hand that stays under the canopy: the body swings below it.
    scene.position.x = 0.6 * this.unit * Math.sin(h.x) * f;
    scene.position.y -= 0.05 * this.unit * h.y * f;
    const up = THREE.MathUtils.smootherstep(b.t, 0.45, 1.1);
    b.angle = 145 * (1 - up);
    b.tilt = -10 - 22 * sway + (0.5 * swing + 3 * n(1.3, 2)) * f;
    const turn = b.turn = new THREE.Quaternion().setFromAxisAngle(UP, this.state.vrm.scene.rotation.y - this.state.facing);
    const [shoulder, elbow, wrist] = ['UpperArm', 'LowerArm', 'Hand'].map((bone) => this.raw(`right${bone}`).getWorldPosition(new THREE.Vector3()));
    const long = shoulder.distanceTo(elbow) + elbow.distanceTo(wrist);
    const to = new THREE.Vector3(-0.35, -0.8, -0.3).lerp(new THREE.Vector3(0.02, 0.42 + (0.26 * pull - 0.1 * tuck) * f, 0.5 - 0.16 * pull * f), up).add(new THREE.Vector3(-0.5 * Math.sin(Math.PI * up), 0, 0.15 * Math.sin(Math.PI * up))).multiplyScalar(long).applyQuaternion(turn);
    const [q1, q2, fore] = this.twoBones('right', to, shoulder.distanceTo(elbow), elbow.distanceTo(wrist), new THREE.Vector3(-0.8, -0.6, -0.5 * (1 - up)).applyQuaternion(turn));
    const set = (bone, q) => { if (start.has(bone)) start.set(bone, start.get(bone).clone().slerp(q, w)); };
    set('rightUpperArm', q1);
    set('rightLowerArm', q2);
    // The fist round the stick, thumb up along it.
    const fist = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), UP));
    const lean = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), rad(0.5 * b.angle));
    set('rightHand', fore.clone().invert().multiply(turn.clone().multiply(lean).multiply(fist)).slerp(new THREE.Quaternion(), 0.25));
    for (const finger of ['Index', 'Middle', 'Ring', 'Little']) for (const [joint, z] of [['Proximal', 62], ['Intermediate', 78], ['Distal', 40]]) set(`right${finger}${joint}`, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rad(z))));
  }

  /** On the front of a window: `there` = { edge, bottom } of it (screen px), from now on until `climb(null)`. */
  climb(there) { this.wall = there && { ...there, from: null }; }

  /**
   * Climbs the window with her back to the user. Every hand and foot holds one spot of the window while the body goes up past it, and then
   * reaches for the next one; always the hand of one side with the foot of the other. Near the top the hands take the edge.
   */
  climbs(start, dt) {
    this.climbing = this.soft('climbing', this.wall ? 1 : 0, 5, dt);
    if (this.climbing < 0.002) { this.holds = null; return; }
    const perMetre = this.metre(0);
    const y = window.screenY + (this.state.pad?.t ?? 0);
    if (this.wall) {
      this.wall.from ??= y;
      this.holds = { up: (this.wall.from - y) / perMetre, left: (y + this.seatLine() - this.wall.edge) / perMetre, high: (this.wall.bottom - this.wall.edge) / perMetre };
    }
    const { up, left, high } = this.holds;
    const edge = this.seatY() + left; // of the window, in her world
    const bottom = edge - high;
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.state.vrm.scene.rotation.y - this.state.facing);
    const back = turn.clone().invert();
    const w = this.climbing;
    const set = (bone, q) => { if (start.has(bone)) start.set(bone, start.get(bone).clone().slerp(q, w)); };
    const smooth = (k) => k * k * k * (k * (6 * k - 15) + 10);
    const stride = STRIDE * (this.gown ? 0.7 : 1);
    const plane = (point) => WALL * this.unit - point.clone().applyQuaternion(back).z; // how far in front of her the window is
    const sway = Math.sin((2 * Math.PI * up) / stride);
    this.blend(start, { hips: [4, 0, 3 * sway], spine: [6, 5 * sway, -4 * sway], chest: [4, 5 * sway, -2 * sway], neck: [-10, -4 * sway, 0], head: [-16, -8 * sway, 2 * sway] }, w);
    /** How high a hold is over its lowest place, 0 = `stride` above it was taken; and how far off the window the hand or foot is on its way. */
    const hold = (shift) => {
      const c = (((up / stride + shift) % 1) + 1) % 1;
      if (c < HOLDS) return { y: -c * stride, off: 0 };
      const k = (c - HOLDS) / (1 - HOLDS);
      return { y: stride * (-HOLDS + HOLDS * smooth(k)), off: Math.sin(Math.PI * k) };
    };
    for (const [side, s] of [['left', 1], ['right', -1]]) {
      const at = (bone) => this.raw(`${side}${bone}`).getWorldPosition(new THREE.Vector3());
      const [shoulder, elbow, wrist, hip, knee, ankle] = ['UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot'].map(at);
      const arm = shoulder.distanceTo(elbow) + elbow.distanceTo(wrist);
      const h = hold(s > 0 ? 0 : 0.5);
      let high = shoulder.y + 0.72 * arm + h.y;
      const over = THREE.MathUtils.smootherstep(high, edge - 0.25, edge + 0.1); // no window above the edge: the hands stay on it
      high = (high + edge + 0.04 - Math.hypot(high - edge - 0.04, 0.12)) / 2 + 0.03 * over;
      const hand = new THREE.Vector3(s * 0.13 * this.unit, high - shoulder.y, plane(shoulder) - (0.05 + 0.1 * h.off * (1 - over)) * this.unit);
      hand.applyQuaternion(turn);
      const [q1, q2, fore] = this.twoBones(side, hand, shoulder.distanceTo(elbow), elbow.distanceTo(wrist), new THREE.Vector3(s, -0.7, -0.25).applyQuaternion(turn));
      const palm = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, s, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(-s, 0, 0)));
      set(`${side}Shoulder`, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rad(s * (10 + 24 * h.y)))));
      set(`${side}UpperArm`, q1);
      set(`${side}LowerArm`, q2);
      set(`${side}Hand`, fore.invert().multiply(turn.clone().multiply(palm)));
      for (const f of ['Index', 'Middle', 'Ring', 'Little']) for (const [joint, z] of [['Proximal', 14 + 30 * over], ['Intermediate', 24], ['Distal', 14]]) set(`${side}${f}${joint}`, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rad(-s * z))));
      // The feet push from below; under the lower edge of the window they only hang.
      const f = hold(s > 0 ? 0.5 : 0);
      const leg = hip.distanceTo(knee) + knee.distanceTo(ankle);
      const step = hip.y - (this.gown ? 0.62 : 0.5) * leg + f.y;
      const wall = THREE.MathUtils.smoothstep(step, bottom - 0.02, bottom + 0.12);
      const foot = new THREE.Vector3(s * 0.05 * this.unit, step - hip.y, plane(hip) - (0.14 + 0.09 * f.off) * this.unit);
      // At the top one foot after the other comes up on the edge, out of its way first: she squats there.
      const onto = this.gown ? 0 : 1 - THREE.MathUtils.smootherstep(left, s > 0 ? 0 : 0.05, s > 0 ? 0.26 : 0.34); // not in a long dress: raised knees turned it inside out
      foot.y += (edge + 0.1 * this.unit - hip.y - foot.y) * onto;
      foot.z += (plane(hip) + 0.08 * this.unit - foot.z) * Math.sin(Math.PI / 2 * onto);
      foot.lerp(new THREE.Vector3(s * 0.02, -0.93 * leg, -0.06 - 0.05 * s * sway), 1 - wall);
      foot.applyQuaternion(turn);
      const [l1, l2, shin] = this.twoBones(side, foot, hip.distanceTo(knee), knee.distanceTo(ankle), new THREE.Vector3(s * 0.5 * wall * (1 - 0.6 * onto), 1.2 * onto, 0.55).applyQuaternion(turn), ['UpperLeg', 'LowerLeg', 'Foot']);
      set(`${side}UpperLeg`, l1);
      set(`${side}LowerLeg`, l2);
      set(`${side}Foot`, shin.invert().multiply(turn.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(38 - 46 * wall + 14 * onto), rad(s * 14), 0)))));
    }
  }

  /** Her hand on the edge beside her, the fingers over it; leaning `back` it goes further behind. */
  rest(start, side, back) {
    const s = side === 'left' ? 1 : -1;
    const at = (bone) => this.raw(`${side}${bone}`).getWorldPosition(new THREE.Vector3());
    const [shoulder, elbow, wrist] = [at('UpperArm'), at('LowerArm'), at('Hand')];
    const reach = 0.985 * (shoulder.distanceTo(elbow) + elbow.distanceTo(wrist));
    const to = new THREE.Vector3(s * (this.gown ? 0.22 : 0.19) * this.unit, 0, (EDGE - 0.05 - 0.1 * back) * this.unit).sub(shoulder);
    // The palm lies on it; arms too short for that hold the edge with the fingers, the wrist higher.
    const low = this.seatY() - shoulder.y;
    to.y = Math.max(low + 0.035 * this.unit, -Math.sqrt(Math.max(0.01, reach * reach - to.x * to.x - to.z * to.z)));
    const tilt = Math.asin(THREE.MathUtils.clamp((to.y - low - 0.02 * this.unit) / (0.085 * this.unit), 0.15, 0.98));
    const [q1, q2, world] = this.twoBones(side, to, shoulder.distanceTo(elbow), elbow.distanceTo(wrist), new THREE.Vector3(s * 0.6, 0, -1));
    const flat = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, rad(-s * 72), 0, 'XYZ'));
    const front = Math.cos(this.state.vrm.scene.rotation.y - this.state.facing); // she may still be turning round on the edge
    const w = THREE.MathUtils.smoothstep(this.seated, 0.15, 1) * THREE.MathUtils.smoothstep(front, 0.2, 0.95); // last: from the ground the arms would take the wrong way round
    const set = (bone, q) => { if (start.has(bone)) start.set(bone, start.get(bone).clone().slerp(q, w)); };
    set(`${side}Shoulder`, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rad(-s * 14))));
    set(`${side}UpperArm`, q1);
    set(`${side}LowerArm`, q2);
    set(`${side}Hand`, world.invert().multiply(flat));
    const curl = (z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rad(-s * z)));
    for (const f of ['Index', 'Middle', 'Ring', 'Little']) { set(`${side}${f}Proximal`, curl(22)); set(`${side}${f}Intermediate`, curl(38)); set(`${side}${f}Distal`, curl(20)); }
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
    const from = human.getNormalizedBoneNode(`${side}UpperArm`).getWorldPosition(new THREE.Vector3());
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
    const [q1, q2] = this.twoBones(side, to, a, b, new THREE.Vector3(0, -1, -0.25));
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
    this.weight = this.soft('weight', this.grip ? 1 : 0, this.grip ? 9 : 7, dt);
    if (this.grip) {
      const m = this.mouse;
      const k = 1 - Math.exp(-18 * dt);
      for (const [p, v, a, sign] of [['x', 'vx', 'ax', 1], ['y', 'vy', 'ay', -1]]) {
        const speed = m[v] + (sign * (this.wanted[p] - m[p]) / dt / this.perMetre - m[v]) * k;
        m[a] += (THREE.MathUtils.clamp((speed - m[v]) / dt, -45, 45) - m[a]) * k;
        m[v] = speed;
        m[p] = this.wanted[p];
      }
      this.rush += (Math.hypot(m.vx, m.vy) - this.rush) * (1 - Math.exp(-1.2 * dt));
      if (!this.riding && this.rush > RIDE) this.onRide?.();
      // `riding` = seconds since she shouted: again when it goes on for long, or starts anew
      this.riding = this.rush < RIDE / 2 || this.riding > 10 ? 0 : this.riding || this.rush > RIDE ? this.riding + dt : 0;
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
      if (this.hand) { // pulled by the hand she still stands: the arm follows the mouse, and only when it is straight up she hangs
        const { long, below, start: from, off } = this.hand;
        const high = (from - m.y) / this.perMetre + off - below; // of the hand above her shoulder
        const up = Math.asin(THREE.MathUtils.clamp(high / long, -1, 1)) / rad(1);
        this.hand.up += (Math.min(82, up) - this.hand.up) * (1 - Math.exp(-14 * dt));
        this.hand.hang += (THREE.MathUtils.clamp((high - long * 0.85) / (long * 0.3), 0, 1) - this.hand.hang) * (1 - Math.exp(-10 * dt));
        const still = Math.exp(-12 * (1 - this.hand.hang) * dt);
        this.angle *= still;
        this.speed *= still;
      }
      const inside = s.worldToLocal(now);
      s.rotation.z = this.angle;
      s.position.copy(at).sub(inside.applyAxisAngle(new THREE.Vector3(0, 0, 1), this.angle)).setZ(0);
    } else {
      const upright = Math.round(this.angle / (2 * Math.PI)) * 2 * Math.PI;
      this.speed += (-130 * (this.angle - upright) - 22 * this.speed) * dt;
      this.angle += this.speed * dt;
      s.rotation.z = this.angle;
      if (this.shift) { // she stays where she is on the screen while the window comes to her
        const { x, y, sx, sy } = this.shift;
        const part = (from, moved) => (from > 0 ? Math.min(from, Math.max(0, from + moved)) : Math.max(from, Math.min(0, from + moved)));
        s.position.set(part(x, (sx - window.screenX) / this.perMetre), part(y, (window.screenY - sy) / this.perMetre), 0);
        if (s.position.length() < 0.01 || (this.shift.t += dt) > 0.4) this.shift = null;
      } else s.position.multiplyScalar(Math.exp(-10 * dt));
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
    this.falling = this.soft('falling', down ? 1 : 0, down ? 14 : 9, dt);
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
   * Held by the head (life.js, `start` = rotations of this frame): she squirms, never twice the same: twists her body and
   * tosses her arms and legs lightly (the user's wish: no wild waving); more when she is shaken and every now and then.
   * After a while she stops minding it (`life.delight`) and giggles a little every now and then (the user's wish: no big laugh).
   */
  pose(start, dt) {
    this.fly(start, dt);
    this.fall(start, dt);
    this.jump(start, dt);
    this.climbs(start, dt);
    this.floats(start, dt);
    this.splat(start);
    if (this.aim) this.aimArm(start, dt);
    this.fun = this.soft('fun', (this.grip || this.laughs) && this.state.life.delight ? 1 : 0, 2.5, dt);
    if (!this.busy && this.fun) this.time += dt; // laughs on her own feet too (corelink.js: makeFace)
    const t = this.time;
    const burst = this.fun * Math.max(0, Math.sin(t * 1.7)) ** 2;
    this.state.life.giggle = burst; // her eyes close for it
    if (this.weight < 0.005) {
      const shake = burst * Math.sin(this.time * 30);
      for (const [bone, x] of this.fun ? [['chest', 1.2 * shake], ['head', 5 * this.fun + 3 * burst + 0.8 * shake]] : []) {
        if (start.has(bone)) start.set(bone, start.get(bone).clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(x), 0, 0))));
      }
      return;
    }
    const fit = Math.max(0, Math.sin(t * 1.1) * Math.sin(t * 0.37 + 1)) ** 3 * (1 - this.fun); // squirms more every few seconds
    const e = Math.min(1, this.energy + 0.6 * fit) * (1 - 0.35 * this.fun);
    const toss = 0.35 + 0.65 * e; // arms and legs never hang quite still
    const wave = (speed, shift) => 0.55 * Math.sin(t * speed + shift) + 0.3 * Math.sin(t * speed * 0.61 + shift * 2.3) + 0.25 * Math.sin(t * speed * 1.7 + shift * 0.7);
    const lag = THREE.MathUtils.clamp(this.speed * -7, -28, 28); // limbs trail behind the swing
    const goal = { spine: [3 + e * 5 * wave(3.4, 0), e * 13 * wave(2.9, 1), e * 6 * wave(3.1, 2) + lag * 0.3], chest: [2, e * 9 * wave(2.9, 1.6), lag * 0.2],
      head: [e * 6 * wave(3.3, 2), e * 12 * wave(3.5, 3), lag * 0.4] };
    const giggle = burst * Math.sin(t * 30);
    goal.spine[0] += 0.6 * giggle;
    goal.chest[0] += 1.2 * giggle;
    goal.head[0] += 5 * this.fun + 3 * burst + 0.8 * giggle; // shyly down and aside
    goal.head[2] += 6 * this.fun;
    for (const [side, s, shift] of [['left', 1, 0], ['right', -1, 1.9]]) {
      goal[`${side}UpperArm`] = [toss * 17 * wave(4.7, shift + 1), -s * (14 + toss * 16 * wave(4, shift + 2)), s * (-58 + 1.5 * giggle + toss * 15 * wave(4.9, shift)) + lag];
      goal[`${side}LowerArm`] = [0, -s * (20 + toss * 22 * (1 + wave(5.5, shift + 0.8))), 0];
      goal[`${side}Hand`] = [0, 0, s * toss * 14 * wave(6, shift)];
      const swing = Math.sin(t * (2.4 + 0.4 * s) + shift); // slowly, each leg on its own
      const kick = wave(5.6, s > 0 ? 0 : Math.PI);
      goal[`${side}UpperLeg`] = [(-8 - 6 * swing - toss * (8 + 20 * kick)) * (this.gown ? 0.4 : 1), 0, s * (3 + e * 6) + lag * 0.7];
      goal[`${side}LowerLeg`] = [16 + 9 * swing + toss * 21 * (1 + wave(5.6, (s > 0 ? 0 : Math.PI) - 0.9)), 0, 0];
      goal[`${side}Foot`] = [28 + 8 * swing, 0, 0]; // toes hang down
    }
    if (this.hand) {
      const { side, up, hang } = this.hand;
      const s = side === 'left' ? 1 : -1;
      const arm = { [`${side}UpperArm`]: [0, 0, s * up], [`${side}LowerArm`]: [0, 0, s * 4 * hang], [`${side}Hand`]: [0, 0, s * 12 * hang] };
      for (const bone of Object.keys(arm)) delete goal[bone];
      goal.head[2] += s * 12 * hang; // looks up along the arm
      goal.spine[2] -= s * 7 * hang;
      this.blend(start, goal, this.weight * hang);
      this.blend(start, arm, this.weight);
    } else this.blend(start, goal, this.weight);
  }
}
