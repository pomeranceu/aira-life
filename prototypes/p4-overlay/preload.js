// The only bridge between the overlay page and the window: a few fire-and-forget messages.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aira', {
  setHit: (over) => ipcRenderer.send('hit', Boolean(over)),
  dragStart: (pad) => ipcRenderer.send('drag-start', pad),
  dragEnd: () => ipcRenderer.send('drag-end'),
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
  screens: (id) => ipcRenderer.invoke('screens', Number(id)),
  onCursor: (fn) => ipcRenderer.on('cursor', (_e, x, y) => fn(x, y)),
  onPad: (fn) => ipcRenderer.on('pad', (_e, p) => fn(p)),
  onPanel: (fn) => ipcRenderer.on('panel', (_e, p) => fn(p)),
  stage: () => ipcRenderer.invoke('stage'),
  spot: (x, y) => ipcRenderer.invoke('spot', Number(x), Number(y)),
  hop: (x, y) => ipcRenderer.invoke('hop', Number(x), Number(y)),
  leap: (x) => ipcRenderer.invoke('leap', Number(x)),
  land: () => ipcRenderer.invoke('land'),
  walk: (x, speed) => ipcRenderer.invoke('walk', Number(x), Number(speed)),
  report: (r) => ipcRenderer.send('report', r),
});
