// Things she takes in her hands while she does something: a notepad and a pen, a laptop, a book, a magnifying glass; headphones or
// loudspeakers with music. Each thing has its place before her and her hands go and hold it there (HOLD, grip.js) over whatever the body
// does, so it works standing and sitting, for every character; head and back come from catalog.json. After every frame it is fixed to her hand. They come from props/props.glb, built by
// tools/props/make_props.py (pad and pen, laptop, book lie with the face up (+Y), the top away from her (+Z)).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Hand } from './grip.js';

const rad = THREE.MathUtils.degToRad;
const smooth = (x) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };
const turned = ([x, y, z]) => new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(x), rad(y), rad(z)));
const OUTLINE = 12; // steps from the ear to the top of the head
const ARM = /Shoulder|Arm|Hand|Thumb|Index|Middle|Ring|Little/;
const FLAT = ['lying', 'tummy']; // her arms hold her up
const ON_LEGS = ['idle', 'listening', 'thinking', 'speaking', 'relaxed'];
const UP = new THREE.Vector3(0, 1, 0);
const SHEET = 0.17; // m, the paper she draws on
const poseOf = (kind) => (kind === 'draw' ? 'write' : kind);

const HELD = ['write', 'draw', 'type', 'read', 'search'];
const OPENING = [0, 0.25, 0.5, 0.75, 1]; // how far the umbrella is open in its shape keys
const MODELS = {}; // kind -> { part: the model }, from props.glb
new GLTFLoader().loadAsync(new URL('../props/props.glb', import.meta.url).href).then(({ scene }) => {
  for (const o of scene.children) {
    const [kind, part] = o.name.split('-');
    (MODELS[kind] ??= {})[part] = o;
    o.traverse((m) => { m.frustumCulled = false; }); // the shapes change
  }
}).catch((err) => console.warn('[props] no things for her hands', err));
// Whose umbrella, headphones, book, notepad, sketchbook and laptop have her own colours: material of props.glb -> colour. Her umbrella's cloth and the stickers
// on her laptop are in props/<character>.png (tools/props/atlas.html). Everyone else has them as they are in props.glb.
const OWN = ['umbrella', 'phones', 'read', 'type', 'write', 'draw'];
const SETS = {
  arielle: { pink: '#5b82d6', pearl: '#f7f8ff', cushion: '#2c3f7c', glow: '#8fb4ff', navy: '#2c55ad', ribbon: '#f2cf7c', wood: '#f3dcc0', rose: '#4a72c8', rosedark: '#f2cf7c', indigo: '#7d9de2', yellow: '#f4d27a' },
  lilith: { pink: '#8f1a33', pearl: '#241b29', cushion: '#3a1420', glow: '#e0304f', navy: '#201722', ribbon: '#a51d39', gold: '#b9b4c4', wood: '#4a3038', rose: '#2a1c27', rosedark: '#a51d39', indigo: '#74162e', yellow: '#8f1a33' },
  hackerka: { pink: '#16171f', pearl: '#2b2d39', cushion: '#1a1b22', glow: '#ff2f4f', navy: '#14151c', ribbon: '#ff2f4f', gold: '#e0304a', wood: '#34343c', rose: '#1b1c25', rosedark: '#ff2f4f', indigo: '#2a2b36', yellow: '#ff2f4f' },
  'rika-yandere': { pink: '#e0407f', pearl: '#241c28', cushion: '#3b1a2b', glow: '#ff5c9a', navy: '#7c2450', ribbon: '#ff6fa5', gold: '#d9d3e0', wood: '#4a3540', rose: '#d63c78', rosedark: '#241c28', indigo: '#3a2233', yellow: '#ff6fa5' },
  kocka: { pink: '#7a4f3b', pearl: '#f7ecd8', cushion: '#4a2f24', glow: '#ffb74a', navy: '#6a4232', ribbon: '#c43d50', rose: '#8a5a44', rosedark: '#c43d50', indigo: '#cfa97c', yellow: '#e8b06a' },
};

// Where a thing is, in lengths of her arm from the middle between her shoulders; `tilt` = how far it looks up at her, `slant` = turned on the
// spot (deg). `edge` = half its width, `back` and `top` = its lower and upper side where the hand is, `up` = how far along it (m).
const HOLD = {
  write: { at: [0.1, -0.56, 0.62], tilt: 40, slant: 8, edge: 0.069, back: -0.0055, top: 0.0068, up: -0.03 },
  draw: { at: [0.12, -0.56, 0.64], tilt: 42, slant: 6, edge: 0.092, back: -0.006, top: 0.0075, up: -0.03 },
  type: { at: [0, -0.62, 0.72], tilt: 8, slant: 0, back: -0.0068 },
  read: { at: [0, -0.4, 0.68], tilt: 50, slant: 0, edge: 0.1285, back: -0.0035, top: 0.0135, up: -0.03 },
};
const OPEN = 14; // deg, each half of the open book
const SIZE = 0.9; // of the things in her hands
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const PEN = [[48, 46, 16], [56, 54, 24], [64, 64, 34], [68, 70, 38]]; // index to little finger
const FLATLY = [[7, 9, 7], [5, 9, 7], [7, 10, 8], [11, 13, 10]];
const UNDER = [[0, 2, 2], [0, 2, 2], [0, 2, 2], [0, 2, 2]];
const FIST = [[62, 78, 40], [66, 80, 42], [68, 82, 44], [70, 82, 44]];
const KEYS = [[20, 34, 18], [22, 36, 20], [24, 36, 20], [26, 34, 20]];
const BACK = 11; // deg, the band of the headphones leans back: behind a tiara, a headdress, a cat's ears

export class Props {
  /** Call while she stands in her rest pose, facing +Z; `poses` and `state` come once the catalogue is there (main.js). */
  constructor(vrm, poses, scene, who) {
    Object.assign(this, { vrm, poses, scene, h: vrm.humanoid });
    this.unit = this.h.getNormalizedBoneNode('hips').position.y * vrm.scene.scale.x / 0.865; // the poses and things were made for this height
    this.kind = null;
    this.w = 0;
    this.t = 0;
    this.left = 0;
    this.eyes = 0;
    this.groove = 0;
    this.pen = null; // where it is on the sheet beside her, { x, y } 0-1 from its top left corner (drawing.js)
    this.things = {}; // kind -> its parts, made when first needed
    this.music = null; // 'phones' | 'speakers'
    this.who = who; // which character: her own colours
    this.worn = new Map(); // material of props.glb -> hers
    if (SETS[who]) { // ahead of time, or her umbrella would open pink for a moment
      this.picture = new THREE.TextureLoader().load(new URL(`../props/${who}.png`, import.meta.url).href, undefined, undefined, () => { this.picture = null; console.warn('[props] no picture for', who); });
      Object.assign(this.picture, { flipY: false, colorSpace: THREE.SRGBColorSpace });
    }
    this.on = { phones: 0, speakers: 0 };
    vrm.scene.updateMatrixWorld(true);
    this.head = this.h.getRawBoneNode('head');
    this.headRest = this.head.getWorldQuaternion(new THREE.Quaternion()).invert();
    this.measure();
    this.hands = Object.fromEntries(['left', 'right'].map((side) => [side, new Hand(vrm, side)]));
    this.handRest = Object.fromEntries(['left', 'right'].map((side) => [side, this.h.getRawBoneNode(`${side}Hand`).getWorldQuaternion(new THREE.Quaternion()).invert()]));
    this.fixed = {}; // the thing in her hand as the hand holds it: { at, turn } by hand
    this.turn0 = vrm.scene.rotation.y;
  }

  /** The parts of a thing, in her colours. */
  copy(kind) {
    const parts = Object.fromEntries(Object.entries(MODELS[kind]).map(([part, o]) => [part, o.clone()]));
    if (SETS[this.who] && OWN.includes(kind)) for (const o of Object.values(parts)) o.traverse((m) => { if (m.isMesh) m.material = this.hers(m.material); });
    return parts;
  }

  hers(material) {
    const color = SETS[this.who][material.name];
    const printed = ['canopy', 'sticker'].includes(material.name);
    if (!color && !printed) return material;
    if (!this.worn.has(material)) {
      const own = material.clone();
      if (printed) {
        own.map = this.picture ?? own.map;
      } else if (material.name === 'glow') { own.emissive.set(color); own.color.set(color).multiplyScalar(0.3); } else own.color.set(color);
      this.worn.set(material, own);
    }
    return this.worn.get(material);
  }

  /** The outline of her head with the hair from ear to ear over the top, for the headphones: what sticks out (pigtails, a bow, a crown) does not count. */
  measure() {
    const at = this.head.getWorldPosition(new THREE.Vector3());
    const eye = this.h.getRawBoneNode('leftEye')?.getWorldPosition(new THREE.Vector3()).y ?? at.y + 0.07 * this.unit;
    const bins = Array.from({ length: OUTLINE + 1 }, () => []); // by the angle, 0 = the ear, OUTLINE = the top; left and right together
    const v = new THREE.Vector3();
    this.vrm.scene.traverse((o) => {
      if (!o.isSkinnedMesh || !o.visible) return;
      for (let i = 0; i < o.geometry.attributes.position.count; i += 1) {
        o.localToWorld(o.getVertexPosition(i, v)).sub(at).divideScalar(this.unit);
        const up = v.y - (eye - at.y) / this.unit;
        const y = up * Math.cos(rad(BACK)) - v.z * Math.sin(rad(BACK)); // in the plane of the band
        const r = Math.hypot(v.x, y);
        if (Math.abs(v.z * Math.cos(rad(BACK)) + up * Math.sin(rad(BACK))) > 0.02 || y < -0.02 || r < 0.06 || r > 0.2) continue;
        bins[Math.round(OUTLINE * Math.min(1, Math.max(0, Math.atan2(y, Math.abs(v.x)) / (Math.PI / 2))))].push(r);
      }
    });
    // The outermost surface that is still the head: the first wide gap on the way out ends it. On top the hair may lie well above the skull.
    const surface = bins.map((list, i) => {
      list.sort((a, b) => a - b);
      let k = 0;
      while (k + 1 < list.length && (list[k] < 0.08 || list[k + 1] - list[k] < (i > 4 ? 0.07 : 0.012))) k += 1;
      return list.length > 3 ? list[Math.floor(k * 0.97)] : null;
    });
    const known = surface.filter(Boolean).sort((a, b) => a - b);
    const usual = known[known.length >> 1] ?? 0.11;
    const limited = surface.map((r, i) => Math.min((i > 4 ? 1.25 : 1.12) * usual, Math.max(0.8 * usual, r ?? usual)));
    // The band is stretched over it from cup to cup: the convex hull, which touches only where the head sticks out.
    const ear = Math.min(0.102, Math.max(0.088, limited[0]));
    const points = [[ear + 0.002, 0], ...limited.map((r, i) => { const a = (Math.PI / 2) * i / OUTLINE; return [Math.min(ear + 0.03, (r + 0.011) * Math.cos(a)), (r + 0.011) * Math.sin(a)]; }).filter(([, y]) => y > 0.035)];
    const all = [...points, ...points.map(([x, y]) => [-x, y]).reverse()];
    const hull = [];
    for (const p of all) {
      while (hull.length > 1) { const [a, b] = hull.slice(-2); if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 1e-9) break; hull.pop(); }
      hull.push(p);
    }
    this.ear = { y: (eye - at.y) / this.unit, x: ear, hull };
  }

  get busy() { return Boolean(this.kind); }

  /** She starts doing something with her hands; false = lying down she cannot. */
  start(kind, seconds = 30) {
    if (!this.poses[poseOf(kind)] || FLAT.includes(this.state?.())) return false;
    if (kind !== this.kind) this.hide(this.shown);
    this.kind = kind;
    this.left = seconds;
    this.pen = null;
    return true;
  }

  stop() { this.kind = null; }

  hide(kind) { for (const part of Object.values(this.things[kind] ?? {})) part.visible = false; }

  play(on) {
    const was = this.music;
    this.music = on ? (on === 'speakers' && ON_LEGS.includes(this.state?.()) ? 'speakers' : 'phones') : null;
    if (this.music === 'phones' && was !== 'phones') this.start('phones', 1.9); // puts them on
  }

  /** Into the rotations of this frame. `away` = held, falling, pointing: her hands are needed elsewhere. */
  pose(start, dt, away) {
    this.t += dt;
    const flat = FLAT.includes(this.state?.());
    if (flat) this.kind = null;
    away ||= flat;
    this.away = away;
    if (this.kind && !away) { this.left -= dt; if (this.left <= 0) this.kind = null; }
    if (this.kind) this.last = this.kind;
    this.w = Math.min(1, Math.max(0, this.w + (this.kind && !away ? dt / 0.7 : -dt / 0.5)));
    this.groove = this.music && !away ? 0.8 : 0;
    const kind = this.last;
    this.eyes = 0;
    if (!this.w || !kind) return;
    const w = smooth(this.w);
    const { t } = this;
    if (['write', 'draw', 'type', 'read'].includes(kind)) this.eyes = Math.sin(t * 0.7) > 0.8 ? 0 : -1.1 * w; // now and then up at the user
    const more = {};
    if (kind === 'write') {
      const k = (t / 2.4) % 1; // one line; between two lines the hand goes back
      this.line = k < 0.82 ? k / 0.82 : 1 - (k - 0.82) / 0.18;
      const busy = k < 0.82 ? 1 : 0;
      this.tip = V(0.045 - 0.09 * this.line + busy * 0.0012 * Math.sin(t * 13), 0.0072 + (busy ? 0 : 0.006), 0.012 - (Math.floor(t / 2.4) % 5) * 0.0115 + busy * 0.002 * Math.sin(t * 21));
      more.head = [0, 3 * (this.line - 0.5), 0];
    } else if (kind === 'draw') {
      const to = this.pen ?? { x: 0.5 + 0.1 * Math.sin(t * 0.8), y: 0.5 }; // before the first line she thinks it over
      const k = 1 - Math.exp(-dt * 14);
      this.spot = { x: THREE.MathUtils.lerp(this.spot?.x ?? 0.5, to.x, k), y: THREE.MathUtils.lerp(this.spot?.y ?? 0.5, to.y, k) };
      this.tip = V((0.5 - this.spot.x) * SHEET, 0.0078, (0.5 - this.spot.y) * SHEET);
      more.head = [4 * (this.spot.y - 0.5), 6 * (this.spot.x - 0.5), 4 * Math.sin(t * 0.35)];
    } else if (kind === 'search') more.head = [2 * Math.sin(t * 2.1), 9 * Math.sin(t * 1.3), 0];
    else if (kind === 'peer') more.head = [2 * Math.sin(t * 1.7), 15 * Math.sin(t * 0.9), 0];
    else if (kind === 'read') more.head = [2 * Math.sin(t * 0.3), 4 * Math.sin(t * 1.9), 0];
    const pose = this.poses[poseOf(kind)];
    for (const bone of new Set([...Object.keys(pose), ...Object.keys(more)])) {
      const q = start.get(bone);
      if (!q) continue;
      const add = turned(more[bone] ?? [0, 0, 0]);
      if (ARM.test(bone)) start.set(bone, q.clone().slerp(turned(pose[bone] ?? [0, 0, 0]).multiply(add), pose[bone] ? w : 0));
      else start.set(bone, new THREE.Quaternion().slerp(turned(pose[bone] ?? [0, 0, 0]).multiply(add), w).multiply(q));
    }
    if (HELD.includes(kind)) this.hold(kind, start, w);
  }

  /** From the world into the space of grip.js: she faces +Z. */
  get facing() { return new THREE.Quaternion().setFromAxisAngle(UP, this.turn0 - this.vrm.scene.rotation.y); }

  /** Her hands to the thing and round it. */
  hold(kind, start, w) {
    const { left, right } = this.hands;
    if (!left.whole || !right.whole) return;
    const body = this.facing;
    const [l, r, head] = ['leftUpperArm', 'rightUpperArm', 'head'].map((b) => this.at(b).applyQuaternion(body));
    const size = this.unit * SIZE;
    const arm = left.upper + left.lower;
    const free = (hand) => hand.thumb(hand.bones.get('ThumbMetacarpal').clone().add(V(hand.s * 0.75, -0.25, 0.55).multiplyScalar(hand.size)));
    const grab = (hand, wrist, turn, curl, thumb, thing) => {
      hand.reach(start, hand === left ? l : r, wrist, turn, { curl, thumb }, w);
      const back = turn.clone().invert();
      if (thing) this.fixed[hand.side] = { at: thing.at.clone().sub(wrist).applyQuaternion(back), turn: back.multiply(thing.turn) };
    };
    if (kind === 'search') { // the lens before her right eye, the handle in her fist
      const hand = right;
      const lens = head.clone().add(V(-0.028 + 0.03 * Math.sin(this.t * 1.3), this.ear.y - 0.012 + 0.008 * Math.sin(this.t * 2.1), 0.2).multiplyScalar(this.unit));
      const up = V(0.3, 0.95, -0.08).normalize();
      const front = V(0, 0, 1).addScaledVector(up, -up.z).normalize();
      const glass = { at: lens, turn: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(up.clone().cross(front), up, front)) };
      const along = V(0.45, 0, 0.9).addScaledVector(up, -V(0.45, 0, 0.9).dot(up)).normalize();
      const turn = hand.turned(along, up.clone().cross(along));
      const grip = this.palm(hand);
      const wrist = lens.clone().addScaledVector(up, -0.118 * size).sub(grip.clone().applyQuaternion(turn));
      grab(hand, wrist, turn, FIST, this.round ??= hand.thumb(grip.clone().add(V(-0.3, -0.38, 0.3).multiplyScalar(hand.size))), glass);
      return;
    }
    const { at, tilt, slant, edge, back, top, up } = HOLD[kind];
    const thing = { at: V(...at).multiplyScalar(arm).add(l.clone().add(r).multiplyScalar(0.5)), turn: turned([-tilt, 0, 0]).multiply(turned([0, slant, 0])) };
    const inside = (p, half = null) => (half ? p.applyQuaternion(half) : p).multiplyScalar(size).applyQuaternion(thing.turn).add(thing.at);
    const towards = (x, y, z, half = null) => (half ? V(x, y, z).applyQuaternion(half) : V(x, y, z)).applyQuaternion(thing.turn);
    // By its edge: the fingers flat under it, the thumb over the edge on top.
    const byEdge = (hand) => {
      const { s } = hand;
      const half = kind === 'read' ? turned([0, 0, s * OPEN]) : null;
      const turn = hand.turned(towards(-0.62 * s, 0, 0.78, half), towards(0, 1, 0, half));
      const own = new THREE.Quaternion().multiplyQuaternions(thing.turn, half ?? new THREE.Quaternion()).invert().multiply(turn); // the hand as the thing sees it
      const joint = hand.bones.get('ThumbMetacarpal').clone().add(hand.bones.get('ThumbProximal')).applyQuaternion(own);
      const knuckle = hand.knuckle.clone().applyQuaternion(own);
      const wrist = V(s * (edge + (0.1 * hand.size) / size) - joint.x / size, back - (knuckle.y + 0.2 * hand.size) / size, up - knuckle.z / size);
      const tip = V(s * (edge - (0.42 * hand.size) / size), top + (0.12 * hand.size) / size, wrist.z + (joint.z + 0.35 * hand.size) / size);
      const thumb = hand.thumb(tip.sub(wrist).multiplyScalar(size).applyQuaternion(own.clone().invert()));
      grab(hand, inside(wrist, half), turn, FLATLY, thumb, thing);
    };
    if (kind === 'read') { byEdge(left); byEdge(right); return; }
    if (kind === 'type') {
      // On her left palm, the right hand types.
      const under = left.turned(towards(-0.5, 0, 0.87), towards(0, 1, 0));
      grab(left, inside(V(0.035, back, 0.02)).sub(left.knuckle.clone().add(V(0, -0.28 * left.size, 0)).applyQuaternion(under)), under, UNDER, free(left), thing);
      const turn = right.turned(towards(0.3, -0.3, 0.9), towards(0.1, -1, -0.3));
      const curl = KEYS.map((c, i) => [c[0] + 9 * Math.max(0, Math.sin(this.t * (9 + i) + i * 2.1)), c[1], c[2]]);
      const key = V(-0.035 + 0.045 * Math.sin(this.t * 1.1) * Math.sin(this.t * 0.37 + 1), 0.0066 + (0.1 * right.size) / size, 0.03 + 0.012 * Math.sin(this.t * 1.7));
      grab(right, inside(key).sub(right.tip('Middle', KEYS[1]).applyQuaternion(turn)), turn, curl, free(right));
      return;
    }
    byEdge(left);
    // The pen between thumb and index finger, leaning on the root of the index finger.
    const turn = right.turned(towards(0.62, -0.42, 0.66), towards(0.62, -0.62, -0.5));
    const pinch = right.tip('Index', PEN[0]).add(V(0.06, -0.06, 0.1).multiplyScalar(right.size));
    const root = right.bones.get('IndexProximal').clone().add(V(0.15, 0.1, 0.22).multiplyScalar(right.size));
    this.pinch = pinch;
    const point = pinch.clone().addScaledVector(pinch.clone().sub(root).normalize(), 0.032 * size);
    grab(right, inside((this.tip ?? V()).clone()).sub(point.applyQuaternion(turn)), turn, PEN, this.pinched ??= right.thumb(pinch.clone().add(V(0, 0, 0.1 * right.size))));
  }

  /** The middle of the fist, where a handle goes through. */
  palm(hand) { return V(hand.s * 1.0, -0.3, 0).multiplyScalar(hand.size); }

  /** A point of a hand as it is now, in the world, and the turn of the hand. */
  inHand(side, point) {
    const node = this.h.getRawBoneNode(`${side}Hand`);
    const turn = node.getWorldQuaternion(new THREE.Quaternion()).multiply(this.handRest[side]);
    return { at: point.clone().applyQuaternion(turn).add(node.getWorldPosition(new THREE.Vector3())), turn };
  }

  at(bone) { return this.h.getRawBoneNode(bone)?.getWorldPosition(new THREE.Vector3()); }

  /** After the body has moved: the things into her hands, the headphones on her head. */
  place(dt, brolly) {
    this.sound(dt);
    this.shelter(brolly);
    const kind = this.last;
    const seen = smooth((this.w - 0.45) / 0.4);
    if (!seen || !HELD.includes(kind) || !MODELS[kind]) { this.hide(this.shown); this.shown = null; return; }
    const parts = this.things[kind] ??= this.add(this.copy(kind));
    if (this.shown !== kind) this.hide(this.shown);
    this.shown = kind;
    for (const part of Object.values(parts)) { part.visible = true; part.scale.setScalar(this.unit * SIZE * seen); }
    if (!this.hands.left.whole || !this.hands.right.whole) { this.hide(kind); return; }
    const main = parts.pad ?? parts.glass;
    const held = (side) => { const { at, turn } = this.fixed[side]; const now = this.inHand(side, at); return { at: now.at, turn: now.turn.multiply(turn) }; };
    const thing = held(kind === 'search' ? 'right' : 'left');
    if (kind === 'read') { const other = held('right'); thing.at.lerp(other.at, 0.5); thing.turn.slerp(other.turn, 0.5); }
    main.position.copy(thing.at);
    main.quaternion.copy(thing.turn);
    main.updateMatrixWorld(true);
    if (!parts.pen) return;
    const tip = this.tip.clone().multiplyScalar(this.unit * SIZE).applyQuaternion(thing.turn).add(thing.at);
    parts.pen.position.copy(tip);
    parts.pen.quaternion.setFromUnitVectors(UP, this.inHand('right', this.pinch).at.sub(tip).normalize());
  }

  add(parts) { this.scene.add(...Object.values(parts)); return parts; }

  sound(dt) {
    const legs = ON_LEGS.includes(this.state?.()) && !this.away && !this.walks?.();
    const want = { phones: this.music === 'phones' && !(this.kind === 'phones' && this.w < 0.75) ? 1 : 0, speakers: this.music === 'speakers' && legs ? 1 : 0 };
    for (const what of ['phones', 'speakers']) {
      this.on[what] = Math.min(1, Math.max(0, this.on[what] + (want[what] ? dt / 0.35 : -dt / 0.3)));
      if (!this.on[what] || !MODELS[what]) { this.hide(what); continue; }
      const parts = this.things[what] ??= this.add(this[what]());
      const beat = Math.max(0, Math.sin(this.t * 2.2 * 2)) ** 6;
      for (const part of Object.values(parts)) { part.visible = true; part.scale.setScalar(this.unit * smooth(this.on[what]) * (what === 'speakers' ? 1 + 0.025 * beat : 1)); }
      if (what === 'speakers') for (const [s, part] of [[-1, parts.l], [1, parts.r]]) {
        part.position.copy(this.vrm.scene.position).add(new THREE.Vector3(0.37 * s, 0, -0.3).multiplyScalar(this.unit));
        part.children.filter((c) => c.name.startsWith('cone')).forEach((c) => { c.position.z = (c.userData.rest ??= c.position.z) + 0.005 * beat; });
      } else {
        const q = this.head.getWorldQuaternion(new THREE.Quaternion()).multiply(this.headRest);
        parts.set.quaternion.copy(q).multiply(turned([-BACK, 0, 0]));
        parts.set.position.copy(this.at('head')).add(new THREE.Vector3(0, this.ear.y - 0.005, 0).multiplyScalar(this.unit).applyQuaternion(q));
      }
    }
  }

  /** The umbrella in her right hand (held.js: `out` 0-1 = there at all, `open` 0-1, `angle` = from upright to her side, `tilt` deg). */
  shelter(b) {
    if (!b?.out || !MODELS.umbrella) { this.hide('umbrella'); return; }
    const { all } = this.things.umbrella ??= this.add(this.copy('umbrella'));
    all.visible = true;
    all.scale.setScalar(this.unit * smooth(b.out));
    all.position.copy(this.hands.right.whole ? this.inHand('right', this.palm(this.hands.right)).at : this.at('rightHand'));
    all.quaternion.copy(b.turn).multiply(turned([-6, 0, b.angle + b.tilt]));
    const over = 1 + 0.12 * Math.sin(Math.PI * Math.min(1, b.open)) * b.open; // springs open
    const o = smooth(b.open) * over;
    if (o === this.opened) return;
    this.opened = o;
    const j = Math.max(1, OPENING.findIndex((x) => x >= Math.min(o, 1))); // between two shapes; springing open goes beyond the last
    const k = (o - OPENING[j - 1]) / (OPENING[j] - OPENING[j - 1]);
    all.traverse(({ morphTargetInfluences: shape }) => shape?.forEach((_, i) => { shape[i] = i === j - 1 ? k : i === j - 2 ? 1 - k : 0; }));
  }

  /** The band of the model lies straight (x = -1 to 1 from ear to ear): it is bent over her head. */
  phones() {
    const { x, hull } = this.ear;
    const rough = new THREE.CatmullRomCurve3(hull.map(([a, b]) => new THREE.Vector3(-a, b, 0)), false, 'centripetal').getSpacedPoints(48);
    for (let k = 0; k < 6; k += 1) for (let i = 1; i < 48; i += 1) rough[i].lerp(rough[i - 1].clone().add(rough[i + 1]).multiplyScalar(0.5), 0.5); // springy, without corners
    const arch = new THREE.CatmullRomCurve3(rough);
    const lean = THREE.MathUtils.clamp(Math.atan2(rough[4].x - rough[0].x, rough[4].y - rough[0].y), -0.15, 0.15); // the cups hang almost in line with its ends
    const { band, cup } = this.copy('phones');
    band.traverse((m) => {
      if (!m.isMesh) return;
      m.geometry = m.geometry.clone();
      const { position, normal } = m.geometry.attributes;
      for (let i = 0; i < position.count; i += 1) {
        const at = THREE.MathUtils.clamp((position.getX(i) + 1) / 2, 0, 1);
        const along = arch.getTangentAt(at);
        const out = new THREE.Vector3(-along.y, along.x, 0);
        const p = arch.getPointAt(at).addScaledVector(out, position.getY(i));
        position.setXYZ(i, p.x, p.y, position.getZ(i));
        const n = along.multiplyScalar(normal.getX(i)).addScaledVector(out, normal.getY(i));
        normal.setXYZ(i, n.x, n.y, normal.getZ(i));
      }
    });
    const ear = (s) => {
      const g = cup.clone();
      g.position.x = s * (x + 0.002); // the cushions press into the hair
      g.rotation.set(0, s < 0 ? Math.PI : 0, -s * (Math.PI / 2 - lean), 'ZYX');
      return g;
    };
    return { set: new THREE.Group().add(band, ear(-1), ear(1)) };
  }

  speakers() { return { l: this.copy('speakers').one, r: this.copy('speakers').one }; }
}
