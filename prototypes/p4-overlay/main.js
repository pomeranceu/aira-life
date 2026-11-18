// P4 prototype: AIRA's character window as a desktop overlay on Windows 10 (Electron; Windows 10 x64 is
// the only target platform, see architecture 11.6).
// Transparent, frameless, always on top; clicks pass through everywhere except on the character
// (decided per pixel in the page, see p1-vrm/src/overlay.js); drag to move, Ctrl + wheel to resize;
// several monitors with different scaling. The page is the P1-P3 viewer in overlay mode, served by
// prototypes/p1-vrm/serve.py (the animation system is reused, not copied).
//
// Options: --fps=30|60  --display=<index>  --test  (test API on 127.0.0.1:5199, probe window behind)
const { app, BrowserWindow, ipcMain, screen, globalShortcut } = require('electron');
const http = require('http');
const path = require('path');

const arg = (name, def) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : (process.argv.includes(`--${name}`) ? true : def);
};
const FPS = Number(arg('fps', 60));
const TEST = Boolean(arg('test', false));
const VIEWER = `http://127.0.0.1:5173/?overlay=1&fps=${FPS}${TEST ? '&mute=1' : ''}`;
const ASPECT = 0.62; // width / height of the character window
const MIN_H = 260;

let win = null;
let probe = null;
const state = { hit: false, ignoring: true, dragging: false, drag: null, resizes: 0, renderer: {} };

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

function setIgnore(ignore) {
  if (state.ignoring === ignore) return;
  state.ignoring = ignore;
  // forward: the page still receives mousemove while clicks go to the window below.
  win.setIgnoreMouseEvents(ignore, { forward: true });
}

function createWindow() {
  const displays = screen.getAllDisplays();
  const d = displays[Number(arg('display', 0))] ?? screen.getPrimaryDisplay();
  const height = Math.round(d.workArea.height * 0.7);
  const width = Math.round(height * ASPECT);
  win = new BrowserWindow({
    x: d.workArea.x + d.workArea.width - width - 40, y: d.workArea.y + d.workArea.height - height,
    width, height, transparent: true, frame: false, resizable: false, hasShadow: false,
    alwaysOnTop: true, skipTaskbar: false, backgroundColor: '#00000000', title: 'AIRA',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false,
      sandbox: true, backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadURL(VIEWER);
  win.on('closed', () => app.quit());
}

ipcMain.on('hit', (_e, over) => {
  state.hit = over;
  if (!state.dragging) setIgnore(!over);
});

// Drag: the page reports press/release on the character; the window follows the cursor meanwhile.
ipcMain.on('drag-start', () => {
  const c = screen.getCursorScreenPoint();
  const b = win.getBounds();
  state.dragging = true;
  setIgnore(false);
  state.drag = { dx: c.x - b.x, dy: c.y - b.y, timer: setInterval(() => {
    const p = screen.getCursorScreenPoint();
    win.setBounds({ ...win.getBounds(), x: p.x - state.drag.dx, y: p.y - state.drag.dy });
  }, 8) };
});
ipcMain.on('drag-end', () => {
  if (!state.drag) return;
  clearInterval(state.drag.timer);
  state.drag = null;
  state.dragging = false;
  win.setBounds(clampToDisplay(win.getBounds())); // dropped half off-screen -> pulled back
  setIgnore(!state.hit);
});

// Resize around the bottom centre (the feet stay where they are).
function resizeBy(factor) {
  const b = win.getBounds();
  const height = Math.round(b.height * factor);
  const width = Math.round(height * ASPECT);
  win.setBounds(clampToDisplay({ x: Math.round(b.x + (b.width - width) / 2), y: b.y + b.height - height, width, height }));
  state.resizes += 1;
}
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

app.whenReady().then(() => {
  createWindow();
  if (TEST) { createProbe(); startTestApi(); }
  globalShortcut.register('Control+Alt+Q', () => app.quit()); // emergency exit for a window without frame
});
app.on('will-quit', () => globalShortcut.unregisterAll());
