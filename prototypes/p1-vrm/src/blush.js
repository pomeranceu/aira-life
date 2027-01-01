// Red cheeks. No character has a blush of its own, so the skin of the face is drawn once more, only with the colour on the cheeks;
// it shares the skeleton and the expressions, so it moves with the face.
import * as THREE from 'three';

const SKIN = /Face_\d+_SKIN|female_face/;
const IRIS = /EyeIris|eye_bantou/; // the bones of the eyes lie closer together than the eyes
const WIDE = 6; // the picture, in distances of an eye from the middle of the face
const TALL = 3;

/** Five thin strokes on each cheek, spread like a fan and fading at the ends, over a soft glow (the user's wish: not whole red cheeks). */
function picture() {
  const unit = 1024 / WIDE; // px of one eye distance
  const c = Object.assign(document.createElement('canvas'), { width: 1024, height: unit * TALL });
  const g = c.getContext('2d');
  g.lineCap = 'round';
  g.lineWidth = 0.036 * unit;
  for (const side of [-1, 1]) {
    g.save();
    g.translate(c.width / 2 + side * 1.2 * unit, c.height / 2);
    g.save();
    g.scale(1, 0.55);
    const glow = g.createRadialGradient(0, 0, 0, 0, 0, 0.75 * unit);
    glow.addColorStop(0, 'rgba(255,95,130,0.26)');
    glow.addColorStop(1, 'rgba(255,95,130,0)');
    g.fillStyle = glow;
    g.fillRect(-unit, -unit, 2 * unit, 2 * unit);
    g.restore();
    for (const [x, half, lean] of [[-0.36, 0.17, 19], [-0.19, 0.22, 17], [-0.01, 0.25, 19], [0.17, 0.21, 25], [0.34, 0.17, 35]]) {
      const [dx, dy] = [Math.sin(THREE.MathUtils.degToRad(lean)) * half * unit, Math.cos(THREE.MathUtils.degToRad(lean)) * half * unit];
      const ends = [x * unit - dx, dy, x * unit + dx, -dy];
      const fade = g.createLinearGradient(...ends);
      for (const [at, alpha] of [[0, 0], [0.3, 0.7], [0.55, 0.85], [1, 0]]) fade.addColorStop(at, `rgba(232,40,85,${alpha})`);
      g.strokeStyle = fade;
      g.beginPath();
      g.moveTo(ends[0], ends[1]);
      g.lineTo(ends[2], ends[3]);
      g.stroke();
    }
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Call while she stands in her rest pose, facing +Z. Returns the material, its `opacity` = how red she is, `userData.cheeks` = where they are, from the head; null = no face found. */
export function makeBlush(vrm) {
  const skins = [];
  const iris = [];
  vrm.scene.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const { name } = [o.material].flat()[0];
    if (SKIN.test(name)) skins.push(o);
    if (IRIS.test(name)) for (const i of new Set(o.geometry.index.array)) iris.push(o.localToWorld(o.getVertexPosition(i, new THREE.Vector3())));
  });
  if (!skins.length || !iris.length) return null;
  const middle = iris.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(iris.length);
  const eye = iris.reduce((sum, p) => sum + Math.abs(p.x - middle.x), 0) / iris.length;
  const material = new THREE.MeshBasicMaterial({ map: picture(), transparent: true, opacity: 0, visible: false, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const v = new THREE.Vector3();
  const head = vrm.humanoid.getNormalizedBoneNode('head');
  head.updateWorldMatrix(true, false);
  material.userData.cheeks = Object.fromEntries([['left', 1], ['right', -1]].map(([side, s]) => {
    const place = middle.clone().add(new THREE.Vector3(s * 1.05 * eye, -0.95 * eye, 0));
    const near = { far: Infinity, at: new THREE.Vector3() };
    for (const skin of skins) for (const i of new Set(skin.geometry.index.array)) {
      skin.localToWorld(skin.getVertexPosition(i, v));
      const far = Math.hypot(v.x - place.x, v.y - place.y) + (v.z < middle.z - eye ? 1 : 0); // not the back of the head
      if (far < near.far) { near.far = far; near.at.copy(v); }
    }
    return [side, head.worldToLocal(near.at)];
  }));
  for (const skin of skins) {
    const from = skin.geometry;
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'skinIndex', 'skinWeight']) geometry.setAttribute(name, from.getAttribute(name));
    geometry.setIndex(from.index);
    geometry.morphAttributes = from.morphAttributes;
    geometry.morphTargetsRelative = from.morphTargetsRelative;
    const uv = new Float32Array(from.getAttribute('position').count * 2);
    for (let i = 0; i < uv.length / 2; i += 1) {
      skin.localToWorld(skin.getVertexPosition(i, v)).sub(middle).divideScalar(eye);
      uv.set([0.5 + v.x / WIDE, 0.5 + (v.y + 0.85) / TALL], i * 2);
    }
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const red = new THREE.SkinnedMesh(geometry, material);
    red.name = 'blush';
    red.frustumCulled = false;
    red.bind(skin.skeleton, skin.bindMatrix);
    red.morphTargetInfluences = skin.morphTargetInfluences;
    skin.add(red);
  }
  return material;
}
