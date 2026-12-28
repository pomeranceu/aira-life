// How much room she needs while she is thrown about, in metres from the spot she hangs by: [left, right, up, down], and the
// room held.js asks for. In the test page (?overlay=1&core=1): await (await import('/tools/room.js')).room()
export async function room(motions = [[120, 20], [500, 11], [900, 6]]) {
  const p = window.__p1;
  const h = p.core.life.held;
  const cv = document.getElementById('stage');
  const pad = { l: 900, r: 900, t: 800, b: 700, full: [469, 716], width: 469, height: 756, top: 40 };
  p.frame('full');
  h.state.pad = pad;
  for (const [k, v] of [['position', 'fixed'], ['inset', '0 auto auto 0'], ['width', `${469 + 1800}px`], ['height', `${756 + 1500}px`]]) cv.style.setProperty(k, v, 'important');
  window.dispatchEvent(new Event('resize'));
  const px = p.pxPerMetre();
  const S = 4;
  const k = Object.assign(document.createElement('canvas'), { width: cv.clientWidth / S, height: cv.clientHeight / S });
  const g = k.getContext('2d', { willReadFrequently: true });
  const out = {};
  for (const [wide, slow] of motions) {
    const s = h.grab(1000, 500);
    const m = [0, 0, 0, 0];
    for (let i = 0; i < 150; i += 1) {
      h.move(1000 + wide * Math.sin(i / slow), 500 + wide * 0.45 * Math.sin(i / 7));
      p.bench(1);
      if (i % 6) continue;
      p.capture();
      g.clearRect(0, 0, k.width, k.height);
      g.drawImage(cv, 0, 0, k.width, k.height);
      const d = g.getImageData(0, 0, k.width, k.height).data;
      for (let j = 3; j < d.length; j += 4) {
        if (d[j] < 40) continue;
        const x = ((j >> 2) % k.width) * S - s.x;
        const y = Math.floor((j >> 2) / k.width) * S - s.y;
        m[0] = Math.max(m[0], -x); m[1] = Math.max(m[1], x); m[2] = Math.max(m[2], -y); m[3] = Math.max(m[3], y);
      }
    }
    out[wide] = { needs: m.map((v) => +(v / px).toFixed(2)), has: [s.side, s.side, s.up, s.down].map((v) => +(v / px).toFixed(2)) };
    h.release();
    p.bench(120);
  }
  return out;
}
