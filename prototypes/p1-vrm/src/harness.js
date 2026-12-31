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

/**
 * Screen recording of the stage (after each render, see main.js __afterRender) plus the speech audio as
 * WebM. `overlay(g, W, H)` draws on top of every frame. stop() resolves to the video Blob.
 */
function recorder(p1, overlay) {
  const W = canvas().width;
  const H = canvas().height;
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const g = out.getContext('2d');
  window.__afterRender = (src) => {
    // The WebGL canvas is transparent (for the future overlay), so each frame starts from a backdrop.
    g.fillStyle = '#26282e';
    g.fillRect(0, 0, W, H);
    g.drawImage(src, 0, 0, W, H);
    overlay(g, W, H);
  };
  const stream = out.captureStream(30);
  for (const track of p1.speech.recordStream().getAudioTracks()) stream.addTrack(track);
  const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5e6 });
  const chunks = [];
  rec.ondataavailable = (e) => chunks.push(e.data);
  const stopped = new Promise((r) => { rec.onstop = r; });
  return {
    mime,
    start: () => rec.start(1000),
    stop: async () => {
      rec.stop();
      await stopped;
      window.__afterRender = null;
      return new Blob(chunks, { type: 'video/webm' });
    },
  };
}

function captionBar(g, W, H, title, detail) {
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.fillRect(0, H - 74, W, 74);
  g.fillStyle = '#fff';
  g.font = '600 24px Segoe UI, sans-serif';
  g.fillText(title, 18, H - 42);
  g.font = '17px Consolas, monospace';
  g.fillStyle = '#bcd';
  g.fillText(detail, 18, H - 14);
}

/** ?test=boot: what loading does second by second, also when it never finishes (diagnostics). */
async function boot(p1) {
  const t0 = performance.now();
  const snaps = [];
  for (let i = 0; i < 20; i += 1) {
    await sleep(1000);
    snaps.push({ s: Math.round((performance.now() - t0) / 1000), ready: p1.ready, status: document.getElementById('status').textContent,
      clips: p1.clipNames?.().length, chips: document.querySelectorAll('#gestures button').length, core: Boolean(p1.core),
      ws: p1.core?.ws?.readyState, ctx: p1.speech?.ctx?.state, activated: navigator.userActivation?.hasBeenActive,
      director: p1.director?.state, frames: p1.stats().fps, coreStatus: document.getElementById('core-status')?.textContent,
      // The character really moves: the head bone's rotation changes between snapshots.
      head: p1.vrm ? +p1.vrm.humanoid.getNormalizedBoneNode('head').quaternion.y.toFixed(4) : null,
      armZ: p1.vrm ? +p1.vrm.humanoid.getNormalizedBoneNode('leftUpperArm').quaternion.z.toFixed(3) : null });
  }
  await upload('results.json', JSON.stringify({ run: RUN, kind: 'boot', autoplay: params.get('note') ?? '', snaps }, null, 1));
}

async function run(p1) {
  if (params.get('test') === 'boot') return boot(p1);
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
  } else if (kind === 'calibrate') {
    // P3: Czech wLipSync profile from AIRA's voice. Train on cal-<v>-train, test on the held-out cal-<v>-test
    // (different words), for several parameter sets; the best set by test accuracy becomes the profile.
    active = false;
    const { MfccEngine, dummyProfile, nucleusFrames, consonantFrames, buildProfile } = await import('./lipsync.js');
    const engine = await MfccEngine.create();
    const RATE = 48000;
    const decode = async (name) => {
      const bytes = await (await fetch(`./speech/${name}.wav`)).arrayBuffer();
      return (await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes)).getChannelData(0);
    };
    const vowels = ['A', 'E', 'I', 'O', 'U'];
    const audio = {};
    for (const v of vowels) {
      for (const part of ['train', 'train2', 'test']) audio[`${v}-${part}`] = await decode(`cal-${v.toLowerCase()}-${part}`);
    }
    const grid = [];
    for (const sampleCount of [1024, 512]) for (const mel of [30, 24]) for (const compareMethod of [0, 1, 2]) {
      for (const useStandardization of [false, true]) grid.push({ targetSampleRate: 16000, sampleCount, melFilterBankChannels: mel, compareMethod, useStandardization });
    }
    const share = Number(params.get('share') ?? 0.55);
    const runs = [];
    const layouts = { withS: { A: 2, E: 2, I: 2, O: 2, U: 2, S: 2 }, vowelsOnly: { A: 3, E: 2, I: 2, O: 3, U: 2 } };
    for (const p of grid) {
      engine.loadProfile(dummyProfile(p));
      const frames = {};
      for (const key of Object.keys(audio)) frames[key] = engine.analyse(audio[key], RATE);
      const parts2 = ['train', 'train2'];
      const train = Object.fromEntries(vowels.map((v) => [v, parts2.flatMap((t) => nucleusFrames(frames[`${v}-${t}`], share).map((f) => f.mfcc))]));
      train.S = vowels.flatMap((v) => parts2.flatMap((t) => consonantFrames(frames[`${v}-${t}`]).map((f) => f.mfcc)));
      for (const [layout, parts] of Object.entries(layouts)) {
        const profile = buildProfile(Object.fromEntries(Object.keys(parts).map((k) => [k, train[k]])), p, parts);
        engine.loadProfile(profile);
        const confusion = {};
        let hit = 0;
        let all = 0;
        let closed = 0;
        let quiet = 0;
        for (const v of vowels) {
          const out = engine.analyse(audio[`${v}-test`], RATE);
          const got = nucleusFrames(out, share).map((f) => f.name);
          confusion[v] = Object.fromEntries([...vowels, 'S'].map((w) => [w, got.filter((g) => g === w).length]));
          hit += confusion[v][v];
          all += got.length;
          const q = consonantFrames(out);
          quiet += q.length;
          closed += q.filter((f) => f.name === 'S').length;
        }
        runs.push({ params: { ...p, layout }, testAccuracy: +(hit / all).toFixed(3), frames: all,
          consonantsClosed: layout === 'withS' ? +(closed / quiet).toFixed(3) : null, confusion, profile });
      }
    }
    runs.sort((a, b) => b.testAccuracy - a.testAccuracy);
    results.items = runs.map(({ profile, ...r }) => r);
    // The class S closes the mouth on consonants, so the best profile *with* S is kept.
    await upload('profile-best.json', JSON.stringify(runs.find((r) => r.params.layout === 'withS').profile));
  } else if (kind === 'lipsync') {
    // P3: mouth vs. what is audible, per rendered frame. Lag = shift of the audio envelope that best
    // matches the mouth openness (Pearson correlation, -150..+250 ms); positive = mouth late.
    p1.auto(false);
    p1.frame('face');
    p1.look('camera');
    const sp = p1.speech;
    const names = (params.get('names') ?? 'p2-list,p2-question,p2-negation,demo-cs,cal-a-test,cal-e-test,cal-i-test,cal-o-test,cal-u-test').split(',');
    const VIS = ['aa', 'ee', 'ih', 'oh', 'ou'];
    const EXPECT = { 'cal-a-test': 'aa', 'cal-e-test': 'ee', 'cal-i-test': 'ih', 'cal-o-test': 'oh', 'cal-u-test': 'ou' };
    for (const name of names) {
      const item = await p1.speak(name);
      const method = sp.current?.method;
      const rows = [];
      await new Promise((resolve) => {
        const tick = () => {
          const c = sp.current;
          if (!c) { resolve(); return; }
          const heard = sp.ctx.currentTime - c.start - c.delay - (sp.ctx.outputLatency || 0);
          const mouth = Object.fromEntries(VIS.map((v) => [v, p1.life.mouth.get(v)]));
          rows.push({ heard, open: VIS.reduce((s, v) => s + mouth[v], 0), mouth });
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      await sleep(400);
      const env = item.env;
      const envAt = (t) => env[Math.max(0, Math.min(env.length - 1, Math.round(t / 0.01)))];
      const corr = (lag) => {
        const xs = rows.map((r) => r.open);
        const ys = rows.map((r) => envAt(r.heard - lag));
        const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
        const my = ys.reduce((a, b) => a + b, 0) / ys.length;
        let sxy = 0; let sxx = 0; let syy = 0;
        for (let i = 0; i < xs.length; i += 1) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
        return sxy / Math.sqrt(sxx * syy || 1);
      };
      let best = { lag: 0, r: -2 };
      for (let lag = -0.15; lag <= 0.25; lag += 0.005) { const r = corr(lag); if (r > best.r) best = { lag, r }; }
      // Real pauses: quiet for at least 100 ms on both sides (not the tail of a syllable).
      const quietAround = (t) => [-0.1, -0.05, 0, 0.05, 0.1].every((d) => envAt(t + d) < 0.03);
      const pauses = rows.filter((r) => r.heard > 0.1 && quietAround(r.heard));
      const loud = rows.filter((r) => envAt(r.heard) > 0.4);
      const dominant = {};
      for (const r of loud) { const v = VIS.reduce((a, b) => (r.mouth[b] > r.mouth[a] ? b : a)); dominant[v] = (dominant[v] ?? 0) + 1; }
      results.items.push({ name, mode: method, delayMs: Math.round(sp.audioDelay * 1000),
        outputLatencyMs: Math.round((sp.ctx.outputLatency || 0) * 1000), frames: rows.length,
        lagMs: Math.round(best.lag * 1000), r: +best.r.toFixed(3), rAtZero: +corr(0).toFixed(3),
        pauseFrames: pauses.length, closedInPauses: +(pauses.filter((r) => r.open < 0.08).length / Math.max(1, pauses.length)).toFixed(3),
        dominantWhenLoud: dominant, expected: EXPECT[name] ?? null,
        correctShare: EXPECT[name] ? +((dominant[EXPECT[name]] ?? 0) / Math.max(1, loud.length)).toFixed(3) : null });
    }
  } else if (kind === 'p5') {
    // P5 with AIRA's core: streamed replies, gesture/emotion timing against the heard audio, mouth lag,
    // Stop, a new question while speaking, barge-in by voice, AIRA's own echo (must not interrupt), and a
    // live answer from the local model. Optional screen recording (&record=1) for the user.
    for (let i = 0; i < 100 && !p1.core?.connected; i += 1) await sleep(100);
    const core = p1.core;
    // The test driver reads the window title to know whether its click unlocked the audio.
    setInterval(() => { document.title = `AIRA Next · zvuk ${core?.ctx?.state}`; }, 300);
    if (!core?.connected) throw new Error('no core connection (?core=<port>&token=...)');
    p1.auto(true);
    p1.look('camera');
    p1.frame('bust');
    const ctx = core.ctx;
    let caption = '';
    const rec = params.get('record') === '1' ? recorder(p1, (g, W, H) => {
      const open = ['aa', 'ee', 'ih', 'oh', 'ou'].reduce((s, v) => s + p1.life.mouth.get(v), 0);
      const gest = p1.gestures.active.filter((x) => !x.release).map((x) => x.entry.id).join(', ') || '-';
      captionBar(g, W, H, caption, `stav: ${p1.director.state}  gesto: ${gest}  ústa: ${open.toFixed(2)}  ${core.spoken().slice(-70)}`);
    }) : null;
    rec?.start();
    // Per frame: mouth openness vs. loudness of the audio being heard now (stream timeline).
    const rows = [];
    let sampling = true;
    const sample = () => {
      if (!sampling) return;
      const heardGraph = ctx.currentTime - core.heardOffset;
      rows.push({ t: performance.now(), e: core.energyAt(heardGraph),
        open: ['aa', 'ee', 'ih', 'oh', 'ou'].reduce((s, v) => s + p1.life.mouth.get(v), 0), state: p1.director.state });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    const waitFor = async (pred, ms) => { const end = performance.now() + ms; while (performance.now() < end) { if (pred()) return true; await sleep(50); } return false; };
    const ended = () => core.log.some((x) => x.ev === 'speech.ended' && x.t > core.lastSend);
    const say = (text) => { core.lastSend = performance.now(); core.say(text); };
    const only = params.get('steps')?.split(',').map(Number); // e.g. &steps=1,2
    let stepNo = 0;
    const step = async (label, fn) => {
      stepNo += 1;
      if (only && !only.includes(stepNo)) return;
      caption = label;
      core.mark('step', { label });
      probe.reset();
      await fn();
      results.items.push({ step: label, ...probe.summary() });
    };

    // Audio locked by the browser (normal Edge, no autoplay switch): the reply is streamed while the page
    // waits for a gesture; the test driver clicks once. Everything queued must then play, nothing dropped.
    await step('Odemčení zvuku prvním kliknutím (fronta)', async () => {
      results.audioAtStart = ctx.state;
      say('SCRIPT:[[action:wave]] Ahoj, tohle jsem řekla ještě předtím, než jsi klikl. Teď to slyšíš celé, nic se neztratilo.');
      await waitFor(() => core.log.some((x) => x.ev === 'speech.end' && x.t > core.lastSend), 15000);
      results.queuedBeforeClick = core.pending.length;
      await waitFor(() => core.audioOn, 60000); // the driver's click
      results.unlockedAfterMs = Math.round(performance.now() - core.lastSend);
      await waitFor(ended, 30000);
      const ends = core.log.filter((x) => x.ev === 'speech.end' && x.t > core.lastSend);
      results.unlockCheck = ends.map((e) => ({ seq: e.seq, bytes: e.bytes, played: core.receivedBySeq?.get(e.seq) ?? 0,
        heard: core.log.some((x) => x.ev === 'sentence.heard' && x.seq === e.seq) }));
      await sleep(800);
    });
    await step('Skript: pozdrav, gesto a emoce v proudu', async () => {
      say('SCRIPT:[[action:wave]] Ahoj, jsem Aira a moc ráda tě vidím. [[emotion:happy]] Dnes ti můžu pomoct se třemi věcmi: s plánem, s nápady a s připomínkami. Co bys chtěl udělat jako první?');
      await waitFor(ended, 30000);
      await sleep(1200);
    });
    await step('Skript: výčet a zápor', async () => {
      say('SCRIPT:Ne, tohle bych radši nedělala. [[action:nod]] Zkusme to jinak: nejdřív si sepíšeme cíle, potom vybereme jeden a nakonec ho rozdělíme na malé kroky. [[emotion:surprised]] To zní jako plán, že ano?');
      await waitFor(ended, 30000);
      await sleep(1200);
    });
    await step('Stop uprostřed řeči', async () => {
      say('SCRIPT:Teď ti budu dlouho vyprávět o tom, jak funguje moje paměť, jak si pamatuji tvoje oblíbené věci a proč je pro mě důležité, aby všechno zůstalo jen u tebe v počítači. Je to docela dlouhé povídání, takže mě klidně přeruš.');
      await waitFor(() => core.log.some((x) => x.ev === 'sentence.heard' && x.t > core.lastSend), 15000);
      await sleep(2200);
      core.mark('stop.at');
      core.stop();
      await sleep(2500);
    });
    await step('Nová otázka během řeči', async () => {
      say('SCRIPT:Tohle je první odpověď, která bude docela dlouhá, protože chci ukázat, co se stane, když se mezitím zeptáš na něco jiného a já mám okamžitě přestat.');
      await waitFor(() => core.log.some((x) => x.ev === 'sentence.heard' && x.t > core.lastSend), 15000);
      await sleep(1800);
      say('SCRIPT:[[action:nod]] Jasně, nová otázka má přednost. Odpovídám hned.');
      await waitFor(ended, 30000);
      await sleep(1000);
    });
    // Test microphone: a decoded speech file, optionally mixed with AIRA's own output (simulated echo).
    const decode = async (name) => ctx.decodeAudioData(await (await fetch(`./speech/${name}.wav`)).arrayBuffer());
    // The "user" interrupts with a continuous sentence (p2-list starts without a pause).
    const userVoice = await decode(params.get('userVoice') ?? 'p2-list');
    const micMix = ctx.createGain();
    await core.startMic({ source: micMix });
    // Echo: what is left of AIRA's own voice in the microphone. Default 0.06 (about -24 dB) = what the
    // browser's echo cancellation typically leaves; &echo=0.25 = no echo cancellation at all.
    await step(`Ozvěna vlastního hlasu ×${params.get('echo') ?? 0.06} (nesmí přerušit)`, async () => {
      const echo = ctx.createGain();
      echo.gain.value = Number(params.get('echo') ?? 0.06);
      p1.speech.output().delay.connect(echo).connect(micMix); // what the speakers play, leaking into the mic
      say('SCRIPT:Teď mluvím a můj hlas se trochu vrací do mikrofonu, jako když hraju z reproduktorů. To mě nesmí přerušit, protože to nejsi ty, ale já sama.');
      await waitFor(ended, 30000);
      echo.disconnect();
      await sleep(1000);
    });
    await step('Barge-in hlasem během řeči', async () => {
      say('SCRIPT:Povím ti teď něco delšího o počasí na příští týden, o tom, kdy bude pršet, kdy bude svítit slunce a kdy se vyplatí vzít si deštník, protože to bude docela proměnlivé.');
      await waitFor(() => core.log.some((x) => x.ev === 'sentence.heard' && x.t > core.lastSend), 15000);
      await sleep(1500);
      core.mark('user.voice.start');
      const src = ctx.createBufferSource();
      src.buffer = userVoice;
      src.connect(micMix);
      src.start();
      // The core transcribes it and the local model answers (live).
      await waitFor(() => core.log.some((x) => x.ev === 'transcript' && x.t > core.lastSend), 20000);
      core.lastSend = performance.now();
      await waitFor(ended, 60000);
      await sleep(1000);
    });
    core.stopMic();
    await step('Živá odpověď modelu', async () => {
      say(params.get('ask') ?? 'Ahoj Airo! Zamávej mi a ve dvou krátkých větách mi řekni, co dnes umíš. Na konci se mě na něco zeptej.');
      await waitFor(ended, 90000);
      await sleep(1500);
    });
    sampling = false;
    if (rec) {
      const blob = await rec.stop();
      results.videoMB = +(blob.size / 1e6).toFixed(1);
      await upload('p5-demo.webm', blob);
    }
    // Mouth lag against the streamed audio (Pearson, -150..+250 ms; positive = mouth late).
    const lagOf = (from, to) => {
      const part = rows.filter((r) => r.t >= from && r.t <= to);
      const at = (t) => { // loudness of the frame closest to time t (binary search; rows are in time order)
        let lo = 0;
        let hi = part.length - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (part[mid].t < t) lo = mid + 1; else hi = mid; }
        return part[lo].e;
      };
      let best = { lag: 0, r: -2 };
      for (let lag = -150; lag <= 250; lag += 10) {
        const xs = part.map((r) => r.open);
        const ys = part.map((r) => at(r.t - lag));
        const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
        const my = ys.reduce((a, b) => a + b, 0) / ys.length;
        let sxy = 0; let sxx = 0; let syy = 0;
        for (let i = 0; i < xs.length; i += 1) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
        const r = sxy / Math.sqrt(sxx * syy || 1);
        if (r > best.r) best = { lag, r: +r.toFixed(3) };
      }
      return best;
    };
    const steps = core.log.filter((x) => x.ev === 'step');
    results.mouth = steps.map((s, i) => ({ step: s.label, ...lagOf(s.t, steps[i + 1]?.t ?? performance.now()) }));
    results.coreLog = core.log;
    results.directorLog = p1.director.log.filter((x) => x.run || x.clip);
    results.states = rows.reduce((acc, r) => { if (!acc.length || acc.at(-1).state !== r.state) acc.push({ t: +r.t.toFixed(0), state: r.state }); return acc; }, []);
  } else if (kind === 'conv') {
    // Conversation quality suite with the live model: body actions, gestures, interruptions (text and
    // voice), stop command, pause inside an utterance, short answers, internet and file tools, a failing
    // tool, context after an interruption, greeting only once. Raw texts go to the results for review.
    for (let i = 0; i < 100 && !p1.core?.connected; i += 1) await sleep(100);
    const core = p1.core;
    setInterval(() => { document.title = `AIRA Next · zvuk ${core?.ctx?.state}`; }, 300);
    if (!core?.connected) throw new Error('no core connection');
    for (let i = 0; i < 600 && !core.audioOn; i += 1) await sleep(100); // the driver's click
    p1.auto(true);
    p1.frame('full');
    const ctx = core.ctx;
    core.onApproval = (m, answer) => { core.mark('approved', { action: m.action }); setTimeout(() => answer(true), 300); };
    const waitFor = async (pred, ms) => { const end = performance.now() + ms; while (performance.now() < end) { if (pred()) return true; await sleep(50); } return false; };
    const since = (t, ev) => core.log.filter((x) => x.ev === ev && x.t > t);
    const decode = async (name) => ctx.decodeAudioData(await (await fetch(`./speech/${name}.wav`)).arrayBuffer());
    const micMix = ctx.createGain();
    await core.startMic({ source: micMix });
    const echo = ctx.createGain(); // what is left of AIRA's voice in the microphone after echo cancellation
    echo.gain.value = Number(params.get('echo') ?? 0.06);
    p1.speech.output().delay.connect(echo).connect(micMix);
    const speak = async (name) => {
      const src = ctx.createBufferSource();
      src.buffer = await decode(name);
      src.connect(micMix);
      core.mark('user.voice', { name, s: +src.buffer.duration.toFixed(2) });
      src.start();
      return src.buffer.duration;
    };
    /** Waits until the turn started at t0 is answered and heard to the end (or stopped). */
    const settle = async (t0, ms = 120000) => {
      // The interrupted reply ends with a cancelled chat.done; the answer to the interruption comes after it.
      const answered = () => since(t0, 'chat.done').filter((x) => !x.cancelled);
      await waitFor(() => answered().length, ms);
      const tDone = answered().at(-1)?.t ?? performance.now();
      await waitFor(() => since(tDone, 'speech.ended').length || (!core.speakingSince && !core.sentences.length
        && performance.now() - tDone > 2500), 90000);
      await sleep(1200);
    };
    const firstHeard = (t0) => waitFor(() => since(t0, 'sentence.heard').length, 60000);
    const report = (n, name, t0, extra = {}) => {
      const L = core.log.filter((x) => x.t > t0);
      const done = L.filter((x) => x.ev === 'chat.done');
      const heard = L.find((x) => x.ev === 'sentence.heard');
      const item = { n, name, ...extra,
        transcripts: L.filter((x) => x.ev === 'transcript').map((x) => x.text),
        replies: done.map((x) => ({ text: x.text, cancelled: x.cancelled })),
        heard: L.filter((x) => x.ev === 'sentence.heard').map((x) => x.text),
        firstAudioMs: heard ? Math.round(heard.t - t0) : null,
        tools: L.filter((x) => x.ev === 'tool').map((x) => `${x.tool}:${x.phase}`),
        avatar: L.filter((x) => x.ev === 'avatar.command' || x.ev === 'avatar.start' || x.ev === 'posture').map((x) => `${x.ev}:${x.action ?? x.posture}${x.ok === false ? `(ne: ${x.message})` : ''}`),
        cues: L.filter((x) => x.ev === 'cues').flatMap((x) => x.tags).filter((t) => !t.startsWith('sentence')),
        emotions: L.filter((x) => x.ev === 'emotion' && x.value !== 'neutral').map((x) => x.value),
        flushes: L.filter((x) => x.ev === 'flush').length, barges: L.filter((x) => x.ev === 'barge').map((x) => x.stopMs),
        states: L.filter((x) => x.ev === 'core.state').map((x) => x.state + (x.stopped ? '(stop)' : '')),
        approvals: L.filter((x) => x.ev === 'approved').map((x) => x.action),
        directorRuns: p1.director.log.filter((x) => x.run && x.t * 1000 > t0).map((x) => x.run) };
      results.items.push(item);
      core.mark('case.done', { n });
      return item;
    };
    const ask = async (n, name, text, opts = {}) => {
      const t0 = performance.now();
      core.mark('case', { n, name });
      core.say(text);
      await settle(t0);
      return report(n, name, t0, { input: text, ...opts });
    };
    /** Long reply, then after `afterMs` of hearing it: `interrupt()` (a new message, voice, stop). */
    const interrupted = async (n, name, first, afterMs, interrupt, label) => {
      const t0 = performance.now();
      core.mark('case', { n, name });
      core.say(first);
      await firstHeard(t0);
      await sleep(afterMs);
      const tI = performance.now();
      core.mark('interrupt.at');
      await interrupt();
      const silent = await waitFor(() => since(tI, 'flush').length, 6000);
      const silenceMs = silent ? Math.round(since(tI, 'flush')[0].t - tI) : null;
      await settle(tI);
      return report(n, name, t0, { input: first, interruptedBy: label, silenceAfterMs: silenceMs });
    };

    await ask(1, 'Pozdrav a gesta během řeči', 'Ahoj Airo, jak se dneska máš?');
    await ask(2, 'Tanec (akce těla)', 'Zatanči mi.');
    await sleep(6000); // let the dance finish
    await ask(3, 'Jednoduchá otázka = krátká odpověď', 'Kolik je dvakrát sedm?');
    await interrupted(4, 'Přerušení uprostřed věty (text)', 'Vysvětli mi podrobně, jak funguje fotosyntéza.', 2500,
      async () => core.say('A proč jsou vlastně listy zelené?'), 'A proč jsou vlastně listy zelené?');
    await interrupted(5, 'Změna tématu během odpovědi', 'Vyprávěj mi dlouze o historii Prahy.', 2500,
      async () => core.say('Nech to být, doporuč mi radši nějaký dobrý film.'), 'Nech to být, doporuč mi radši nějaký dobrý film.');
    {
      const t0 = performance.now();
      core.mark('case', { n: 6, name: 'Přestaň mluvit (hlasem)' });
      core.say('Popiš mi podrobně, jak se doma peče kváskový chleba.');
      await firstHeard(t0);
      await sleep(2500);
      const tI = performance.now();
      await speak('conv-stop');
      await waitFor(() => since(tI, 'transcript').length, 20000);
      const tT = performance.now();
      await sleep(6000); // nothing new may start
      const after = core.log.filter((x) => x.t > tT);
      report(6, 'Přestaň mluvit (hlasem)', t0, { input: 'Popiš mi podrobně, jak se doma peče kváskový chleba.', interruptedBy: 'hlas: Přestaň mluvit.',
        silenceAfterMs: since(tI, 'flush')[0] ? Math.round(since(tI, 'flush')[0].t - tI) : null,
        newReplyAfterStop: after.some((x) => x.ev === 'sentence.heard' || (x.ev === 'core.state' && x.state === 'thinking')) });
    }
    await interrupted(7, 'Uživatel mluví během řeči (hlasem)', 'Řekni mi něco o elektromobilech.', 2500,
      async () => { await speak('conv-barge'); }, 'hlas: Počkej, a kolik to vlastně stojí?');
    await ask(8, 'Kontext po přerušení', 'Na co jsem se tě ptal, než jsem tě přerušil?');
    {
      const t0 = performance.now();
      core.mark('case', { n: 9, name: 'Dlouhá pauza uprostřed věty (hlasem)' });
      await speak('conv-pause');
      await waitFor(() => since(t0, 'chat.done').length, 120000);
      await settle(t0);
      report(9, 'Dlouhá pauza uprostřed věty (hlasem)', t0, { input: 'hlas: Chtěla bych vědět, jestli … (1,3 s) … zítra v Praze bude pršet.' });
    }
    await ask(10, 'Aktuální informace (internet)', 'Jaké jsou dnes hlavní zprávy v Česku? Stačí dvě.');
    await ask(11, 'Použití nástroje (soubor)', 'Vytvoř mi v pracovní složce soubor nakup.txt se seznamem: mléko, chleba, máslo.');
    await ask(12, 'Nástroj selže', 'Přečti mi stránku http://192.168.1.1/ a řekni mi, co na ní je.');
    await ask(13, 'Pohyb, který tělo neumí', 'Udělej salto dozadu.');
    await ask(14, 'Sednout si a mluvit vsedě', 'Sedni si, chvíli si odpočineš. Co máš ráda?');
    await sleep(2000);
    results.finalState = p1.director.state;
    core.stopMic();
    results.coreLog = core.log;
  } else if (kind === 'voice') {
    // A continuous spoken conversation (test microphone, user utterances spoken by Pocket TTS, AIRA's own echo
    // ×0.06): questions, a barge-in during a long answer, context, body movements, an open request, "Přestaň
    // mluvit", identity. Run the core with -VerifySpeech: it records word by word what reached the speaker.
    for (let i = 0; i < 100 && !p1.core?.connected; i += 1) await sleep(100);
    const core = p1.core;
    setInterval(() => { document.title = `AIRA Next · zvuk ${core?.ctx?.state}`; }, 300);
    if (!core?.connected) throw new Error('no core connection');
    for (let i = 0; i < 600 && !core.audioOn; i += 1) await sleep(100);
    p1.auto(true);
    p1.frame('full');
    const ctx = core.ctx;
    const waitFor = async (pred, ms) => { const end = performance.now() + ms; while (performance.now() < end) { if (pred()) return true; await sleep(50); } return false; };
    const since = (t, ev) => core.log.filter((x) => x.ev === ev && x.t > t);
    const micMix = ctx.createGain();
    await core.startMic({ source: micMix });
    const echo = ctx.createGain();
    echo.gain.value = Number(params.get('echo') ?? 0.06);
    p1.speech.output().delay.connect(echo).connect(micMix);
    const speak = async (name) => {
      const src = ctx.createBufferSource();
      src.buffer = await ctx.decodeAudioData(await (await fetch(`./speech/${name}.wav`)).arrayBuffer());
      src.connect(micMix);
      core.mark('user.voice', { name });
      src.start();
    };
    const quiet = async (t0) => {
      // Answered (a reply that was not cancelled) and its speech finished as the CORE reports it (turn.state
      // idle). The window's own "speech.ended" also fires in a short gap between two sentences while the voice
      // is still synthesising the next one; the first run took that for the end and talked into the answer.
      await waitFor(() => since(t0, 'chat.done').some((x) => !x.cancelled), 120000);
      const tDone = since(t0, 'chat.done').filter((x) => !x.cancelled).at(-1)?.t ?? performance.now();
      const turnId = since(t0, 'chat.done').filter((x) => !x.cancelled).at(-1)?.turnId;
      await waitFor(() => (core.log.some((x) => x.ev === 'core.state' && x.state === 'idle' && x.turnId === turnId)
        || performance.now() - tDone > 30000) && !core.speakingSince && !core.sentences.length, 120000);
      core.mark('quiet', { turnId });
      await sleep(1500);
    };
    const record = (n, name, t0, extra = {}) => {
      const L = core.log.filter((x) => x.t > t0);
      results.items.push({ n, name, ...extra,
        transcripts: L.filter((x) => x.ev === 'transcript').map((x) => x.text),
        replies: L.filter((x) => x.ev === 'chat.done').map((x) => ({ text: x.text, cancelled: x.cancelled })),
        heard: L.filter((x) => x.ev === 'sentence.heard').map((x) => x.text),
        avatar: L.filter((x) => x.ev.startsWith('avatar.') || x.ev === 'posture').map((x) => `${x.ev}:${x.action ?? x.posture ?? ''}${x.detail ? `(${x.detail})` : ''}${x.message ? `(${x.message})` : ''}`),
        tools: L.filter((x) => x.ev === 'tool').map((x) => `${x.tool}:${x.phase}`),
        flushes: L.filter((x) => x.ev === 'flush').length, barges: L.filter((x) => x.ev === 'barge').map((x) => x.stopMs),
        stateAfter: p1.director.state, posture: core.posture ?? null });
    };
    const turn = async (n, name, clip) => {
      const t0 = performance.now();
      core.mark('case', { n, name });
      await speak(clip);
      await quiet(t0);
      record(n, name, t0, { clip });
    };
    const bargeTurn = async (n, name, clip, afterMs, second) => {
      const t0 = performance.now();
      core.mark('case', { n, name });
      await speak(clip);
      await waitFor(() => since(t0, 'sentence.heard').length, 60000);
      await sleep(afterMs);
      const tI = performance.now();
      await speak(second);
      const silent = await waitFor(() => since(tI, 'flush').length, 8000);
      const extra = { clip, interruptedBy: second, silenceAfterMs: silent ? Math.round(since(tI, 'flush')[0].t - tI) : null };
      if (second === 'v09-stop') {
        await waitFor(() => since(tI, 'transcript').length, 20000);
        const tT = performance.now();
        await sleep(7000);
        extra.newReplyAfterStop = core.log.some((x) => x.t > tT && (x.ev === 'sentence.heard' || (x.ev === 'core.state' && x.state === 'thinking')));
      } else {
        await quiet(tI);
      }
      record(n, name, t0, extra);
    };
    const t00 = performance.now();
    if (params.get('script') === 'agent') {
      // Agent tasks typed in the window (2026-11-27 rework): music really playing, surprise, search, page reading,
      // a failing tool. Music is confirmed only by the audio element's "playing" event in this page.
      const tasks = ['Najdi mi nějakou hudbu.', 'Vypni hudbu.', 'Pusť mi něco na pozadí.', 'Vypni to.', 'Překvap mě.',
        'Najdi mi něco zajímavého.', 'Otevři stránku https://cs.wikipedia.org/wiki/Olomouc a řekni mi, kolik má Olomouc obyvatel.',
        'Přečti mi stránku http://192.168.1.1/.'];
      for (const [i, text] of tasks.entries()) {
        const t0 = performance.now();
        core.mark('case', { n: i + 1, name: text });
        core.say(text);
        await quiet(t0);
        record(i + 1, text, t0, {
          music: core.log.filter((x) => x.t > t0 && x.ev.startsWith('music.')).map((x) => `${x.ev}:${x.name ?? x.error ?? ''}${x.tried ? ' [' + x.tried.join('; ') + ']' : ''}`),
          musicPlayingNow: Boolean(core.music && !core.music.audio.paused), musicName: core.music?.name ?? null,
          dancePlayed: p1.director.log.filter((x) => x.run && String(x.run).startsWith('dance') && x.t * 1000 > t0).map((x) => x.run) });
        await sleep(i === 0 || i === 2 ? 6000 : 2000); // let the music play a while
      }
      results.minutes = +((performance.now() - t00) / 60000).toFixed(1);
      core.stopMic();
      results.coreLog = core.log;
    } else if (params.get('script') === 'moves') {
      // Dance commands said naturally, from standing and from sitting, and sitting itself (2026-11-19 fix).
      const moves = [['Zatanči (stojí)', 'm1-dance', 9000], ['Sedni si', 'm2-sit', 3000], ['Pojď si zatancovat (sedí)', 'm3-dance-sit', 12000],
        ['Rozjeď nějaký tanec', 'm4-rozjed', 9000], ['Zatancuj mi', 'm5-zatancuj', 9000], ['Začni tančit', 'm6-zacni', 9000]];
      for (const [i, [name, clip, after]] of moves.entries()) {
        const postureBefore = core.posture ?? (p1.director.state === 'sitting' ? 'sitting' : 'standing');
        await turn(i + 1, name, clip);
        results.items.at(-1).postureBefore = postureBefore;
        results.items.at(-1).dancePlayed = p1.director.log.filter((x) => x.run && String(x.run).startsWith('dance')
          && x.t * 1000 > (core.log.filter((y) => y.ev === 'case' && y.n === i + 1).at(-1)?.t ?? 0)).map((x) => x.run);
        await sleep(after);
      }
      results.minutes = +((performance.now() - t00) / 60000).toFixed(1);
      core.stopMic();
      results.coreLog = core.log;
      results.directorLog = p1.director.log.filter((x) => x.run || x.clip);
    } else {
    await turn(1, 'Pozdrav', 'v01-hello');
    await turn(2, 'Doporučení', 'v02-evening');
    await bargeTurn(3, 'Dlouhá odpověď přerušená hlasem', 'v03-rainbow', 4000, 'v04-barge');
    await turn(4, 'Kontext po přerušení', 'v05-context');
    await turn(5, 'Sednout si', 'v06-sit');
    await sleep(2000);
    await turn(6, 'Zatančit (vsedě: nejdřív vstát)', 'v07-dance');
    await sleep(8000);
    await bargeTurn(7, 'Otevřený požadavek + Přestaň mluvit', 'v08-tell', 3000, 'v09-stop');
    await turn(8, 'Vstát a protáhnout se', 'v10-stand');
    await sleep(5000);
    await turn(9, 'Identita', 'v11-ai');
    await turn(10, 'Najdi něco zajímavého', 'v12-space');
    results.minutes = +((performance.now() - t00) / 60000).toFixed(1);
    core.stopMic();
    results.coreLog = core.log;
    results.directorLog = p1.director.log.filter((x) => x.run || x.clip);
    }
  } else if (kind === 'p5long') {
    // Long run with the core: every ~40 s a streamed reply (some stopped, some interrupted by a new
    // question), idle in between. Per minute: memory, frame rate, snaps, audio gaps, connection.
    for (let i = 0; i < 100 && !p1.core?.connected; i += 1) await sleep(100);
    const core = p1.core;
    if (!core?.connected) throw new Error('no core connection');
    setInterval(() => { document.title = `AIRA Next · zvuk ${core.ctx.state}`; }, 300);
    for (let i = 0; i < 600 && !core.audioOn; i += 1) await sleep(100); // the driver's click
    p1.auto(true);
    p1.frame('bust');
    const minutes = Number(params.get('minutes') ?? 15);
    const replies = [
      'SCRIPT:[[action:wave]] Ahoj, jsem tu pořád. [[emotion:happy]] Jak se ti daří? Máš na dnešek nějaký plán?',
      'SCRIPT:Nejdřív si dáme kafe, potom projdeme poštu a nakonec si naplánujeme odpoledne. To zní dobře, ne?',
      'SCRIPT:Ne, tohle bych nedělala. [[action:nod]] Zkusme to radši jinak a pořádně si to rozmysleme.',
      'SCRIPT:Tohle je delší povídání o tom, jak dlouhý běh ověřuje, že paměť neroste a že spojení vydrží celé hodiny bez výpadku.',
    ];
    const t0 = performance.now();
    let n = 0;
    let lastLog = 0;
    probe.reset();
    while (performance.now() - t0 < minutes * 60000) {
      core.say(replies[n % replies.length]);
      const variant = n % 5;
      if (variant === 3) { await sleep(2500); core.stop(); }
      if (variant === 4) { await sleep(2500); core.say('SCRIPT:[[action:nod]] Jasně, nová otázka má přednost.'); }
      n += 1;
      await sleep(40000);
      const min = Math.floor((performance.now() - t0) / 60000);
      if (min > lastLog) {
        lastLog = min;
        const s = p1.stats();
        const L = core.log;
        results.items.push({ minute: min, replies: n, heapMB: s.heapMB && +s.heapMB.toFixed(1), textures: s.textures,
          geometries: s.geometries, underruns: L.filter((x) => x.ev === 'underrun').length,
          disconnects: L.filter((x) => x.ev === 'disconnected').length, errors: L.filter((x) => x.ev === 'error').length,
          sentencesHeard: L.filter((x) => x.ev === 'sentence.heard').length, audio: core.ctx.state, ws: core.ws?.readyState,
          sources: core.sources.length, pending: core.pending.length, timers: core.timers.size, ...probe.summary() });
        probe.reset();
        await capture(`long-${String(min).padStart(3, '0')}`);
      }
    }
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
    let caption = '';
    const t0 = performance.now();
    const rec = recorder(p1, (g, W, H) => {
      const d = p1.director;
      const gest = p1.gestures.active.filter((x) => !x.release).map((x) => x.entry.id).join(', ') || '-';
      captionBar(g, W, H, caption,
        `${((performance.now() - t0) / 1000).toFixed(1).padStart(5)} s  stav: ${d.state}  základ: ${d.current?.clip.name}  gesto: ${gest}`);
    });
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
    rec.start();
    probe.reset();
    for (const step of script) {
      caption = step.text;
      p1.frame(step.view);
      step.action();
      await sleep(step.s * 1000);
      results.items.push({ step: step.text, t: +((performance.now() - t0) / 1000).toFixed(1),
        gestures: p1.gestures.log.splice(0).map((x) => x.id) });
    }
    const blob = await rec.stop();
    results.summary = probe.summary();
    results.mime = rec.mime;
    results.videoMB = +(blob.size / 1e6).toFixed(1);
    await upload('p2-demo.webm', blob);
  } else if (kind === 'voices') {
    // Architecture 6.4a: lip-sync profile per engine + language; a voice without one falls back to RMS.
    const sp = p1.speech;
    for (const [engine, lang, want] of [['pocket', 'cs', 'wlipsync'], ['qwen', 'en', 'rms'], ['xtts', 'cs', 'rms']]) {
      await sp.play('demo-cs-3', { engine, lang });
      results.items.push({ voice: `${engine}-${lang}`, method: sp.current?.method, want, ok: sp.current?.method === want });
      sp.stop();
    }
    results.ok = results.items.every((x) => x.ok);
  } else if (kind === 'lipvideo') {
    // P3 recording for the user and for the end-to-end lag measurement (video-lag.html): face close-up,
    // each sentence spoken with wLipSync and then with the RMS fallback. Top left: white bar = mouth
    // openness as rendered in this frame (read back from the video by the analysis page).
    p1.auto(false);
    p1.look('camera');
    p1.setState('listening');
    await sleep(1500);
    p1.frame('face');
    const sp = p1.speech;
    let caption = '';
    const rec = recorder(p1, (g, W, H) => {
      const open = ['aa', 'ee', 'ih', 'oh', 'ou'].reduce((s, v) => s + p1.life.mouth.get(v), 0);
      const shape = ['aa', 'ee', 'ih', 'oh', 'ou'].reduce((a, b) => (p1.life.mouth.get(b) > p1.life.mouth.get(a) ? b : a));
      g.fillStyle = '#000';
      g.fillRect(0, 0, 420, 18);
      g.fillStyle = '#fff';
      g.fillRect(0, 0, Math.round(Math.min(1, open / 0.62) * 400), 18);
      captionBar(g, W, H, caption, `režim: ${sp.mode}   tvar: ${open > 0.05 ? shape : '–'}   otevření: ${open.toFixed(2)}`);
    });
    const names = ['demo-cs', 'p2-question', 'p2-list', 'cal-a-test', 'cal-e-test', 'cal-i-test', 'cal-o-test', 'cal-u-test'];
    const marks = [];
    let shot = 0;
    rec.start();
    const t0 = performance.now();
    for (const mode of ['wlipsync', 'rms']) {
      sp.mode = mode;
      for (const name of names) {
        caption = `${mode === 'wlipsync' ? 'wLipSync, český profil' : 'RMS (záloha)'} – ${name}`;
        const from = (performance.now() - t0) / 1000;
        const item = await p1.speak(name);
        const end = performance.now() + item.buffer.duration * 1000 + 900;
        // Mouth stills for the single-vowel test sentences (every 250 ms).
        let best = { open: -1 };
        while (name.startsWith('cal-') && performance.now() < end - 900) {
          await sleep(250);
          await capture(`f${String(shot++).padStart(3, '0')}-${mode}_${name.slice(4, 5)}-x`);
          const open = ['aa', 'ee', 'ih', 'oh', 'ou'].reduce((s, v) => s + p1.life.mouth.get(v), 0);
          if (open > best.open) best = { open, img: p1.capture() };
        }
        // The widest mouth of each single-vowel sentence (vowel gallery for the report).
        if (best.img) await upload(`best-${mode}-${name.slice(4, 5)}.jpg`, best.img);
        await sleep(Math.max(0, end - performance.now()));
        marks.push({ mode, name, from: +from.toFixed(2), to: +((performance.now() - t0) / 1000).toFixed(2) });
      }
    }
    const blob = await rec.stop();
    results.items = marks;
    results.videoMB = +(blob.size / 1e6).toFixed(1);
    await upload('p3-lipsync.webm', blob);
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
