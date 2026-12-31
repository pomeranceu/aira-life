// Her window without a screen: thrown, sitting on a window that moves and closes, held by the hand, a giant. Run: node body_check.js
const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

const area = { x: 0, y: 0, width: 2560, height: 1400 };
const display = { id: 1, bounds: { x: 0, y: 0, width: 2560, height: 1440 }, workArea: area, scaleFactor: 1 };
const cursor = { x: 1000, y: 1000 };
const ipc = {};
const sent = [];
let bounds = { x: 1000, y: 900, width: 310, height: 500 };
const web = Object.assign(new EventEmitter(), { send: (...m) => sent.push(m), setAudioMuted() {}, isAudioMuted: () => false, setWindowOpenHandler() {} });
class BrowserWindow extends EventEmitter {
  constructor(o) { super(); this.webContents = web; bounds = { x: o.x, y: o.y, width: o.width, height: o.height }; }
  getBounds() { return { ...bounds }; }
  setBounds(b) { for (const v of Object.values(b)) assert(Number.isFinite(v), JSON.stringify(b)); bounds = { ...bounds, ...b }; }
  isVisible() { return true; }
  isDestroyed() { return false; }
  isAlwaysOnTop() { return true; }
}
for (const f of ['setAlwaysOnTop', 'setIgnoreMouseEvents', 'showInactive', 'loadURL', 'show', 'moveTop']) BrowserWindow.prototype[f] = () => {};
const app = Object.assign(new EventEmitter(), { requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), quit() {}, setAppUserModelId() {}, setPath() {}, commandLine: { appendSwitch() {} }, disableHardwareAcceleration() {} });
const electron = { app, BrowserWindow, Menu: { buildFromTemplate: () => ({ popup() {} }) }, Tray: class { setToolTip() {} on() {} },
  ipcMain: { on: (k, f) => { ipc[k] = f; }, handle: (k, f) => { ipc[k] = f; } }, globalShortcut: {},
  screen: Object.assign(new EventEmitter(), { getAllDisplays: () => [display], getPrimaryDisplay: () => display, getDisplayMatching: () => display, getDisplayNearestPoint: () => display, getCursorScreenPoint: () => ({ ...cursor }), screenToDipRect: (_w, r) => r, screenToDipPoint: (p) => p }),
  session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } }, dialog: {}, nativeImage: {} };
const helper = Object.assign(new EventEmitter(), { stdin: { end() {} }, stdout: new EventEmitter(), kill() {} });
const fakes = { electron, child_process: { spawn: () => helper, spawnSync() {} }, http: { get: () => ({ on() {} }) },
  fs: { ...require('fs'), mkdirSync() {}, openSync: () => 1, writeFileSync() {}, readFileSync: () => { throw new Error('none'); } } };
const load = Module._load;
Module._load = (name, ...rest) => fakes[name.replace('node:', '')] ?? load(name, ...rest);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const windows = (...list) => helper.stdout.emit('data', `${JSON.stringify(list)}\n`);
const pad = () => last('pad')?.[1] ?? { l: 0, r: 0, t: 0, b: 0 }; // null = no room around her
const her = () => { const p = pad(); return { x: bounds.x + p.l, y: bounds.y + p.t, width: bounds.width - p.l - p.r, height: bounds.height - p.t - p.b }; };
const last = (kind) => sent.filter(([k]) => k === kind).at(-1);
const SEAT = 250;
const grab = () => ipc['drag-start'](null, { l: 100, r: 100, t: 100, b: 100, x: 0, y: 0, seat: SEAT });
async function moveMouse(x, y, ms) {
  const from = { ...cursor };
  const t0 = Date.now();
  for (let k = 0; k < 1;) { k = Math.min(1, (Date.now() - t0) / ms); cursor.x = from.x + (x - from.x) * k; cursor.y = from.y + (y - from.y) * k; await wait(8); }
}

(async () => {
  require('./main.js');
  await wait(50);
  const floor = area.height - her().height;
  assert.equal(her().y, floor);

  // Lifted and put down gently over a window: she sits on its edge, not on the ground.
  const win = [7, 700, 600, 900, 500];
  Object.assign(cursor, { x: her().x + 150, y: floor + 60 });
  grab();
  windows(win);
  await moveMouse(1100, 300, 300);
  await wait(250);
  ipc['drag-end'](null);
  await wait(900);
  assert.equal(her().y, 600 - SEAT);
  assert.deepEqual(last('seat').slice(1), [true]);
  assert.equal(ipc.walk(null, 0, 100), false, 'she does not walk on a window');
  // The window moves: she goes with it. Another one comes over a different place: nothing changes.
  const { x } = her();
  windows([9, 0, 0, 300, 300], [7, 800, 500, 900, 500]);
  assert.deepEqual([her().x, her().y], [x + 100, 500 - SEAT]);
  // Closed: she falls to the ground. (Too low to sit on is not offered below.)
  windows();
  assert.deepEqual(last('seat').slice(1), [false, true]);
  await wait(900);
  assert.equal(her().y, floor);

  // Thrown to the right: she flies on, off the side of the screen, and lands inside it. Held by the hand: the window comes to her body.
  Object.assign(cursor, { x: her().x + 150, y: floor + 60 });
  grab();
  await moveMouse(1500, 300, 250);
  const at = her();
  ipc['drag-end'](null, { x: 0, y: 40 });
  assert.equal(her().y, at.y + 40);
  await wait(1800);
  assert(her().x > at.x + 100, `flew from ${at.x} to ${her().x}`);
  assert(her().x + her().width <= area.width && her().y === floor);

  // Asked to sit on a window: the free one is found, a covered or maximized one is not.
  const found = ipc['find-seat'](null, SEAT);
  windows([1, 0, 0, 2560, 1400]);
  assert.equal(await found, null);
  windows([7, 700, 1300, 900, 100]);
  assert.equal(await ipc['find-seat'](null, SEAT), null, 'her feet would be under the screen');
  windows([7, 700, 600, 900, 500], [1, 0, 0, 2560, 1400]);
  const there = await ipc['find-seat'](null, SEAT);
  assert.equal(there.y, 600 - SEAT);
  assert.equal(await ipc.sit(null, there), true);
  assert.equal(her().y, 600 - SEAT);

  // Put down with the edge at her waist: up on it. Low windows: her legs hang, so that her feet stay on the screen.
  const put = async (list, y) => {
    Object.assign(cursor, { x: her().x + 150, y: her().y + 60 });
    grab();
    windows(list);
    await moveMouse(1100, y + 60, 300);
    await wait(500);
    ipc['drag-end'](null);
    await wait(900);
    return her().y;
  };
  assert.equal(await put([7, 700, 500, 900, 500], 500 - SEAT + 60), 500 - SEAT, 'edge at her waist');
  assert.equal(await put([7, 700, floor + SEAT + 80, 900, 200], 200), floor + 80, 'a low window');
  assert.equal(await put([7, 700, 600, 900, 500], 600 - SEAT + 250), floor, 'far below the edge');
  windows([7, 700, 600, 900, 500]);
  assert.equal(await ipc.sit(null, await ipc['find-seat'](null, SEAT)), true);

  // The settings while she sits there: she stays on the edge, also when the window moves high up, she is made bigger, or they are closed.
  ipc.set(null, 'panel', true);
  const open = () => last('panel')[1];
  const inside = () => ({ x: bounds.x + (open().side === 'left' ? open().width : 0), y: bounds.y + open().extra, height: bounds.height - open().extra - open().under });
  assert.equal(inside().y, 600 - SEAT, 'the settings do not take her down');
  const { x: was } = inside();
  windows([7, 720, 255, 900, 500]);
  assert.deepEqual([inside().x, inside().y], [was + 20, 255 - SEAT]);
  assert(bounds.y >= 0 && bounds.height === Math.max(780, inside().height), 'on the screen');
  const tall = inside().height;
  ipc.size(null, 0.45);
  assert(inside().height !== tall);
  assert(Math.abs(inside().y - 255 + 40 + (SEAT - 40) * (inside().height - 40) / (tall - 40)) <= 1, 'her hips stay on the edge');
  ipc.size(null, tall / area.height);
  windows([7, 700, 600, 900, 500]);
  ipc.set(null, 'panel', false);
  assert.equal(her().y, 600 - SEAT);

  // The window is closed while the settings are open: down on the ground, and they stay open.
  ipc.set(null, 'panel', true);
  windows();
  assert.deepEqual([inside().y, open() !== null, last('seat')[1]], [area.height - inside().height, true, false]);
  ipc.set(null, 'panel', false);
  windows([7, 700, 600, 900, 500]);
  assert.equal(await ipc.sit(null, await ipc['find-seat'](null, SEAT)), true);

  // Climbs up the front of a window by herself; it moves meanwhile. Closed on the way: false, and she is let down.
  const down = ipc['get-down'](null);
  assert.equal(pad().umbrella, 'open');
  await wait(2100);
  assert.deepEqual([pad().umbrella, last('seat')[1], ipc['get-down'](null) === down], ['float', false, true]);
  assert.equal(await down, true, 'floats down past the edge she sat on');
  assert.equal(her().y, area.height - her().height);
  const goal = await ipc['find-seat'](null, SEAT);
  assert.deepEqual([goal.edge, goal.bottom], [600, 1100]);
  const way = ipc.climb(null, goal, 40);
  await wait(1000);
  assert(her().y < area.height - her().height && her().y > 600 - SEAT);
  windows([7, 700, 560, 900, 500]);
  assert.equal(await way, true);
  assert.equal(her().y, 560 - SEAT);
  assert.equal(await ipc.settle(null, goal), true);
  assert.equal(her().y, 560 - SEAT);
  await ipc['get-down'](null);
  const cut = ipc.climb(null, await ipc['find-seat'](null, SEAT), 40);
  await wait(400);
  windows();
  assert.equal(await cut, false);
  await ipc.land(null);
  assert.equal(her().y, area.height - her().height);
  windows([7, 700, 600, 900, 500]);
  assert.equal(await ipc.sit(null, await ipc['find-seat'](null, SEAT)), true);

  // A giant from there, poked away: her usual size on the ground.
  const { width, height } = her();
  const shown = ipc.giant(null, 0.12);
  await wait(2200);
  assert(Math.abs(her().x + her().width / 2 - area.width / 2) <= 1, 'in the middle of the screen');
  assert(pad().giant && her().height > 4 * area.height && bounds.width === area.width && bounds.height === area.height);
  ipc.giant(null, null);
  assert.equal(await shown, false);
  assert.deepEqual([her().width, her().height, her().y], [width, height, floor]);
  console.log('body_check: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
