// P4: the viewer as a desktop overlay inside the Electron window (prototypes/p4-overlay), ?overlay=1.
//
// Click-through: the window ignores the mouse by default (Electron setIgnoreMouseEvents(true, {forward:
// true})). After every render the alpha of the one pixel under the cursor is read
// back; when it belongs to the character the window starts taking the mouse, when it is transparent the
// mouse goes to whatever is below. Left drag on the character moves the window, Ctrl + wheel resizes it.
// `window.aira` is the preload bridge of the Electron app; without it (plain browser) nothing happens.
const THROWN = 2.5; // m/s of the mouse when it lets go: she cheers
const ALPHA_HIT = 40; // 0..255; anti-aliased hair edges below this count as background

import { Stroke } from './stroke.js';

export function startOverlay({ renderer, controls, canvas, state: p1 }) {
  document.documentElement.classList.add('overlay');
  controls.enabled = false; // the mouse moves the window here, not the camera
  const bridge = window.aira;
  const gl = renderer.getContext();
  const px = new Uint8Array(4);
  const state = { x: -1, y: -1, over: false, dragging: false, checks: 0, hits: 0 };

  // The app reports the cursor: the mouse moves Electron forwards to a click-through window stopped after a while in other
  // programs, and clicks on her went to the window below (2026-12-28).
  if (bridge) bridge.onCursor((x, y) => { state.x = x; state.y = y; });
  else {
    window.addEventListener('mousemove', (e) => { state.x = e.clientX; state.y = e.clientY; });
    document.addEventListener('mouseleave', () => { state.x = -1; });
  }

  // Called by main.js right after renderer.render (drawing buffer still valid).
  window.__overlayAfterRender = () => {
    let over = false;
    state.on = false;
    if (state.x >= 0) {
      const dpr = renderer.getPixelRatio();
      const y = Math.floor(canvas.height - 1 - (state.y - canvas.offsetTop) * dpr); // the bubble's strip is above the canvas
      const x = Math.floor((state.x - canvas.offsetLeft) * dpr);
      if (x >= 0 && y >= 0 && x < canvas.width && y < canvas.height) {
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        over = px[3] > ALPHA_HIT;
        state.on = over; // on her, not on a button
      }
      const el = document.elementFromPoint(state.x, state.y); // buttons, bubble, settings
      over ||= Boolean(el && el !== canvas && el !== document.body && el !== document.documentElement);
    }
    state.checks += 1;
    if (over) state.hits += 1;
    if (over !== state.over && !state.dragging) {
      state.over = over;
      bridge?.setHit(over);
    }
  };

  // The mouse going back and forth over her without a button: stroking.
  const stroke = new Stroke();
  setInterval(() => {
    if (press || state.x < 0 || document.documentElement.classList.contains('settings')) { stroke.stop(); return; }
    if (stroke.feed(state.x, state.y, state.on, performance.now())) tell('stroke', held.at(state.x, state.y).part);
  }, 25);

  // A press is a touch; held or moved it picks her up.
  const { held } = p1;
  const tell = (kind, part, hard) => window.dispatchEvent(new CustomEvent('aira-touch', { detail: { kind, part, hard } }));
  let press = null;
  const lift = () => {
    clearTimeout(press.timer);
    if (held.hit?.flat) return; // still on the ground: moving the mouse picks her up once she stands
    state.dragging = true;
    document.documentElement.classList.add('hanging');
    const { full } = p1.pad ?? { full: [canvas.clientWidth, canvas.clientHeight] };
    const bar = document.getElementById('bar') ? 40 : 0; // the bubble's strip (style.css)
    const at = canvas.getBoundingClientRect(); // with the settings open she is not at the window's edge
    const pad = p1.pad ?? { l: at.left, t: at.top - bar };
    const seat = held.seatLine();
    const { part } = held.at(press.x, press.y);
    const grip = held.grab(press.sx, press.sy, press.y, part?.endsWith('Arm') ? part.slice(0, -3) : null);
    const { side, up, down } = grip;
    const top = p1.pad?.top ?? bar;
    const x = grip.x - pad.l; // in her own part of the window
    const y = grip.y - pad.t;
    const room = (px) => Math.max(0, Math.ceil(px));
    const space = { l: room(side - x), r: room(side - (full[0] - x)), t: Math.max(90, room(up - y)), b: room(down - (full[1] + top - y)),
      x: press.x - grip.x, y: press.y - grip.y, seat }; // the way her head (or hand) has to go to be under the mouse
    // Her words stay above the spot she hangs by.
    document.documentElement.style.setProperty('--grip-x', `${x + space.l}px`);
    document.documentElement.style.setProperty('--grip-y', `${y + space.t}px`);
    bridge?.dragStart(space);
    tell('grab', held.hand ? part : 'head');
  };
  canvas.addEventListener('pointerdown', (e) => {
    state.downs = (state.downs ?? 0) + 1; // test evidence: presses that reached the character window
    if (e.button !== 0 || !state.over) return;
    if (p1.pad?.giant) { bridge?.giant(null); tell('touch', 'head'); return; } // a poke on the nose of the giant
    canvas.setPointerCapture(e.pointerId);
    press = { x: e.clientX, y: e.clientY, sx: e.screenX, sy: e.screenY, timer: setTimeout(lift, 300) };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!press) return;
    if (!state.dragging && Math.hypot(e.screenX - press.sx, e.screenY - press.sy) > 5) lift();
    held.move(e.screenX, e.screenY);
  });
  const endDrag = () => {
    if (!press) return;
    clearTimeout(press.timer);
    if (state.dragging) {
      state.dragging = false;
      document.documentElement.classList.remove('hanging');
      const { vx, vy } = held.mouse;
      bridge?.dragEnd(held.release());
      if (Math.hypot(vx, vy) > THROWN) tell('ride', 'head');
      tell('drop');
    } else tell('touch', held.at(press.x, press.y).part);
    press = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // The see-through room around her changes (p4-overlay/main.js); she stays as big and where she was.
  bridge?.onPad((pad) => {
    const root = document.documentElement;
    const top = document.getElementById('bar') ? 40 : 0; // the bubble's strip (style.css)
    p1.pad = pad && { ...pad, full: [pad.width, pad.height - top], top };
    root.classList.toggle('padded', Boolean(pad));
    root.classList.toggle('held', Boolean(pad?.air));
    for (const [name, side] of [['left', 'l'], ['right', 'r'], ['up', 't']]) root.style.setProperty(`--${name}`, `${pad?.[side] ?? 0}px`);
    window.dispatchEvent(new Event('resize'));
  });

  bridge?.onSeat?.((on, falls) => { held.sit(on, falls); tell(on ? 'seat' : 'unseat'); });
  held.onRide = () => tell('ride', 'head');
  bridge?.onImpact?.((hard, flat) => { held.impact(hard, flat); tell('impact', flat ? 'flat' : null, hard); });

  window.addEventListener('contextmenu', (e) => { if (state.over && !e.target.closest('input, textarea')) { e.preventDefault(); bridge?.menu(); } });

  canvas.addEventListener('wheel', (e) => {
    if (!e.ctrlKey || !state.over) return;
    e.preventDefault();
    bridge?.resizeBy(e.deltaY < 0 ? 1.1 : 1 / 1.1);
  }, { passive: false });

  // Once a second: what the window owner needs for the P4 measurements.
  setInterval(() => {
    const s = window.__p1?.stats();
    bridge?.report({ fps: s && +s.fps.toFixed(1), cpuMs: s && +s.cpuMs.toFixed(2), dpr: window.devicePixelRatio,
      css: [innerWidth, innerHeight], buffer: [canvas.width, canvas.height], checks: state.checks, hits: state.hits,
      over: state.over, downs: state.downs ?? 0 });
  }, 1000);

  return state;
}
