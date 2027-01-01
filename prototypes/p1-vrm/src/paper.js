// The sheet of paper beside her (paper.html, its own window): every shape the model wrote is drawn with a pen, first the outline and
// then the colour in strokes. The place of the pen goes to her page, where her hand follows it (drawing.js).
// Writing and brush strokes have no outline and no colour inside: one pull of the brush, thick going down and thin going up.
import { handwriting } from './handwriting.js';

const NS = 'http://www.w3.org/2000/svg';
const SHAPES = { path: ['d'], circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'], rect: ['x', 'y', 'width', 'height', 'rx'],
  line: ['x1', 'y1', 'x2', 'y2'], polyline: ['points'], polygon: ['points'] };
const LOOK = ['class', 'fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity'];
const PATIENCE = 12; // shapes waiting: from here on she draws faster
const picture = document.getElementById('picture');
const channel = new BroadcastChannel('aira-paper');
const make = (tag, set) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(set)) el.setAttribute(k, v); return el; };
const color = (v) => (v && !['none', 'transparent'].includes(v) ? v : null);

/** One shape from the model's text: only known shapes with known attributes. */
export function shape(text) {
  const tag = /^<(\w+)/.exec(text)?.[1];
  if (!SHAPES[tag]) return null;
  const set = {};
  for (const [, k, v] of text.matchAll(/([\w-]+)\s*=\s*["']([^"']*)["']/g)) if ([...SHAPES[tag], ...LOOK].includes(k) && !/url/i.test(v)) set[k] = v;
  return make(tag, set);
}

const pencil = make('path', { d: 'M0 0l4 -12l34 -34l9 9l-34 34z', fill: '#f2b83c', stroke: '#33333d', 'stroke-width': 1.5 });
const brush = make('path', { d: 'M0 0c1 -7 5 -11 9 -13l5 5c-2 4 -6 7 -14 8zM10 -14l30 -32l5 4l-30 33z', fill: '#4a3a5e', stroke: '#33333d', 'stroke-width': 1 });
const queue = [];
let busy = false;
let over = false;
let at = { x: 200, y: 200 };

function pen(p) {
  at = p;
  for (const tool of [pencil, brush]) tool.setAttribute('transform', `translate(${p.x} ${p.y})`);
  channel.postMessage({ pen: { x: p.x / 400, y: p.y / 400 } });
}

/** Moves the pen along `line` and leaves the line behind. */
function trace(line, ms) {
  const long = line.getTotalLength();
  const from = at;
  const to = line.getPointAtLength(0);
  const lift = Math.min(260, Math.hypot(to.x - from.x, to.y - from.y));
  line.setAttribute('stroke-dasharray', `${long} ${long + 10}`);
  line.setAttribute('stroke-dashoffset', long);
  const hurry = 1 + Math.max(0, queue.length - PATIENCE) / PATIENCE;
  return new Promise((done) => {
    const start = performance.now();
    const step = () => {
      const t = (performance.now() - start) * hurry;
      if (t < lift) pen({ x: from.x + (to.x - from.x) * t / lift, y: from.y + (to.y - from.y) * t / lift });
      else {
        const k = Math.min(1, (t - lift) / ms);
        const e = k * k * (3 - 2 * k);
        line.setAttribute('stroke-dashoffset', long * (1 - e));
        pen(line.getPointAtLength(long * e));
        if (k === 1) { done(); return; }
      }
      requestAnimationFrame(step);
    };
    step();
  });
}

/** Pulls the brush through the points; `speed` in units of the sheet a second. */
function pull(points, size, color, speed) {
  const from = at;
  const lift = Math.min(220, Math.hypot(points[0].x - from.x, points[0].y - from.y));
  const ink = make('g', { stroke: color });
  picture.insertBefore(ink, brush);
  let long = 0;
  const way = points.map((p, i) => (long += i ? Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0));
  let wide = size * 0.4;
  let i = 1;
  return new Promise((done) => {
    const start = performance.now();
    const step = () => {
      const t = performance.now() - start;
      if (t < lift) pen({ x: from.x + (points[0].x - from.x) * t / lift, y: from.y + (points[0].y - from.y) * t / lift });
      else {
        const to = (t - lift) / 1000 * speed;
        for (; i < points.length && (way[i] <= to || way[i] === 0); i++) {
          const [a, b] = [points[i - 1], points[i]];
          const down = (b.y - a.y) / (Math.hypot(b.x - a.x, b.y - a.y) || 1);
          const ends = Math.min(1, 0.45 + way[i] / (size * 3), 0.25 + (long - way[i]) / (size * 3));
          wide += (size * (0.62 + 0.38 * down) * ends - wide) * 0.25;
          ink.append(make('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, 'stroke-width': Math.max(0.8, wide).toFixed(2) }));
        }
        pen(points[Math.min(i, points.length - 1)]);
        if (i >= points.length) { done(); return; }
      }
      requestAnimationFrame(step);
    };
    step();
  });
}

async function write(text) {
  const { strokes, size } = handwriting(text);
  const long = strokes.reduce((sum, s) => sum + s.reduce((a, p, i) => a + (i ? Math.hypot(p.x - s[i - 1].x, p.y - s[i - 1].y) : 0), 0), 0);
  for (const s of strokes) await pull(s, size, '#25222e', Math.max(320, long / 7)); // a long message goes faster
}

async function draw(el) {
  if (el.getAttribute('class') === 'brush') {
    picture.insertBefore(el, brush);
    const long = el.getTotalLength();
    const points = Array.from({ length: Math.ceil(long / 2) + 1 }, (_, i) => { const p = el.getPointAtLength(i * 2); return { x: p.x, y: p.y }; });
    el.remove();
    if (long > 0) await pull(points, Math.min(24, Number(el.getAttribute('stroke-width')) || 8), color(el.getAttribute('stroke')) ?? '#25222e', 420);
    return;
  }
  const [fill, stroke] = [color(el.getAttribute('fill')), color(el.getAttribute('stroke'))];
  if (!fill && !stroke) return;
  picture.insertBefore(el, pencil);
  const long = el.getTotalLength();
  if (!(long > 0)) { el.remove(); return; }
  // The outline.
  const outline = el.cloneNode();
  outline.setAttribute('fill', 'none');
  outline.setAttribute('stroke', stroke ?? fill);
  if (!stroke) outline.setAttribute('stroke-width', 1.5);
  el.replaceWith(outline);
  await trace(outline, Math.min(1500, 160 + long * 1.6));
  // The colour: to and fro across it, cut off at its edge.
  const b = outline.getBBox();
  if (fill && b.width > 1 && b.height > 1) {
    const clip = make('clipPath', { id: 'inside' });
    const inside = outline.cloneNode();
    inside.removeAttribute('stroke-dasharray');
    clip.append(inside);
    const gap = Math.max(5, Math.min(16, Math.sqrt(b.width * b.height) / 11));
    let d = `M${b.x} ${b.y}`;
    for (let y = b.y, right = true; y < b.y + b.height + gap; y += gap, right = !right) d += `L${right ? b.x + b.width : b.x} ${y + gap / 2}`;
    const hatch = make('path', { d, stroke: fill, 'stroke-width': gap * 1.7, 'clip-path': 'url(#inside)' });
    outline.before(clip, hatch);
    await trace(hatch, Math.min(1400, 200 + Math.sqrt(b.width * b.height) * 7));
    clip.remove();
    hatch.remove();
  }
  outline.replaceWith(el);
}

async function work() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const next = queue.shift();
    const el = next.write ? null : shape(next);
    const tool = next.write || el?.getAttribute('class') === 'brush' ? brush : pencil;
    if (!tool.isConnected) { pencil.remove(); brush.remove(); picture.append(tool); }
    await (next.write ? write(next.write) : el ? draw(el) : null)?.catch((err) => console.warn('[paper]', err));
  }
  busy = false;
  if (!over) return; // the model is still thinking up the rest
  pencil.remove();
  brush.remove();
  document.getElementById('save').disabled = false;
  channel.postMessage({ done: true });
}

channel.onmessage = ({ data }) => {
  if (data.shape) queue.push(data.shape);
  if (data.write) queue.push({ write: data.write });
  if (data.end) over = true;
  if (data.shape || data.write || data.end) work();
};

document.getElementById('close').onclick = () => window.close();
window.addEventListener('pagehide', () => channel.postMessage({ done: true, closed: true }));
document.getElementById('save').onclick = async () => {
  const copy = picture.cloneNode(true);
  for (const k of ['width', 'height']) copy.setAttribute(k, 1200);
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' }));
  await img.decode();
  const sheet = Object.assign(document.createElement('canvas'), { width: 1200, height: 1200 });
  const g = sheet.getContext('2d');
  g.fillStyle = '#fffef9';
  g.fillRect(0, 0, 1200, 1200);
  g.drawImage(img, 0, 0);
  const png = await new Promise((done) => { sheet.toBlob(done); });
  Object.assign(document.createElement('a'), { href: URL.createObjectURL(png), download: 'kresba-od-airy.png' }).click(); // Windows asks where to
};
channel.postMessage({ ready: true });
