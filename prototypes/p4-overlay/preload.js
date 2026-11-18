// The only bridge between the overlay page and the window: a few fire-and-forget messages.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aira', {
  setHit: (over) => ipcRenderer.send('hit', Boolean(over)),
  dragStart: () => ipcRenderer.send('drag-start'),
  dragEnd: () => ipcRenderer.send('drag-end'),
  resizeBy: (factor) => ipcRenderer.send('resize-by', Number(factor)),
  report: (r) => ipcRenderer.send('report', r),
});
