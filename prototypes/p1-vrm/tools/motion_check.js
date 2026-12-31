// How human the movement is, measured on any character: await (await import('/tools/motion_check.js')).check(window)
// Simulated at 60 frames/s, so it does not depend on the computer. For every scene:
//  jolt  = the hardest change of angular speed of any body bone in one frame (deg/s per frame), a visible jerk above ~40
//  stops = share of the time in which the whole body stands still in the middle of a movement
//  slide = how far the feet slide on the ground (cm)
const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  'leftUpperLeg', 'leftLowerLeg', 'rightUpperLeg', 'rightLowerLeg'];
const DEG = 180 / Math.PI;

export async function check(w, moves) {
  const p = w.__p1;
  const { life, director: d, vrm } = p;
  const random = w.Math.random;
  let seed = 7;
  w.Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const V = vrm.scene.position.constructor;
  const nodes = BONES.map((b) => vrm.humanoid.getNormalizedBoneNode(b)).filter(Boolean);
  const foot = ['leftFoot', 'rightFoot'].map((b) => vrm.humanoid.getRawBoneNode(b));
  const out = {};
  const scene = async (name, seconds, each) => {
    let last = nodes.map((n) => n.quaternion.clone());
    let speeds = null;
    let jolt = 0; let where = ''; let still = 0; let slide = 0; let n = 0;
    let feet = null;
    for (let i = 0; i < seconds * 60; i += 1) {
      each?.(i / 60);
      p.advance(1);
      const now = nodes.map((b, k) => {
        const q = b.quaternion.clone();
        const v = last[k].clone().invert().multiply(q);
        const a = 2 * Math.atan2(Math.hypot(v.x, v.y, v.z), Math.abs(v.w)) * DEG * 60;
        const l = Math.hypot(v.x, v.y, v.z) || 1;
        last[k] = q;
        return new V(v.x, v.y, v.z).multiplyScalar(Math.sign(v.w || 1) * a / l);
      });
      if (speeds) now.forEach((v, k) => { const j = v.distanceTo(speeds[k]); if (j > jolt) { jolt = j; where = `${BONES[k]} @${(i / 60).toFixed(2)}`; } });
      speeds = now;
      if (Math.max(...now.map((v) => v.length())) < 6) still += 1;
      const at = foot.map((f) => f.getWorldPosition(new V()));
      if (feet) slide += Math.min(...at.map((a, k) => Math.hypot(a.x - feet[k].x, a.z - feet[k].z))) * 100; // the foot that stands
      feet = at;
      n += 1;
    }
    out[name] = { jolt: +jolt.toFixed(1), where, stops: +(still / n).toFixed(2), slide: +slide.toFixed(1) };
    await new Promise((r) => { setTimeout(r); });
  };
  d.auto = false;
  life.lookMode = 'camera';
  life.autoBlink = false;
  p.advance(120);
  await scene('stand 30 s', 30);
  for (const id of ['stance-weight-left', 'stance-hands-front', 'hand-on-hip', 'neutral']) {
    await scene(`stance ${id}`, 3, (t) => { if (!t) p.variant(id); });
  }
  await scene('stance interrupted', 3, (t) => { if (!t) p.variant('stance-hands-front'); if (Math.abs(t - 0.6) < 0.001) p.variant('neutral'); });
  for (const id of moves ?? p.catalog.entries.filter((e) => /^moves:/.test(e.source)).map((e) => e.id)) {
    const e = p.catalog.get(id);
    if (!e?.clip) { out[id] = 'no clip'; continue; }
    await scene(id, e.clip.duration + 1.5, (t) => { if (!t) d.run(e); });
  }
  const { SCENES } = await import('/src/catalog.js');
  d.auto = true;
  for (const [i, parts] of SCENES.entries()) {
    await scene(`scene ${i}: ${parts.map(([id]) => id).join(' + ')}`, 24, (t) => { d.idleTime = 0; d.variantTimer = 0; if (!t) d.scene = { parts, next: 0, wait: 0, mirror: i % 2 === 1 }; });
  }
  d.auto = false;
  for (const tag of ['action:nod', 'action:shake', 'action:shrug', 'action:explain']) await scene(tag, 3, (t) => { if (!t) d.gesture(tag); });
  await scene('turn 78', 2, (t) => { const k = Math.min(1, t / 0.835); p.turn(78 * k * k * (3 - 2 * k)); });
  await scene('turn back', 2, (t) => { const k = Math.min(1, t / 0.835); p.turn(78 * (1 - k * k * (3 - 2 * k))); });
  life.lookMode = 'cursor';
  await scene('looks aside', 3, (t) => p.pointer(t < 1.5 ? 0.9 : -0.9, 0.1));
  w.Math.random = random;
  d.auto = true;
  return out;
}
