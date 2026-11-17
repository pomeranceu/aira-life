// Converts the clips stored in the VRM file (keyed on raw joints) into clips for three-vrm's
// normalized humanoid rig, so they play together with look-at, expressions and spring bones.
//
// three-vrm applies normalized -> raw as  raw = inv(PW) * norm * PW * restLocal
// (PW = raw parent world rotation at rest), so for every humanoid track:
//   norm = PW * raw * inv(restLocal) * inv(PW)
// The hips position becomes a world-space position of the normalized hips.
import * as THREE from 'three';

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
