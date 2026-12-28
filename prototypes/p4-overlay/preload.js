// The only bridge between the overlay page and the window: a few fire-and-forget messages.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aira', {
  setHit: (over) => ipcRenderer.send('hit', Boolean(over)),
  dragStart: () => ipcRenderer.send('drag-start'),
  dragEnd: () => ipcRenderer.send('drag-end'),
  resizeBy: (factor) => ipcRenderer.send('resize-by', Number(factor)),
  menu: () => ipcRenderer.send('menu'),
  show: () => ipcRenderer.send('show'),
  hide: () => ipcRenderer.send('hide'),
  calling: (on) => ipcRenderer.send('calling', Boolean(on)),
  onCommand: (fn) => ipcRenderer.on('command', (_e, name) => fn(String(name))),
  set: (what, on) => ipcRenderer.send('set', String(what), Boolean(on)),
  state: () => ipcRenderer.invoke('state'),
  onPanel: (fn) => ipcRenderer.on('panel', (_e, p) => fn(p)),
  stage: () => ipcRenderer.invoke('stage'),
  walk: (x, speed) => ipcRenderer.invoke('walk', Number(x), Number(speed)),
  report: (r) => ipcRenderer.send('report', r),
});
