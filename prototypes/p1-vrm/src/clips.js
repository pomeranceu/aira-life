// Converts the clips stored in the VRM file (keyed on raw joints) into clips for three-vrm's
// normalized humanoid rig, so they play together with look-at, expressions and spring bones.
//
// three-vrm applies normalized -> raw as  raw = inv(PW) * norm * PW * restLocal
// (PW = raw parent world rotation at rest), so for every humanoid track:
//   norm = PW * raw * inv(restLocal) * inv(PW)
// The hips position becomes a world-space position of the normalized hips.
import * as THREE from 'three';

const LOWER_BODY = /hips|UpperLeg|LowerLeg|Foot|Toes/;

/**
 * Upper-body variant of a clip on the normalized rig: legs and hips are dropped (the neutral stance keeps
 * them), and the rotation of the listed bones is scaled down (slerp towards identity) to calm the motion.
 * `humanBones` of the result lists only the bones it still drives.
 */
export function upperBodyClip(clip, vrm, name, scale = {}, fill = null) {
  const byNode = new Map(Object.keys(vrm.humanoid.humanBones)
    .map((b) => [vrm.humanoid.getNormalizedBoneNode(b)?.name, b]));
  const id = new THREE.Quaternion();
  const q = new THREE.Quaternion();
  const tracks = [];
  const bones = new Set();
  for (const track of clip.tracks) {
    const [nodeName, prop] = track.name.split('.');
    const bone = byNode.get(nodeName);
    if (!bone || LOWER_BODY.test(bone)) continue;
    const t = track.clone();
    const s = scale[bone];
    if (s !== undefined && prop === 'quaternion') {
      for (let i = 0; i < t.values.length; i += 4) {
        q.fromArray(t.values, i);
        id.identity().slerp(q, s).toArray(t.values, i);
      }
    }
    tracks.push(t);
    bones.add(bone);
  }
  // Lower body (and anything else missing) from the `fill` pose, so cross-fades always have a target
  // for every bone instead of drifting to the T-pose.
  for (const track of fill?.tracks ?? []) {
    const bone = byNode.get(track.name.split('.')[0]);
    if (!bone) continue;
    const isHipsPos = track.name.endsWith('.position');
    if (!isHipsPos && bones.has(bone)) continue;
    tracks.push(track.clone());
    bones.add(bone);
  }
  const out = new THREE.AnimationClip(name, clip.duration, tracks);
  out.userData = { humanBones: bones, derivedFrom: clip.name };
  return out;
}

/** Adds the bones a clip does not animate, held at the `fill` (neutral) pose. Mutates and returns clip. */
export function completeClip(clip, fill, vrm) {
  const byNode = new Map(Object.keys(vrm.humanoid.humanBones)
    .map((b) => [vrm.humanoid.getNormalizedBoneNode(b)?.name, b]));
  const have = new Set(clip.tracks.map((t) => t.name));
  for (const track of fill.tracks) {
    if (have.has(track.name)) continue;
    clip.tracks.push(track.clone());
    const bone = byNode.get(track.name.split('.')[0]);
    if (bone) clip.userData.humanBones.add(bone);
  }
  return clip;
}

export function buildClips(vrm, animations) {
  const humanoid = vrm.humanoid;
  vrm.scene.updateMatrixWorld(true);

  const rest = new Map(); // raw node name -> { human, pw, local, parentWorld, normalizedName }
  for (const human of Object.keys(humanoid.humanBones)) {
    const raw = humanoid.getRawBoneNode(human);
    const norm = humanoid.getNormalizedBoneNode(human);
    if (!raw || !norm) continue;
    const pw = new THREE.Quaternion();
    raw.parent.getWorldQuaternion(pw);
    rest.set(raw.name, {
      human,
      pw,
      local: raw.quaternion.clone(),
      parentWorld: raw.parent.matrixWorld.clone(),
      normalizedName: norm.name,
    });
  }

  const q = new THREE.Quaternion();
  const invLocal = new THREE.Quaternion();
  const invPw = new THREE.Quaternion();
  const v = new THREE.Vector3();

  return animations.map((clip) => {
    const tracks = [];
    const humanBones = new Set();
    for (const track of clip.tracks) {
      const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name);
      const info = rest.get(nodeName);
      if (!info) {
        tracks.push(track.clone()); // non-humanoid joint (twist, face, hair, skirt…): stays on the raw node
        continue;
      }
      if (propertyName === 'quaternion') {
        const values = new Float32Array(track.values.length);
        invLocal.copy(info.local).invert();
        invPw.copy(info.pw).invert();
        for (let i = 0; i < values.length; i += 4) {
          q.fromArray(track.values, i);
          q.premultiply(info.pw).multiply(invLocal).multiply(invPw);
          q.toArray(values, i);
        }
        tracks.push(new THREE.QuaternionKeyframeTrack(`${info.normalizedName}.quaternion`, track.times, values));
        humanBones.add(info.human);
      } else if (propertyName === 'position' && info.human === 'hips') {
        const values = new Float32Array(track.values.length);
        for (let i = 0; i < values.length; i += 3) {
          v.fromArray(track.values, i).applyMatrix4(info.parentWorld);
          v.toArray(values, i);
        }
        tracks.push(new THREE.VectorKeyframeTrack(`${info.normalizedName}.position`, track.times, values));
      }
    }
    const out = new THREE.AnimationClip(clip.name, clip.duration, tracks);
    out.userData = { humanBones };
    return out;
  });
}
