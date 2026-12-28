// electron . is not needed: node characters_check.js <a good .vrm>
const Module = require('module');
const load = Module._load;
Module._load = (name, ...rest) => (name === 'electron' ? {} : load(name, ...rest));
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { nameOf, freeId } = require('./characters');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrm-'));
const glb = (doc, kind = 'glTF', missing = 0) => {
  const json = Buffer.from(JSON.stringify(doc));
  const head = Buffer.alloc(20);
  head.write(kind, 0, 'latin1'); head.writeUInt32LE(20 + json.length + missing, 8); head.writeUInt32LE(json.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  const file = path.join(dir, 'Moje holka.vrm');
  fs.writeFileSync(file, Buffer.concat([head, json]));
  return file;
};
try {
  assert.equal(nameOf(glb({ extensions: { VRMC_vrm: { meta: { name: 'Yuki' } } } })), 'Yuki');
  assert.equal(nameOf(glb({ extensions: { VRM: { meta: {} } } })), 'Moje holka');
  assert.throws(() => nameOf(glb({})), /formátu VRM/);
  assert.throws(() => nameOf(glb({}, 'PNG!')), /formátu VRM/);
  assert.throws(() => nameOf(glb({ extensions: { VRM: {} }, images: [{ uri: 'http://x/y.png' }] })), /odjinud/);
  assert.throws(() => nameOf(glb({ extensions: { VRM: {} } }, 'glTF', 5)), /nedostažený/);
  assert.equal(freeId('Žlutá Růže', []), 'zluta-ruze');
  assert.equal(freeId('../..', ['postava']), 'postava-2');
  assert.equal(freeId('雪', []), 'postava');
  if (process.argv[2]) console.log(nameOf(process.argv[2]));
  console.log('characters_check OK');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
