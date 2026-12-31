// The other windows on the desktop, for sitting on them. The helper (windows.ps1) runs only while she is held, sits on one or looks for one.
const { spawn } = require('child_process');
const path = require('path');

const IDLE = 60000; // ms without use

/** `toDip(rect)` = Electron's px, `changed()` = something moved, `needed()` = still sits on one. */
module.exports = (toDip, changed, needed) => {
  let helper = null;
  let timer = null;
  const me = {
    list: [], // { id, x, y, width, height }, front to back
    watch() {
      clearTimeout(timer);
      timer = setTimeout(() => (needed() ? me.watch() : me.stop()), IDLE);
      if (helper) return;
      const p = helper = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'windows.ps1'), '-Mine', String(process.pid)],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      let rest = '';
      p.stdout.on('data', (data) => {
        const lines = (rest + data).split('\n');
        rest = lines.pop();
        if (!lines.length || helper !== p) return;
        try { me.list = JSON.parse(lines.at(-1)).map(([id, x, y, width, height]) => ({ id, ...toDip({ x, y, width, height }) })); } catch { return; }
        changed();
      });
      const gone = () => { if (helper === p) { helper = null; me.list = []; changed(); } };
      p.on('error', gone);
      p.on('exit', gone);
    },
    stop() { clearTimeout(timer); helper?.stdin.end(); helper = null; me.list = []; },
    /** The highest upper edge at `x` between two heights where nothing covers it; `top` = no higher than this. */
    edge(x, from, to, top) {
      let best = null;
      for (const w of me.list) {
        if (x < w.x + 20 || x > w.x + w.width - 20 || w.y < Math.max(from, top) || w.y > to || best && w.y >= best.y) continue;
        if (me.list.find((o) => x >= o.x && x < o.x + o.width && w.y + 3 >= o.y && w.y + 3 < o.y + o.height) === w) best = w;
      }
      return best;
    },
  };
  return me;
};
