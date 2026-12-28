// P4 prototype: AIRA's character window as a desktop overlay on Windows 10 (Electron; Windows 10 x64 is
// the only target platform, see architecture 11.6).
// Transparent, frameless, always on top; clicks pass through everywhere except on the character
// (decided per pixel in the page, see p1-vrm/src/overlay.js); drag to move, Ctrl + wheel to resize;
// several monitors with different scaling. The page is the P1-P3 viewer in overlay mode, served by
// prototypes/p1-vrm/serve.py (the animation system is reused, not copied).
//
// Started without --test it is the whole AIRA Life app: it starts the core and services hidden (start_aira.ps1),
// shows her when the page answers, has a menu (right click, tray) and ends the core when it quits.
//
// Options: --fps=30|60  --display=<index>  --test  (test API on 127.0.0.1:5199, probe window behind)
const { app, BrowserWindow, Menu, Tray, ipcMain, screen, session, globalShortcut } = require('electron');
const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const arg = (name, def) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : (process.argv.includes(`--${name}`) ? true : def);
};
const FPS = Number(arg('fps', 60));
const TEST = Boolean(arg('test', false));
const DATA = 'D:\\AI\\AIRA-Life-data';
const PAGE = 'http://127.0.0.1:8792';
const TOKEN = crypto.randomBytes(16).toString('hex');
const VIEWER = TEST ? `http://127.0.0.1:5173/?overlay=1&fps=${FPS}&mute=1` : `${PAGE}/?overlay=1&fps=${FPS}&core=5290&token=${TOKEN}&brain=window`;
const CORE_SCRIPT = path.join(__dirname, '..', 'p5-core', 'start_aira.ps1');
const ASPECT = 0.62; // width / height of the character window
const MIN_H = 260;

const ICON = path.join(__dirname, 'icon.png');

let win = null;
let tray = null;
let probe = null;
const state = { hit: false, ignoring: true, dragging: false, drag: null, resizes: 0, renderer: {} };

// The screen where the user wants her; she leaves it only to touch something elsewhere. Known by its place on the desktop:
// Windows gave the displays other ids after a restart of the computer (2026-12-28).
let homeAt = null;
const placeOf = (d) => `${d.bounds.x},${d.bounds.y}`;
const homeDisplay = () => screen.getAllDisplays().find((d) => placeOf(d) === homeAt) ?? screen.getPrimaryDisplay();

// Keep the window inside the work area of the display it is mostly on (never lost off-screen).
function clampToDisplay(b) {
  const area = screen.getDisplayMatching(b).workArea;
  const height = Math.min(Math.max(b.height, MIN_H), area.height);
  const width = Math.round(height * ASPECT);
  return {
    x: Math.min(Math.max(b.x, area.x), area.x + area.width - width),
    y: Math.min(Math.max(b.y, area.y), area.y + area.height - height),
    width, height,
  };
}

// Settings open beside her: the window grows to the side with room (and up, when she is small); she stays where she is.
const PANEL_W = 760;
const PANEL_H = 780;
let panel = null; // { side, width, extra } while the settings are open
let reopen = false; // the settings are put away while she is held and come back when she stands again

// See-through room around her: { l, t, r, b } in px, so that nothing of her is cut off at the edge of the window. At the sides
// always, all around while she swings from the mouse or jumps (`air`). Not together with the settings.
let pad = null;
const outer = (b) => (pad ? { x: b.x - pad.l, y: b.y - pad.t, width: b.width + pad.l + pad.r, height: b.height + pad.t + pad.b } : b);
/** The window around her place `b`, with that room. */
function around(b, room) {
  const side = Math.round(b.width * 0.4);
  pad = room === null ? null : { l: side, t: 0, r: side, b: 0, ...room };
  tellPad(b);
  win.setBounds(outer(b));
}
function tellPad(b = character()) { win.webContents.send('pad', pad && { ...pad, width: b.width, height: b.height }); }

/** Her own part of the window. */
function character() {
  const b = win.getBounds();
  if (pad) return { x: b.x + pad.l, y: b.y + pad.t, width: b.width - pad.l - pad.r, height: b.height - pad.t - pad.b };
  if (!panel) return b;
  return { x: b.x + (panel.side === 'left' ? panel.width : 0), y: b.y + panel.extra, width: b.width - panel.width, height: b.height - panel.extra };
}

const ground = (b) => { const a = screen.getDisplayMatching(b).workArea; return a.y + a.height - b.height; };

// One movement at a time (walk, fall); calling `moving(false)` ends it where she is.
let moving = null;
function move(step) {
  moving?.(false);
  return new Promise((resolve) => {
    let last = Date.now();
    const end = (done) => { clearInterval(timer); moving = null; resolve(done); };
    const timer = setInterval(() => {
      if (win.isDestroyed()) { end(false); return; }
      const now = Date.now();
      if (step(Math.min(0.05, (now - last) / 1000))) end(true);
      last = now;
    }, 8);
    moving = end;
  });
}

/** Dropped in the air: she falls to the bottom of that screen. The page hears how hard she hits it: 0-1, 1 = from two fifths of the screen. */
function fall(gravity = 4200) {
  const b = clampToDisplay(character());
  const floor = ground(b);
  const hard = Math.min(1, (floor - b.y) / (0.4 * screen.getDisplayMatching(b).workArea.height));
  let y = b.y;
  let v = 0;
  win.setBounds(outer(b));
  return move((dt) => {
    v += gravity * dt;
    y += v * dt;
    if (y >= floor) { y = floor; v = 0; if (gravity > 3000 && hard > 0.02) win.webContents.send('impact', hard); }
    win.setBounds(outer({ ...b, y: Math.round(y) }));
    return y === floor && v === 0;
  });
}

/** Walks along the bottom to `x`, `speed` in px/s. False when interrupted. */
function walk(x, speed) {
  if (panel || state.dragging || !win.isVisible() || !(speed > 0)) return false;
  const b = character();
  let at = b.x;
  const y = ground(b);
  return move((dt) => {
    const left = x - at;
    at = Math.abs(left) <= speed * dt ? x : at + Math.sign(left) * speed * dt;
    win.setBounds(outer({ ...b, x: Math.round(at), y }));
    return at === x;
  });
}

/** Jumps to a place in the air (to touch something there) and stays until `land`. False when interrupted. */
function hop(x, y) {
  if (panel || state.dragging || !win.isVisible() || ![x, y].every(Number.isFinite)) return false;
  moving?.(false);
  const from = character();
  around(from, { t: 40, air: true });
  const far = Math.hypot(x - from.x, y - from.y);
  const long = Math.min(1.6, 0.6 + far / 1100);
  let k = 0;
  return move((dt) => {
    k = Math.min(1, k + dt / long);
    const e = k * k * (3 - 2 * k);
    win.setBounds(outer({ ...from, x: Math.round(from.x + (x - from.x) * e), y: Math.round(from.y + (y - from.y) * e) }));
    return k === 1;
  });
}

/** A real jump from the edge of one screen to `x` on another: pushes off, flies in an arc and lands on its bottom. */
async function leap(x) {
  if (panel || state.dragging || !win.isVisible() || !Number.isFinite(x)) return false;
  moving?.(false);
  const from = character();
  const y = ground({ ...from, x });
  const g = 3.6 * from.height;
  const top = Math.min(from.y, y) - from.height * 0.2;
  const up = Math.sqrt((2 * (from.y - top)) / g);
  const long = up + Math.sqrt((2 * (y - top)) / g);
  around(from, { t: 40, air: true, leap: long });
  let t = 0;
  const done = await move((dt) => {
    t = Math.min(long, t + dt);
    win.setBounds(outer({ ...from, x: Math.round(from.x + (x - from.x) * (t / long)), y: Math.round(top + (g * (t - up) ** 2) / 2) }));
    return t === long;
  });
  if (done) around({ ...from, x, y });
  return done;
}

/** Down to the ground, then the window has only its usual room again. */
async function land(gravity) {
  await fall(gravity);
  if (state.dragging || win.isDestroyed()) return; // caught in the air
  around(character(), pad && { l: pad.l, t: pad.t, r: pad.r, b: pad.b }); // she still straightens up: the room stays for a moment
  const wide = pad;
  setTimeout(() => {
    if (win.isDestroyed() || state.dragging || pad !== wide) return;
    if (reopen) { reopen = false; place(character(), true); } else around(character());
  }, 900);
}

// Above everything. The lower levels ("floating") are kept just under the taskbar, and with a taskbar that hides itself
// she dropped behind the other windows on a click (2026-12-28).
const onTop = (on) => win.setAlwaysOnTop(on, 'screen-saver');

/** Puts her there, with the settings beside her when `open`. */
function place(at, open = Boolean(panel)) {
  moving?.(false);
  const b = clampToDisplay(at);
  if (!TEST) b.y = ground(b); // gravity
  if (!open) {
    panel = null;
    win.webContents.send('panel', null);
    around(b);
    return;
  }
  const area = screen.getDisplayMatching(b).workArea;
  const width = Math.min(PANEL_W, area.width - b.width);
  const left = b.x - area.x;
  const right = area.x + area.width - b.x - b.width;
  const side = left >= width || left >= right ? 'left' : 'right';
  if (side === 'left') b.x = Math.max(b.x, area.x + width); else b.x = Math.min(b.x, area.x + area.width - b.width - width);
  const extra = Math.max(0, Math.min(PANEL_H, area.height) - b.height);
  b.y = Math.max(b.y, area.y + extra);
  around(b, null);
  panel = { side, width, extra };
  win.setBounds({ x: side === 'left' ? b.x - width : b.x, y: b.y - extra, width: b.width + width, height: b.height + extra });
  win.webContents.send('panel', panel);
}

/** Level 3: she stands in the middle of the screen with the cursor for a while; dragging her away works as usual. */
function getInWay() {
  if (panel || state.dragging || !win.isVisible()) return;
  moving?.(false);
  const was = character();
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  around({ ...was, x: Math.round(area.x + (area.width - was.width) / 2), y: area.y + area.height - was.height });
  const there = character();
  setTimeout(() => {
    const b = character();
    if (!panel && !state.dragging && b.x === there.x && b.y === there.y) around(was);
  }, 8000);
}

// What the user set in the window survives a restart.
const SAVED = path.join(DATA, 'app', 'window.json');
function saved() { try { return JSON.parse(fs.readFileSync(SAVED, 'utf8')); } catch { return {}; } }
function save() {
  if (TEST || !win || win.isDestroyed()) return;
  try { fs.writeFileSync(SAVED, JSON.stringify({ bounds: character(), quiet: win.webContents.isAudioMuted(), top: win.isAlwaysOnTop(), home: homeAt })); } catch (e) { console.error(e); }
}

/** Tells the page where the cursor is over its window. */
function followCursor() {
  let out = true;
  setInterval(() => {
    if (win.isDestroyed() || !win.isVisible()) return;
    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    const inside = p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height;
    if (!inside && out) return;
    out = !inside;
    win.webContents.send('cursor', inside ? p.x - b.x : -1, inside ? p.y - b.y : -1);
  }, 25);
}

function setIgnore(ignore) {
  if (state.ignoring === ignore) return;
  state.ignoring = ignore;
  // forward: the page still receives mousemove while clicks go to the window below.
  win.setIgnoreMouseEvents(ignore, { forward: true });
}

/** Bottom right corner of the chosen display. */
function home() {
  const d = screen.getAllDisplays()[Number(arg('display', NaN))] ?? homeDisplay();
  const height = Math.round(d.workArea.height * 0.7);
  const width = Math.round(height * ASPECT);
  return { x: d.workArea.x + d.workArea.width - width - 40, y: d.workArea.y + d.workArea.height - height, width, height };
}

function createWindow() {
  const before = TEST ? {} : saved();
  if (typeof before.home === 'string') homeAt = before.home;
  win = new BrowserWindow({
    ...home(), show: false, transparent: true, frame: false, resizable: false, hasShadow: false,
    minimizable: false, // a click on her taskbar button only shows her, it hid her before
    alwaysOnTop: true, skipTaskbar: false, backgroundColor: '#00000000', title: 'AIRA Life', icon: ICON,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false,
      sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  if ([before.bounds?.x, before.bounds?.y, before.bounds?.width, before.bounds?.height].every(Number.isFinite)) place(homeAt === null || screen.getDisplayMatching(before.bounds).id === homeDisplay().id ? before.bounds : { ...home(), height: before.bounds.height });
  onTop(before.top !== false);
  win.webContents.setAudioMuted(before.quiet === true);
  followCursor();
  win.setIgnoreMouseEvents(true, { forward: true });
  win.showInactive(); // does not take the keyboard from a film or a game
  if (TEST) win.loadURL(VIEWER); else loadWhenServed();
  win.webContents.on('did-start-loading', () => { drop(); if (panel) place(character(), false); }); // a new character reloads the page
  // Only her own page runs in this window; everything else belongs to the user's browser.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`${new URL(VIEWER).origin}/`)) e.preventDefault(); });
  win.on('close', save);
  win.on('closed', () => app.quit());
}

// ---- the app: core, menu, tray ---------------------------------------------------------------------
let core = null;
function startCore() {
  fs.mkdirSync(DATA, { recursive: true });
  const log = fs.openSync(path.join(DATA, 'aira-life.log'), 'w');
  core = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', CORE_SCRIPT],
    { windowsHide: true, stdio: ['ignore', log, log], env: { ...process.env, AIRA_NO_BROWSER: '1', AIRA_CORE_TOKEN: TOKEN } });
}

/** The core only; Whisper, voices and the model keep running, so the next start is quick. */
function stopCore() {
  core?.kill();
  spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', CORE_SCRIPT, '-Stop'], { windowsHide: true, timeout: 15000 });
}

function loadWhenServed() {
  http.get(`${PAGE}/`, (res) => { res.resume(); if (!win?.isDestroyed()) win.loadURL(VIEWER); })
    .on('error', () => setTimeout(() => { if (win && !win.isDestroyed()) loadWhenServed(); }, 500));
}

const tell = (command) => { win.show(); win.webContents.send('command', command); };
function menu(inCall) {
  return Menu.buildFromTemplate([
    { label: inCall ? 'Zavěsit' : 'Zavolat', click: () => tell('call') },
    { label: 'Napsat jí', click: () => { tell('chat'); win.focus(); } },
    { label: 'Přestaň mluvit', click: () => tell('stop') },
    { label: 'Tichý režim (jen text)', type: 'checkbox', checked: win.webContents.isAudioMuted(), click: (i) => win.webContents.setAudioMuted(i.checked) },
    { type: 'separator' },
    { label: 'Vždy navrchu', type: 'checkbox', checked: win.isAlwaysOnTop(), click: (i) => onTop(i.checked) },
    { label: 'Vrátit do rohu', click: () => { place(home()); win.show(); } },
    { label: win.isVisible() ? 'Schovat' : 'Ukázat', click: () => (win.isVisible() ? win.hide() : win.show()) },
    { label: 'Nastavení', click: () => { tell('settings'); win.focus(); } },
    { type: 'separator' },
    { label: 'Ukončit', click: () => app.quit() },
  ]);
}
let calling = false;
ipcMain.on('calling', (_e, on) => { calling = Boolean(on); });
ipcMain.on('menu', () => menu(calling).popup({ window: win }));
ipcMain.handle('stage', () => {
  const b = character();
  const d = screen.getDisplayMatching(b);
  return { x: b.x, left: d.workArea.x, right: d.workArea.x + d.workArea.width - b.width, cursorHere: screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id === d.id };
});
ipcMain.handle('spot', (_e, x, y) => {
  const here = character();
  const p = Number.isFinite(x) && Number.isFinite(y) ? screen.screenToDipPoint({ x: Math.round(x), y: Math.round(y) }) : { x: here.x, y: here.y };
  const mine = screen.getDisplayMatching(here);
  const d = screen.getDisplayNearestPoint(p);
  return { x: p.x, y: p.y, same: d.id === mine.id, here, area: d.workArea, from: mine.workArea };
});
ipcMain.handle('hop', (_e, x, y) => hop(Math.round(x), Math.round(y)));
ipcMain.handle('leap', (_e, x) => leap(Math.round(x)));
ipcMain.handle('land', () => land(1800)); // from her own jump: softly, on her feet
ipcMain.handle('walk', (_e, x, speed) => walk(Math.round(x), speed));
ipcMain.handle('state', () => ({ quiet: win.webContents.isAudioMuted(), top: win.isAlwaysOnTop(), size: character().height / screenHeight() }));
/** The screens from the left for the settings; `id` = she lives there from now on. */
ipcMain.handle('screens', (_e, id) => {
  const all = screen.getAllDisplays().sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
  if (all.some((d) => d.id === id)) {
    homeAt = placeOf(all.find((d) => d.id === id));
    const here = character();
    if (screen.getDisplayMatching(here).id !== id) {
      const h = home();
      place({ ...h, x: h.x + h.width - here.width, y: h.y + h.height - here.height, width: here.width, height: here.height });
    }
    save();
  }
  return all.map((d) => ({ id: d.id, width: d.bounds.width, height: d.bounds.height, main: d.id === screen.getPrimaryDisplay().id, home: d.id === (homeAt === null ? screen.getDisplayMatching(character()) : homeDisplay()).id }));
});
ipcMain.on('set', (_e, what, on) => {
  if (what === 'quiet') win.webContents.setAudioMuted(on);
  if (what === 'top') onTop(on);
  if (what === 'home') place(home());
  if (what === 'panel' && on !== Boolean(panel)) place(character(), on);
  if (what === 'walk') moving?.(false);
  if (what === 'block') getInWay();
  if (what === 'quit') app.quit();
  if (['quiet', 'top', 'home'].includes(what)) save();
});
const characters = require('./characters')(DATA, PAGE);
ipcMain.handle('add-character', () => characters.choose(win));
ipcMain.handle('remove-character', (_e, id, name) => characters.remove(win, String(id), String(name)));
ipcMain.on('show', () => win.showInactive());
ipcMain.on('hide', () => win.hide());

function startApp() {
  // The microphone is for her page only; nothing else is allowed.
  const mine = (url) => { try { return new URL(url).origin === PAGE; } catch { return false; } };
  session.defaultSession.setPermissionRequestHandler((wc, what, done, d) => done(what === 'media' && mine(d.requestingUrl ?? wc.getURL())));
  session.defaultSession.setPermissionCheckHandler((_wc, what, origin) => what === 'media' && mine(origin));
  startCore();
  createWindow();
  tray = new Tray(ICON);
  tray.setToolTip('AIRA Life');
  tray.on('click', () => { win.show(); win.moveTop(); });
  win.on('minimize', () => win.restore()); // "show desktop"
  tray.on('right-click', () => tray.popUpContextMenu(menu(calling)));
}

ipcMain.on('hit', (_e, over) => {
  state.hit = over;
  if (!state.dragging) setIgnore(!over);
});

// Drag: the page reports press/release on the character; the window follows the cursor meanwhile.
ipcMain.on('drag-start', (_e, room) => {
  moving?.(false);
  if (state.drag) clearInterval(state.drag.timer);
  const c = screen.getCursorScreenPoint();
  const b = character();
  state.dragging = true;
  setIgnore(false);
  const side = (k) => Math.min(2000, Math.max(0, Math.round(Number(room?.[k]) || 0)));
  if (panel) { reopen = true; panel = null; win.webContents.send('panel', null); }
  around(b, { l: side('l'), t: side('t'), r: side('r'), b: side('b'), air: true });
  const at = b;
  // Her head goes under the mouse: sideways at once, down only as far as there is room above the ground and as she is lifted
  // (grabbed by the feet she would drop below the screen).
  const way = (k) => Math.max(-2000, Math.min(2000, Number(room?.[k]) || 0));
  const free = Math.max(0, ground(b) - b.y);
  let [sx, sy, high] = [0, 0, 0];
  const follow = () => {
    const p = screen.getCursorScreenPoint();
    high = Math.max(high, c.y - p.y);
    sx += (way('x') - sx) * 0.06;
    sy += (Math.min(way('y'), free + 0.65 * high) - sy) * 0.06;
    win.setBounds(outer({ ...at, x: Math.round(p.x - state.drag.dx + sx), y: Math.round(p.y - state.drag.dy + sy) }));
  };
  state.drag = { dx: c.x - at.x, dy: c.y - at.y, timer: setInterval(follow, 8) };
  follow();
});
ipcMain.on('drag-end', () => drop());
function drop() {
  if (!state.drag) return;
  clearInterval(state.drag.timer);
  state.drag = null;
  state.dragging = false;
  homeAt = placeOf(screen.getDisplayMatching(character())); // where the user puts her down, she lives
  setIgnore(!state.hit);
  if (TEST) { place(character(), reopen); reopen = false; save(); return; } // half off-screen -> pulled back
  land().then(() => { if (!state.dragging) save(); });
}

// Resize around the bottom centre (the feet stay where they are).
function resizeTo(to) {
  const b = character();
  const height = Math.round(Math.max(MIN_H, to));
  const width = Math.round(height * ASPECT);
  place({ x: Math.round(b.x + (b.width - width) / 2), y: b.y + b.height - height, width, height });
  state.resizes += 1;
  save();
}
const resizeBy = (factor) => resizeTo(character().height * factor);
const screenHeight = () => screen.getDisplayMatching(character()).workArea.height;
ipcMain.on('size', (_e, part) => { if (Number.isFinite(part)) resizeTo(Math.min(1, part) * screenHeight()); });
ipcMain.on('ready', () => { if (!panel) tellPad(); }); // the page has just loaded
ipcMain.on('resize-by', (_e, factor) => resizeBy(Math.min(1.5, Math.max(0.66, Number(factor) || 1))));
ipcMain.on('report', (_e, r) => { state.renderer = r; });

// ---- test support (only with --test) -------------------------------------------------------------
function createProbe() {
  // Opaque window right under the character window: catches clicks that pass through, and its pattern
  // shows in screenshots whether the overlay background is really transparent.
  probe = new BrowserWindow({ ...win.getBounds(), frame: false, resizable: false, show: true, focusable: true,
    backgroundColor: '#ffffff', webPreferences: { contextIsolation: true } });
  probe.loadURL(`data:text/html,${encodeURIComponent(`<body style="margin:0;height:100vh;background:
    repeating-conic-gradient(#e33 0 25%,#fff 0 50%) 0 0/40px 40px"><script>window.clicks = 0;
    addEventListener('mousedown', () => { window.clicks += 1; });</script></body>`)}`);
  win.moveTop();
}

async function snapshot() {
  // Clicks are counted by the probe page itself (mousedown), the most direct evidence a click went through.
  const probeClicks = probe && probe.isVisible() ? await probe.webContents.executeJavaScript('window.clicks') : 0;
  const metrics = app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, cpu: +m.cpu.percentCPUUsage.toFixed(1),
    workingSetMB: Math.round(m.memory.workingSetSize / 1024) }));
  return { bounds: win.getBounds(), display: screen.getDisplayMatching(win.getBounds()).id,
    displays: screen.getAllDisplays().map((d) => ({ id: d.id, bounds: d.bounds, workArea: d.workArea, scale: d.scaleFactor })),
    ignoring: state.ignoring, hit: state.hit, dragging: state.dragging, resizes: state.resizes,
    probeClicks, probeBounds: probe?.getBounds(), renderer: state.renderer, metrics, fpsCap: FPS };
}

function startTestApi() {
  const actions = {
    state: () => snapshot(),
    move: (q) => { win.setBounds(clampToDisplay({ ...win.getBounds(), x: Number(q.x), y: Number(q.y) })); return snapshot(); },
    toDisplay: (q) => {
      const d = screen.getAllDisplays()[Number(q.i)];
      const b = win.getBounds();
      win.setBounds(clampToDisplay({ x: d.workArea.x + Math.round((d.workArea.width - b.width) / 2), y: d.workArea.y + d.workArea.height - b.height, width: b.width, height: b.height }));
      return snapshot();
    },
    resize: (q) => { resizeBy(Number(q.f)); return snapshot(); },
    // The probe is activated (focused) so the first click into it is not spent on window activation.
    probeFollow: () => { probe?.setBounds(win.getBounds()); probe?.show(); probe?.focus(); win.moveTop(); return snapshot(); },
    probeHide: () => { probe?.hide(); return snapshot(); },
    // DIP (Electron coordinates) -> physical screen pixels, for the test's mouse input and screenshots.
    toPhys: (q) => screen.dipToScreenPoint({ x: Number(q.x), y: Number(q.y) }),
    js: async (q) => ({ value: await win.webContents.executeJavaScript(q.code) }),
    quit: () => { setTimeout(() => app.quit(), 100); return { bye: true }; },
  };
  http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const fn = actions[url.pathname.slice(1)];
    let body;
    try { body = fn ? await fn(Object.fromEntries(url.searchParams)) : { error: 'unknown' }; } catch (e) { body = { error: String(e) }; }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  }).listen(5199, '127.0.0.1');
}

if (TEST) {
  app.whenReady().then(() => {
    createWindow();
    createProbe();
    startTestApi();
    globalShortcut.register('Control+Alt+Q', () => app.quit()); // tests only: on a Czech keyboard this types a backslash
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
} else {
  app.setPath('userData', path.join(DATA, 'app'));
  if (app.requestSingleInstanceLock()) {
    app.on('second-instance', () => { win?.show(); win?.moveTop(); });
    app.whenReady().then(startApp);
    app.on('will-quit', stopCore);
  } else app.quit();
}
