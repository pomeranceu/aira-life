// Real-time test harness (?test=clips|transitions|long[&minutes=N]).
// Runs in a visible browser tab at normal speed, measures every frame and uploads results and
// frame captures to the local server (POST /p1-log/<run>/<file>), which stores them under
// AIRA-Next-data/test-runs/<run>/.
import * as THREE from 'three';

const params = new URLSearchParams(location.search);
const RUN = `${params.get('test')}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const deg = THREE.MathUtils.radToDeg;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const canvas = () => document.getElementById('stage');
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

async function upload(name, body) {
  await fetch(`/p1-log/${RUN}/${name}`, { method: 'POST', body });
}

/**
 * Contact sheet of one gesture, stepped deterministically (p1.advance) and uploaded as one JPEG:
 * `setup()` puts the body into its situation, `go()` starts the gesture, frames at `times` (s).
 */
export async function sheet(p1, run, label, setup, go, { times, view = 'bust', cols = 6 } = {}) {
  p1.auto(false);
  p1.look('camera');
  setup();
  p1.advance(150);
  go();
  const imgs = [];
  let t = 0;
  for (const tt of times) {
    p1.advance(Math.round((tt - t) * 60));
    t = tt;
    p1.frame(view);
    p1.advance(1, 0);
    const im = new Image();
    im.src = p1.capture();
    await im.decode();
    imgs.push(im);
  }
  const w = 320;
  const h = Math.round((w * imgs[0].height) / imgs[0].width);
  const c = document.createElement('canvas');
  c.width = w * Math.min(cols, imgs.length);
  c.height = h * Math.ceil(imgs.length / cols);
  const g = c.getContext('2d');
  g.font = '15px sans-serif';
  imgs.forEach((im, i) => {
    const x = (i % cols) * w;
    const y = Math.floor(i / cols) * h;
    g.drawImage(im, x, y, w, h);
    g.fillStyle = '#fff';
    g.fillText(`${label}  t=${times[i].toFixed(2)} s`, x + 6, y + 18);
  });
  await fetch(`/p1-log/${run}/${label}.jpg`, { method: 'POST', body: c.toDataURL('image/jpeg', 0.85) });
}

/** Per-frame checks on the posed skeleton: penetration of limbs, extreme joint angles, snaps. */
class Probe {
  constructor(vrm) {
    this.vrm = vrm;
    this.h = vrm.humanoid;
    this.prev = new Map();
    this.tie = ['Bn_r_tie_002', 'Bn_r_tie_003', 'Bn_r_tie_004', 'Bn_r_tie_005']
      .map((n) => vrm.scene.getObjectByName(n)).filter(Boolean);
    // Skirt joints (spring chains "qun") checked against the thighs.
    this.skirt = [];
    // End bones carry no geometry, so they are not checked.
    vrm.scene.traverse((o) => { if (/^Bn_[lmr]_qun[A-Z]/.test(o.name) && !o.name.includes('_end')) this.skirt.push(o); });
    this.chest = [];
    for (const group of vrm.springBoneManager?.colliderGroups ?? []) {
      for (const c of group.colliders) {
        if (c.shape?.radius && /Spine[12]/.test(c.parent?.name ?? '')) this.chest.push(c);
      }
    }
    this.rest = new Map(Object.entries(vrm.humanoid.rawRestPose)
      .map(([name, pose]) => [name, new THREE.Quaternion().fromArray(pose.rotation ?? [0, 0, 0, 1])]));
    this.reset();
    this.v = (n) => this.h.getRawBoneNode(n)?.getWorldPosition(new THREE.Vector3());
    this.q = (n) => this.h.getRawBoneNode(n)?.getWorldQuaternion(new THREE.Quaternion());
  }

  reset() {
    this.events = [];
    this.frames = 0;
    this.frameMs = [];
    this.flags = { handInTorso: 0, handInHead: 0, forearmInTorso: 0, thighsOverlap: 0, headTurn: 0, torsoTwist: 0,
      wristTwist: 0, snap: 0, fingerSnap: 0, tieInside: 0, tieFloating: 0, skirtInThigh: 0 };
    this.max = { skirtDepthMm: 0, headTurnDeg: 0, torsoTwistDeg: 0, wristTwistDeg: 0, snapDegPerS: 0, snapBone: '',
      tiePenetrationMm: 0, tieGapMm: 0 };
  }

  static segDist(p, a, b) {
    const ab = b.clone().sub(a);
    const t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / ab.lengthSq(), 0, 1);
    return p.distanceTo(a.clone().addScaledVector(ab, t));
  }

  static segSeg(a0, a1, b0, b1) {
    let best = Infinity;
    for (let i = 0; i <= 6; i += 1) {
      const p = a0.clone().lerp(a1, i / 6);
      best = Math.min(best, Probe.segDist(p, b0, b1));
    }
    return best;
  }

  /** Degrees of rotation of `bone` about its own axis (towards `child`) relative to its rest rotation. */
  roll(bone, child) {
    const node = this.h.getRawBoneNode(bone);
    const tail = this.h.getRawBoneNode(child);
    if (!node || !tail) return 0;
    const rest = this.rest.get(bone);
    const delta = rest.clone().invert().multiply(node.quaternion); // in the bone's rest frame
    const axis = tail.position.clone().normalize();
    const proj = axis.multiplyScalar(axis.dot(new THREE.Vector3(delta.x, delta.y, delta.z)));
    const t = new THREE.Quaternion(proj.x, proj.y, proj.z, delta.w).normalize();
    return deg(2 * Math.acos(Math.min(1, Math.abs(t.w))));
  }

  forward(name) {
    return new THREE.Vector3(0, 0, 1).applyQuaternion(this.q(name)).setY(0).normalize();
  }

  sample(dt) {
    this.frames += 1;
    this.frameMs.push(dt * 1000);
    const hips = this.v('hips');
    const neck = this.v('neck');
    const head = this.v('head');
    const headUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.q('head'));
    const headCenter = head.clone().addScaledVector(headUp, 0.08);
    for (const side of ['left', 'right']) {
      const hand = this.v(`${side}Hand`);
      const mid = this.v(`${side}MiddleProximal`) ?? hand;
      const palm = hand.clone().lerp(mid, 0.6);
      const elbow = this.v(`${side}LowerArm`);
      if (Probe.segDist(palm, hips, neck) < 0.06) this.flags.handInTorso += 1;
      if (palm.distanceTo(headCenter) < 0.05) this.flags.handInHead += 1;
      for (let i = 1; i <= 3; i += 1) {
        if (Probe.segDist(elbow.clone().lerp(hand, i / 4), hips, neck) < 0.065) { this.flags.forearmInTorso += 1; break; }
      }
      // Roll of the forearm and the hand about their own bone axis, relative to the rest pose
      // (large roll without twist bones = "candy wrapper" wrist).
      // Skin twist at the wrist = roll of the hand relative to the last forearm twist bone (+X axis).
      const twistBone = this.vrm.scene.getObjectByName(`Bone-${side === 'left' ? 'L' : 'R'}-ForeArm-Twist1`);
      if (twistBone) {
        const rel = twistBone.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(this.q(`${side}Hand`));
        const restRel = this.restWrist?.get(side) ?? rel.clone();
        this.restWrist ??= new Map();
        if (!this.restWrist.has(side)) this.restWrist.set(side, restRel);
        const d = restRel.clone().invert().multiply(rel);
        const twistDeg = Math.abs(deg(2 * Math.atan2(d.x, d.w)));
        const wrapped = twistDeg > 180 ? 360 - twistDeg : twistDeg;
        this.max.wristTwistDeg = Math.max(this.max.wristTwistDeg, wrapped);
        if (wrapped > 70) this.flags.wristTwist += 1;
      }
    }
    const lt = [this.v('leftUpperLeg'), this.v('leftLowerLeg')];
    const rt = [this.v('rightUpperLeg'), this.v('rightLowerLeg')];
    if (Probe.segSeg(lt[0].clone().lerp(lt[1], 0.25), lt[1], rt[0].clone().lerp(rt[1], 0.25), rt[1]) < 0.07) {
      this.flags.thighsOverlap += 1;
    }
    const headTurn = deg(this.forward('head').angleTo(this.forward('upperChest')));
    const twist = deg(this.forward('upperChest').angleTo(this.forward('hips')));
    this.max.headTurnDeg = Math.max(this.max.headTurnDeg, headTurn);
    this.max.torsoTwistDeg = Math.max(this.max.torsoTwistDeg, twist);
    if (headTurn > 70) this.flags.headTurn += 1;
    if (twist > 45) this.flags.torsoTwist += 1;
    // Skirt: skirt joints inside a thigh (thigh = segment hip->knee, radius 6 cm measured on the mesh).
    if (this.skirt.length) {
      let deepest = 0;
      let who = '';
      for (const o of this.skirt) {
        const p = o.getWorldPosition(new THREE.Vector3());
        for (const [a, b] of [lt, rt]) {
          const d = 0.06 - Probe.segDist(p, a, b);
          if (d > deepest) { deepest = d; who = o.name; }
        }
      }
      if (deepest > 0.01) this.flags.skirtInThigh += 1;
      if (Math.round(deepest * 1000) > this.max.skirtDepthMm) {
        this.max.skirtDepthMm = Math.round(deepest * 1000);
        this.max.skirtJoint = who;
      }
    }
    // Tie: depth inside the chest colliders (penetration) and gap of the upper tie above the chest
    // surface (levitation). Distances are bone centres to sphere surfaces, in millimetres.
    if (this.tie.length && this.chest.length) {
      const centres = this.chest.map((c) => ({ p: c.localToWorld(c.shape.offset.clone()), r: c.shape.radius }));
      this.tie.forEach((bone, i) => {
        const p = bone.getWorldPosition(new THREE.Vector3());
        const d = Math.min(...centres.map((c) => p.distanceTo(c.p) - c.r)) * 1000;
        if (d < -5) { this.flags.tieInside += 1; this.max.tiePenetrationMm = Math.max(this.max.tiePenetrationMm, +(-d).toFixed(0)); }
        // Upper half lies on the chest; only there is a gap "floating" (the end may hang below the bust).
        if (i < 2) {
          this.max.tieGapMm = Math.max(this.max.tieGapMm, +d.toFixed(0));
          if (d > 35) this.flags.tieFloating += 1;
        }
      });
    }
    // Snaps: angular speed of any humanoid bone (world rotation) between consecutive frames.
    if (dt > 0) {
      for (const name of Object.keys(this.h.humanBones)) {
        const q = this.q(name);
        const p = this.prev.get(name);
        if (p) {
          const speed = deg(p.angleTo(q)) / dt;
          // Fingers are counted apart: Mixamo clips curl them fast on purpose (900-1300 deg/s in the
          // Thankful/Sit To Stand/Thinking sources), which is not a blending jump.
          if (/Thumb|Index|Middle|Ring|Little/.test(name)) {
            if (speed > 900) this.flags.fingerSnap += 1;
            this.prev.set(name, q);
            continue;
          }
          if (speed > this.max.snapDegPerS) { this.max.snapDegPerS = speed; this.max.snapBone = name; }
          if (speed > 900) {
            this.flags.snap += 1;
            if (this.events.length < 25) {
              this.events.push({ t: +(performance.now() / 1000).toFixed(2), bone: name, degPerS: Math.round(speed),
                clip: window.__p1?.director?.current?.clip.name, state: window.__p1?.director?.state });
            }
          }
        }
        this.prev.set(name, q);
      }
    }
  }

  summary() {
    const ms = [...this.frameMs].sort((a, b) => a - b);
    const pct = (p) => +(ms[Math.min(ms.length - 1, Math.floor(ms.length * p))] ?? 0).toFixed(1);
    const avg = ms.reduce((s, x) => s + x, 0) / Math.max(1, ms.length);
    return { frames: this.frames, fps: +(1000 / avg).toFixed(1), p50Ms: pct(0.5), p95Ms: pct(0.95), p99Ms: pct(0.99),
      longFrames: ms.filter((x) => x > 33).length, flags: { ...this.flags }, snapEvents: this.events,
      max: { ...this.max, headTurnDeg: +this.max.headTurnDeg.toFixed(0), torsoTwistDeg: +this.max.torsoTwistDeg.toFixed(0),
        wristTwistDeg: +this.max.wristTwistDeg.toFixed(0), snapDegPerS: +this.max.snapDegPerS.toFixed(0) } };
  }
}

async function run(p1) {
  while (!p1.ready) await sleep(100);
  await sleep(1500);
  const probe = new Probe(p1.vrm);
  let last = performance.now();
  let active = true;
  const loop = () => {
    if (!active) return;
    const now = performance.now();
    probe.sample((now - last) / 1000);
    last = now;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  const capture = async (name) => {
    await nextFrame();
    await upload(`${name}.jpg`, p1.capture());
  };
  const kind = params.get('test');
  const results = { run: RUN, kind, userAgent: navigator.userAgent, visible: document.visibilityState, items: [] };
  p1.frame('full');

  if (kind === 'clips') {
    p1.auto(false);
    const names = params.get('only') ? params.get('only').split(',') : p1.clipNames();
    for (const [i, name] of names.entries()) {
      p1.clip(name);
      await sleep(700); // cross-fade in
      probe.reset();
      const dur = p1.clipDuration(name);
      const span = Math.min(Math.max(dur, 3), 10);
      for (let k = 0; k < 5; k += 1) {
        await sleep((span * 1000) / 5);
        await capture(`${String(i).padStart(2, '0')}-${name.replace(/[^A-Za-z0-9]+/g, '_')}-${k}`);
      }
      results.items.push({ clip: name, durationS: +dur.toFixed(2), visible: document.visibilityState, ...probe.summary() });
    }
  } else if (kind === 'transitions') {
    const seq = (params.get('seq') ?? '').split(',').filter(Boolean);
    const names = seq.length ? seq : p1.clipNames();
    probe.reset();
    for (let i = 0; i < names.length; i += 1) {
      p1.clip(names[i]);
      await sleep(250);
      await capture(`t${String(i).padStart(2, '0')}-${names[i].replace(/[^A-Za-z0-9]+/g, '_')}-mid`);
      await sleep(900 + (i % 3) * 400);
    }
    results.items.push({ sequence: names, ...probe.summary() });
  } else if (kind === 'cloth') {
    // Tie step by step, then tie and skirt in motion. Each step: [label, frame, seconds, action].
    p1.auto(false);
    const steps = [
      ['tie-nophysics', 'side', 2, () => { p1.setState('idle'); p1.springMode('off'); }],
      ['tie-gravity-only', 'side', 3, () => p1.springMode('nocollide')],
      ['tie-full', 'side', 3, () => p1.springMode('full')],
      ['tie-idle', 'side', 3, () => p1.setState('idle')],
      ['tie-walk', 'side', 4, () => p1.clip('Mixamo: Walking')],
      ['tie-bow', 'side', 3, () => p1.clip('Mixamo: Thankful')],
      ['tie-turn', 'bust', 4, () => p1.clip('Mixamo: Look Around')],
      ['tie-sit', 'side', 6, () => p1.setState('sitting')],
      ['tie-fast', 'bust', 3, () => { p1.setState('idle'); setTimeout(() => p1.clip('Mixamo: Rumba Dancing'), 500);
        setTimeout(() => p1.gesture('greeting'), 1200); setTimeout(() => p1.setState('thinking'), 2000); }],
      ['skirt-stand', 'skirt', 2, () => p1.setState('idle')],
      ['skirt-idle', 'skirtSide', 3, () => p1.setState('relaxed')],
      ['skirt-walk', 'skirt', 4, () => p1.clip('Mixamo: Walking')],
      ['skirt-walk-side', 'skirtSide', 3, () => p1.clip('Mixamo: Walking')],
      ['skirt-sit-cross', 'skirt', 7, () => p1.setState('sitting')],
      ['skirt-leglift', 'skirtSide', 3, () => p1.clip('Mixamo: Female Standing Pose')],
      ['skirt-kick', 'skirt', 4, () => p1.clip('Mixamo: Breakdance Uprock Var 2')],
      ['skirt-fast', 'skirt', 3, () => { p1.setState('idle'); setTimeout(() => p1.clip('Mixamo: Snake Hip Hop Dance'), 400);
        setTimeout(() => p1.setState('sitting'), 1100); setTimeout(() => p1.setState('idle'), 2000); }],
    ];
    let shot = 0;
    for (const [label, view, seconds, action] of steps) {
      p1.frame(view);
      action();
      probe.reset();
      const n = Math.max(2, Math.round(seconds / 0.5));
      for (let s = 0; s < n; s += 1) {
        await sleep((seconds * 1000) / n);
        if (view.startsWith('skirt')) p1.frame(view);
        await capture(`f${String(shot++).padStart(3, '0')}-${label}-x`);
      }
      const sum = probe.summary();
      results.items.push({ step: label, tieGapMm: sum.max.tieGapMm, tiePenMm: sum.max.tiePenetrationMm,
        skirtDepthMm: sum.max.skirtDepthMm, skirtJoint: sum.max.skirtJoint, flags: sum.flags, fps: sum.fps });
    }
  } else if (kind === 'skirt') {
    // The situations from the review, each with vertex-level skirt checks at every capture.
    p1.auto(false);
    const steps = [
      ['stand', 'skirt', 2, () => p1.setState('idle')],
      ['sit-cross', 'skirt', 8, () => p1.setState('sitting')],
      ['sit-cross-side', 'skirtSide', 2, () => {}],
      ['sit-cross-back', 'skirtBack', 2, () => {}],
      ['stand-up-lean', 'skirt', 3, () => p1.setState('idle')],
      ['bow', 'skirtSide', 3, () => p1.clip('Mixamo: Thankful')],
      ['standing-pose-leg', 'skirtSide', 3, () => p1.clip('Mixamo: Female Standing Pose')],
      ['standing-pose-back', 'skirtBack', 2, () => {}],
      ['rumba', 'skirt', 3, () => p1.clip('Mixamo: Rumba Dancing')],
      ['snake', 'skirt', 4, () => p1.clip('Mixamo: Snake Hip Hop Dance')],
      ['breakdance-legs', 'skirtSide', 4, () => p1.clip('Mixamo: Breakdance Uprock Var 2')],
      ['walk', 'skirt', 3, () => p1.clip('Mixamo: Walking')],
      ['fast', 'skirt', 4, () => { p1.setState('sitting'); setTimeout(() => p1.clip('Mixamo: Female Standing Pose'), 900);
        setTimeout(() => p1.clip('Mixamo: Rumba Dancing'), 1800); setTimeout(() => p1.setState('idle'), 2800); }],
    ];
    let shot = 0;
    for (const [label, view, seconds, action] of steps) {
      action();
      const n = Math.max(2, Math.round(seconds / 0.5));
      let worst = { inside: 0, parts: {} };
      let sum = 0;
      for (let s = 0; s < n; s += 1) {
        await sleep((seconds * 1000) / n);
        p1.frame(view);
        const c = p1.skirtCheck();
        sum += c.inside;
        if (c.inside >= worst.inside) worst = c;
        await capture(`f${String(shot++).padStart(3, '0')}-${label}-x`);
      }
      results.items.push({ step: label, worstInside: worst.inside, avgInside: +(sum / n).toFixed(1),
        of: worst.total, worstParts: worst.parts });
    }
  } else if (kind === 'button') {
    p1.auto(false);
    let shot = 0;
    for (const [label, view, seconds, action] of [
      ['rest-front', 'chest', 2, () => p1.setState('idle')], ['rest-side', 'chestSide', 1.5, () => {}],
      ['walk-front', 'chest', 3, () => p1.clip('Mixamo: Walking')], ['walk-side', 'chestSide', 2, () => {}],
      ['idle-front', 'chest', 2, () => p1.setState('idle')],
    ]) {
      action();
      const n = Math.max(2, Math.round(seconds / 0.5));
      for (let s = 0; s < n; s += 1) {
        await sleep((seconds * 1000) / n);
        p1.frame(view);
        await capture(`f${String(shot++).padStart(3, '0')}-${label}-x`);
      }
    }
    results.items.push({ shots: shot });
  } else if (kind === 'rapid') {
    // Fast changes through the director (states, emotions, gestures, speech), 0.3-1.2 s apart.
    const steps = [
      () => p1.setState('listening'), () => p1.emotion('happy'), () => p1.setState('thinking'),
      () => p1.gesture('greeting'), () => p1.setState('speaking'), () => p1.emotion('sad'),
      () => p1.setState('relaxed'), () => p1.emotion('angry'), () => p1.setState('idle'),
      () => p1.gesture('thanks'), () => p1.setState('sitting'), () => p1.setState('listening'),
      () => p1.emotion('confused'), () => p1.speak('demo-cs-3'), () => p1.setState('thinking'),
      () => p1.emotion('neutral'), () => p1.setState('idle'), () => p1.gesture('idleAction'),
      () => p1.setState('relaxed'), () => p1.setState('idle'),
    ];
    probe.reset();
    let shot = 0;
    for (const [i, step] of steps.entries()) {
      step();
      const wait = [300, 600, 900, 1200][i % 4];
      await sleep(wait / 2);
      await capture(`f${String(shot++).padStart(3, '0')}-${p1.director?.state ?? ''}-x`);
      await sleep(wait / 2);
    }
    await sleep(3000);
    await capture(`f${String(shot++).padStart(3, '0')}-end-x`);
    results.items.push({ steps: steps.length, ...probe.summary() });
  } else if (kind === 'faces') {
    p1.auto(false);
    p1.setState('listening');
    p1.look('camera');
    p1.blink(false);
    await sleep(1500);
    p1.frame('face');
    const shapes = ['neutral', 'happy', 'relaxed', 'sad', 'angry', 'disgust', 'surprised', 'thinking', 'confused'];
    let n = 0;
    for (const name of shapes) {
      p1.emotion(name, 0.8);
      await sleep(1400);
      await capture(`f${String(n++).padStart(3, '0')}-${name}-x`);
    }
    p1.emotion('neutral');
    for (const v of ['aa', 'ih', 'ou', 'ee', 'oh']) {
      p1.viseme(v, 1); // the runtime caps each shape (0.45-0.62)
      await sleep(600);
      await capture(`f${String(n++).padStart(3, '0')}-${v}-x`);
    }
    p1.viseme('aa', 0);
    p1.blink(true);
    await sleep(600);
    probe.reset();
    const item = await p1.speak('demo-cs');
    const end = performance.now() + item.buffer.duration * 1000 + 300;
    while (performance.now() < end) {
      await sleep(100);
      await capture(`f${String(n++).padStart(3, '0')}-speech-x`);
    }
    results.items.push({ speech: item.name, syllablePeaks: item.peaks, vowels: item.vowels, ...probe.summary() });
    // Thinking in motion: gaze wandering, head tilt, changing expression, hand gesture.
    p1.frame('bust');
    p1.setState('thinking');
    for (let k = 0; k < 18; k += 1) {
      await sleep(600);
      await capture(`f${String(n++).padStart(3, '0')}-thinking-x`);
    }
  } else if (kind === 'situations' || kind === 'tie') {
    // Script of [seconds, action]; frames captured every `every` seconds into one numbered film strip.
    const script = kind === 'situations' ? [
      [4, () => p1.setState('idle')], [4, () => p1.gesture('greeting')], [4, () => p1.setState('listening')],
      [4, () => p1.setState('thinking')], [4.5, () => p1.speak('demo-cs')], [3, () => p1.emotion('happy')],
      [5, () => p1.speak('demo-cs-2')], [2, () => p1.emotion('neutral')], [3, () => p1.setState('idle')],
      [3, () => p1.emotion('sad')], [3, () => p1.emotion('angry')], [3, () => p1.emotion('confused')],
      [2, () => p1.emotion('neutral')], [5, () => p1.setState('relaxed')], [9, () => p1.setState('sitting')],
      [5, () => p1.setState('idle')],
    ] : [
      [4, () => p1.setState('idle')], [5, () => p1.setState('relaxed')], [5, () => p1.clip('Mixamo: Walking')],
      [4, () => p1.clip('Mixamo: Thankful')], [5, () => p1.clip('Mixamo: Look Around')],
      [9, () => p1.setState('sitting')], [3, () => p1.setState('idle')],
      [0.4, () => p1.clip('Mixamo: Rumba Dancing')], [0.4, () => p1.clip('Mixamo: Thinking')],
      [0.4, () => p1.clip('Mixamo: Waving')], [0.4, () => p1.clip('Mixamo: Thankful')],
      [0.4, () => p1.clip('Mixamo: Snake Hip Hop Dance')], [3, () => p1.setState('idle')],
    ];
    if (kind === 'tie') p1.frame('bust');
    const every = Number(params.get('every') ?? (kind === 'tie' ? 0.5 : 1));
    probe.reset();
    let shot = 0;
    for (const [seconds, action] of script) {
      action();
      const steps = Math.max(1, Math.round(seconds / every));
      for (let s = 0; s < steps; s += 1) {
        await sleep((seconds * 1000) / steps);
        await capture(`f${String(shot).padStart(3, '0')}-${(p1.director?.state ?? '')}-x`);
        shot += 1;
      }
      results.items.push({ step: action.toString().replace(/\s+/g, ' ').slice(6, 60), t: +(performance.now() / 1000).toFixed(1),
        ...probe.summary() });
      probe.reset();
    }
  } else if (kind === 'gestures') {
    // Every gesture of the catalog (or ?only=id,id) as a contact sheet, standing and - for the layered
    // ones - sitting and thinking too (gestures over a different base).
    active = false;
    const only = params.get('only')?.split(',');
    const situations = (params.get('in') ?? 'idle,sitting,thinking').split(',');
    for (const e of p1.catalog.entries) {
      if (e.layer === 'base' || (only && !only.includes(e.id)) || e.tags.includes('sit:exit')) continue;
      const dur = e.range ? e.range[1] - e.range[0] : e.clip ? e.clip.duration : Math.max(...Object.values(e.keys).map((k) => k.at(-1)[0]));
      const times = Array.from({ length: 6 }, (_, i) => +((dur * (i + 0.5)) / 6).toFixed(2));
      for (const s of e.layer === 'body' ? ['idle'] : situations) {
        const view = e.tags.some((t) => /nod|shake|tilt|question|affirm|negation/.test(t)) ? 'face' : 'bust';
        await sheet(p1, RUN, `${e.id}-${s}`, () => { p1.setState(s); p1.advance(s === 'sitting' ? 300 : 60); },
          () => p1.director.run(e),
          { times, view });
        results.items.push({ id: e.id, situation: s, durationS: +dur.toFixed(2) });
      }
    }
  } else if (kind === 'cues') {
    // Sentence typing and [[action:...]] tags (pure text logic).
    const cases = [
      ['Jak se dnes máš?', 'sentence:question'], ['To opravdu nevím.', 'sentence:unsure'],
      ['Ne, tohle bych nedělala.', 'sentence:negation'], ['Jasně, udělám to.', 'sentence:affirm'],
      ['Nejdřív to rozvrhneme, potom připravíme podklady.', 'sentence:list'],
      ['Koupíme mléko, chleba, máslo a sýr.', 'sentence:list'], ['Povedlo se!', 'sentence:exclaim'],
      ['Dnes je hezky.', 'sentence:statement'], ['Nevěřím, že to vyšlo.', 'sentence:statement'],
      ['Ahoj! [[action:wave]] Rád tě vidím.', 'action:wave'],
    ];
    for (const [text, want] of cases) {
      const got = p1.parseCues(text).cues[0]?.tag;
      results.items.push({ text, want, got, ok: got === want });
    }
    const multi = p1.parseCues('Jupí, povedlo se! [[action:celebrate]] Děkuju ti. [[action:thanks]] Jak se máš?');
    results.items.push({ text: 'multi', got: multi.cues.map((c) => `${c.tag}@${c.at.toFixed(2)}`), clean: multi.text,
      ok: multi.cues.map((c) => c.tag).join() === 'action:celebrate,action:thanks,sentence:question' && !multi.text.includes('[[') });
    results.ok = results.items.every((x) => x.ok);
  } else if (kind === 'interrupt') {
    // Gestures interrupting each other, body one-shots and state changes in the middle of gestures.
    p1.auto(false);
    p1.frame('bust');
    const seq = [[0, 'action:wave'], [700, 'action:explain'], [1500, 'action:nod'], [2100, 'action:shrug'],
      [3000, 'action:shake'], [3400, 'action:thanks'], [4200, 'action:celebrate'], [4600, 'state:sitting'],
      [5200, 'action:wave'], [6000, 'action:explain'], [6500, 'action:shrug'], [9500, 'state:idle'],
      [10200, 'action:explain'], [10500, 'state:thinking'], [11000, 'action:shrug'], [12500, 'state:idle']];
    for (let round = 0; round < 5; round += 1) {
      p1.setState('idle');
      await sleep(1500);
      probe.reset();
      const start = performance.now();
      for (const [ms, what] of seq) {
        await sleep(Math.max(0, start + ms - performance.now()));
        if (what.startsWith('state:')) p1.setState(what.slice(6));
        else p1.gesture(what);
      }
      await sleep(2500);
      results.items.push({ round, ...probe.summary() });
    }
  } else if (kind === 'demo') {
    // The 2-minute P2 recording: canvas + speech audio as WebM, with captions; probe over the whole run.
    const W = canvas().width;
    const H = canvas().height;
    const out = document.createElement('canvas');
    out.width = W;
    out.height = H;
    const g = out.getContext('2d');
    let caption = '';
    const t0 = performance.now();
    window.__afterRender = (src) => {
      // The WebGL canvas is transparent (for the future overlay), so each frame starts from a backdrop.
      g.fillStyle = '#26282e';
      g.fillRect(0, 0, W, H);
      g.drawImage(src, 0, 0, W, H);
      const d = p1.director;
      const gest = p1.gestures.active.filter((x) => !x.release).map((x) => x.entry.id).join(', ') || '-';
      g.fillStyle = 'rgba(0,0,0,0.55)';
      g.fillRect(0, H - 74, W, 74);
      g.fillStyle = '#fff';
      g.font = '600 24px Segoe UI, sans-serif';
      g.fillText(caption, 18, H - 42);
      g.font = '17px Consolas, monospace';
      g.fillStyle = '#bcd';
      g.fillText(`${((performance.now() - t0) / 1000).toFixed(1).padStart(5)} s  stav: ${d.state}  základ: ${d.current?.clip.name}  gesto: ${gest}`, 18, H - 14);
    };
    const stream = out.captureStream(30);
    for (const track of p1.speech.recordStream().getAudioTracks()) stream.addTrack(track);
    const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5e6 });
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const stopped = new Promise((r) => { rec.onstop = r; });
    const at = (s, text, view, action) => ({ s, text, view, action });
    const script = [
      at(6, 'Klid: neutrální postoj, dýchání, mrkání, pohled', 'full', () => p1.setState('idle')),
      at(5, 'Pozdrav (vestoje celé tělo)', 'full', () => p1.gesture('action:greet')),
      at(6, 'Varianta klidu: váha na levé noze', 'full', () => p1.variant('stance-weight-left')),
      at(6, 'Varianta klidu: ruce sepnuté vpředu', 'full', () => p1.variant('stance-hands-front')),
      at(6, 'Varianta klidu: ruka v bok', 'full', () => p1.variant('hand-on-hip')),
      at(8, 'Poslouchá: drobná přikývnutí', 'bust', () => { p1.variant('neutral'); p1.setState('listening'); }),
      at(6, 'Přemýšlí', 'bust', () => p1.setState('thinking')),
      at(5.5, 'Mluví – otázka: náklon hlavy', 'bust', () => p1.speak('p2-question')),
      at(9.5, 'Mluví – výčet: gesto rukou', 'bust', () => p1.speak('p2-list')),
      at(5.5, 'Mluví – zápor: zavrtění hlavou', 'bust', () => p1.speak('p2-negation')),
      at(4.5, 'Mluví – nejistota: pokrčení rameny', 'bust', () => p1.speak('p2-unsure')),
      at(5, 'Značky [[action:celebrate]] a [[action:thanks]] + radost', 'bust', () => { p1.emotion('happy');
        p1.speak('p2-happy', 'Jupí, povedlo se! [[action:celebrate]] Děkuju ti moc za pomoc. [[action:thanks]]'); }),
      at(7, 'Sedá si', 'full', () => { p1.emotion('neutral'); p1.setState('sitting'); }),
      at(5, 'Vsedě: pozdrav = mávnutí (jen horní polovina)', 'bust', () => p1.gesture('action:greet')),
      at(5.5, 'Vsedě: otázka', 'bust', () => p1.speak('p2-question')),
      at(4, 'Vsedě: poděkování rukou', 'bust', () => p1.gesture('action:thanks')),
      at(5, 'Vstává', 'full', () => { p1.setState('idle'); setTimeout(() => p1.frame('full'), 2600); }),
      at(6, 'Přerušování gest bez skoků', 'bust', () => {
        p1.gesture('action:wave');
        setTimeout(() => p1.gesture('action:explain'), 700);
        setTimeout(() => p1.gesture('action:nod'), 1500);
        setTimeout(() => p1.gesture('action:shrug'), 2100);
        setTimeout(() => p1.gesture('action:shake'), 3000);
      }),
      at(7, 'Odpočívá + mluví (oznamovací věty)', 'full', () => { p1.setState('relaxed'); setTimeout(() => p1.speak('demo-cs-2'), 1200); }),
      at(4, 'Vlastní VRMA ze složky: cheer', 'full', () => { p1.setState('idle'); p1.gesture('action:celebrate'); }),
      at(4, 'Soubor hands-up.vrma jen vložený do složky (bez kódu, bez katalogu)', 'full', () => p1.gesture('action:hands-up')),
      at(4, 'Zpět do klidu', 'full', () => p1.setState('idle')),
    ];
    p1.auto(true);
    p1.look('camera');
    rec.start(1000);
    probe.reset();
    for (const step of script) {
      caption = step.text;
      p1.frame(step.view);
      step.action();
      await sleep(step.s * 1000);
      results.items.push({ step: step.text, t: +((performance.now() - t0) / 1000).toFixed(1),
        gestures: p1.gestures.log.splice(0).map((x) => x.id) });
    }
    rec.stop();
    await stopped;
    window.__afterRender = null;
    results.summary = probe.summary();
    results.mime = mime;
    const blob = new Blob(chunks, { type: 'video/webm' });
    results.videoMB = +(blob.size / 1e6).toFixed(1);
    await upload('p2-demo.webm', blob);
  } else if (kind === 'long') {
    const minutes = Number(params.get('minutes') ?? 10);
    for (let m = 0; m < minutes * 6; m += 1) {
      probe.reset();
      await sleep(10000);
      const s = p1.stats();
      results.items.push({ t: (m + 1) * 10, heapMB: s.heapMB && +s.heapMB.toFixed(1), textures: s.textures,
        geometries: s.geometries, visible: document.visibilityState, ...probe.summary() });
      if (m % 6 === 5) await capture(`long-${String(m + 1).padStart(3, '0')}`);
    }
  }
  active = false;
  await upload('results.json', JSON.stringify(results, null, 1));
  document.title = `DONE ${RUN}`;
}

export function startHarness(p1) {
  if (!params.get('test')) return;
  run(p1).catch(async (err) => {
    await upload('error.json', JSON.stringify({ error: String(err), stack: err.stack }));
  });
}
