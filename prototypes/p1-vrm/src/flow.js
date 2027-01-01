// She never just stands, and one movement never simply follows another (the user's wish, 2026-12-28). Over the pose of the body
// run layers that know nothing of each other, so they always mix: she shifts her weight, sways, glances aside, and the
// hand-written movements (catalog.json, "moves") lie on top, the next one starting while the last one is still going.
// Her feet stay where they stand; when the body has moved or turned too far from them, she takes a step.
import * as THREE from 'three';
import { RELAXED } from './life.js';

const rad = THREE.MathUtils.degToRad;
const clamp = THREE.MathUtils.clamp;
const smooth = (x) => { const k = clamp(x, 0, 1); return k * k * (3 - 2 * k); };
const Y = new THREE.Vector3(0, 1, 0);
const yaw = (a) => new THREE.Quaternion().setFromAxisAngle(Y, a);
const turned = (e) => new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(e[0]), rad(e[1]), rad(e[2])));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const between = (a, b) => a + Math.random() * (b - a);

const SLOW = 1.4; // the user found the written tempo hurried
// Parts do not start and stop together: the hips lead and the hands come last; when she looks somewhere, the head leads.
const LAG = { hips: 0, spine: 0.04, chest: 0.08, upperChest: 0.08, neck: 0.1, head: 0.13, Shoulder: 0.04, UpperArm: 0.06, LowerArm: 0.12, Hand: 0.18, finger: 0.22 };
const HEAD_FIRST = { head: 0, neck: 0.05, upperChest: 0.12, chest: 0.12, spine: 0.18, hips: 0.22 };
const LATE = 0.22;
const ARM = /Shoulder|UpperArm|LowerArm|Hand|Thumb|Index|Middle|Ring|Little/;
const LEGS = ['left', 'right'];
const POINTS = [0.72, 0.4, -0.6]; // a finger on her cheek points inwards, up and back into the face
const BACK = [0.5, 0.75, 0.45]; // and the back of that hand

/** Through [[t, [..]], ...] without stopping at a key on the way and without overshooting (monotone cubic); rests only where the keys do. */
export function curve(keys) {
  const n = keys.length;
  const dims = keys[0][1].length;
  const slope = keys.map(() => new Array(dims).fill(0));
  for (let i = 1; i < n - 1; i += 1) {
    const [h0, h1] = [keys[i][0] - keys[i - 1][0], keys[i + 1][0] - keys[i][0]];
    for (let d = 0; d < dims; d += 1) {
      const a = (keys[i][1][d] - keys[i - 1][1][d]) / h0;
      const b = (keys[i + 1][1][d] - keys[i][1][d]) / h1;
      if (a * b > 0) slope[i][d] = (3 * (h0 + h1)) / ((2 * h1 + h0) / a + (h1 + 2 * h0) / b);
    }
  }
  return (t) => {
    if (t <= keys[0][0]) return keys[0][1];
    if (t >= keys[n - 1][0]) return keys[n - 1][1];
    let i = 1;
    while (keys[i][0] < t) i += 1;
    const [t0, a] = keys[i - 1];
    const [t1, b] = keys[i];
    const h = t1 - t0;
    const k = (t - t0) / h;
    const [k2, k3] = [k * k, k * k * k];
    return a.map((v, d) => (2 * k3 - 3 * k2 + 1) * v + (k3 - 2 * k2 + k) * h * slope[i - 1][d] + (3 * k2 - 2 * k3) * b[d] + (k3 - k2) * h * slope[i][d]);
  };
}

/** A movement from the catalog: `feet` = stand (planted), turn (steps round with the hips) or free (as written); `lead: head` = she looks;
 * `cycle` = seconds after which it begins again, until it is released (a way of walking, walk.js). */
export function compileMove(entry, keys) {
  const { cycle } = entry;
  keys = cycle ? [-1, 0, 1].flatMap((k) => keys.map(([t, pose]) => [t + k * cycle, pose])) : keys.map(([t, pose]) => [t * SLOW, pose]);
  const names = [...new Set(keys.flatMap(([, pose]) => Object.keys(pose)))];
  const lag = (bone) => (entry.lead === 'head' ? HEAD_FIRST[bone] : undefined) ?? LAG[bone] ?? LAG[bone.replace(/^(left|right)/, '')] ?? (ARM.test(bone) ? LAG.finger : 0); // legs and the height of the hips: at once
  const parts = names.map((bone) => {
    const rest = bone === 'hipsPosition' ? [0, 1, 0] : RELAXED[bone] ?? [0, 0, 0];
    const values = keys.map(([t, pose]) => [t, pose[bone] ?? rest]);
    const end = values.at(-1);
    if (bone !== 'hipsPosition' && !cycle) end[1] = [rest[0], rest[1] + Math.round(end[1][1] / 360) * 360, rest[2]]; // it ends as it began, also after a full turn
    const at = curve(values);
    const late = lag(bone);
    return { bone, rest, at: (t) => at(cycle ? (((t - late) % cycle) + cycle) % cycle : t - late), side: ARM.test(bone) ? bone.match(/^(left|right)/)[0] : null };
  });
  const last = keys.at(-1)[0];
  return { name: entry.id, cycle, duration: cycle ? Infinity : last + LATE, tail: keys.length > 2 ? keys.at(-2)[0] : last / 2, parts, feet: entry.feet ?? 'stand', touch: entry.touch, face: entry.face, userData: {} };
}

export class Flow {
  constructor(vrm, life) {
    Object.assign(this, { vrm, life, h: vrm.humanoid });
    this.moves = []; // running ones; later ones lie over earlier ones
    this.on = 0; // 1 = she stands on her own feet: weight, sway and steps
    this.time = 0;
    this.lean = { x: 0, v: 0, to: 0, next: 4 }; // -1 = weight on the right leg, 1 = on the left
    this.glance = { x: 0, y: 0, left: 0, next: 5 };
    this.swing = null; // sways to and fro for a while
    this.arms = { x: 0, v: 0 };
    this.feet = null;
    this.rate = 0; // deg/s, the whole body turning
    const back = vrm.meta?.metaVersion === '0' ? -1 : 1; // the pose is written as for VRM 1.0, the bones of the older ones lie the other way (avatar.js)
    const at = (bone) => { const v = this.h.getNormalizedBoneNode(bone).position.clone(); v.x *= back; v.z *= back; return v; };
    this.leg = Object.fromEntries(LEGS.map((s) => [s, { hip: at(`${s}UpperLeg`), knee: at(`${s}LowerLeg`), ankle: at(`${s}Foot`) }]));
    this.high = at('hips').y;
  }

  get busy() { return this.moves.some((m) => !m.out); }

  play(move, { scale = 1, speed = 1, mirror = false, clock } = {}) { // `clock()` = 0..1 of a cycle, when it goes with a clip
    this.moves.push({ move, scale, speed, mirror, clock, t: 0, after: this.moves.length > 0 });
  }

  /** Ends what is going on, softly from wherever she is. */
  release(seconds = 0.7) { for (const m of this.moves) m.out ??= { t: 0, long: seconds }; }

  /** Into the rotations of this frame. `stands` = on her feet with nothing else moving the whole body; `calm` = nobody needs her, she may look round. */
  apply(start, dt, stands, calm) {
    this.time += dt;
    this.on += ((stands ? 1 : 0) - this.on) * (1 - Math.exp(-(stands ? 3 : 9) * dt));
    const hips = this.h.getNormalizedBoneNode('hips');
    if (!this.hipsAt || !hips.position.equals(this.hipsAt)) this.hipsFrom = hips.position.clone(); // the mixer writes only what has changed
    const from = this.hipsFrom.clone();
    const before = Object.fromEntries(LEGS.map((s) => [s, this.ankle(s, start, from)]));
    const shift = new THREE.Vector3();
    const add = (bone, x, y, z) => { if (start.has(bone)) start.set(bone, turned([x, y, z]).multiply(start.get(bone))); };

    // The whole body turning (walk.js): the head and chest go first.
    const facing = this.vrm.scene.rotation.y;
    const step = wrap(facing - (this.facing ?? facing));
    this.facing = facing;
    if (dt > 0) this.rate += (THREE.MathUtils.radToDeg(step) / dt - this.rate) * (1 - Math.exp(-10 * dt));
    add('head', 0, clamp(this.rate * 0.1, -20, 20), 0);
    add('chest', 0, clamp(this.rate * 0.05, -10, 10), 0);

    this.sway(start, dt, shift, add);
    this.look(dt, calm && this.on > 0.5);
    const { free, round } = this.layers(start, dt, shift);
    hips.position.copy(from).add(shift);
    this.hipsAt = hips.position.clone();
    this.stand(start, dt, hips.position, before, step, free, round);
  }

  /** Weight from one leg to the other at her own pace, now and then a few slow swings; the arms hang and come after. */
  sway(start, dt, shift, add) {
    const l = this.lean;
    l.next -= dt;
    if (l.next <= 0) {
      const side = Math.sign(l.to || (Math.random() - 0.5));
      l.to = Math.random() < 0.2 ? between(-0.2, 0.2) : -side * between(0.55, 1);
      l.next = between(5, 12);
      if (!this.swing && Math.random() < 0.5) this.swing = { t: 0, long: between(8, 15), period: between(2.8, 3.8), wide: between(0.45, 0.75) };
    }
    l.v += (6.5 * (l.to - l.x) - 5.1 * l.v) * dt; // critically damped, about two seconds
    l.x += l.v * dt;
    let w = l.x + 0.07 * (Math.sin(this.time * 0.83) + Math.sin(this.time * 1.37 + 1) + Math.sin(this.time * 0.41 + 2));
    if (this.swing) {
      const s = this.swing;
      s.t += dt;
      w += s.wide * smooth(s.t / 2.5) * smooth((s.long - s.t) / 2.5) * Math.sin((s.t * 2 * Math.PI) / s.period);
      if (s.t >= s.long) this.swing = null;
    }
    w *= this.on;
    const speed = dt > 0 ? (w - (this.was ?? w)) / dt : 0;
    this.was = w;
    this.arms.v += (30 * (clamp(-speed, -2, 2) - this.arms.x) - 6.5 * this.arms.v) * dt;
    this.arms.x += this.arms.v * dt;
    shift.x += 0.03 * this.high * w;
    shift.y -= this.high * (0.004 * this.on + 0.005 * w * w); // the knees are never quite locked
    add('hips', 0, 1.6 * w, 2 * w);
    add('spine', 0, -0.6 * w, -1.9 * w);
    add('chest', 0, -1.2 * w, -1.5 * w);
    add('head', 0, 0, 1.6 * w);
    const t = this.time;
    for (const [side, s] of [['left', 1], ['right', -1]]) {
      add(`${side}UpperArm`, this.on * 1.2 * Math.sin(t * 0.7 + s), 0, 3 * this.arms.x + this.on * 0.8 * Math.sin(t * 0.53 + 2 * s));
      add(`${side}LowerArm`, 0, 0, 2 * this.arms.x);
      add(`${side}Hand`, 0, 0, this.on * 2.5 * Math.sin(t * 0.61 + 1.5 * s));
    }
  }

  /** Eyes and head wander off for a moment (life.js: gaze); a glance often goes with a shift of weight. */
  look(dt, calm) {
    const g = this.glance;
    if (g.left > 0) {
      g.left -= dt;
      if (g.left > 0 && calm) return;
      g.left = g.x = g.y = 0;
      g.next = between(5, 14);
      return;
    }
    if (!calm || this.moves.length) return;
    g.next -= dt;
    if (g.next > 0) return;
    g.left = between(0.9, 2.4);
    g.x = (Math.random() < 0.5 ? -1 : 1) * between(0.35, 1);
    g.y = between(-0.3, 0.35);
    if (Math.random() < 0.4) this.lean.next = Math.min(this.lean.next, 0.3);
  }

  /** The hand-written movements: body and head are added to what she is doing, arms go fully where the movement wants them. */
  layers(start, dt, shift) {
    let free = 0;
    let round = 0;
    for (const m of this.moves) {
      m.t += dt * m.speed;
      if (m.out) m.out.t += dt;
      const { move, mirror, scale } = m;
      const w = (m.out ? 1 - smooth(m.out.t / m.out.long) : 1) * (move.cycle ? smooth(m.t / 0.45) : 1);
      const time = m.clock ? m.clock() * move.cycle : m.t;
      const other = (bone) => (mirror ? bone.replace(/^(left|right)/, (x) => (x === 'left' ? 'right' : 'left')) : bone);
      const values = move.parts.map((p) => ({ ...p, v: p.at(time) }));
      const over = m.after ? smooth(m.t / 1.3) : 1; // takes the arms over from the movement before without haste
      const arm = { left: 0, right: 0 };
      for (const { side, v, rest } of values) if (side) arm[side] = move.cycle ? 1 : Math.max(arm[side], smooth(Math.max(...v.map((x, i) => Math.abs(x - rest[i]))) / 22));
      if (move.feet === 'free') free = Math.max(free, w * smooth(m.t / 0.3) * smooth((move.duration - m.t) / 0.5));
      for (const { bone, rest, side, v: raw } of values) {
        const v = mirror ? [raw[0], -raw[1], -raw[2]] : raw;
        if (bone === 'hipsPosition') {
          shift.x += (mirror ? -1 : 1) * raw[0] * this.high * scale * w;
          shift.y += (raw[1] - 1) * this.high * scale * w;
          shift.z += raw[2] * this.high * scale * w;
          continue;
        }
        const name = other(bone);
        const q = start.get(name);
        if (!q) continue;
        if (side) { start.set(name, this.toward(m, name, q, turned(v), arm[side] * over * w)); continue; }
        if (bone === 'hips' && move.feet === 'turn') round += rad(v[1]) * w;
        const r = mirror ? [rest[0], -rest[1], -rest[2]] : rest;
        const off = turned(v.map((x, i) => r[i] + (x - r[i]) * (move.feet === 'turn' && bone === 'hips' ? 1 : scale))).multiply(turned(r).invert());
        start.set(name, new THREE.Quaternion().slerp(off, w).multiply(q));
      }
    }
    this.moves = this.moves.filter((m) => m.t < m.move.duration && !(m.out && m.out.t >= m.out.long));
    return { free, round };
  }

  /** Part of the way from `q` to `goal`, all the time round the same side (an arm on its way from up to down would flip over). */
  toward(m, name, q, goal, w) {
    const way = q.clone().invert().multiply(goal);
    const last = (m.ways ??= new Map()).get(name);
    if (last ? way.dot(last) < 0 : way.w < 0) way.set(-way.x, -way.y, -way.z, -way.w);
    m.ways.set(name, way);
    const long = Math.hypot(way.x, way.y, way.z);
    if (long < 1e-6) return q.clone();
    return q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(way.x, way.y, way.z).divideScalar(long), 2 * Math.atan2(long, way.w) * w));
  }

  /** 0..1 = how far she is in making a cute face with her fingers on her cheeks (life.js opens her mouth and lets her blush). */
  get cute() {
    const m = this.moves.find((x) => x.move.touch === 'cheeks');
    return m ? smooth((m.t - 0.2) / 0.8) * smooth((m.move.duration - m.t) / 0.9) * (m.out ? 1 - smooth(m.out.t / m.out.long) : 1) : 0;
  }

  /** The face that belongs to a movement: [expression, 0..1], the last one started counts. */
  get mood() {
    const m = this.moves.findLast((x) => x.move.face);
    return m ? [m.move.face, smooth(m.t / 0.5) * smooth((m.move.duration - m.t) / 0.8) * (m.out ? 1 - smooth(m.out.t / m.out.long) : 1)] : [];
  }

  /**
   * Both forefingers on her cheeks. The head also follows the mouse and every character has another face, so the place is taken
   * from the head as it is in this frame: call it when the body is posed. Returns the changed bones.
   */
  touch() {
    const w = this.cute;
    const { cheeks } = this.life.blush?.userData ?? {};
    if (!w || !cheeks) return [];
    const { held, vrm } = this.life;
    const node = (bone) => vrm.humanoid.getNormalizedBoneNode(bone);
    const head = node('head');
    head.updateWorldMatrix(true, false);
    const headTurn = head.getWorldQuaternion(new THREE.Quaternion());
    const chestTurn = node('leftUpperArm').parent.parent.getWorldQuaternion(new THREE.Quaternion());
    const m = this.moves.find((x) => x.move.touch === 'cheeks');
    const off = 0.004 + 0.014 * Math.max(0, Math.sin(m.t * 5.5)) ** 2; // pokes: a little away and back again
    const changed = [];
    for (const [side, s] of [['left', 1], ['right', -1]]) {
      const [upper, lower, hand] = ['UpperArm', 'LowerArm', 'Hand'].map((b) => node(side + b));
      const finger = ['IndexProximal', 'IndexIntermediate', 'IndexDistal'].map((b) => node(side + b));
      if (finger.includes(null)) continue;
      upper.updateWorldMatrix(true, false);
      const along = new THREE.Vector3(...POINTS).setX(-s * POINTS[0]).normalize().applyQuaternion(headTurn);
      const back = new THREE.Vector3(...BACK).setX(s * BACK[0]).applyQuaternion(headTurn);
      back.addScaledVector(along, -back.dot(along)).normalize();
      const x = along.clone().multiplyScalar(s);
      const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, back, x.clone().cross(back)));
      const long = finger.reduce((sum, f) => sum.add(f.position), new THREE.Vector3()).addScaledVector(finger[2].position, 0.9);
      const wrist = head.localToWorld(cheeks[side].clone()).addScaledVector(along, -off).sub(long.applyQuaternion(turn));
      const out = new THREE.Vector3(s, -0.75, 0.1).applyQuaternion(chestTurn);
      const [q1, q2, fore] = held.twoBones(side, wrist.sub(upper.getWorldPosition(new THREE.Vector3())), lower.position.length(), hand.position.length(), out);
      for (const [bone, q] of [[upper, q1], [lower, q2], [hand, fore.invert().multiply(turn)]]) bone.quaternion.slerp(q, w);
      changed.push(`${side}UpperArm`, `${side}LowerArm`, `${side}Hand`);
    }
    return changed;
  }

  /** Where the ankle is and how the foot is turned, in the frame of the whole body. */
  ankle(side, start, hips) {
    const { hip, knee, ankle } = this.leg[side];
    const q = start.get('hips').clone();
    const at = hips.clone().add(hip.clone().applyQuaternion(q));
    q.multiply(start.get(`${side}UpperLeg`));
    at.add(knee.clone().applyQuaternion(q));
    q.multiply(start.get(`${side}LowerLeg`));
    at.add(ankle.clone().applyQuaternion(q));
    return { at, q: q.multiply(start.get(`${side}Foot`)) };
  }

  /** The feet stay on their spot whatever the body does above them, and step after it when it goes too far. */
  stand(start, dt, hips, before, turn, free, round) {
    const w = this.on * (1 - free);
    const want = Object.fromEntries(LEGS.map((s) => [s, { ...before[s], at: before[s].at.clone().applyAxisAngle(Y, round), yaw: round }]));
    if (w < 0.02 || !this.feet) {
      this.feet = Object.fromEntries(LEGS.map((s) => [s, { x: want[s].at.x, z: want[s].at.z, yaw: round, late: 0 }]));
      if (w < 0.02) return;
    }
    const f = this.feet;
    const spin = (o, a) => { const v = new THREE.Vector3(o.x, 0, o.z).applyAxisAngle(Y, a); o.x = v.x; o.z = v.z; o.yaw += a; };
    if (turn) for (const s of LEGS) { spin(f[s], -turn); if (f[s].step) spin(f[s].step, -turn); }
    // How far each one is from where it should be; the farther one goes first, never both at once.
    const off = LEGS.map((s) => {
      const d = Math.hypot(f[s].x - want[s].at.x, f[s].z - want[s].at.z) / this.high;
      const a = Math.abs(wrap(f[s].yaw - round));
      f[s].late = d > 0.018 || a > rad(6) ? f[s].late + dt : 0;
      return { s, far: Math.max(d / 0.06, a / rad(18)), late: f[s].late > 0.8 };
    }).sort((a, b) => b.far - a.far);
    if (!LEGS.some((s) => f[s].step)) {
      const go = off.find((o) => o.far > 1 || o.late);
      if (go) f[go.s].step = { x: f[go.s].x, z: f[go.s].z, yaw: f[go.s].yaw, k: 0, high: 0.012 + 0.02 * Math.min(1, go.far) };
    }
    for (const s of LEGS) {
      const foot = f[s];
      let lift = 0;
      if (foot.step) {
        const st = foot.step;
        st.k = Math.min(1, st.k + (dt / 0.42) * (1 + Math.abs(this.rate) / 200));
        const k = smooth(st.k);
        foot.x = st.x + (want[s].at.x - st.x) * k;
        foot.z = st.z + (want[s].at.z - st.z) * k;
        foot.yaw = st.yaw + wrap(round - st.yaw) * k;
        lift = st.high * Math.sin(Math.PI * st.k) ** 2;
        if (st.k === 1) { foot.step = null; foot.late = 0; }
      }
      const at = new THREE.Vector3(foot.x, before[s].at.y + this.high * lift, foot.z);
      this.reach(s, start, hips, at, yaw(foot.yaw).multiply(before[s].q).multiply(turned([400 * lift, 0, 0])), wrap(foot.yaw - round), w);
    }
  }

  /** Bends the leg so that the ankle is at `at` and the foot turned as `q`; `w` = how much of it. */
  reach(side, start, hips, at, q, twist, w) {
    const { hip, knee, ankle } = this.leg[side];
    const body = start.get('hips');
    const inside = body.clone().invert();
    const to = at.clone().sub(hips).applyQuaternion(inside).sub(hip);
    const [a, b] = [knee.length(), ankle.length()];
    // Never quite straight: a knee at its very end would snap (the ankle then misses its spot by a few millimetres).
    const [end, give] = [(a + b) * 0.988, (a + b) * 0.012];
    const long = Math.max(to.length(), Math.abs(a - b) + 0.01);
    const far = long > end ? end + give * (1 - Math.exp((end - long) / give)) : long;
    const bend = Math.PI - Math.acos(clamp((a * a + b * b - far * far) / (2 * a * b), -1, 1));
    const shin = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), bend);
    const thigh = yaw(twist / 2).multiply(start.get(`${side}UpperLeg`));
    const now = ankle.clone().applyQuaternion(shin).add(knee).applyQuaternion(thigh).normalize();
    const q1 = new THREE.Quaternion().setFromUnitVectors(now, to.normalize()).multiply(thigh);
    const foot = body.clone().multiply(q1).multiply(shin).invert().multiply(q);
    for (const [part, goal] of [['UpperLeg', q1], ['LowerLeg', shin], ['Foot', foot]]) start.set(side + part, start.get(side + part).clone().slerp(goal, w));
  }
}
