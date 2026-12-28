// Characters the user adds in the settings: a .vrm file is checked, copied to <data>/models/<id>/<id>.vrm and photographed for
// its card (p1-vrm/tools/portrait.js in a window nobody sees), which also proves that it loads.
const { app, BrowserWindow, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const MAX = 400e6; // bytes

/** The name in the file; throws a sentence for the user when it is not a whole VRM character. */
function nameOf(file) {
  if (fs.statSync(file).size > MAX) throw new Error('Soubor je moc velký, jde to do 400 MB.');
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(20);
    fs.readSync(fd, head, 0, 20, 0);
    const length = head.readUInt32LE(12);
    if (head.toString('latin1', 0, 4) !== 'glTF' || head.readUInt32LE(16) !== 0x4e4f534a || length > 64e6) throw new Error('Tohle není postava ve formátu VRM.');
    if (head.readUInt32LE(8) !== fs.statSync(file).size) throw new Error('Soubor je poškozený nebo nedostažený.');
    const json = Buffer.alloc(length);
    fs.readSync(fd, json, 0, length, 20);
    let doc;
    try { doc = JSON.parse(json.toString('utf8')); } catch { throw new Error('Soubor je poškozený.'); }
    const { VRMC_vrm: v1, VRM: v0 } = doc.extensions ?? {};
    if (!v1 && !v0) throw new Error('Tohle není postava ve formátu VRM.');
    if ([...(doc.images ?? []), ...(doc.buffers ?? [])].some((x) => x.uri && !x.uri.startsWith('data:'))) throw new Error('Postava si tahá části odjinud, takovou přidat nejde.');
    return String(v1?.meta?.name || v0?.meta?.title || path.parse(file).name).replace(/[\r\n·]+/g, ' ').trim().slice(0, 40) || 'Postava';
  } finally { fs.closeSync(fd); }
}

/** Letters, digits and dashes, not used by any character yet. */
function freeId(name, taken) {
  const id = name.normalize('NFD').replace(/[^\w\s-]/g, '').trim().toLowerCase().replace(/[\s_]+/g, '-') || 'postava';
  let n = 1;
  while (taken.includes(n === 1 ? id : `${id}-${n}`)) n += 1;
  return n === 1 ? id : `${id}-${n}`;
}

async function photograph(page, id) {
  const w = new BrowserWindow({ width: 900, height: 1200, show: false, skipTaskbar: true,
    webPreferences: { partition: 'portraits', sandbox: true, backgroundThrottling: false } }); // a profile of its own: the user's settings stay
  let timer;
  try {
    w.webContents.setAudioMuted(true);
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), 60000); });
    const shot = w.loadURL(`${page}/?overlay=1&fps=5&mute=1&core=1&model=./models/${id}/${id}.vrm`).then(() => w.webContents.executeJavaScript(`(async () => {
      while (!window.__p1?.ready) await new Promise((r) => setTimeout(r, 200));
      return (await import('/tools/portrait.js')).picture('${id}');
    })()`));
    const url = String(await Promise.race([shot, late]));
    if (!url.startsWith('data:image/jpeg;base64,')) throw new Error('no picture');
    return Buffer.from(url.split(',')[1], 'base64');
  } finally { clearTimeout(timer); w.destroy(); }
}

module.exports = (data, page) => {
  const models = path.join(data, 'models');
  const face = (id) => path.join(data, 'faces', `${id}.jpg`);
  async function add(file) {
    const name = nameOf(file);
    const taken = (await (await fetch(`${page}/models/index.json`)).json()).map((c) => c.id);
    const id = freeId(name, taken);
    const folder = path.join(models, id);
    fs.mkdirSync(folder, { recursive: true });
    try {
      await fs.promises.copyFile(file, path.join(folder, `${id}.vrm`));
      fs.writeFileSync(path.join(folder, 'name.txt'), name);
      const picture = await photograph(page, id);
      fs.mkdirSync(path.dirname(face(id)), { recursive: true });
      fs.writeFileSync(face(id), picture);
    } catch (e) {
      console.error(e);
      fs.rmSync(folder, { recursive: true, force: true }); // only the copy made above
      throw new Error('Postavu se nepodařilo načíst, nepřidala jsem ji.');
    }
    return { id, name };
  }
  return {
    add,
    async choose(win) {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'Vyber postavu', buttonLabel: 'Přidat', defaultPath: app.getPath('downloads'),
        filters: [{ name: 'Postava (VRM)', extensions: ['vrm'] }], properties: ['openFile'] });
      if (canceled) return {};
      try { return await add(filePaths[0]); } catch (e) { return { error: e.message }; }
    },
    /** One the user added (it has name.txt) into the recycle bin, after the user's yes. */
    async remove(win, id, name) {
      const folder = path.join(models, id);
      if (!/^[\w-]+$/.test(id) || !fs.existsSync(path.join(folder, 'name.txt'))) return false;
      const { response } = await dialog.showMessageBox(win, { type: 'question', message: `Odebrat postavu ${name}?`, detail: 'Přesune se do koše, odkud ji můžeš vrátit.', buttons: ['Odebrat', 'Nechat'], defaultId: 1, cancelId: 1, noLink: true });
      if (response !== 0) return false;
      await shell.trashItem(folder);
      fs.rmSync(face(id), { force: true });
      return true;
    },
  };
};
module.exports.nameOf = nameOf;
module.exports.freeId = freeId;
