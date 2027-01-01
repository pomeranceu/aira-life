// The only bridge between the overlay page and the window: a few fire-and-forget messages.
const { contextBridge, ipcRenderer } = require('electron');

// While the window moves, every frame drawn here tells it to take the next step (main.js, everyFrame).
let beating = false;
let asked = false; // never two at once
const ask = () => { if (beating && !asked) { asked = true; requestAnimationFrame(() => { asked = false; if (beating) { ipcRenderer.send('frame'); ask(); } }); } };
ipcRenderer.on('frames', (_e, on) => { beating = Boolean(on); ask(); });

contextBridge.exposeInMainWorld('aira', {
  setHit: (over) => ipcRenderer.send('hit', Boolean(over)),
  dragStart: (pad) => ipcRenderer.send('drag-start', pad),
  dragEnd: (off) => ipcRenderer.send('drag-end', off),
  resizeBy: (factor) => ipcRenderer.send('resize-by', Number(factor)),
  size: (part) => ipcRenderer.send('size', Number(part)),
  ready: () => ipcRenderer.send('ready'),
  menu: () => ipcRenderer.send('menu'),
  show: () => ipcRenderer.send('show'),
  hide: () => ipcRenderer.send('hide'),
  calling: (on) => ipcRenderer.send('calling', Boolean(on)),
  onCommand: (fn) => ipcRenderer.on('command', (_e, name) => fn(String(name))),
  set: (what, on) => ipcRenderer.send('set', String(what), Boolean(on)),
  state: () => ipcRenderer.invoke('state'),
  paper: () => ipcRenderer.invoke('paper'),
  addCharacter: () => ipcRenderer.invoke('add-character'),
  removeCharacter: (id, name) => ipcRenderer.invoke('remove-character', String(id), String(name)),
  screens: (id) => ipcRenderer.invoke('screens', Number(id)),
  onCursor: (fn) => ipcRenderer.on('cursor', (_e, x, y) => fn(x, y)),
  onPad: (fn) => ipcRenderer.on('pad', (_e, p) => fn(p)),
  onImpact: (fn) => ipcRenderer.on('impact', (_e, hard, flat) => fn(Number(hard), Boolean(flat))),
  onPanel: (fn) => ipcRenderer.on('panel', (_e, p) => fn(p)),
  stage: () => ipcRenderer.invoke('stage'),
  spot: (x, y) => ipcRenderer.invoke('spot', Number(x), Number(y)),
  hop: (x, y) => ipcRenderer.invoke('hop', Number(x), Number(y)),
  leap: (x) => ipcRenderer.invoke('leap', Number(x)),
  findSeat: (px) => ipcRenderer.invoke('find-seat', Number(px)),
  sit: (to) => ipcRenderer.invoke('sit', to),
  climb: (to, metre) => ipcRenderer.invoke('climb', to, Number(metre)),
  settle: (to) => ipcRenderer.invoke('settle', to),
  getDown: () => ipcRenderer.invoke('get-down'),
  giant: (hair) => ipcRenderer.invoke('giant', hair),
  onSeat: (fn) => ipcRenderer.on('seat', (_e, on, falls) => fn(Boolean(on), Boolean(falls))),
  land: () => ipcRenderer.invoke('land'),
  walk: (x, speed) => ipcRenderer.invoke('walk', Number(x), Number(speed)),
  report: (r) => ipcRenderer.send('report', r),
});
