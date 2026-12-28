// P4: the viewer as a desktop overlay inside the Electron window (prototypes/p4-overlay), ?overlay=1.
//
// Click-through: the window ignores the mouse by default (Electron setIgnoreMouseEvents(true, {forward:
// true}) still delivers mousemove). After every render the alpha of the one pixel under the cursor is read
// back; when it belongs to the character the window starts taking the mouse, when it is transparent the
// mouse goes to whatever is below. Left drag on the character moves the window, Ctrl + wheel resizes it.
// `window.aira` is the preload bridge of the Electron app; without it (plain browser) nothing happens.
const ALPHA_HIT = 40; // 0..255; anti-aliased hair edges below this count as background

export function startOverlay({ renderer, controls, canvas }) {
  document.documentElement.classList.add('overlay');
  controls.enabled = false; // the mouse moves the window here, not the camera
  const bridge = window.aira;
  const gl = renderer.getContext();
  const px = new Uint8Array(4);
  const state = { x: -1, y: -1, over: false, dragging: false, checks: 0, hits: 0 };

  window.addEventListener('mousemove', (e) => { state.x = e.clientX; state.y = e.clientY; });
  document.addEventListener('mouseleave', () => { state.x = -1; });

  // Called by main.js right after renderer.render (drawing buffer still valid).
  window.__overlayAfterRender = () => {
    let over = false;
    if (state.x >= 0) {
      const dpr = renderer.getPixelRatio();
      const y = Math.floor(canvas.height - 1 - (state.y - canvas.offsetTop) * dpr); // the bubble's strip is above the canvas
      const x = Math.floor((state.x - canvas.offsetLeft) * dpr);
      if (x >= 0 && y >= 0 && x < canvas.width && y < canvas.height) {
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        over = px[3] > ALPHA_HIT;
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

  canvas.addEventListener('pointerdown', (e) => {
    state.downs = (state.downs ?? 0) + 1; // test evidence: presses that reached the character window
    if (e.button !== 0 || !state.over) return;
    state.dragging = true;
    canvas.setPointerCapture(e.pointerId);
    bridge?.dragStart();
  });
  const endDrag = () => {
    if (!state.dragging) return;
    state.dragging = false;
    bridge?.dragEnd();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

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
