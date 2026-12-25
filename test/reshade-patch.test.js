'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const reshadePatch = require('../src/core/reshade-patch');

const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

test('patches only a pinned ReShade build and refuses a changed byte', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reshade-patch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'ReShade64.dll');
  const original = Buffer.from('0000000000000000000f85740100000000000000000000', 'hex');
  const profile = {
    name: 'test',
    patches: [{ offset: 9, from: Buffer.from('0f8574010000', 'hex'), to: Buffer.from('e97501000090', 'hex') }]
  };
  const profiles = new Map([[hash(original), profile]]);
  fs.writeFileSync(file, original);
  const planned = reshadePatch.plan(file, profiles);
  assert.equal(planned.changes.length, 1);
  assert.equal(planned.profile, 'test');
  assert.equal(reshadePatch.apply(file, planned), true);
  const patched = fs.readFileSync(file);
  assert.deepEqual(patched.subarray(9, 15), Buffer.from('e97501000090', 'hex'));

  const altered = Buffer.from(original);
  altered[9] ^= 0xff;
  fs.writeFileSync(file, altered);
  assert.equal(reshadePatch.plan(file, new Map([[hash(altered), profile]])).reason, 'mismatch');
});

test('shipped ReShade 6.8.0 builds carry both patch sites', (t) => {
  const root = path.join(__dirname, '..');
  const files = [
    ['vendor', 'component-cache', 'reshade-6.8.0', 'ReShade64.dll'],
    ['vendor', 'component-cache', 'reshade-6.8.0', 'ReShade32.dll']
  ];
  const existing = files.map((parts) => path.join(root, ...parts)).filter((file) => fs.existsSync(file));
  if (!existing.length) { t.skip('pinned ReShade binaries are not present in this checkout'); return; }
  for (const file of existing) {
    const bytes = fs.readFileSync(file);
    const profile = reshadePatch.PROFILES.get(hash(bytes));
    assert.ok(profile, `${path.basename(file)} has a patch profile`);
    const planned = reshadePatch.plan(file);
    assert.equal(planned.changes.length, profile.patches.length, `${path.basename(file)} every site is original before patching`);
  }
});
