// Mixamo FBX -> clip for three-vrm's normalized humanoid rig.
// Same algorithm as the "loadMixamoAnimation" example of pixiv/three-vrm (MIT): every rotation key is
// moved from the Mixamo bone's rest frame into world-aligned normalized space
//   q' = parentRestWorld(mixamo) * q * inverse(restWorld(mixamo))
// and the hips translation is scaled by the ratio of hip heights. Mixamo rigs rest in a T-pose, like VRM.
import * as THREE from 'three';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

const MIXAMO_TO_VRM = {
  mixamorigHips: 'hips', mixamorigSpine: 'spine', mixamorigSpine1: 'chest', mixamorigSpine2: 'upperChest',
  mixamorigNeck: 'neck', mixamorigHead: 'head',
};
for (const [m, v] of [['Left', 'left'], ['Right', 'right']]) {
  Object.assign(MIXAMO_TO_VRM, {
    [`mixamorig${m}Shoulder`]: `${v}Shoulder`, [`mixamorig${m}Arm`]: `${v}UpperArm`,
    [`mixamorig${m}ForeArm`]: `${v}LowerArm`, [`mixamorig${m}Hand`]: `${v}Hand`,
    [`mixamorig${m}UpLeg`]: `${v}UpperLeg`, [`mixamorig${m}Leg`]: `${v}LowerLeg`,
    [`mixamorig${m}Foot`]: `${v}Foot`, [`mixamorig${m}ToeBase`]: `${v}Toes`,
    [`mixamorig${m}HandThumb1`]: `${v}ThumbMetacarpal`, [`mixamorig${m}HandThumb2`]: `${v}ThumbProximal`,
    [`mixamorig${m}HandThumb3`]: `${v}ThumbDistal`,
  });
  for (const [mf, vf] of [['Index', 'Index'], ['Middle', 'Middle'], ['Ring', 'Ring'], ['Pinky', 'Little']]) {
    Object.assign(MIXAMO_TO_VRM, {
      [`mixamorig${m}Hand${mf}1`]: `${v}${vf}Proximal`,
      [`mixamorig${m}Hand${mf}2`]: `${v}${vf}Intermediate`,
      [`mixamorig${m}Hand${mf}3`]: `${v}${vf}Distal`,
    });
  }
}

const loader = new FBXLoader();

/**
 * World rotation of every rig bone in a T-pose: rest rotations, with the arm and leg chains swung so
 * that each bone points along the canonical T-pose direction (arms sideways, legs down). Children
 * inherit their parent's swing first, as in forward kinematics.
 */
function tPoseWorldRotations(asset) {
  asset.updateMatrixWorld(true);
  const pos = (name) => asset.getObjectByName(name)?.getWorldPosition(new THREE.Vector3());
  const hips = pos('mixamorigHips');
  const up = pos('mixamorigHead').sub(hips).normalize();
  const left = pos('mixamorigLeftArm').sub(pos('mixamorigRightArm')).normalize();
  const targets = new Map();
  // Only an A-pose rest needs fixing; the files checked in P1 rest in a T-pose (0 deg), so this is a no-op for them.
  const armDir = pos('mixamorigLeftForeArm').sub(pos('mixamorigLeftArm')).normalize();
  if (THREE.MathUtils.radToDeg(armDir.angleTo(left)) > 10) {
    for (const [side, dir] of [['Left', left], ['Right', left.clone().negate()]]) {
      for (const b of ['Arm', 'ForeArm']) targets.set(`mixamorig${side}${b}`, dir);
    }
  }
  const result = new Map();
  const restWorld = new Map();
  asset.traverse((o) => restWorld.set(o, o.getWorldQuaternion(new THREE.Quaternion())));
  const swing = new THREE.Quaternion();
  const visit = (o, parentT) => {
    const rest = restWorld.get(o);
    // inherit the parent's correction: T = parentT * inverse(parentRest) * rest
    const t = parentT && o.parent
      ? parentT.clone().multiply(restWorld.get(o.parent).clone().invert()).multiply(rest)
      : rest.clone();
    const target = targets.get(o.name);
    const child = o.children.find((c) => c.name.startsWith('mixamorig'));
    if (target && child) {
      const restDir = child.getWorldPosition(new THREE.Vector3()).sub(o.getWorldPosition(new THREE.Vector3()));
      // direction of the bone after the inherited correction
      const dir = restDir.applyQuaternion(rest.clone().invert()).applyQuaternion(t).normalize();
      swing.setFromUnitVectors(dir, target);
      t.premultiply(swing);
    }
    result.set(o, t);
    for (const c of o.children) visit(c, t);
  };
  visit(asset, null);
  return result;
}

/**
 * Mixamo motion exported by XR Animator as BVH: joints carry VRM 0.x bone names and rest in a world-aligned
 * T-pose, so the rotations are already those of the normalized rig. Only the thumb names and the height differ.
 * `lower` (metres) sets down a motion recorded floating above the floor.
 */
export async function loadBvhClip(url, vrm, name, lower = 0) {
  const { clip: source, skeleton } = await new BVHLoader().loadAsync(url);
  const THUMB = { ThumbProximal: 'ThumbMetacarpal', ThumbIntermediate: 'ThumbProximal' };
  const vrmHips = vrm.humanoid.getNormalizedBoneNode('hips');
  const restY = skeleton.bones[0].position.y;
  const scale = vrmHips.getWorldPosition(new THREE.Vector3()).y / restY;
  const tracks = [];
  const humanBones = new Set();
  for (const track of source.tracks) {
    const [joint, property] = track.name.split('.');
    const bone = joint.replace(/Thumb(Proximal|Intermediate)$/, (m) => THUMB[m]);
    const node = /Eye$/.test(bone) ? null : vrm.humanoid.getNormalizedBoneNode(bone); // the eyes belong to Life
    if (!node) continue;
    if (property === 'quaternion') {
      tracks.push(new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, track.times, track.values));
      humanBones.add(bone);
    } else if (bone === 'hips') { // in place, like the FBX clips
      tracks.push(new THREE.VectorKeyframeTrack(`${node.name}.position`, track.times,
        track.values.map((v, i) => (i % 3 === 1 ? (v - restY) * scale - lower : 0)))); // BVHLoader adds the joint offset
    }
  }
  const clip = new THREE.AnimationClip(name, source.duration, tracks);
  clip.userData = { humanBones, source: 'bvh' };
  return clip;
}

export async function loadMixamoClip(url, vrm, name) {
  const asset = await loader.loadAsync(url);
  const source = THREE.AnimationClip.findByName(asset.animations, 'mixamo.com') ?? asset.animations[0];
  if (!source) throw new Error(`no animation in ${url}`);
  // Some exports prefix bone names ("mixamorig1:Hips"); normalize to "mixamorigHips".
  const clean = (n) => n.replace(/^mixamorig\d*:?/, 'mixamorig');
  asset.traverse((o) => { o.name = clean(o.name); });

  const hips = asset.getObjectByName('mixamorigHips');
  const motionHipsHeight = hips.position.y;
  const vrmHipsY = vrm.humanoid.getNormalizedBoneNode('hips').getWorldPosition(new THREE.Vector3()).y;
  const vrmRootY = vrm.scene.getWorldPosition(new THREE.Vector3()).y;
  const hipsScale = Math.abs(vrmHipsY - vrmRootY) / motionHipsHeight;

  const tpose = tPoseWorldRotations(asset);
  const restInv = new THREE.Quaternion();
  const parentRest = new THREE.Quaternion();
  const q = new THREE.Quaternion();
  const tracks = [];
  const humanBones = new Set();
  for (const track of source.tracks) {
    const [rigName, property] = track.name.split('.');
    const bone = MIXAMO_TO_VRM[clean(rigName)];
    const node = bone && vrm.humanoid.getNormalizedBoneNode(bone);
    const rigNode = asset.getObjectByName(clean(rigName));
    if (!node || !rigNode) continue;
    // local' = T-pose world(parent) * q * inverse(T-pose world(bone)); equals the three-vrm example
    // when the file rests in a T-pose, and corrects A-pose rests (these files rest with arms down).
    restInv.copy(tpose.get(rigNode)).invert();
    parentRest.copy(tpose.get(rigNode.parent) ?? rigNode.parent.getWorldQuaternion(new THREE.Quaternion()));
    if (property === 'quaternion') {
      const values = new Float32Array(track.values.length);
      for (let i = 0; i < values.length; i += 4) {
        q.fromArray(track.values, i).premultiply(parentRest).multiply(restInv).toArray(values, i);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, track.times, values));
      humanBones.add(bone);
    } else if (property === 'position' && bone === 'hips') {
      // In place: only the hips height is kept. Horizontal root motion would make the character slide
      // during cross-fades and walk out of an overlay window; moving the window is the app's job.
      const values = new Float32Array(track.values.length);
      for (let i = 0; i < values.length; i += 3) values[i + 1] = track.values[i + 1] * hipsScale;
      tracks.push(new THREE.VectorKeyframeTrack(`${node.name}.position`, track.times, values));
    }
  }
  const clip = new THREE.AnimationClip(name, source.duration, tracks);
  clip.userData = { humanBones, source: 'mixamo' };
  return clip;
}
