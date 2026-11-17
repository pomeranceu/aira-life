// P1 viewer: loads the converted VRM, plays clips on the normalized rig, adds the procedural layers,
// and exposes window.__p1 for automated checks (screenshots, stats).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { buildClips } from './clips.js';
import { loadMixamoClip } from './mixamo.js';
import { EMOTIONS, Life, VISEMES, relaxedClip } from './life.js';

const MODEL_URL = new URLSearchParams(location.search).get('model') ?? './models/esper-zero/esper-zero.vrm';
const $ = (id) => document.getElementById(id);

const canvas = $('stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 50);
camera.position.set(0, 1.35, 3.2);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 1.1, 0);
controls.enableDamping = true;

scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8fa8, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 1.8);
key.position.set(0.8, 2.2, 2.0);
scene.add(key);
const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.32, 48),
  new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false }));
shadow.rotation.x = -Math.PI / 2;
shadow.position.y = 0.002;
scene.add(shadow);

const status = (text) => { $('status').textContent = text; };
const state = { vrm: null, life: null, mixer: null, clips: [], action: null, springs: null, skeleton: null,
  materials: new Map(), ready: false, loadMs: 0 };

function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

canvas.addEventListener('pointermove', (e) => {
  if (!state.life) return;
  const r = canvas.getBoundingClientRect();
  state.life.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
});

// Toon look: same textures, three-step ramp; the original PBR materials stay available.
const ramp = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 190, 190, 190, 255, 255, 255, 255, 255]), 3, 1);
ramp.minFilter = ramp.magFilter = THREE.NearestFilter;
ramp.needsUpdate = true;

function setShading(mode) {
  state.vrm.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    const original = state.materials.get(obj) ?? obj.material;
    state.materials.set(obj, original);
    if (mode === 'pbr') {
      obj.material = original;
      return;
    }
    // The game shades the face with its own shadow mask; lit by normals it gets blotchy, so the
    // face parts are unlit (usual for anime-style characters) and only body, clothes and hair are toon-lit.
    const facePart = /face|eye|eyelash|bantou|gaogaung/.test(obj.name);
    obj.userData.toon ??= facePart
      ? new THREE.MeshBasicMaterial({ map: original.map, color: original.color, side: original.side,
        transparent: original.transparent, alphaTest: original.alphaTest, opacity: original.opacity })
      : new THREE.MeshToonMaterial({
        map: original.map, normalMap: original.normalMap, color: original.color, gradientMap: ramp,
        side: original.side, transparent: original.transparent, alphaTest: original.alphaTest, opacity: original.opacity,
      });
    obj.material = obj.userData.toon;
  });
}

function playClip(name) {
  const { mixer, life } = state;
  // No clip = the relaxed pose clip, so every switch is a cross-fade inside the mixer.
  const clip = state.clips.find((c) => c.name === name) ?? state.relaxed;
  const next = mixer.clipAction(clip);
  if (next === state.action) return;
  next.reset().setLoop(THREE.LoopRepeat, Infinity).play();
  if (state.action) state.action.crossFadeTo(next, 0.5, false);
  state.action = next;
  const bones = new Set(clip.userData.humanBones);
  if (state.previousBones) for (const b of state.previousBones) bones.add(b); // still fading out
  life.setClipBones(bones);
  clearTimeout(state.fadeTimer);
  state.previousBones = clip.userData.humanBones;
  state.fadeTimer = setTimeout(() => life.setClipBones(clip.userData.humanBones), 600);
}

function frame(kind) {
  const h = state.vrm.humanoid.getRawBoneNode('head').getWorldPosition(new THREE.Vector3());
  const presets = { face: [0.55, 0.03], bust: [1.5, -0.25], full: [3.6, -0.75] };
  const [dist, dy] = presets[kind];
  const s = state.vrm.scene.scale.x;
  controls.target.set(0, h.y + dy * s, 0);
  camera.position.set(0, h.y + dy * s + 0.02, dist * s);
  controls.update();
}

async function load() {
  const t0 = performance.now();
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = await loader.loadAsync(MODEL_URL, (e) => {
    if (e.total) status(`Načítám model… ${Math.round((e.loaded / e.total) * 100)} %`);
  });
  const vrm = gltf.userData.vrm;
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  vrm.scene.traverse((o) => { o.frustumCulled = false; });
  scene.add(vrm.scene);
  state.vrm = vrm;
  state.springs = vrm.springBoneManager;
  state.clips = buildClips(vrm, gltf.animations);
  state.relaxed = relaxedClip(vrm);
  try {
    const list = await (await fetch('./animations/mixamo/index.json')).json();
    status(`Převádím ${list.length} animací Mixamo…`);
    const loaded = await Promise.allSettled(list.map((file) =>
      loadMixamoClip(`./animations/mixamo/${encodeURIComponent(file)}`, vrm, `Mixamo: ${file.replace(/\.fbx$/i, '')}`)));
    for (const r of loaded) {
      if (r.status === 'fulfilled') state.clips.push(r.value);
      else console.warn('[p1] Mixamo clip failed', r.reason);
    }
    state.mixamoFailed = loaded.filter((r) => r.status === 'rejected').length;
  } catch (err) {
    console.warn('[p1] no Mixamo animations', err);
  }
  state.mixer = new THREE.AnimationMixer(vrm.scene);
  state.life = new Life(vrm, camera);
  state.loadMs = Math.round(performance.now() - t0);

  const clipSelect = $('clip');
  clipSelect.innerHTML = '<option value="">Procedurální idle (bez klipu)</option>' +
    state.clips.map((c) => `<option value="${c.name}">${c.name} (${c.duration.toFixed(1)} s)</option>`).join('');
  const defaultClip = state.clips.find((c) => c.name === 'Original_Idle') ? 'Original_Idle' : '';
  clipSelect.value = defaultClip;
  playClip(defaultClip);
  clipSelect.onchange = () => playClip(clipSelect.value);

  $('springs').onchange = (e) => {
    vrm.springBoneManager = e.target.checked ? state.springs : undefined;
    state.springs?.reset();
  };
  $('breath').onchange = (e) => { state.life.breath = e.target.checked; };
  $('blink').onchange = (e) => { state.life.autoBlink = e.target.checked; };
  $('look').onchange = (e) => { state.life.lookMode = e.target.value; };

  const emotions = $('emotions');
  for (const name of EMOTIONS) {
    const b = document.createElement('button');
    b.textContent = name;
    b.dataset.emotion = name;
    b.onclick = () => {
      state.life.setEmotion(name, Number($('intensity').value));
      emotions.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
    };
    emotions.append(b);
  }
  emotions.querySelector('[data-emotion=neutral]').classList.add('active');
  $('intensity').oninput = (e) => { state.life.intensity = Number(e.target.value); };

  const visemes = $('visemes');
  for (const name of VISEMES) {
    const b = document.createElement('button');
    b.textContent = name;
    b.onpointerdown = () => state.life.setViseme(name, 1);
    b.onpointerup = b.onpointerleave = () => state.life.setViseme(name, 0);
    visemes.append(b);
  }
  $('say').onclick = () => state.life.say('Ahoj, jsem Aira. Jak se dnes máš?');

  document.querySelectorAll('[data-frame]').forEach((b) => { b.onclick = () => frame(b.dataset.frame); });
  $('scale').oninput = (e) => vrm.scene.scale.setScalar(Number(e.target.value));
  $('turn').oninput = (e) => { vrm.scene.rotation.y = THREE.MathUtils.degToRad(Number(e.target.value)); };
  $('skeleton').onchange = (e) => {
    if (e.target.checked) {
      state.skeleton = new THREE.SkeletonHelper(vrm.scene);
      scene.add(state.skeleton);
    } else if (state.skeleton) {
      scene.remove(state.skeleton);
      state.skeleton.dispose();
      state.skeleton = null;
    }
  };
  $('shading').onchange = (e) => setShading(e.target.value);
  setShading('toon');
  frame('full');
  state.ready = true;
  status(`Načteno za ${(state.loadMs / 1000).toFixed(1)} s · ${state.clips.length} klipů`);
}

// Render loop with stats.
const clock = new THREE.Clock();
const perf = { frames: 0, cpu: 0, last: performance.now(), fps: 0, cpuMs: 0 };
function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(clock.getDelta(), 0.1);
  const c0 = performance.now();
  if (state.ready) {
    state.mixer.update(dt);
    state.life.update(dt);
    state.vrm.update(dt);
  }
  controls.update();
  renderer.render(scene, camera);
  perf.cpu += performance.now() - c0;
  perf.frames += 1;
  const now = performance.now();
  if (now - perf.last > 500) {
    perf.fps = (perf.frames * 1000) / (now - perf.last);
    perf.cpuMs = perf.cpu / perf.frames;
    perf.frames = 0;
    perf.cpu = 0;
    perf.last = now;
    const i = renderer.info;
    const heap = performance.memory ? `${(performance.memory.usedJSHeapSize / 1e6).toFixed(0)} MB` : 'n/a';
    $('stats').textContent =
      `snímky/s   ${perf.fps.toFixed(0)}\nCPU/snímek ${perf.cpuMs.toFixed(2)} ms\n` +
      `draw calls ${i.render.calls}\ntrojúhelníky ${i.render.triangles}\n` +
      `geometrie  ${i.memory.geometries}\ntextury    ${i.memory.textures}\nprogramy   ${i.programs?.length ?? '-'}\n` +
      `JS heap    ${heap}\nnačtení    ${state.loadMs} ms`;
  }
}
tick();

window.__p1 = {
  get ready() { return state.ready; },
  get vrm() { return state.vrm; },
  stats: () => ({ fps: perf.fps, cpuMs: perf.cpuMs, calls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles, textures: renderer.info.memory.textures,
    geometries: renderer.info.memory.geometries, loadMs: state.loadMs,
    heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1e6 : null }),
  emotion: (name, w = 0.9) => state.life.setEmotion(name, w),
  viseme: (name, w = 1) => state.life.setViseme(name, w),
  clip: (name) => playClip(name),
  frame,
  shading: setShading,
  look: (mode) => { state.life.lookMode = mode; },
  blink: (on) => { state.life.autoBlink = on; },
  hold: (name, value) => state.life.hold(name, value),
  /** Test hook: put the virtual cursor at normalized screen coordinates (-1..1). */
  pointer: (x, y) => { state.life.pointer.set(x, y); state.life.lookMode = 'cursor'; },
  /**
   * Throughput benchmark that does not depend on requestAnimationFrame (works with a hidden window):
   * n frames of mixer + procedural layers + VRM update (springs, look-at, expressions) + render,
   * each followed by a 1-pixel readback so the GPU work is included in the time.
   */
  bench: (n = 300, clipName = 'Original_Idle') => {
    const clip = state.clips.find((c) => c.name === clipName) ?? state.relaxed;
    state.mixer.stopAllAction();
    state.action = state.mixer.clipAction(clip).reset().play();
    state.life.setClipBones(clip.userData.humanBones);
    const gl = renderer.getContext();
    const px = new Uint8Array(4);
    const times = [];
    const updates = [];
    for (let i = 0; i < n; i += 1) {
      const t0 = performance.now();
      state.mixer.update(1 / 60);
      state.life.update(1 / 60);
      state.vrm.update(1 / 60);
      const t1 = performance.now();
      renderer.render(scene, camera);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      times.push(performance.now() - t0);
      updates.push(t1 - t0);
    }
    times.sort((a, b) => a - b);
    const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
    return { frames: n, width: renderer.domElement.width, height: renderer.domElement.height,
      avgMs: +avg(times).toFixed(2), p95Ms: +times[Math.floor(n * 0.95)].toFixed(2),
      updateMs: +avg(updates).toFixed(2), maxFps: +(1000 / avg(times)).toFixed(0) };
  },
  /** Deterministic check: show `name` at time t (seconds), fully weighted, and render one frame. */
  seek: (name, t) => {
    const clip = state.clips.find((c) => c.name === name) ?? state.relaxed;
    state.mixer.stopAllAction();
    const action = state.mixer.clipAction(clip);
    action.reset().play();
    action.time = t;
    state.action = action;
    state.life.setClipBones(clip.userData.humanBones);
    state.mixer.update(0);
    state.life.update(1 / 60);
    state.vrm.update(1 / 60);
    renderer.render(scene, camera);
    return clip.duration;
  },
  expressions: () => Object.keys(state.vrm.expressionManager.expressionMap),
  humanBones: () => Object.keys(state.vrm.humanoid.humanBones),
};

load().catch((err) => {
  console.error(err);
  status(`Chyba načtení: ${err.message}`);
});
