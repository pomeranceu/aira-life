// Things she takes in her hands while she does something: a notepad and a pen, a laptop, a book, a magnifying glass; headphones or
// loudspeakers with music. The arms go to a pose from catalog.json over whatever the body does, so it works standing and sitting.
// The things are laid between her real hands after every frame, so they fit every character.
import * as THREE from 'three';

const rad = THREE.MathUtils.degToRad;
const smooth = (x) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };
const turned = ([x, y, z]) => new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(x), rad(y), rad(z)));
const OUTLINE = 12; // steps from the ear to the top of the head
const ARM = /Shoulder|Arm|Hand|Thumb|Index|Middle|Ring|Little/;
const FLAT = ['lying', 'tummy']; // her arms hold her up
const ON_LEGS = ['idle', 'listening', 'thinking', 'speaking', 'relaxed'];
const UP = new THREE.Vector3(0, 1, 0);

const paint = (color, more) => new THREE.MeshToonMaterial({ color, side: THREE.DoubleSide, ...more });
const box = (w, h, d, material, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  return m;
};
const group = (...parts) => new THREE.Group().add(...parts);

/** Ruled paper with writing on it, the lines appear as she writes (`lines`), or a printed page. */
function paper(lines) {
  const c = Object.assign(document.createElement('canvas'), { width: 128, height: 176 });
  const g = c.getContext('2d');
  g.fillStyle = '#fffdf6';
  g.fillRect(0, 0, 128, 176);
  g.lineWidth = 3;
  g.strokeStyle = '#3b4a7a';
  for (let i = 0; i < lines; i += 1) {
    g.beginPath();
    for (let x = 12; x < (i % 4 === 3 ? 80 : 116); x += 2) g.lineTo(x, 22 + i * 18 + 3 * Math.sin(x * 0.9 + i * 5) * Math.sin(x * 0.23 + i));
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const MAKE = {
  // Every one lies with its face up (+Y), its top away from her (+Z).
  write() {
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(0.125, 0.172).rotateX(-Math.PI / 2).rotateY(Math.PI), paint('#ffffff', { map: paper(3) }));
    sheet.position.y = 0.0065;
    const pad = group(box(0.135, 0.01, 0.185, paint('#e8718d')), sheet, box(0.135, 0.014, 0.014, paint('#4b4b5a'), 0, 0.002, 0.088));
    const pen = group(new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.12).translate(0, 0.075, 0), paint('#f2b83c')),
      new THREE.Mesh(new THREE.ConeGeometry(0.0045, 0.015).rotateX(Math.PI).translate(0, 0.0075, 0), paint('#33333d')));
    return { pad, pen };
  },
  type() {
    const lid = group(box(0.26, 0.17, 0.007, paint('#cfd6e4'), 0, 0.085, 0), box(0.24, 0.15, 0.002, new THREE.MeshBasicMaterial({ color: '#bfe6ff' }), 0, 0.087, -0.005),
      new THREE.Mesh(new THREE.CircleGeometry(0.017, 24).translate(0, 0.09, 0.0045), new THREE.MeshBasicMaterial({ color: '#ff8fb3' })));
    lid.position.z = 0.085;
    lid.rotation.x = rad(18);
    return { pad: group(box(0.26, 0.01, 0.17, paint('#cfd6e4')), box(0.23, 0.003, 0.09, paint('#5a6072'), 0, 0.0065, 0.02), lid) };
  },
  read() {
    const page = paper(8);
    const half = (s) => {
      const sheet = new THREE.Mesh(new THREE.PlaneGeometry(0.115, 0.165).rotateX(-Math.PI / 2).rotateY(Math.PI), paint('#ffffff', { map: page }));
      sheet.position.set(s * 0.06, 0.009, 0);
      const g = group(box(0.125, 0.006, 0.18, paint('#6a7fd6'), s * 0.0625, 0, 0), box(0.115, 0.01, 0.168, paint('#f4efdf'), s * 0.059, 0.003, 0), sheet);
      g.rotation.z = s * rad(14);
      return g;
    };
    return { pad: group(half(-1), half(1)) };
  },
  search() {
    return { glass: group(new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.007, 10, 36), paint('#e0a63a')),
      new THREE.Mesh(new THREE.CircleGeometry(0.047, 32), new THREE.MeshBasicMaterial({ color: '#cfeeff', transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false })),
      new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.009, 0.1).translate(0, -0.105, 0), paint('#7a4a2b'))) };
  },
};

export class Props {
  /** Call while she stands in her rest pose, facing +Z; `poses` and `state` come once the catalogue is there (main.js). */
  constructor(vrm, poses, scene) {
    Object.assign(this, { vrm, poses, scene, h: vrm.humanoid });
    this.unit = this.h.getNormalizedBoneNode('hips').position.y * vrm.scene.scale.x / 0.865; // the poses and things were made for this height
    this.kind = null;
    this.w = 0;
    this.t = 0;
    this.left = 0;
    this.eyes = 0;
    this.groove = 0;
    this.things = {}; // kind -> its parts, made when first needed
    this.music = null; // 'phones' | 'speakers'
    this.on = { phones: 0, speakers: 0 };
    vrm.scene.updateMatrixWorld(true);
    this.head = this.h.getRawBoneNode('head');
    this.headRest = this.head.getWorldQuaternion(new THREE.Quaternion()).invert();
    this.measure();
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
        const y = v.y - (eye - at.y) / this.unit;
        const r = Math.hypot(v.x, y);
        if (Math.abs(v.z - 0.005) > 0.025 || y < -0.02 || r < 0.06 || r > 0.2) continue;
        bins[Math.round(OUTLINE * Math.min(1, Math.max(0, Math.atan2(y, Math.abs(v.x)) / (Math.PI / 2))))].push(r);
      }
    });
    // The outermost surface that is still the head: the first gap wider than 1 cm on the way out ends it.
    const surface = bins.map((list) => {
      list.sort((a, b) => a - b);
      let k = 0;
      while (k + 1 < list.length && (list[k] < 0.08 || list[k + 1] - list[k] < 0.01)) k += 1;
      return list.length > 3 ? list[Math.floor(k * 0.97)] : null;
    });
    const known = surface.filter(Boolean).sort((a, b) => a - b);
    const usual = known[known.length >> 1] ?? 0.11;
    const limited = surface.map((r, i) => Math.min((i > OUTLINE / 2 ? 1.25 : 1.12) * usual, Math.max(0.8 * usual, r ?? usual)));
    // A band is one smooth arch, half an ellipse: over the highest hair, and as wide as most of the outline at the sides needs.
    const top = Math.max(...limited.slice(-3)) + 0.011;
    const needs = limited.slice(2, 8).map((r, i) => { const a = (Math.PI / 2) * (i + 2) / OUTLINE; return r * Math.cos(a) / Math.sqrt(Math.max(0.2, 1 - (r * Math.sin(a) / top) ** 2)); }).sort((p, q) => p - q);
    this.ear = { y: (eye - at.y) / this.unit, x: Math.min(0.09, limited[0]), wide: needs[3], top }; // x: the cups push the hair to the ears
  }

  get busy() { return Boolean(this.kind); }

  /** She starts doing something with her hands; false = lying down she cannot. */
  start(kind, seconds = 30) {
    if (!this.poses[kind] || FLAT.includes(this.state?.())) return false;
    if (kind !== this.kind) this.hide(this.shown);
    this.kind = kind;
    this.left = seconds;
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
    if (['write', 'type', 'read'].includes(kind)) this.eyes = Math.sin(t * 0.7) > 0.8 ? 0 : -1.1 * w; // now and then up at the user
    const more = {};
    if (kind === 'write') {
      const k = (t / 2.4) % 1; // one line; between two lines the hand goes back
      this.line = k < 0.82 ? k / 0.82 : 1 - (k - 0.82) / 0.18;
      const busy = k < 0.82 ? 1 : 0;
      more.rightUpperArm = [0, -7 * (this.line - 0.5), 0];
      more.rightHand = [busy * 5 * Math.sin(t * 21), busy * 4 * Math.sin(t * 13), 0];
      more.head = [0, 3 * (this.line - 0.5), 0];
    } else if (kind === 'type') {
      for (const [side, s] of [['left', -1], ['right', 1]]) {
        ['Index', 'Middle', 'Ring', 'Little'].forEach((f, i) => { more[`${side}${f}Proximal`] = [0, 0, s * 16 * Math.max(0, Math.sin(t * (9 + i) + i * 2.1 + s))]; });
        more[`${side}LowerArm`] = [1.5 * Math.sin(t * 7 + s), 2.5 * Math.sin(t * 2.3 + s), 0];
      }
    } else if (kind === 'search') {
      more.rightUpperArm = [3 * Math.sin(t * 2.1), 9 * Math.sin(t * 1.3), 0];
      more.head = [2 * Math.sin(t * 2.1), 9 * Math.sin(t * 1.3), 0];
    } else if (kind === 'peer') more.head = [2 * Math.sin(t * 1.7), 15 * Math.sin(t * 0.9), 0];
    else if (kind === 'read') more.head = [2 * Math.sin(t * 0.3), 4 * Math.sin(t * 1.9), 0];
    const pose = this.poses[kind];
    for (const bone of new Set([...Object.keys(pose), ...Object.keys(more)])) {
      const q = start.get(bone);
      if (!q) continue;
      const add = turned(more[bone] ?? [0, 0, 0]);
      if (ARM.test(bone)) start.set(bone, q.clone().slerp(turned(pose[bone] ?? [0, 0, 0]).multiply(add), pose[bone] ? w : 0));
      else start.set(bone, new THREE.Quaternion().slerp(turned(pose[bone] ?? [0, 0, 0]).multiply(add), w).multiply(q));
    }
  }

  at(bone) { return this.h.getRawBoneNode(bone)?.getWorldPosition(new THREE.Vector3()); }

  /** After the body has moved: the things into her hands, the headphones on her head. */
  place(dt, brolly) {
    this.sound(dt);
    this.shelter(brolly);
    const kind = this.last;
    const seen = smooth((this.w - 0.45) / 0.4);
    if (!seen || !MAKE[kind]) { this.hide(this.shown); this.shown = null; return; }
    const parts = this.things[kind] ??= this.add(MAKE[kind]());
    if (this.shown !== kind) this.hide(this.shown);
    this.shown = kind;
    for (const part of Object.values(parts)) { part.visible = true; part.scale.setScalar(this.unit * seen); }
    const [l, r, head] = [this.at('leftHand'), this.at('rightHand'), this.at('head')];
    const hand = (side, wrist) => (this.at(`${side}MiddleProximal`) ?? this.at(`${side}IndexProximal`) ?? wrist.clone()).lerp(wrist, 0.1);
    const { unit } = this;
    // Facing her: up from the paper towards her face, its top away from her.
    const lay = (pad, at, tilt) => {
      const away = at.clone().sub(head).setY(0).normalize();
      const up = UP.clone().applyAxisAngle(new THREE.Vector3().crossVectors(UP, away).normalize(), -rad(tilt));
      pad.position.copy(at);
      pad.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, away).normalize(), up, away.sub(up.clone().multiplyScalar(up.dot(away))).normalize()));
      pad.updateMatrixWorld(true);
    };
    if (kind === 'write') {
      lay(parts.pad, hand('left', l).add(new THREE.Vector3(0, 0.022, 0).multiplyScalar(unit)), 38);
      const row = Math.floor(this.t / 2.4) % 5;
      const tip = parts.pad.localToWorld(new THREE.Vector3(0.045 - 0.09 * (this.line ?? 0), 0.008, 0.03 - row * 0.018));
      parts.pen.position.copy(tip);
      parts.pen.quaternion.setFromUnitVectors(UP, hand('right', r).add(new THREE.Vector3(0, 0.02 * unit, 0)).sub(tip).normalize());
    } else if (kind === 'type') {
      const [a, b] = [hand('left', l), hand('right', r)];
      lay(parts.pad, a.add(b).multiplyScalar(0.5).add(new THREE.Vector3(0, -0.032, 0.012).multiplyScalar(unit)), 6);
    } else if (kind === 'read') {
      const [a, b] = [hand('left', l), hand('right', r)];
      lay(parts.pad, a.add(b).multiplyScalar(0.5).add(new THREE.Vector3(0, 0.03, 0).multiplyScalar(unit)), 48);
    } else if (kind === 'search') {
      const at = hand('right', r);
      const up = at.clone().sub(r).normalize().lerp(UP, 0.7).normalize();
      parts.glass.position.copy(at).addScaledVector(up, 0.12 * unit);
      const front = new THREE.Vector3(0, 0, 1).addScaledVector(up, -up.z).normalize();
      parts.glass.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, front), up, front));
    }
  }

  add(parts) { this.scene.add(...Object.values(parts)); return parts; }

  sound(dt) {
    const legs = ON_LEGS.includes(this.state?.()) && !this.away && !this.walks?.();
    const want = { phones: this.music === 'phones' && !(this.kind === 'phones' && this.w < 0.75) ? 1 : 0, speakers: this.music === 'speakers' && legs ? 1 : 0 };
    for (const what of ['phones', 'speakers']) {
      this.on[what] = Math.min(1, Math.max(0, this.on[what] + (want[what] ? dt / 0.35 : -dt / 0.3)));
      if (!this.on[what]) { this.hide(what); continue; }
      const parts = this.things[what] ??= this.add(this[what]());
      const beat = Math.max(0, Math.sin(this.t * 2.2 * 2)) ** 6;
      for (const part of Object.values(parts)) { part.visible = true; part.scale.setScalar(this.unit * smooth(this.on[what]) * (what === 'speakers' ? 1 + 0.025 * beat : 1)); }
      if (what === 'speakers') for (const [s, part] of [[-1, parts.l], [1, parts.r]]) {
        part.position.copy(this.vrm.scene.position).add(new THREE.Vector3(0.37 * s, 0, -0.3).multiplyScalar(this.unit));
        part.userData.cones.forEach((c) => c.scale.setScalar(1 + 0.12 * beat));
      } else {
        const q = this.head.getWorldQuaternion(new THREE.Quaternion()).multiply(this.headRest);
        parts.set.quaternion.copy(q);
        parts.set.position.copy(this.at('head')).add(new THREE.Vector3(0, this.ear.y - 0.005, 0.005).multiplyScalar(this.unit).applyQuaternion(q));
      }
    }
  }

  /** The umbrella in her right hand (held.js: `out` 0-1 = there at all, `open` 0-1, `angle` = from upright to her side, `tilt` deg). */
  shelter(b) {
    if (!b?.out) { this.hide('umbrella'); return; }
    const { all } = this.things.umbrella ??= this.add(this.umbrella());
    const { cloth } = all.userData;
    all.visible = true;
    all.scale.setScalar(this.unit * smooth(b.out));
    const wrist = this.at('rightHand');
    all.position.copy((this.at('rightMiddleProximal') ?? this.at('rightIndexProximal') ?? wrist.clone()).lerp(wrist, 0.15));
    all.quaternion.copy(b.turn).multiply(turned([-6, 0, b.angle + b.tilt]));
    const over = 1 + 0.12 * Math.sin(Math.PI * Math.min(1, b.open)) * b.open; // springs open
    const o = smooth(b.open) * over;
    if (o !== cloth.userData.open) { cloth.userData.open = o; cloth.userData.spread(o); }
  }

  umbrella() {
    const [panels, across, along] = [8, 6, 8];
    const n = panels * across;
    const place = new Float32Array((n + 1) * (along + 1) * 3);
    const color = new Float32Array(place.length);
    const [red, white] = [new THREE.Color('#d9486c'), new THREE.Color('#fff4f6')];
    const index = [];
    for (let j = 0; j < along; j += 1) for (let i = 0; i < n; i += 1) { const a = j * (n + 1) + i; index.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); }
    for (let j = 0; j <= along; j += 1) for (let i = 0; i <= n; i += 1) (j >= along - 1 ? white : red).toArray(color, (j * (n + 1) + i) * 3);
    const g = new THREE.BufferGeometry().setIndex(index);
    g.setAttribute('position', new THREE.BufferAttribute(place, 3));
    g.setAttribute('color', new THREE.BufferAttribute(color, 3));
    const cloth = new THREE.Mesh(g, paint('#ffffff', { vertexColors: true }));
    cloth.frustumCulled = false;
    cloth.position.y = 0.74;
    /** 0 = folded down along the stick, 1 = open. */
    cloth.userData.spread = (o) => {
      let [r, y] = [0.004, 0];
      for (let j = 0; j <= along; j += 1) {
        const k = j / along;
        for (let i = 0; i <= n; i += 1) {
          const between = Math.abs(Math.sin((Math.PI * i) / across)); // of two ribs the cloth is shorter, folded it falls in
          const wide = r * (1 - between * k * (0.09 * o + 0.5 * (1 - o)));
          const a = (2 * Math.PI * i) / n;
          place.set([wide * Math.cos(a), y + 0.035 * o * between * k * k, wide * Math.sin(a)], (j * (n + 1) + i) * 3);
        }
        const steep = rad(4 + o * (82 - 38 * k));
        r += (0.56 / along) * Math.sin(steep);
        y -= (0.56 / along) * Math.cos(steep);
      }
      g.attributes.position.needsUpdate = true;
      g.computeVertexNormals();
    };
    cloth.userData.spread(0);
    const wood = paint('#6b4630');
    const hook = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.009, 10, 20, Math.PI).rotateZ(Math.PI).translate(0.03, -0.12, 0), wood);
    const all = group(cloth, new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.86).translate(0, 0.36, 0), paint('#d8dbe6')), new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.16).translate(0, -0.04, 0), wood), hook);
    all.userData = { cloth };
    return { all };
  }

  phones() {
    const { x, wide, top } = this.ear;
    const over = Array.from({ length: 33 }, (_, i) => {
      const a = Math.PI * i / 32;
      const down = Math.max(0, 1 - Math.sin(a) / 0.45) ** 2; // at the ends into the cups
      return new THREE.Vector3(Math.sign(Math.cos(a)) * (Math.abs(Math.cos(a)) * (wide + 0.004) * (1 - down) + (x + 0.006) * down), top * Math.sin(a), 0);
    });
    const band = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(over), 60, 0.007, 8), paint('#fbfbff'));
    const cup = (s) => {
      const g = group(new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.038, 0.026, 28), paint('#ff8fb3')), new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.03, 24).translate(0, 0.0015, 0), paint('#fbfbff')),
        new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.01, 10, 28).rotateX(Math.PI / 2).translate(0, -0.013, 0), paint('#4b4b5a')));
      g.position.x = s * (x + 0.006); // the cushions press into the hair
      g.rotation.z = -s * Math.PI / 2;
      return g;
    };
    return { set: group(band, cup(-1), cup(1)) };
  }

  speakers() {
    const one = () => {
      const cone = (y, r) => { const c = group(new THREE.Mesh(new THREE.TorusGeometry(r, r * 0.16, 10, 32), paint('#8a90a6')), new THREE.Mesh(new THREE.ConeGeometry(r, r * 0.5, 32, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -r * 0.2), paint('#4a4f63')),
        new THREE.Mesh(new THREE.SphereGeometry(r * 0.34, 20, 12), paint('#ff8fb3'))); c.position.set(0, y, 0.092); return c; };
      const cones = [cone(0.17, 0.075), cone(0.36, 0.045)];
      return Object.assign(group(box(0.22, 0.47, 0.18, paint('#2f3240'), 0, 0.235, 0), box(0.19, 0.44, 0.004, paint('#3d4154'), 0, 0.235, 0.09), ...cones), { userData: { cones } });
    };
    return { l: one(), r: one() };
  }
}
