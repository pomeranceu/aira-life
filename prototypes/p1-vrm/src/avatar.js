// Other characters than AIRA's own body. Everything here animates a VRM 1.0 body that faces +Z and has the clips
// stored in AIRA's own file; these helpers give any other VRM the same footing.
import * as THREE from 'three';
import { buildClips } from './clips.js';
import { giveNature } from './natures.js';

const flip = (n) => {
  n.quaternion.set(-n.quaternion.x, n.quaternion.y, -n.quaternion.z, n.quaternion.w);
};

/**
 * VRM 0.x bodies face -Z. The pose stays written in VRM 1.0 terms and is turned by 180° only while three-vrm copies
 * it to the raw bones. Returns the rotation of the scene that makes the character face the camera.
 */
export function faceForward(vrm) {
  if (vrm.meta?.metaVersion !== '0') return 0;
  const faces = vrm.expressionManager;
  const surprised = faces?.getExpression('Surprised'); // VRoid's name for the face that VRM 1.0 has as a preset
  if (surprised && !faces.getExpression('surprised')) {
    faces.unregisterExpression(surprised);
    surprised.expressionName = 'surprised';
    faces.registerExpression(surprised);
  }
  const h = vrm.humanoid;
  const nodes = Object.keys(h.humanBones).map((b) => h.getNormalizedBoneNode(b)).filter(Boolean);
  const hips = h.getNormalizedBoneNode('hips');
  const turn = () => {
    nodes.forEach(flip);
    hips.position.x *= -1;
    hips.position.z *= -1;
  };
  const update = h.update.bind(h);
  h.update = () => { turn(); update(); turn(); };
  vrm.scene.rotation.y = Math.PI;
  return Math.PI;
}

/** For createVRMAnimationClip, which would turn a VRM 0.x clip by itself: see faceForward. */
export const asVrm1 = (vrm) => Object.create(vrm, { meta: { value: { ...vrm.meta, metaVersion: '1' } } });

/** The clips of AIRA's own file for another body: same bones, hips height scaled, her skirt and hair left out. */
export function borrowClips(own, animations, vrm) {
  const human = new Map(Object.keys(own.humanoid.humanBones).map((b) => [own.humanoid.getNormalizedBoneNode(b)?.name, b]));
  const height = (v) => v.humanoid.getNormalizedBoneNode('hips').getWorldPosition(new THREE.Vector3()).y;
  const scale = height(vrm) / height(own);
  return buildClips(own, animations).map((clip) => {
    const tracks = [];
    const bones = new Set();
    for (const t of clip.tracks) {
      const [name, prop] = t.name.split('.');
      const bone = human.get(name);
      const node = bone && vrm.humanoid.getNormalizedBoneNode(bone);
      if (!node) continue;
      const track = t.clone();
      track.name = `${node.name}.${prop}`;
      if (prop === 'position') track.values = track.values.map((x) => x * scale);
      tracks.push(track);
      bones.add(bone);
    }
    const out = new THREE.AnimationClip(clip.name, clip.duration, tracks);
    out.userData = { humanBones: bones };
    return out;
  });
}

/** Fills the character menu; a choice is downloaded if needed and the window reloads with it. */
export async function characterMenu(select, say) {
  let list = [];
  select.reload = async () => {
    list = await (await fetch('./models/index.json')).json();
    select.replaceChildren(...list.map((c) => {
      const o = new Option(c.downloaded ? c.label : `${c.label} · stáhne se (${Math.round(c.size / 1e6)} MB)`, c.id);
      if (c.added) o.dataset.added = '1';
      if (c.removable) o.dataset.removable = '1';
      return o;
    }));
    const current = localStorage.getItem('live-character') ?? 'esper-zero';
    if (list.some((c) => c.id === current)) select.value = current;
  };
  await select.reload();
  select.onchange = async () => {
    const c = list.find((x) => x.id === select.value);
    if (!c.downloaded) {
      say(`Stahuju postavu ${c.label}…`);
      select.disabled = true;
      const ok = await fetch(`./models/${c.id}/download`, { method: 'POST' }).then((r) => r.ok, () => false);
      select.disabled = false;
      if (!ok) {
        say('Postavu se nepodařilo stáhnout, zkus to znovu.');
        select.value = localStorage.getItem('live-character') ?? 'esper-zero';
        return;
      }
    }
    localStorage.setItem('live-character', c.id);
    giveNature(c.id);
    location.reload();
  };
}
