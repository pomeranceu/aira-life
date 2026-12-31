// Does her skirt go through her legs? In the page's console:
//   const { check } = await import('/tools/skirt_check.js'); check(window)
// For every pose near the floor: how much of the skirt (in %) lies inside a leg. On 2026-12-29 the long gowns had at most 3 %, the
// short skirts at most 11 % (under her thighs, out of sight). Look at pictures too: legs that are wholly outside do not count here.
import * as THREE from 'three';

const POSES = ['idle', 'sitting', 'hugging', 'crossed', 'oneknee', 'elbows', 'leanback', 'kneeling', 'lying', 'tummy'];

export function inside(p) {
  const { humanoid, scene } = p.vrm;
  const strands = new Set(p.skirt.strands.map((s) => s.joint.bone));
  const at = (b) => humanoid.getRawBoneNode(b).getWorldPosition(new THREE.Vector3());
  scene.updateMatrixWorld(true);
  const legs = ['left', 'right'].flatMap((s) => [[at(`${s}UpperLeg`), at(`${s}LowerLeg`), 0.06], [at(`${s}LowerLeg`), at(`${s}Foot`), 0.04]]);
  const [v, along, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let all = 0;
  let bad = 0;
  scene.traverse((o) => {
    if (!o.isSkinnedMesh || !o.visible) return;
    const { position, skinIndex, skinWeight } = o.geometry.attributes;
    const mine = o.skeleton.bones.map((b) => strands.has(b));
    const step = position.count > 20000 ? 5 : 1;
    const used = [...new Set(o.geometry.index?.array ?? [])];
    for (let n = 0; n < used.length; n += step) {
      const i = used[n];
      let most = 0;
      for (let k = 1; k < 4; k += 1) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
      if (!mine[skinIndex.getComponent(i, most)]) continue;
      all += 1;
      o.localToWorld(o.applyBoneTransform(i, v.fromBufferAttribute(position, i)));
      if (legs.some(([a, b, r]) => {
        const t = c.subVectors(v, a).dot(along.subVectors(b, a)) / along.lengthSq();
        return t > 0.15 && t < 1 && v.distanceTo(c.copy(a).addScaledVector(along, t)) < r;
      })) bad += 1;
    }
  });
  return all ? Math.round((1000 * bad) / all) / 10 : 0;
}

export function check({ __p1: p }) {
  const out = {};
  for (const state of POSES) {
    p.director.settle();
    p.director.setState(state);
    p.advance(260);
    out[state] = inside(p);
  }
  p.director.setState('idle');
  return out;
}
