// P1 viewer: loads the converted VRM, runs the situation director (body clips + cross-fades), the
// procedural layers, real-audio mouth, and exposes window.__p1 for automated checks.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { buildClips, completeClip, repeatClip, upperBodyClip } from './clips.js';
import { asVrm1, borrowClips, characterMenu, faceForward } from './avatar.js';
import { loadBvhClip, loadMixamoClip } from './mixamo.js';
import { startHarness } from './harness.js';
import { makeBlush } from './blush.js';
import { Skirt } from './skirt.js';
import { Props } from './props.js';
import { Flow, compileMove } from './flow.js';
import { Life, VISEMES, relaxedClip } from './life.js';
import { VRMAnimationLoaderPlugin, createVRMAnimationClip } from '@pixiv/three-vrm-animation';
import { Director } from './director.js';
import { SpeechPlayer } from './speech.js';
import { TwistDriver } from './twist.js';
import { Catalog, EMOTIONS, LOW_STATES, STATES } from './catalog.js';
import { GestureLayer } from './gestures.js';
import { parseCues } from './cues.js';

const PARAMS = new URLSearchParams(location.search);
const OWN_MODEL = './models/esper-zero/esper-zero.vrm';
// The character chosen in the call window; the test pages keep AIRA's own body.
const chosen = PARAMS.get('brain') === 'window' ? localStorage.getItem('live-character') : null;
const MODEL_URL = PARAMS.get('model') ?? (chosen && /^[\w-]+$/.test(chosen) ? `./models/${chosen}/${chosen}.vrm` : OWN_MODEL);
const OVERLAY = PARAMS.get('overlay') === '1'; // P4: inside the transparent Electron window
const FPS_CAP = Number(PARAMS.get('fps')) || 0; // P4: 30 or 60 frames/s limit (0 = display rate)
if (OVERLAY) document.documentElement.classList.add('overlay'); // transparent from the first frame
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
controls.enabled = !OVERLAY; // on the desktop the mouse moves her window, not the camera, also while she loads

scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8fa8, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 1.8);
key.position.set(0.8, 2.2, 2.0);
scene.add(key);
// Something for metal and glass of the things in her hands to reflect (props.js); toon materials take no notice of it.
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.4;
const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.32, 48),
  new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false }));
shadow.rotation.x = -Math.PI / 2;
shadow.position.y = 0.002;
if (!OVERLAY) scene.add(shadow); // on the desktop she stands on the edge of the screen: no shadow (the user's wish)

const status = (text) => { $('status').textContent = text; };
const state = { vrm: null, life: null, mixer: null, director: null, speech: null, clips: [], springs: null,
  skeleton: null, materials: new Map(), ready: false, loadMs: 0 };
const findClip = (name) => (name === '' ? state.relaxed : state.clips.find((c) => c.name === name));

function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return; // for a moment while the settings open: a camera of no size gives NaN, and her head stayed lost
  // Pixel ratio again on every resize: moving the window to a monitor with another scale (DPI) changes it.
  const ratio = Math.min(window.devicePixelRatio, 2);
  const size = renderer.getSize(new THREE.Vector2());
  if (ratio !== renderer.getPixelRatio()) renderer.setPixelRatio(ratio);
  if (size.x !== w || size.y !== h) renderer.setSize(w, h, false); // the same size again would only clear the picture
  const p = state.pad; // the window is larger while she swings; she stays as big and where she was
  if (p) camera.setViewOffset(...p.full, -p.l, -(p.t + p.top), w, h);
  else {
    camera.clearViewOffset();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
}
window.addEventListener('resize', resize);
// A DPI change alone (same CSS size on a monitor with another scale) fires no resize event.
const watchDpr = () => matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
  .addEventListener('change', () => { resize(); watchDpr(); }, { once: true });
watchDpr();
resize();

canvas.addEventListener('pointermove', (e) => {
  if (!state.life) return;
  const r = canvas.getBoundingClientRect();
  if (r.width && r.height) state.life.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
});

// Toon look: same textures, three-step ramp; the original PBR materials stay available.
const ramp = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 190, 190, 190, 255, 255, 255, 255, 255]), 3, 1);
ramp.minFilter = ramp.magFilter = THREE.NearestFilter;
ramp.needsUpdate = true;

function setShading(mode) {
  state.vrm.scene.traverse((obj) => {
    if (!obj.isMesh || obj.name === 'blush') return;
    const original = state.materials.get(obj) ?? obj.material;
    state.materials.set(obj, original);
    if (mode === 'pbr' || [original].flat()[0].isMToonMaterial) { // other characters bring their own anime shading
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

const TIP = 0.07; // m, from the toe bone to the tip of the shoe
function frame(kind) {
  if (kind === 'chest' || kind === 'chestSide') {
    const c = state.vrm.humanoid.getRawBoneNode(state.vrm.humanoid.getRawBoneNode('upperChest') ? 'upperChest' : 'chest').getWorldPosition(new THREE.Vector3());
    controls.target.set(c.x, c.y + 0.05, c.z + 0.08);
    if (kind === 'chest') camera.position.set(c.x, c.y + 0.07, c.z + 0.65);
    else camera.position.set(c.x + 0.5, c.y + 0.07, c.z + 0.4);
    controls.update();
    return;
  }
  if (kind === 'skirt' || kind === 'skirtSide' || kind === 'skirtBack') {
    // Follows the hips (sitting, lifted legs), close enough to see the hem against the thighs.
    const hp = state.vrm.humanoid.getRawBoneNode('hips').getWorldPosition(new THREE.Vector3());
    controls.target.set(hp.x, hp.y - 0.12, hp.z);
    if (kind === 'skirt') camera.position.set(hp.x + 0.35, hp.y - 0.05, hp.z + 1.05);
    else if (kind === 'skirtBack') camera.position.set(hp.x - 0.35, hp.y - 0.05, hp.z - 1.05);
    else camera.position.set(hp.x + 1.0, hp.y - 0.05, hp.z + 0.35);
    controls.update();
    return;
  }
  const h = state.vrm.humanoid.getRawBoneNode('head').getWorldPosition(new THREE.Vector3());
  // [distance, height offset from the head, side (1 = from the model's left)]
  const presets = { face: [0.55, 0.03, 0], bust: [1.5, -0.25, 0], full: [3.6, -0.75, 0],
    side: [0.9, -0.2, 1], legs: [2.0, -0.85, 0], legsSide: [2.0, -0.85, 1] };
  const [dist, dy, side] = presets[kind];
  const s = state.vrm.scene.scale.x;
  if (kind === 'full') {
    // Floor to hair for any character height (the head bone sits about 0.35 m below the top of the hair).
    const top = h.y + 0.35 * s;
    const far = (top * 0.55) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    // On the desktop she stands about 2 px above the lower edge of the picture, which is the edge of the screen; elsewhere there is a little floor under her.
    const toes = state.vrm.humanoid.getRawBoneNode('leftToes')?.getWorldPosition(new THREE.Vector3()).z ?? 0.08;
    const y = OVERLAY ? (top * 0.55 + 0.02) * (1 - (toes + TIP) / far) - 0.02 : top / 2;
    controls.target.set(0, y, 0);
    camera.position.set(0, y + 0.02, far);
    controls.update();
    return;
  }
  controls.target.set(0, h.y + dy * s, side ? 0.06 : 0);
  // Three-quarter side view (60 deg from the front): the jacket sleeve hides the tie in a pure profile.
  if (side) camera.position.set(dist * s * 0.87, h.y + dy * s, 0.06 + dist * s * 0.5);
  else camera.position.set(0, h.y + dy * s + 0.02, dist * s);
  controls.update();
}

/** Cloth test modes: 'off' (no physics), 'nocollide' (gravity and inertia, no colliders), 'full'. */
function springMode(mode) {
  const mgr = state.springs;
  if (!mgr) return;
  state.colliderBackup ??= new Map([...mgr.joints].map((j) => [j, j.colliderGroups]));
  for (const j of mgr.joints) j.colliderGroups = mode === 'nocollide' ? [] : state.colliderBackup.get(j);
  state.vrm.springBoneManager = mode === 'off' ? undefined : mgr;
  mgr.reset();
}

function chips(containerId, items, onClick, label = (x) => x) {
  const box = $(containerId);
  box.innerHTML = '';
  for (const item of items) {
    const b = document.createElement('button');
    b.textContent = label(item);
    b.dataset.value = item;
    b.onclick = () => {
      onClick(item);
      box.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
    };
    box.append(b);
  }
  return box;
}

const STATE_LABEL = { idle: 'Nečinná', listening: 'Poslouchá', thinking: 'Přemýšlí', speaking: 'Mluví',
  relaxed: 'Odpočívá', sitting: 'Sedí', lying: 'Leží', tummy: 'Na bříšku', hugging: 'Objímá kolena', kneeling: 'Klečí',
  crossed: 'Turecký sed', oneknee: 'Objímá koleno', elbows: 'Lokty o kolena', leanback: 'Sedí opřená dozadu', wall: 'Opřená o zeď' };
const EMOTION_LABEL = { neutral: 'neutrální', happy: 'radost', sad: 'smutek', angry: 'zlost', disgust: 'znechucení',
  confused: 'zmatení',
  surprised: 'překvapení', relaxed: 'klid', thinking: 'zamyšlení' };

/** Plays a speech file; gestures come from `cueText` (reply text with [[action:...]] tags) or the file's text. */
async function speak(name, cueText) {
  // Sitting stays sitting while talking (mouth, head motion and gestures still run).
  if (state.director.state !== 'sitting' && !LOW_STATES.includes(state.director.state)) state.director.setState('speaking');
  const item = await state.speech.play(name);
  const { cues } = parseCues(cueText ?? item.text);
  state.director.speak(cues, item.buffer.duration);
  status(`Mluví: „${item.text}“ · gesta: ${cues.map((c) => c.tag.split(':')[1]).join(', ')}`);
  return { ...item, cues };
}

/** Resolves every catalog entry to a clip (null = additive keys, undefined = source missing). */
async function resolveCatalog(catalog, vrm) {
  try {
    const files = await (await fetch(`${catalog.data.folders.vrma}index.json`)).json();
    catalog.addFolderFiles(files);
  } catch (err) {
    console.warn('[p2] no VRMA folder listing', err);
  }
  const vrmaLoader = new GLTFLoader();
  vrmaLoader.register((parser) => new VRMAnimationLoaderPlugin(parser));
  for (const e of catalog.entries) {
    const [kind, ...rest] = e.source.split(':');
    const ref = rest.join(':');
    if (kind === 'keys') e.clip = null;
    else if (kind === 'pose') e.clip = ref === 'neutral' ? state.relaxed : relaxedClip(vrm, e.id, catalog.data.poses[ref]);
    else if (kind === 'moves') { e.clip = compileMove(e, catalog.data.moves[ref]); continue; } // not a clip: flow.js lays it over the body
    else if (kind === 'vrm') e.clip = findClip(ref);
    else if (kind === 'mixamo') e.clip = findClip(`Mixamo: ${ref}`);
    else if (kind === 'bvh') {
      try {
        e.clip = await loadBvhClip(`${catalog.data.folders.bvh}${ref}.bvh`, vrm, `BVH: ${ref}`, e.lower);
      } catch (err) {
        console.warn(`[p2] BVH ${ref} failed`, err);
      }
    } else if (kind === 'vrma') {
      try {
        const gltf = await vrmaLoader.loadAsync(`${catalog.data.folders.vrma}${encodeURIComponent(ref)}`);
        e.clip = createVRMAnimationClip(gltf.userData.vrmAnimations[0], asVrm1(vrm));
        e.clip.name = `VRMA: ${ref}`;
      } catch (err) {
        console.warn(`[p2] VRMA ${ref} failed`, err);
      }
    }
    // Upper-body derivative of a full-body clip (legs from the neutral stance, listed bones calmed).
    if (e.clip && e.upperBody) e.clip = upperBodyClip(e.clip, vrm, `${e.clip.name} (upper body)`, e.upperBody, state.relaxed);
    if (e.clip && e.seconds) e.clip = repeatClip(e.clip, e.seconds);
    if (e.clip && !state.clips.includes(e.clip) && e.clip !== state.relaxed) {
      e.clip.userData.humanBones ??= new Set();
      if (e.layer !== 'gesture') completeClip(e.clip, state.relaxed, vrm);
      state.clips.push(e.clip);
    }
    if (e.clip === undefined) console.warn(`[p2] catalog entry ${e.id}: source ${e.source} not found`);
  }
}

/**
 * P5: talk to AIRA's core (prototypes/p5-core) over its WebSocket; replies are spoken sentence by sentence.
 * Runs after the character is ready and never blocks it: connecting (5 s limit, retries), the audio unlock
 * (first click/key) and the core's state are shown in the panel; without the core the avatar works alone.
 */
async function connectCore(port, token) {
  $('core-panel').hidden = false;
  const line = $('core-status');
  try {
    const { CoreLink } = await import('./corelink.js');
    const core = new CoreLink({ url: `ws://127.0.0.1:${Number(port)}/?token=${encodeURIComponent(token)}`,
      director: state.director, speech: state.speech, life: state.life,
      onStatus: (text, kind) => { line.textContent = text; line.dataset.kind = kind; } });
    state.core = core;
    state.speech.onEnd = null; // the stream decides when speaking ends
    const reply = $('core-reply');
    setInterval(() => { reply.textContent = core.text; }, 200);
    $('core-send').onclick = () => { core.say($('core-text').value); $('core-text').value = ''; };
    $('core-stop').onclick = () => core.stop();
    const TOOL_LABEL = { web_search: 'Hledám na internetu', web_read: 'Čtu stránku', look_at_screen: 'Dívám se na obrazovku', open_file: 'Otevírám soubor', avatar_action: 'Pohyb těla',
      list_allowed_directory: 'Prohlížím složku', search_files: 'Hledám soubory', read_text_file: 'Čtu soubor', create_text_file: 'Vytvářím soubor',
      open_application: 'Otevírám aplikaci', open_url: 'Otevírám stránku', show_draft: 'Píšu návrh', draw: 'Kreslím', handwrite: 'Píšu rukou', remember: 'Ukládám do paměti',
      list_edit: 'Upravuji seznam', task_add: 'Zapisuji úkol', task_list: 'Čtu úkoly', task_done: 'Odškrtávám úkol', obs_scene: 'Přepínám scénu v OBS', spotify_play: 'Pouštím Spotify', video_search: 'Hledám videa', media_control: 'Ovládám přehrávač',
      app_look: 'Dívám se do okna aplikace', app_click: 'Klikám v aplikaci', show_where: 'Ukazuju', app_type: 'Píšu do aplikace', music_play: 'Pouštím hudbu',
      music_stop: 'Vypínám hudbu', youtube_open: 'Otevírám YouTube' };
    core.onActivity = (m) => {
      const label = TOOL_LABEL[m.tool] ?? m.tool;
      $('core-activity').textContent = m.phase === 'start' ? `${label}…` : `${label}: ${m.phase === 'success' ? 'hotovo' : 'nepovedlo se'}`;
    };
    // Risky tool calls (writing a file…) wait for the user's decision here; the exact action is shown.
    core.onApproval = (m, answer) => {
      $('core-approval-text').textContent = `AIRA žádá o povolení: ${m.action}`;
      $('core-approval').hidden = false;
      const done = (ok) => { $('core-approval').hidden = true; answer(ok); };
      $('core-approve').onclick = () => done(true);
      $('core-deny').onclick = () => done(false);
    };
    const items = $('history-items');
    core.onHistory = (m) => {
      items.replaceChildren();
      if (m.error) { items.textContent = `Historie: ${m.error}`; return; }
      if (m.request === 'history.export') {
        const blob = new Blob([m.text], { type: m.format === 'json' ? 'application/json' : 'text/plain' });
        const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `aira-rozhovor.${m.format}` });
        a.click();
        return;
      }
      for (const it of m.items ?? []) {
        const li = document.createElement('li');
        li.textContent = m.request === 'history.list' ? `${it.startedAt?.slice(0, 16).replace('T', ' ')} · ${it.messages} zpráv · ${it.first ?? ''}`
          : `${it.role === 'user' ? 'Ty' : 'AIRA'}: ${it.text}`;
        const conv = it.conversationId ?? it.id;
        for (const f of ['md', 'txt', 'json']) {
          const b = Object.assign(document.createElement('button'), { textContent: f.toUpperCase() });
          b.onclick = () => core.send({ type: 'history.export', id: conv, format: f });
          li.append(' ', b);
        }
        items.append(li);
      }
    };
    $('history-search').onclick = () => core.send({ type: 'history.search', q: $('history-q').value });
    $('history-list').onclick = () => core.send({ type: 'history.list' });
    $('history-new').onclick = () => core.send({ type: 'chat.new' });
    $('core-mic').onclick = (e) => {
      const on = !e.target.classList.contains('active');
      e.target.classList.toggle('active', on);
      if (on) core.startMic().catch((err) => { line.textContent = `Mikrofon: ${err.message}`; line.dataset.kind = 'error'; });
      else core.stopMic();
    };
    core.start();
    if (new URLSearchParams(location.search).get('brain') === 'window') {
      const brain = $('live-brain');
      characterMenu($('live-character'), (text) => { $('live-status').textContent = text; }).catch((err) => console.warn('[p1] characters', err));
      if (OVERLAY && !localStorage.getItem('live-brain')) { // the app has a profile of its own: works at once, without a key
        localStorage.setItem('live-brain', 'cloud');
        localStorage.setItem('live-text-model', 'local');
      }
      if (localStorage.getItem('live-brain') === 'cloud') brain.value = 'cloud';
      brain.onchange = () => { localStorage.setItem('live-brain', brain.value); location.reload(); };
      if (brain.value === 'gemini') new (await import('./gemini.js')).GeminiLive(core);
      else new (await import('./cloud.js')).CloudBrain(core);
      if (OVERLAY) (await import('./desktop.js')).startDesktop(core);
      else document.querySelector('[data-frame=bust]').click();
    }
  } catch (err) {
    console.warn('[p5] core link failed', err);
    line.textContent = `Spojení s jádrem nelze vytvořit: ${err.message}`;
    line.dataset.kind = 'error';
  }
}

async function load() {
  const t0 = performance.now();
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const progress = (e) => { if (e.total) status(`Načítám model… ${Math.round((e.loaded / e.total) * 100)} %`); };
  let own = MODEL_URL === OWN_MODEL;
  const gltf = await loader.loadAsync(MODEL_URL, progress).catch((err) => {
    if (own) throw err;
    console.warn('[p1] character failed, using the own one', err); // deleted or broken file
    own = true;
    return loader.loadAsync(OWN_MODEL, progress);
  });
  const vrm = gltf.userData.vrm;
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  vrm.scene.traverse((o) => { o.frustumCulled = false; });
  scene.add(vrm.scene);
  state.vrm = vrm;
  state.springs = vrm.springBoneManager;
  state.facing = faceForward(vrm);
  vrm.scene.updateMatrixWorld(true);
  state.skirt = new Skirt(vrm);
  const blush = makeBlush(vrm);
  const props = new Props(vrm, {}, scene, MODEL_URL.match(/([\w-]+)\.vrm$/)?.[1]);
  if (own) state.clips = buildClips(vrm, gltf.animations);
  else {
    const mine = await loader.loadAsync(OWN_MODEL);
    state.clips = borrowClips(mine.userData.vrm, mine.animations, vrm);
    VRMUtils.deepDispose(mine.scene);
  }
  state.relaxed = relaxedClip(vrm);
  // Mixamo clips: real progress, a time limit per file, and a failed file never blocks the rest.
  state.loadFailures = [];
  try {
    const list = await (await fetch('./animations/mixamo/index.json')).json();
    let done = 0;
    status(`Převádím animace Mixamo 0/${list.length}`);
    const loaded = await Promise.allSettled(list.map((file) => withTimeout(
      loadMixamoClip(`./animations/mixamo/${encodeURIComponent(file)}`, vrm, `Mixamo: ${file.replace(/\.fbx$/i, '')}`),
      CLIP_TIMEOUT_MS, `${file}: nenačteno do ${CLIP_TIMEOUT_MS / 1000} s`).finally(() => {
      done += 1;
      status(`Převádím animace Mixamo ${done}/${list.length}`);
    })));
    loaded.forEach((r, i) => {
      if (r.status === 'fulfilled') state.clips.push(r.value);
      else {
        state.loadFailures.push(`${list[i]} (${r.reason?.message ?? r.reason})`);
        console.warn('[p1] Mixamo clip failed', list[i], r.reason);
      }
    });
  } catch (err) {
    state.loadFailures.push(`seznam animací Mixamo (${err.message})`);
    console.warn('[p1] no Mixamo animations', err);
  }
  status('Připravuji katalog a postavu…');
  for (const clip of state.clips) completeClip(clip, state.relaxed, vrm);
  state.catalog = await Catalog.load();
  await resolveCatalog(state.catalog, vrm);
  state.mixer = new THREE.AnimationMixer(vrm.scene);
  state.life = new Life(vrm, camera);
  state.life.blush = blush;
  state.life.armsOut = THREE.MathUtils.degToRad(gltf.parser.json.extras?.armsOut ?? 0); // tools/gothic/vrm.py
  state.life.gown = state.life.armsOut > 0.45;
  if (gltf.parser.json.extras?.bakedShade) vrm.scene.traverse((o) => { for (const m of [o.material ?? []].flat()) if (m.isMToonMaterial) {
    m.ignoreVertexColor = false;
    m.fragmentShader = m.fragmentShader.replaceAll('rgb *= vColor;', 'rgb *= vColor.rgb;'); // three made vColor a vec4, three-vrm 3 does not know
    m.needsUpdate = true;
  } });
  state.gestures = new GestureLayer(vrm);
  state.life.gestures = state.gestures;
  state.life.flow = new Flow(vrm, state.life);
  state.director = new Director({ mixer: state.mixer, catalog: state.catalog, gestures: state.gestures, life: state.life });
  state.life.standing = () => state.director.onFeet;
  state.life.props = Object.assign(props, { poses: state.catalog.data.poses, state: () => state.director.state });
  state.speech = new SpeechPlayer(state.life);
  state.twist = new TwistDriver(vrm);
  state.speech.onEnd = () => { if (state.director.state === 'speaking') state.director.setState('idle'); };
  state.loadMs = Math.round(performance.now() - t0);

  chips('states', STATES, (s) => { state.speech.stop(); state.director.setState(s); }, (s) => STATE_LABEL[s]);
  chips('emotions', EMOTIONS, (e) => state.director.react(e, Number($('intensity').value)), (e) => EMOTION_LABEL[e]);
  chips('gestures', state.catalog.tags.filter((t) => /^(action|sentence|idle|listen):/.test(t)), (g) => {
    const id = state.director.gesture(g);
    status(id ? `Gesto: ${id}` : `Gesto ${g}: teď nelze (žádná varianta pro tuto situaci)`);
  }, (t) => t.split(':')[1]);
  chips('speech', ['demo-cs', 'demo-cs-2', 'demo-cs-3', 'p2-question', 'p2-list', 'p2-negation', 'p2-unsure', 'p2-happy'],
    (n) => speak(n), (n) => n.replace('demo-cs', 'věta').replace('p2-', ''));
  $('states').querySelector('[data-value=idle]').classList.add('active');
  $('emotions').querySelector('[data-value=neutral]').classList.add('active');
  $('intensity').oninput = (e) => { state.life.intensity = Number(e.target.value); };

  const visemes = $('visemes');
  for (const name of VISEMES) {
    const b = document.createElement('button');
    b.textContent = name;
    b.onpointerdown = () => state.life.setViseme(name, 1);
    b.onpointerup = b.onpointerleave = () => state.life.setViseme(name, 0);
    visemes.append(b);
  }

  const clipSelect = $('clip');
  clipSelect.innerHTML = '<option value="">(řídí režisér podle situace)</option>' +
    state.clips.map((c) => `<option value="${c.name}">${c.name} (${c.duration.toFixed(1)} s)</option>`).join('');
  clipSelect.onchange = () => {
    if (clipSelect.value) state.director.play(findClip(clipSelect.value), { fade: 0.6 });
    else state.director.enterBase(state.director.state);
  };

  $('springs').onchange = (e) => {
    vrm.springBoneManager = e.target.checked ? state.springs : undefined;
    state.springs?.reset();
  };
  $('breath').onchange = (e) => { state.life.breath = e.target.checked; };
  $('blink').onchange = (e) => { state.life.autoBlink = e.target.checked; };
  $('look').onchange = (e) => { state.life.lookMode = e.target.value; };
  document.querySelectorAll('[data-frame]').forEach((b) => { b.onclick = () => frame(b.dataset.frame); });
  $('scale').oninput = (e) => vrm.scene.scale.setScalar(Number(e.target.value));
  $('turn').oninput = (e) => { vrm.scene.rotation.y = state.facing + THREE.MathUtils.degToRad(Number(e.target.value)); };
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
  state.director.setState('idle');
  frame('full');
  if (OVERLAY) {
    const { startOverlay } = await import('./overlay.js');
    const { Held } = await import('./held.js');
    state.held = state.life.held = new Held({ state, scene, camera, canvas, shadow });
    state.overlay = startOverlay({ renderer, controls, canvas, state });
  }
  // The character runs from here on, whatever happens with the core or the audio (P5 fix: the load used to
  // wait for the core connection, which waited for an AudioContext the browser keeps suspended until a click).
  if (OVERLAY) for (let i = 0; i < 45; i += 1) step(1 / 30); // out of the arms-wide pose of the file, clothes settled, before anyone sees her
  state.ready = true;
  const failed = state.loadFailures.length ? ` · nenačteno ${state.loadFailures.length}: ${state.loadFailures.join(', ')}` : '';
  status(`Načteno za ${(state.loadMs / 1000).toFixed(1)} s · ${state.clips.length} klipů${failed}`);
  if (PARAMS.get('core')) connectCore(PARAMS.get('core'), PARAMS.get('token') ?? '');
}

const CLIP_TIMEOUT_MS = 20000;
function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })])
    .finally(() => clearTimeout(timer));
}

// Render loop with stats.
const clock = new THREE.Clock();
const perf = { frames: 0, cpu: 0, last: performance.now(), fps: 0, cpuMs: 0 };
/** Moves the camera down to a pose near the floor and back to the user's own view afterwards. */
function followPose(dt) {
  const spec = state.catalog?.byTag(`state:${state.director.state}`).find((e) => e.camera)?.camera ?? null;
  if (spec !== (state.lowCamera ?? null)) {
    if (spec && !state.lowCamera) state.standingView = { position: camera.position.clone(), target: controls.target.clone() };
    state.lowCamera = spec;
    let to = state.standingView;
    if (spec) {
      const s = state.vrm.humanoid.getNormalizedBoneNode('hips').parent.getWorldScale(new THREE.Vector3()).y;
      const dist = spec[0] * s * Math.max(1, 1.2 / camera.aspect);
      to = { position: new THREE.Vector3(0, spec[1] * s + 0.25, dist), target: new THREE.Vector3(0, spec[1] * s, 0) };
    }
    state.cameraMove = { to, t: 0, from: { position: camera.position.clone(), target: controls.target.clone() } };
  }
  const m = state.cameraMove;
  if (!m) return; // the user may turn the camera as usual
  m.t = Math.min(1, m.t + dt / 1.2);
  const k = m.t * m.t * (3 - 2 * m.t);
  camera.position.lerpVectors(m.from.position, m.to.position, k);
  controls.target.lerpVectors(m.from.target, m.to.target, k);
  if (m.t === 1) state.cameraMove = null;
}

function step(dt) {
  state.director.update(dt);
  followPose(dt);
  state.mixer.update(dt);
  state.speech.update();
  state.life.update(dt);
  state.skirt.update();
  state.vrm.update(dt);
  state.held?.update(dt);
  state.twist.update();
  state.life.props?.place(dt, state.held?.brolly);
}
let lastFrame = 0;
function tick(now) {
  requestAnimationFrame(tick);
  // Frame limit: skip display frames until 1/FPS_CAP has passed (2 ms slack for vsync jitter).
  // Quiet standing needs no more than 60.
  const lively = state.pad || state.overlay?.dragging || state.held?.seat || state.director?.oneShot;
  const cap = lively ? FPS_CAP : Math.min(FPS_CAP, 60);
  if (cap && now - lastFrame < 1000 / cap - 2) return;
  lastFrame = now;
  const dt = Math.min(clock.getDelta(), 0.1);
  const c0 = performance.now();
  if (state.ready) step(dt);
  controls.update();
  if (state.ready || !OVERLAY) renderer.render(scene, camera); // on the desktop she shows only once she is whole and stands
  window.__afterRender?.(canvas); // screen recording copies the frame here (same task, buffer still valid)
  window.__overlayAfterRender?.(); // P4 hit test under the cursor (same reason)
  perf.cpu += performance.now() - c0;
  perf.frames += 1;
  const t = performance.now();
  if (t - perf.last > 500) {
    perf.fps = (perf.frames * 1000) / (t - perf.last);
    perf.cpuMs = perf.cpu / perf.frames;
    perf.frames = 0;
    perf.cpu = 0;
    perf.last = t;
    const i = renderer.info;
    const heap = performance.memory ? `${(performance.memory.usedJSHeapSize / 1e6).toFixed(0)} MB` : 'n/a';
    $('stats').textContent =
      `snímky/s   ${perf.fps.toFixed(0)}\nCPU/snímek ${perf.cpuMs.toFixed(2)} ms\n` +
      `draw calls ${i.render.calls}\ntrojúhelníky ${i.render.triangles}\n` +
      `textury    ${i.memory.textures}\nJS heap    ${heap}\n` +
      `stav       ${state.director?.state ?? '-'}\nklip       ${state.director?.current?.clip.name ?? '-'}`;
  }
}
requestAnimationFrame(tick);

window.__p1 = {
  get ready() { return state.ready; },
  get vrm() { return state.vrm; },
  get director() { return state.director; },
  get speech() { return state.speech; },
  get life() { return state.life; },
  get overlay() { return state.overlay; },
  get core() { return state.core; },
  stats: () => ({ fps: perf.fps, cpuMs: perf.cpuMs, calls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles, textures: renderer.info.memory.textures,
    geometries: renderer.info.memory.geometries, loadMs: state.loadMs,
    heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1e6 : null }),
  emotion: (name, w = 0.9) => state.director.react(name, w),
  viseme: (name, w = 1) => state.life.setViseme(name, w),
  /** Diagnostics: put one clip on the body directly (bypasses the situation logic). */
  clip: (name) => { state.director.settle(); return state.director.play(findClip(name) ?? state.relaxed, { fade: 0.5 }); },
  setState: (s) => state.director.setState(s),
  auto: (on) => { state.director.auto = on; },
  gesture: (g) => state.director.gesture(g),
  perform: (tag) => state.director.perform(tag),
  /** Diagnostics: switch the idle stance to a catalog entry now (normally rotates by itself). */
  variant: (id) => {
    state.director.idleVariant = state.catalog.get(id);
    state.director.enterBase('idle');
  },
  get catalog() { return state.catalog; },
  get gestures() { return state.gestures; },
  parseCues,
  speak,
  frame,
  springMode,
  /**
   * Vertex-level skirt check: skinned skirt vertices (every 3rd) inside a tapered thigh volume
   * (radii measured on the mesh, minus 6 mm tolerance). Returns count and the worst skirt parts.
   */
  skirtCheck: () => {
    if (!state.skirtVerts) {
      state.skirtVerts = [];
      state.vrm.scene.traverse((o) => {
        if (!o.isSkinnedMesh) return;
        const si = o.geometry.attributes.skinIndex;
        const sw = o.geometry.attributes.skinWeight;
        for (let i = 0; i < si.count; i += 3) {
          let best = -1; let bw = 0;
          for (let k = 0; k < 4; k += 1) if (sw.getComponent(i, k) > bw) { bw = sw.getComponent(i, k); best = si.getComponent(i, k); }
          const name = o.skeleton.bones[best]?.name ?? '';
          const m = name.match(/^Bn_[lmr]_(qun[A-Za-z]+|peplum[A-Z])/);
          if (m) state.skirtVerts.push({ mesh: o, i, part: name.replace(/_\d+.*$/, '') });
        }
      });
    }
    const R = [[0, 0.073], [0.25, 0.072], [0.4, 0.078], [0.55, 0.064], [0.7, 0.059], [0.85, 0.047], [1, 0.045]];
    const radius = (t) => {
      for (let k = 1; k < R.length; k += 1) {
        if (t <= R[k][0]) { const a = R[k - 1]; const b = R[k]; return a[1] + ((t - a[0]) / (b[0] - a[0])) * (b[1] - a[1]); }
      }
      return 0.045;
    };
    const h = state.vrm.humanoid;
    const legs = ['left', 'right'].map((s) => [h.getRawBoneNode(`${s}UpperLeg`).getWorldPosition(new THREE.Vector3()),
      h.getRawBoneNode(`${s}LowerLeg`).getWorldPosition(new THREE.Vector3())]);
    const v = new THREE.Vector3();
    const parts = {};
    let inside = 0;
    for (const sv of state.skirtVerts) {
      v.fromBufferAttribute(sv.mesh.geometry.attributes.position, sv.i);
      sv.mesh.applyBoneTransform(sv.i, v);
      sv.mesh.localToWorld(v);
      for (const [a, b] of legs) {
        const ab = b.clone().sub(a);
        const t = THREE.MathUtils.clamp(v.clone().sub(a).dot(ab) / ab.lengthSq(), 0, 1);
        if (t <= 0 || t >= 1) continue;
        const d = v.distanceTo(a.clone().addScaledVector(ab, t));
        if (d < radius(t) - 0.006) { inside += 1; parts[sv.part] = (parts[sv.part] ?? 0) + 1; break; }
      }
    }
    return { inside, total: state.skirtVerts.length, parts };
  },
  shading: setShading,
  look: (mode) => { state.life.lookMode = mode; },
  turn: (deg) => { state.vrm.scene.rotation.y = state.facing + THREE.MathUtils.degToRad(deg); },
  /** CSS pixels of one metre where she stands. */
  get pad() { return state.pad; },
  get skirt() { return state.skirt; },
  pxPerMetre: () => (state.pad?.full[1] ?? canvas.clientHeight) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.distanceTo(controls.target)),
  blink: (on) => { state.life.autoBlink = on; },
  hold: (name, value) => state.life.hold(name, value),
  clipNames: () => ['', ...state.clips.map((c) => c.name)],
  clipDuration: (name) => (findClip(name) ?? state.relaxed).duration,
  /** Renders now and returns the canvas as a JPEG data URL (same task, so no preserveDrawingBuffer needed). */
  capture: () => {
    renderer.render(scene, camera);
    return canvas.toDataURL('image/jpeg', 0.85);
  },
  pointer: (x, y) => { state.life.pointer.set(x, y); state.life.lookMode = 'cursor'; },
  /** Throughput benchmark independent of requestAnimationFrame (GPU synced by a 1-pixel readback). */
  bench: (n = 300) => {
    const gl = renderer.getContext();
    const px = new Uint8Array(4);
    const times = [];
    for (let i = 0; i < n; i += 1) {
      const t0 = performance.now();
      step(1 / 60);
      renderer.render(scene, camera);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const avg = times.reduce((s, x) => s + x, 0) / n;
    return { frames: n, avgMs: +avg.toFixed(2), p95Ms: +times[Math.floor(n * 0.95)].toFixed(2), maxFps: +(1000 / avg).toFixed(0) };
  },
  /** Deterministic still: advance the whole pipeline `frames` times by dt without rendering in between. */
  advance: (frames = 1, dt = 1 / 60) => {
    for (let i = 0; i < frames; i += 1) step(dt);
    renderer.render(scene, camera);
  },
  expressions: () => Object.keys(state.vrm.expressionManager.expressionMap),
  humanBones: () => Object.keys(state.vrm.humanoid.humanBones),
};

startHarness(window.__p1);

load().catch((err) => {
  console.error(err);
  status(`Chyba načtení: ${err.message}`);
});
