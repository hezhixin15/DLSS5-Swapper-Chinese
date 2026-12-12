'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const optiscaler = require('../src/core/optiscaler');

const gpl = path.join(__dirname, '..', 'assets', 'OptiScaler-GPL-3.0.txt');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opti-bundled-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// The installer carries the three pinned archives. Preparing a build copies
// the verified bytes into the cache, exactly where a download would land, so
// a fresh install never touches the network.
test('a bundled archive is staged into the cache under the cache name', async (t) => {
  const dir = tempDir(t);
  const bundled = path.join(dir, 'OptiScaler-9.9.9.zip');
  fs.writeFileSync(bundled, 'pinned bytes');
  const sha256 = crypto.createHash('sha256').update('pinned bytes').digest('hex');
  const archive = path.join(dir, 'cache', 'components', 'OptiScaler-9.9.9.zip');
  assert.equal(await optiscaler.stageBundled(archive, bundled, sha256), true);
  assert.equal(fs.readFileSync(archive, 'utf8'), 'pinned bytes');
  assert.equal(fs.existsSync(archive + '.part'), false);
});

test('a missing or tampered bundled copy is refused and nothing is written', async (t) => {
  const dir = tempDir(t);
  const archive = path.join(dir, 'cache', 'components', 'OptiScaler-9.9.9.zip');
  const sha256 = 'c'.repeat(64);
  assert.equal(await optiscaler.stageBundled(archive, path.join(dir, 'absent.zip'), sha256), false);
  const tampered = path.join(dir, 'OptiScaler-9.9.9.zip');
  fs.writeFileSync(tampered, 'not the pinned bytes');
  assert.equal(await optiscaler.stageBundled(archive, tampered, sha256), false);
  assert.equal(fs.existsSync(archive), false);
  assert.equal(fs.existsSync(archive + '.part'), false);
});

test('bundled archives carry the same file name the cache expects', () => {
  for (const release of optiscaler.RELEASES) {
    assert.equal(path.basename(optiscaler.bundledArchive(release)), path.basename(optiscaler.archiveFor('C:\\cache', release)));
  }
});

// The GPL text ships with the app so a local archive installs with no network;
// it must be byte-for-byte what the pinned upstream commit published.
test('the bundled GPL text matches the pinned upstream digest', () => {
  const digest = crypto.createHash('sha256').update(fs.readFileSync(gpl)).digest('hex');
  assert.equal(digest, '3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986');
});
