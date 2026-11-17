// Real-time test harness (?test=clips|transitions|long[&minutes=N]).
// Runs in a visible browser tab at normal speed, measures every frame and uploads results and
// frame captures to the local server (POST /p1-log/<run>/<file>), which stores them under
// AIRA-Next-data/test-runs/<run>/.
import * as THREE from 'three';

const params = new URLSearchParams(location.search);
const RUN = `${params.get('test')}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const deg = THREE.MathUtils.radToDeg;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

async function upload(name, body) {
  await fetch(`/p1-log/${RUN}/${name}`, { method: 'POST', body });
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
      wristTwist: 0, snap: 0, tieInside: 0, tieFloating: 0, skirtInThigh: 0 };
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
