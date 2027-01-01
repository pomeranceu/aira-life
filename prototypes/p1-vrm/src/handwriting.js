// Her handwriting: joined letters as points the brush goes through (paper.js draws them). x-height 10, capitals 24, y goes up.
// A letter starts where the one before ended. `*` = a sharp turn, `/` = the brush lifts inside the letter, `|` = crosses and dots, made
// after the whole word, `.` at the end = the next letter is not joined. The last number is the width.
const LETTERS = {
  a: '5,8 8,10 4.5,9.5 2,5 3.2,0.6 6,1.5 8.8,9.5* 8.6,3 10,0.3 13,2 =13',
  b: '4,12 6.5,21 5,24 3,20 2.5,8 3,1 6,0 8.5,4 7.5,9 8.5,8 12,8.5 =12',
  c: '5,9 8,9* 5,10.2 2,5 4,0.3 7,0.3 10,2 =10',
  d: '5,8 8,10 4.5,9.5 2,5 3.2,0.6 6,1.5 9,12 10,24* 9,8 10,0.5 13,2 =13',
  e: '3.5,3.5 6.5,7.5 5,10.2 2.5,7 2.5,2.5 5,0 10,2 =10',
  f: '4,12 7,21 5,24 3.5,18 3,0 2.5,-11 4.5,-11.5 5.5,-4 4,0.5 10,2 =10',
  g: '5,8 8,10 4.5,9.5 2,5 3.2,0.6 6,1.5 8.8,9.5* 8.5,0 7,-10 4,-12 2.5,-9 6,-3 13,2 =13',
  h: '4,12 6.5,21 5,24 3,18 2.5,0.2* 4,7 7,10 8.7,7 8.5,2 10,0.2 13,2 =13',
  i: '4,10* 3.6,3 5,0.2 8,2 | 4.6,15 5,15.6 =8',
  j: '4,10* 3.6,0 2,-10 -1,-12 -2,-9 2,-3 8,2 | 4.6,15 5,15.6 =8',
  k: '4,12 6.5,21 5,24 3,18 2.5,0.2* 4,7 7,10 8,8 6,5.5 3.5,5* 6,3 8,0.3 12,2 =12',
  l: '4,12 6.5,21 5,24 3,18 3,3 5,0 9,2 =9',
  m: '2.5,9.8* 2.7,0.2* 4.5,8 7,10 8,7 8,0.2* 9.8,8 12,10 13.5,7 13.3,2 14.8,0.2 18,2 =18',
  n: '2.5,9.8* 2.7,0.2* 4.5,8 7,10 8.5,7 8.3,2 9.8,0.2 13,2 =13',
  o: '5,8.5 6.5,10 3.5,9 2,5 4,0.3 7.5,3.5 7.5,8 5.5,10 7,8.3 11,8.5 =11',
  p: '4,10* 3.5,0 2.5,-11.5* 3.8,4 6,9.5 8.5,8.5 8.5,3 6,0.2 4.5,1 7,0.3 12,2 =12',
  q: '5,8 8,10 4.5,9.5 2,5 3.2,0.6 6,1.5 8.8,9.5* 8.3,-3 8.2,-11.5* 9.5,-6 13,2 =13',
  r: '3,9* 4,11 5,9 8,9.3* 7.6,3 9,0.3 12,2 =12',
  s: '4.5,7 6,11* 6.5,5 6,1 3,0.2 2,1.5* 5,0.2 10,2 =10',
  t: '4,10 5.5,19* 4.8,6 5.5,0.5 9,2 | 1.5,13.5 9.5,14.5 =9',
  u: '3,10* 2.8,3 4.5,0.2 7,2.5 8.8,10* 8.6,3 10,0.2 13,2 =13',
  v: '2.5,9.5 3.5,8 4.5,0.2* 7.5,7 8,10 8.5,8.5 12,8.5 =12',
  w: '2.5,10* 2.6,3 4,0.2 6,2 7.3,9* 7.4,2.5 9,0.2 11.5,4 11.8,10 12.3,8.5 15.5,8.5 =15.5',
  x: '2.5,9.5 4.5,8.5 6.5,1.5 8,0.2 11,2 | 9,10 2,0 =11',
  y: '3,10* 2.8,3 4.5,0.2 7,2.5 8.8,10* 8.5,0 7,-10 4,-12 2.5,-9 6,-3 13,2 =13',
  z: '2.5,9 5,10 6.5,8 4,3.5 2.5,1* 5,1.5 6.5,-3 5,-11 2.5,-11 2.5,-8 6,-2 10,2 =10',
  A: '0,2 2,0 6,8 12,24* 12.5,10 13.5,0.5 18,2 | 3,7.5 9,10 17,9.5 =18',
  B: '4,22 3.5,10 3,0 / 0,19 4,24 11,23 11,16 5,12.5* 12,11 13,4 8,0 3,1.5 . =16',
  C: '12,20 11,23.5 6,22 1.5,13 2.5,3 8,0 14,2.5 =14',
  D: '4,23 3.5,8 2.5,1 / 0,20 6,24 14,20 15,9 9,0.5 1,0.5 . =18',
  E: '11,21 8,24 3.5,21 4,15 7.5,13* 2.5,11 1,5 4,0 13,2.5 =13',
  F: '8,22 6.5,10 5,1 1,0.5 0,3 / 1,20 4,23.5 15,23.5 | 4,12 11,13 . =12',
  G: '12,20 10,23.5 4,21 1.5,13 4,8 9,9 12.5,15* 12,2 8,-6 3,-5 8,-0.5 16,2 =16',
  H: '0,20 3,23 3.5,12 2,0 / 13,24 11.5,10 12.5,0.7 17,2 | 1,11.5 14,13 =17',
  I: '0,21 5,23.5 11,23 / 6,23 5.5,10 4.5,1 0,1.5 . =10',
  J: '1,20 6,23.5 10,23 8.5,5 5,-9 1,-9 3,-3 13,2 =13',
  K: '0,20 3,23 3.5,12 2,0 / 14,23 8,15 3.5,11.5* 8,7 12,0.8 17,2 =17',
  L: '11,20 9,24 6,20 5.5,9 3.5,1.5 0.5,0.8 2,2.8 8,0.5 14,2 =14',
  M: '0,1 1.5,0.5 4,12 6,23* 7.5,10 9,3* 13,14 16.5,23.5* 16.5,8 17.5,0.5 22,2 =22',
  N: '0,1 1.5,0.5 4,12 6,23* 9,10 12,1* 13.5,14 16,24 18.5,22.5 . =18',
  O: '8,23.5 2.5,18 1,8 5,0.2 12,4 13.5,15 9,23.5 6,20 11,18.5 17,20 . =16',
  P: '4,22 3.5,10 3,0 / 0,19 5,24 12,22.5 12,14 4,11 . =13',
  Q: '8,23.5 2.5,18 1,8 5,0.2 12,4 13.5,15 9,23.5 5,20 | 7,5 12,-1 18,-1 . =17',
  R: '4,22 3.5,10 3,0 / 0,19 5,24 12,22.5 11.5,14.5 5,12* 9,7 12.5,0.5 17,2 =17',
  S: '0,2 6,9 11,19 9,24 5,20 8,12 10,5 6,0 1,2 . =12',
  T: '0,20 4,23 17,24 / 8.5,23 7.5,10 6,1 2,1 . =12',
  U: '0,20 3,23 3,10 5,1 9.5,3 13,23* 12.8,5 14.5,0.3 18,2 =18',
  V: '0,20 3,23 5,10 7,0.5* 11,13 16,24 . =13',
  W: '0,20 3,23 4,8 6,0.5* 9.5,10 11.5,20* 12.5,8 14,0.5* 18,13 22,24 . =19',
  X: '0,21 3,23 7,11 11,0.5 15,2 | 14,24 7,11 0,0 =15',
  Y: '0,20 3,23 3.5,14 7,12 11,16 13,23* 11,3 7,-9 3,-9 5,-3 16,2 =16',
  Z: '1,20 5,23.5 13,23 8,12 1,0.5* 7,1.5 15,2 =15',
  0: '6,20 1.5,12 4,0.5 9,8 6,20 . =12', 1: '1,14 6,20* 5,0 . =9', 2: '1,16 5,20 9,15 1,0.5* 10,1 . =12', 3: '1,18 6,20 8,15 4,11* 9,7 6,0.5 0,2 . =11',
  4: '5,20 1,7* 11,7 / 8,13 7,0 . =13', 5: '8,20 3,19.5* 2,12* 8,10 7,1 0,1.5 . =11', 6: '8,20 2,10 3,1 8,3 7,9 2,6 . =11', 7: '1,19 10,20* 4,0 . =11',
  8: '8,17 4,20 2,15 8,6 4,0.5 1.5,5 8,17 . =11', 9: '9,17 4,20 2,13 8,13 9,18* 6,0 . =11',
  '.': '1,0 1.4,0.4 . =5', ',': '1.5,0.5 0.5,-4 . =5', '!': '2.5,22 1.5,6 / 1,0 1.4,0.4 . =7', '?': '1,18 5,22 8,17 4,11 4,6 / 3.4,0 3.8,0.4 . =10', '-': '1,8 8,8.5 . =10', "'": '2,23 1,18 . =4',
};
const MARKS = { '\u0301': '0,0 2.6,4.5', '\u030C': '-2,3.5 0,0* 2.6,4', '\u030A': '0,4 -1.8,2 0,0 1.8,2 0,4', '\u0308': '-1.5,1 -1.1,1.5 / 2,1 2.4,1.5' };

const points = (text, x = 0, y = 0) => text.trim().split(/\s+/).map((p) => { const [a, b] = p.split(','); return { x: x + parseFloat(a), y: y + parseFloat(b), sharp: p.endsWith('*') }; });

/** One word as strokes, and how wide it is. */
function word(text) {
  const strokes = [];
  const after = [];
  let x = 0;
  let pen = null; // the stroke the next letter goes on with
  for (const sign of text.normalize('NFD')) {
    if (MARKS[sign]) {
      const last = word.last;
      if (last) for (const s of MARKS[sign].split('/')) after.push(points(s, x - last.wide * 0.45, last.tall ? 26 : 13.5));
      continue;
    }
    if (!LETTERS[sign]) continue; // shortcut: Latin letters, digits and a little punctuation; other scripts need letters of their own
    const [body, width] = LETTERS[sign].split('=');
    const [main, ...late] = body.replace(/\s\.\s*$/, '').split('|');
    const parts = main.split('/');
    const small = /[a-z]/.test(sign);
    parts.forEach((part, i) => {
      if (small && i === 0 && pen) pen.push(...points(part, x));
      else strokes.push(pen = [...(small && i === 0 ? [{ x: x - 1.5, y: 0.5 }] : []), ...points(part, x)]);
    });
    after.push(...late.map((l) => points(l, x)));
    word.last = { wide: +width, tall: !small || 'bdfhklt'.includes(sign) };
    x += +width;
    if (/\s\.\s*$/.test(body)) { pen = null; x += 1; }
  }
  word.last = null;
  return { strokes: [...strokes, ...after], wide: x };
}

/** A smooth line through the points (Catmull-Rom), stopping sharp where it turns sharp. */
function smooth(p, step) {
  const out = [];
  for (let i = 0; i < p.length - 1; i++) {
    const [b, c] = [p[i], p[i + 1]];
    const a = b.sharp || !i ? b : p[i - 1];
    const d = c.sharp || i + 2 >= p.length ? c : p[i + 2];
    const n = Math.max(2, Math.ceil(Math.hypot(c.x - b.x, c.y - b.y) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const at = (u) => 0.5 * (2 * b[u] + (c[u] - a[u]) * t + (2 * a[u] - 5 * b[u] + 4 * c[u] - d[u]) * t * t + (3 * b[u] - a[u] - 3 * c[u] + d[u]) * t ** 3);
      out.push({ x: at('x'), y: at('y') });
    }
  }
  out.push(p.at(-1));
  return out;
}

/** The text as strokes on a sheet of 400 × 400, and how thick the brush is. One or two words get a flourish below, like a signature. */
export function handwriting(text) {
  const words = text.trim().split(/\s+/).map(word).filter((w) => w.strokes.length);
  if (!words.length) return { strokes: [], size: 0 };
  const [SPACE, LINE, ROOM] = [8, 42, 330];
  const all = words.reduce((sum, w) => sum + w.wide + SPACE, -SPACE);
  let best = null;
  for (let most = all; most > 10; most *= 0.85) { // the breaking into lines that lets her write biggest
    const lines = [];
    for (const w of words) {
      const line = lines.at(-1);
      if (line && line.wide + SPACE + w.wide <= most + 0.01) { line.words.push(w); line.wide += SPACE + w.wide; } else lines.push({ words: [w], wide: w.wide });
    }
    const scale = Math.min(6, ROOM / (Math.max(...lines.map((l) => l.wide)) + 8), ROOM / (lines.length * LINE));
    if (!best || scale > best.scale) best = { lines, scale };
  }
  const { lines, scale } = best;
  const slant = 0.22 + Math.random() * 0.12; // never twice quite the same
  const strokes = [];
  lines.forEach((line, i) => {
    const base = 200 + ((i - (lines.length - 1) / 2) * LINE + 9) * scale;
    let x = -line.wide / 2 - 3;
    const put = (s, from) => strokes.push(smooth(s.map((p) => ({ x: p.x + (Math.random() - 0.5) * 0.5, y: p.y + (Math.random() - 0.5) * 0.5, sharp: p.sharp })), 1.5 / scale)
      .map((p) => ({ x: 200 + (from + p.x + p.y * slant) * scale, y: base - p.y * scale })));
    for (const w of line.words) {
      for (const s of w.strokes) put(s, x);
      x += w.wide + SPACE;
    }
    if (words.length <= 2 && i === lines.length - 1) put(points(`${line.wide + 1},-5 ${line.wide * 0.45},-8 0,-15* ${line.wide * 0.5},-12.5 ${line.wide + 5},-10.5`), -line.wide / 2);
  });
  return { strokes, size: Math.max(2.2, scale * 1.9) };
}
