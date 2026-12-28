import assert from 'node:assert';
import { Stroke } from './src/stroke.js';

const run = (path, on = () => true, ms = 25) => { const s = new Stroke(); let n = 0; path.forEach(([x, y], i) => { n += s.feed(x, y, on(x, y), i * ms); }); return n; };
const rub = (times, wide = 80, step = 16) => { const p = []; for (let k = 0; k < times; k += 1) for (let d = 0; d < wide; d += step) p.push([200 + (k % 2 ? wide - d : d), 300 + (d % 3)]); return p; };
assert.equal(run(rub(1)), 0, 'passing by');
assert.equal(run(rub(3)), 0, 'there, back and there');
assert.ok(run(rub(8)) >= 1, 'stroking');
assert.ok(run(rub(8).map(([x, y]) => [y, x])) >= 1, 'up and down');
assert.equal(run(rub(8), () => false), 0, 'beside her');
assert.equal(run(rub(20, 10, 5)), 0, 'a shaking hand');
assert.equal(run(rub(8), () => true, 300), 0, 'slowly, now and then');
console.log('stroke ok');
