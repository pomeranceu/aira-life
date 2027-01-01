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
const FPS = Number(arg('fps', 90));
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
let panel = null; // { side, width, extra, under } while the settings are open: `extra` px above her part of the window, `under` below it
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
  return { x: b.x + (panel.side === 'left' ? panel.width : 0), y: b.y + panel.extra, width: b.width - panel.width, height: b.height - panel.extra - panel.under };
}

const ground = (b) => { const a = screen.getDisplayMatching(b).workArea; return a.y + a.height - b.height; };

// The window moves with the frames of her page: a timer here comes only every 15.6 ms (measured), out of step with the
// screen, and everything that moved shook. The timer stays for a page that draws nothing (loading).
const steps = new Set();
let framed = 0;
ipcMain.on('frame', () => { framed = Date.now(); for (const step of [...steps]) step(); });
/** Calls `step` for every frame until the returned function is called. */
function everyFrame(step) {
  const tell = (on) => { if (!win.isDestroyed()) win.webContents.send('frames', on); };
  steps.add(step);
  tell(true);
  const timer = setInterval(() => { if (Date.now() - framed > 50) step(); }, 8);
  return () => { clearInterval(timer); steps.delete(step); if (!steps.size) tell(false); };
}

// One movement at a time (walk, fall); calling `moving(false)` ends it where she is.
let moving = null;
function move(step) {
  moving?.(false);
  return new Promise((resolve) => {
    let last = performance.now();
    const end = (done) => { stop(); moving = null; resolve(done); };
    const stop = everyFrame(() => {
      if (win.isDestroyed()) { end(false); return; }
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (step(dt)) end(true);
    });
    moving = end;
  });
}

/** Dropped in the air: she falls to the bottom of that screen. The page hears how hard she hits it: 0-1, 1 = from two fifths of the screen;
 * `ceiling` = let go with the mouse at the very top of the screen (the user's wish: only then): she lands `flat` on her belly, if it is at least a quarter of her own height. */
const CEILING = 8; // px from the top edge of the screen
let flat = false;
const THROW = 700; // px/s of the mouse when it lets go
function fall(gravity = 4200, ceiling = false, thrown = { x: 0, y: 0 }) {
  const b = clampToDisplay(character());
  const floor = ground(b);
  const { workArea: area } = screen.getDisplayMatching(b);
  const sits = gravity > 3000 && seat && floor - b.y > 40; // on the way down she sits on the window under her
  const { high, low } = sitRoom(b, area);
  const beside = sits && !thrown.x && !thrown.y && others.edge(b.x + b.width / 2, b.y + seat - 0.2 * b.height, b.y + seat, high);
  if (beside) return slide(beside, b); // put down with the edge at her waist: up on it
  let hips = b.y + seat - 40;
  let top = b.y;
  let x = b.x;
  let vx = thrown.x;
  flat = ceiling && floor - b.y >= 0.25 * b.height;
  let y = b.y;
  let v = thrown.y;
  let on = null;
  win.setBounds(outer(b));
  return move((dt) => {
    v += gravity * dt;
    y += v * dt;
    x += vx * dt;
    const wall = Math.min(Math.max(x, area.x), area.x + area.width - b.width);
    if (wall !== x) { x = wall; vx *= -0.55; } // thrown: off the sides of the screen and its top
    if (y < area.y) { y = area.y; v = Math.abs(v) * 0.3; }
    top = Math.min(top, y);
    const under = sits && v > 0 && others.edge(x + b.width / 2, hips, y >= floor ? floor + seat + low : y + seat, high);
    if (v > 0) hips = Math.max(hips, y + seat);
    if (under) { on = under; return true; }
    if (y >= floor) {
      y = floor;
      v = 0;
      const hard = Math.min(1, (floor - top) / (0.4 * area.height));
      if (gravity > 3000 && hard > 0.02) win.webContents.send('impact', hard, flat);
    }
    win.setBounds(outer({ ...b, x: Math.round(x), y: Math.round(y) }));
    return y === floor && v === 0;
  }).then((done) => (on ? slide(on, character()) : done));
}

// ---- sitting on the upper edge of a window; she goes where it goes ----
let seat = 0; // px from the top of her part of the window to where she sits (from the page)
let perch = null; // { id, dx }
const others = require('./windows')((r) => screen.screenToDipRect(null, r), followWindow, () => perch);

/** Between which heights the edge of a window may be: her hair still on the screen, and her feet, which hang higher than she stands. */
function sitRoom(b, area) {
  const low = 0.2 * b.height;
  return { high: area.y + seat - 0.12 * b.height, low };
}
/** The last bit to the edge, then she sits. */
function slide(w, b) {
  let k = 0;
  sitOn(w, b.x); // her legs come up on the way
  return move((dt) => {
    k = Math.min(1, k + dt / 0.22);
    win.setBounds(outer({ ...b, y: Math.round(b.y + (w.y - seat - b.y) * k * (2 - k)) }));
    return k === 1;
  }).then((done) => { if (done) followWindow(); return done; }); // it may have moved meanwhile
}
/** From now on she belongs to that window, `x` = her own part of the window there. */
function sitOn(w, x) {
  perch = { id: w.id, dx: x - w.x };
  others.watch();
  win.webContents.send('seat', true);
}
/** She does not sit there any more; `falls` = the window went away under her. */
function leaveSeat(falls = false) {
  if (!perch) return;
  perch = null;
  if (falls && panel) { // the settings stay open beside her, on the ground
    win.webContents.send('seat', false, false);
    place(character(), true, false);
    return;
  }
  if (falls) around(character(), { t: 40, air: true });
  win.webContents.send('seat', false, falls);
  if (falls) land();
}
/**
 * Down from the window by herself: takes out an umbrella and opens it over her head (the page does it from `pad.umbrella`), hops off and
 * floats to the ground: drops a little until the canopy catches the air, then glides from side to side in uneven gusts, faster down when
 * she slides than when she turns. A plain fall caught the edge she had just left. True when she is down.
 */
const UMBRELLA_OUT = 1900; // ms until it is open (the same in held.js)
let gettingDown = null;
const getDown = () => gettingDown ??= float().finally(() => { gettingDown = null; });
async function float() {
  if (!perch || state.dragging) return false;
  if (panel) { leaveSeat(true); return true; }
  const room = () => ({ t: Math.round(character().height * 0.35) });
  around(character(), { ...room(), umbrella: 'open' });
  await new Promise((r) => setTimeout(r, UMBRELLA_OUT));
  if (win.isDestroyed() || !perch || state.dragging || !pad?.umbrella) return false;
  moving?.(false);
  leaveSeat();
  const b = character();
  const { workArea: area } = screen.getDisplayMatching(b);
  const floor = ground(b);
  around(b, { ...room(), umbrella: 'float', floor });
  const h = b.height;
  const smooth = (k) => { const c = Math.min(1, Math.max(0, k)); return c * c * (3 - 2 * c); };
  const [p, q, r] = [0, 0, 0].map(() => Math.random() * 2 * Math.PI);
  let { x, y } = b;
  const calm = h * Math.min(0.26, Math.max(0.12, (floor - y) / (2.8 * h))); // px/s; slower from low down: a second in the air was no floating
  let vx = 0;
  let v = -0.45 * h; // px/s: a little hop off the edge
  let t = 0;
  const done = await move((dt) => {
    t += dt;
    const left = Math.max(0, floor - y);
    const gust = h * (0.19 * Math.sin(1.45 * t + p) + 0.1 * Math.sin(0.8 * t + q) + 0.05 * Math.sin(2.7 * t + r));
    vx += (gust * smooth((t - 0.3) / 0.9) * smooth(left / (0.16 * h)) - vx) * Math.min(1, 3 * dt);
    const glide = Math.min(1, Math.abs(vx) / (0.25 * h));
    const even = calm * (1 + 0.4 * glide * glide) * Math.min(1, 0.5 + left / (0.25 * h)); // the speed at which the air carries her
    const filled = 0.05 + 0.95 * smooth((t - 0.3) / 0.4);
    v = (v + 2.4 * h * dt) / (1 + (2.4 * h * dt * filled * Math.abs(v)) / (even * even));
    y = v > 0 ? Math.max(Math.min(y, floor), Math.min(floor, y + v * dt)) : y + v * dt;
    x = Math.min(Math.max(x + vx * dt, area.x), area.x + area.width - b.width);
    win.setBounds(outer({ ...b, x: Math.round(x), y: Math.round(y) }));
    return v > 0 && y >= floor;
  });
  if (!done) return false;
  around(character(), room()); // she closes it
  const wide = pad;
  setTimeout(() => { if (!win.isDestroyed() && !state.dragging && pad === wide) around(character()); }, 1100);
  return true;
}
function followWindow() {
  if (!perch || state.dragging || moving) return;
  const w = others.list.find((o) => o.id === perch.id);
  const b = character();
  // Closed, minimized, maximized, or so low that her feet are on the ground.
  const { high, low } = sitRoom(b, screen.getDisplayMatching(b).workArea);
  if (!w || w.y < high - 20 || w.y - seat > ground(b) + low + 20) { leaveSeat(true); return; }
  if (panel) place(b, true); else win.setBounds(outer({ ...b, ...onEdge(b) }));
}
/** Where she is on the edge she sits on. */
function onEdge(b) {
  const w = others.list.find((o) => o.id === perch.id);
  if (!w) return {};
  return { x: Math.round(w.x + Math.min(Math.max(perch.dx, 20 - b.width / 2), w.width - 20 - b.width / 2)), y: Math.round(w.y - seat) };
}
/** A free place on a window of her screen, the nearest one: where she would be with her hips on its edge. */
async function findSeat(px) {
  if (panel || state.dragging || giant || !win.isVisible()) return null;
  seat = px;
  others.watch();
  for (let i = 0; i < 50 && !others.list.length; i += 1) await new Promise((r) => setTimeout(r, 100));
  const b = character();
  const { workArea: area } = screen.getDisplayMatching(b);
  const { high, low } = sitRoom(b, area);
  let best = null;
  for (const w of others.list) for (let k = 0.15; k < 0.9; k += 0.1) {
    const x = w.x + w.width * k;
    if (x - b.width / 2 < area.x || x + b.width / 2 > area.x + area.width || w.y - seat > ground(b) + low) continue;
    if (others.edge(x, w.y, w.y, high) !== w) continue;
    const far = Math.abs(x - b.x - b.width / 2);
    if (!best || far < best.far) best = { far, id: w.id, x: Math.round(x - b.width / 2), y: Math.round(w.y - seat), edge: w.y, bottom: w.y + w.height };
  }
  return best;
}
/**
 * Up the front of the window, hand over hand, until her hips are at its edge (held.js moves her hands and feet by how high she is).
 * `metre` = px of one metre of her. The window may move meanwhile. False when interrupted or when it went away.
 */
function climb(to, metre) {
  if (panel || perch || giant || state.dragging || !win.isVisible() || !(metre > 0)) return false;
  const b = character();
  const dx = to.x - (others.list.find((o) => o.id === to.id)?.x ?? NaN);
  const long = (b.y - to.y) / metre;
  const speed = Math.min(1, Math.max(0.5, long / 7)); // m/s, a high window not longer than some seconds
  let up = 0;
  let lost = !Number.isFinite(dx);
  around(b);
  return move((dt) => {
    const w = others.list.find((o) => o.id === to.id);
    if (!w || others.edge(w.x + dx + b.width / 2, w.y, w.y, -Infinity) !== w) { lost = true; return true; }
    const end = (b.y - (w.y - seat)) / metre;
    // Pulls herself up with every hold: faster in the middle of it, slower when the hand reaches for the next one; softly on and off.
    const pull = 1 - 0.55 * Math.cos((4 * Math.PI * up) / STRIDE);
    up = Math.min(end, up + speed * pull * Math.min(1, 0.5 + up / 0.15, 0.2 + (end - up) / 0.35) * dt); // the last bit slowly: her legs come over the edge
    win.setBounds(outer({ ...b, x: Math.round(w.x + dx), y: Math.round(b.y - up * metre) }));
    return up >= end;
  }).then((done) => done && !lost);
}
const STRIDE = 0.5; // m she gets up with one hold of each hand (the same in held.js)
/** From the climb: turns round on the edge and sits down. */
async function settle(to) {
  const w = others.list.find((o) => o.id === to?.id);
  if (!w || perch || state.dragging) return false;
  sitOn(w, character().x);
  followWindow();
  return Boolean(perch);
}
async function sitThere(to) {
  const w = to && others.list.find((o) => o.id === to.id);
  if (!w || !await hop(to.x, to.y, () => sitOn(w, to.x))) return false;
  around(character());
  followWindow();
  return Boolean(perch);
}

// ---- a giant for a moment: ducks under the screen and looks out from below, huge ----
let giant = null; // where she was
const GIANT = 4.4; // times the height of the screen
const GIANT_STAYS = 8000;
/** `hair` = how far below the top of her part of the window her hair starts, 0-1. False when interrupted. */
async function showGiant(hair) {
  if (panel || state.dragging || giant || !win.isVisible()) return false;
  leaveSeat();
  const was = character();
  was.y = ground(was);
  const { workArea: area } = screen.getDisplayMatching(was);
  const bottom = area.y + area.height;
  const rise = (from, to, long, put) => { let k = 0; return move((dt) => { k = Math.min(1, k + dt / long); put(from + (to - from) * k ** 3 * (k * (6 * k - 15) + 10)); return k === 1; }); };
  const small = (y) => win.setBounds(outer({ ...was, y: Math.round(y) }));
  const height = Math.round(area.height * GIANT);
  const width = Math.round(height * ASPECT);
  const x = Math.round(area.x + (area.width - width) / 2); // always in the middle: at a side she was cut off
  const huge = (y) => { // the window is the screen, she is larger than it: the room around her is negative
    pad = { l: x - area.x, t: Math.round(y) - area.y, r: area.x + area.width - x - width, b: bottom - Math.round(y) - height, air: true, giant: true };
    tellPad({ width, height });
  };
  const high = area.y + area.height * 0.12 - height * hair;
  const stay = (ms) => new Promise((r) => { giant.wake = r; setTimeout(r, ms); });
  giant = was;
  let ok = await rise(was.y, bottom, 0.45, small);
  if (ok && giant) {
    huge(bottom);
    win.setBounds(area);
    const eyes = bottom - height * hair - area.height * 0.4; // first only her eyes over the edge
    ok = await rise(bottom - height * hair, eyes, 0.9, huge);
    if (ok && giant) await stay(1500);
    if (ok && giant) ok = await rise(eyes, high, 1, huge);
  }
  if (ok && giant) await stay(GIANT_STAYS);
  if (ok && giant) ok = await rise(high, bottom - height * hair, 0.9, huge);
  if (!ok || !giant) return false; // endGiant has put her back
  giant = null;
  around({ ...was, y: bottom });
  return rise(bottom, was.y, 0.5, small);
}
/** Her usual size again, at once. */
function endGiant() {
  if (!giant) return;
  const was = giant;
  giant = null;
  moving?.(false);
  was.wake?.();
  around({ x: was.x, y: was.y, width: was.width, height: was.height });
}

/** Walks along the bottom to `x`, `speed` in px/s. False when interrupted. */
function walk(x, speed) {
  if (panel || perch || giant || state.dragging || !win.isVisible() || !(speed > 0)) return false;
  const b = character();
  let at = b.x;
  const y = ground(b);
  let t = 0;
  return move((dt) => {
    const left = x - at;
    t += dt;
    const now = speed * Math.min(1, 0.25 + t / 0.35, 0.25 + Math.abs(left) / (speed * 0.35)); // gets going and stops, not at once
    at = Math.abs(left) <= now * dt ? x : at + Math.sign(left) * now * dt;
    win.setBounds(outer({ ...b, x: Math.round(at), y }));
    return at === x;
  });
}

/** Jumps to a place in the air (to touch something there) and stays until `land`; `near()` = in an arc onto something, called when she comes down to it. False when interrupted. */
function hop(x, y, near = null) {
  if (panel || perch || giant || state.dragging || !win.isVisible() || ![x, y].every(Number.isFinite)) return false;
  moving?.(false);
  const from = character();
  around(from, { t: 40, air: true });
  const far = Math.hypot(x - from.x, y - from.y);
  const long = Math.min(1.6, 0.6 + far / 1100);
  let sat = false;
  let k = 0;
  return move((dt) => {
    k = Math.min(1, k + dt / long);
    const e = k * k * (3 - 2 * k);
    const arc = near || sat ? 0.16 * from.height * Math.sin(Math.PI * k) ** 2 : 0;
    if (near && k > 0.7) { near(); near = null; sat = true; }
    win.setBounds(outer({ ...from, x: Math.round(from.x + (x - from.x) * e), y: Math.round(from.y + (y - from.y) * e - arc) }));
    return k === 1;
  });
}

/** A real jump from the edge of one screen to `x` on another: pushes off, flies in an arc and lands on its bottom. */
async function leap(x) {
  if (panel || perch || giant || state.dragging || !win.isVisible() || !Number.isFinite(x)) return false;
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
async function land(gravity, ceiling, thrown) {
  await fall(gravity, ceiling, thrown);
  if (state.dragging || win.isDestroyed() || giant) return; // caught in the air
  if (perch) { place(character(), reopen); reopen = false; return; }
  around(character(), pad && { l: pad.l, t: pad.t, r: pad.r, b: pad.b }); // she still straightens up: the room stays for a moment
  const wide = pad;
  setTimeout(() => {
    if (win.isDestroyed() || state.dragging || pad !== wide) return;
    if (reopen) { reopen = false; place(character(), true); } else around(character());
  }, flat ? 4500 : 900);
}

// Above everything. The lower levels ("floating") are kept just under the taskbar, and with a taskbar that hides itself
// she dropped behind the other windows on a click (2026-12-28).
const onTop = (on) => win.setAlwaysOnTop(on, 'screen-saver');

/** Puts her there, with the settings beside her when `open`. */
function place(at, open = Boolean(panel), stays = Boolean(perch)) {
  if (!stays) leaveSeat();
  moving?.(false);
  const b = stays ? { ...at, ...onEdge(at) } : clampToDisplay(at);
  if (!TEST && !stays) b.y = ground(b); // gravity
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
  const more = Math.max(0, Math.min(PANEL_H, area.height) - b.height);
  if (!stays) b.y = Math.max(b.y, area.y + more);
  const extra = Math.round(Math.min(more, Math.max(0, b.y - area.y))); // on a window high up there is no room above her: the rest goes below
  around(b, null);
  panel = { side, width, extra, under: more - extra };
  win.setBounds({ x: side === 'left' ? b.x - width : b.x, y: b.y - extra, width: b.width + width, height: b.height + more });
  win.webContents.send('panel', panel);
}

/** Level 3: she stands in the middle of the screen with the cursor for a while; dragging her away works as usual. */
function getInWay() {
  if (panel || perch || giant || state.dragging || !win.isVisible()) return;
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
  win.webContents.on('did-start-loading', () => { drop(); endGiant(); leaveSeat(true); if (panel) place(character(), false, false); }); // a new character reloads the page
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
    { label: 'Vypnout / zapnout mluvení', click: () => tell('stop') },
    { label: 'Tichý režim (jen text)', type: 'checkbox', checked: win.webContents.isAudioMuted(), click: (i) => win.webContents.setAudioMuted(i.checked) },
    { type: 'separator' },
    { label: 'Vždy navrchu', type: 'checkbox', checked: win.isAlwaysOnTop(), click: (i) => onTop(i.checked) },
    { label: 'Vykoukni obří', click: () => tell('giant') },
    { label: 'Sedni si na okno', click: () => tell('window') },
    { label: 'Vrátit do rohu', click: () => { endGiant(); place(home(), Boolean(panel), false); win.show(); } },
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
ipcMain.handle('land', () => (panel ? undefined : land(1800))); // from her own jump: softly, on her feet
ipcMain.handle('find-seat', (_e, px) => (Number.isFinite(px) ? findSeat(px) : null));
ipcMain.handle('sit', (_e, to) => sitThere(to));
ipcMain.handle('climb', (_e, to, metre) => climb(to, metre));
ipcMain.handle('settle', (_e, to) => settle(to));
ipcMain.handle('get-down', () => getDown());
ipcMain.handle('giant', (_e, hair) => (Number.isFinite(hair) ? showGiant(Math.min(0.5, Math.max(0, hair))) : endGiant()));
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
      place({ ...h, x: h.x + h.width - here.width, y: h.y + h.height - here.height, width: here.width, height: here.height }, Boolean(panel), false);
    }
    save();
  }
  return all.map((d) => ({ id: d.id, width: d.bounds.width, height: d.bounds.height, main: d.id === screen.getPrimaryDisplay().id, home: d.id === (homeAt === null ? screen.getDisplayMatching(character()) : homeDisplay()).id }));
});
ipcMain.on('set', (_e, what, on) => {
  if (['home', 'panel'].includes(what)) endGiant();
  if (what === 'quiet') win.webContents.setAudioMuted(on);
  if (what === 'top') onTop(on);
  if (what === 'home') place(home(), Boolean(panel), false);
  if (what === 'panel' && on !== Boolean(panel)) place(character(), on);
  if (what === 'walk') moving?.(false);
  if (what === 'block') getInWay();
  if (what === 'quit') app.quit();
  if (['quiet', 'top', 'home'].includes(what)) save();
});
const characters = require('./characters')(DATA, PAGE);
// The sheet she draws on (p1-vrm/paper.html): beside her, until the user closes it; the next picture takes its place.
let paper = null;
ipcMain.handle('paper', async () => {
  if (!paper || paper.isDestroyed()) {
    const b = character();
    const a = screen.getDisplayMatching(b).workArea;
    const [width, height] = [440, 500];
    const left = b.x + b.width / 2 > a.x + a.width / 2;
    const inside = (v, from, room) => Math.round(Math.min(Math.max(v, from), from + room));
    paper = new BrowserWindow({ width, height, x: inside(left ? b.x - width : b.x + b.width, a.x, a.width - width), y: inside(b.y + b.height * 0.5 - height * 0.6, a.y, a.height - height),
      show: false, transparent: true, frame: false, resizable: false, hasShadow: false, skipTaskbar: true, backgroundColor: '#00000000', title: 'Airina kresba', icon: ICON,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    paper.setAlwaysOnTop(win.isAlwaysOnTop(), 'screen-saver');
    paper.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    paper.webContents.on('will-navigate', (e) => e.preventDefault());
  }
  await paper.loadURL(new URL('/paper.html', VIEWER).href);
  paper.showInactive();
  return true;
});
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
  endGiant();
  leaveSeat();
  others.watch();
  if (Number.isFinite(room?.seat)) seat = room.seat;
  moving?.(false);
  state.drag?.stop();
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
  let last = { ...c, t: performance.now() };
  const speed = { x: 0, y: 0 }; // of the mouse, px/s: she flies on with it
  const follow = () => {
    const p = screen.getCursorScreenPoint();
    const t = performance.now();
    const dt = (t - last.t) / 1000;
    if (dt > 0) for (const k of ['x', 'y']) speed[k] += ((p[k] - last[k]) / dt - speed[k]) * (1 - Math.exp(-dt / 0.05));
    last = { ...p, t };
    const soft = 1 - Math.exp(-dt / 0.25);
    high = Math.max(high, c.y - p.y);
    sx += (way('x') - sx) * soft;
    sy += (Math.min(way('y'), free + 0.65 * high) - sy) * soft;
    win.setBounds(outer({ ...at, x: Math.round(p.x - state.drag.dx + sx), y: Math.round(p.y - state.drag.dy + sy) }));
  };
  state.drag = { dx: c.x - at.x, dy: c.y - at.y, speed, stop: everyFrame(follow) };
  follow();
});
ipcMain.on('drag-end', (_e, off) => drop(off));
/** `off` = held by the hand her body hangs that much lower (px) than she stands: the window goes there. */
function drop(off) {
  if (!state.drag) return;
  state.drag.stop();
  const { speed } = state.drag;
  const fast = Math.hypot(speed.x, speed.y);
  const thrown = fast > THROW ? { x: speed.x * Math.min(1, 5000 / fast), y: speed.y * Math.min(1, 5000 / fast) } : undefined;
  const b = character();
  if (Number.isFinite(off?.x) && Number.isFinite(off?.y)) win.setBounds(outer({ ...b, x: Math.round(b.x + off.x), y: Math.round(b.y + off.y) }));
  state.drag = null;
  state.dragging = false;
  homeAt = placeOf(screen.getDisplayMatching(character())); // where the user puts her down, she lives
  setIgnore(!state.hit);
  if (TEST) { place(character(), reopen); reopen = false; save(); return; } // half off-screen -> pulled back
  const p = screen.getCursorScreenPoint();
  land(undefined, p.y <= screen.getDisplayNearestPoint(p).bounds.y + CEILING, thrown).then(() => { if (!state.dragging) save(); });
}

// Resize around the bottom centre (the feet stay where they are).
function resizeTo(to) {
  endGiant();
  const b = character();
  const height = Math.round(Math.max(MIN_H, to));
  const width = Math.round(height * ASPECT);
  if (perch) { // her hips stay on the edge; 40 px = the strip for the bubble above her
    seat = 40 + ((seat - 40) * (height - 40)) / (b.height - 40);
    perch.dx += (b.width - width) / 2;
  }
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
