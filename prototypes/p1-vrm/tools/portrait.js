// Card portraits: each character in a pose of her own. Open /?overlay=1&fps=5&mute=1&model=./models/<id>/<id>.vrm
// in a 900x1200 window and run `(await import('/tools/portrait.js')).shoot('<id>')`; the picture lands in
// <data>/test-runs/portraits/<id>.jpg and belongs into AIRA-Life-data/faces (serve.py, /models/<id>/face).

// clip id, moment (0-1), turn in degrees, picture height as a share of her height, its top above the head bone, two background colours
const SHOTS = {
  'esper-zero': ['hand-on-hip', 0.5, -14, 0.62, 0.17, '#8ea6f5', '#3d3f86'],
  'victoria-rubin': ['stance-hands-front', 0.5, 16, 0.62, 0.17, '#9be3c4', '#2f7d7a'],
  'avatar-sample-a': ['thinking-chin', 0.5, 12, 0.62, 0.17, '#f3c08d', '#a2564f'],
  'avatar-sample-b': ['dance-rumba', 0.6, 0, 0.72, 0.17, '#b48cf2', '#4a2f86'],
  lilith: ['stance-hands-front', 0.5, 14, 0.8, 0.19, '#c08aa0', '#3a1526'],
  arielle: ['stance-hands-front', 0.5, 14, 0.8, 0.21, '#a9c4ff', '#2b3f86'],
  hackerka: ['hand-on-hip', 0.5, -14, 0.56, 0.14, '#ff6f86', '#2a1630'],
  flow: ['dance-uprock', 0.3, 0, 1.02, 0.2, '#ffb3d0', '#c9508a'],
  shino: ['greeting-wave-bow', 0.6, 0, 0.62, 0.17, '#ffd98a', '#d27a35'],
  shuera: ['sit-down', 0.45, -18, 0.85, 0.2, '#ffb59e', '#b9506a'],
};

export async function shoot(id, change = {}) {
  return (await fetch(`/p1-log/portraits/${id}.jpg`, { method: 'POST', body: picture(id, change) })).status;
}

/** The same picture as a data URL (p4-overlay/characters.js: a character the user adds). */
export function picture(id, change = {}) {
  const [clipId, at, turn, share, above, light, dark] = Object.assign([...(SHOTS[id] ?? SHOTS['esper-zero'])], change);
  const { vrm, director, catalog, frame, capture } = window.__p1;
  const { mixer } = director;
  const stage = document.getElementById('stage');
  const y = (bone) => vrm.humanoid.getRawBoneNode(bone).matrixWorld.elements;
  frame('full'); // standing: floor to hair fills 1/1.1 of the height
  const height = y('head')[13] + 0.35 * vrm.scene.scale.x;
  const turnInput = document.getElementById('turn');
  turnInput.value = turn;
  turnInput.dispatchEvent(new Event('input'));
  const clip = catalog.get(clipId).clip;
  mixer.stopAllAction();
  const action = mixer.clipAction(clip).reset().play();
  action.setEffectiveWeight(1);
  action.time = clip.duration * at;
  action.paused = true;
  mixer.update(0);
  for (let i = 0; i < 180; i += 1) { // hair and skirt come to rest
    vrm.expressionManager.setValue('happy', 0.45);
    vrm.expressionManager.setValue('blink', 0);
    vrm.update(1 / 60);
  }
  vrm.scene.updateMatrixWorld(true);
  capture();
  const perMetre = stage.height / (height * 1.1);
  const h = share * height * perMetre;
  const w = h * 0.75;
  const middle = stage.width / 2 + ((y('head')[12] + y('hips')[12]) / 2) * perMetre;
  const top = stage.height / 2 - (y('head')[13] + above * height - height / 2) * perMetre;
  const out = Object.assign(document.createElement('canvas'), { width: 420, height: 560 });
  const g = out.getContext('2d');
  const back = g.createLinearGradient(0, 0, 420, 560);
  back.addColorStop(0, light);
  back.addColorStop(1, dark);
  g.fillStyle = back;
  g.fillRect(0, 0, 420, 560);
  const glow = g.createRadialGradient(210, 190, 20, 210, 190, 300);
  glow.addColorStop(0, 'rgba(255,255,255,0.45)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, 420, 560);
  g.imageSmoothingQuality = 'high';
  g.drawImage(stage, middle - w / 2, top, w, h, 0, 0, 420, 560);
  return out.toDataURL('image/jpeg', 0.9);
}
