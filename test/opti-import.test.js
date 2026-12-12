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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opti-import-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a file is imported by digest whatever its name', async (t) => {
  const dir = tempDir(t);
  const source = path.join(dir, '下载的压缩包.zip');
  fs.writeFileSync(source, 'pinned bytes');
  const version = await optiscaler.importArchive(source, path.join(dir, 'cache'), {
    releases: [{ version: '1.2.3', sha256: 'a'.repeat(64) }],
    digest: async () => 'A'.repeat(64)
  });
  assert.equal(version, '1.2.3');
  const dest = path.join(dir, 'cache', 'components', 'OptiScaler-1.2.3.zip');
  assert.equal(fs.readFileSync(dest, 'utf8'), 'pinned bytes');
  assert.equal(fs.existsSync(dest + '.part'), false, 'the .part file is renamed away');
});

test('the real pinned builds are recognised by their digests', async (t) => {
  const dir = tempDir(t);
  const source = path.join(dir, 'anything.zip');
  fs.writeFileSync(source, 'x');
  const version = await optiscaler.importArchive(source, path.join(dir, 'cache'), {
    digest: async () => optiscaler.RELEASES[2].sha256
  });
  assert.equal(version, '0.1.1.5-dlssnr');
});

test('an unknown or damaged file is refused and nothing is written', async (t) => {
  const dir = tempDir(t);
  const source = path.join(dir, 'random.zip');
  fs.writeFileSync(source, 'not the archive');
  await assert.rejects(
    optiscaler.importArchive(source, path.join(dir, 'cache'), { digest: async () => 'f'.repeat(64) }),
    (error) => error.code === 'errOptiArchiveUnknown'
  );
  assert.equal(fs.existsSync(path.join(dir, 'cache', 'components')), false);
});

test('picking the cache copy itself changes nothing', async (t) => {
  const dir = tempDir(t);
  const cache = path.join(dir, 'cache');
  const dest = path.join(cache, 'components', 'OptiScaler-1.2.3.zip');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, 'already here');
  const version = await optiscaler.importArchive(dest, cache, {
    releases: [{ version: '1.2.3', sha256: 'b'.repeat(64) }],
    digest: async () => 'b'.repeat(64)
  });
  assert.equal(version, '1.2.3');
  assert.equal(fs.readFileSync(dest, 'utf8'), 'already here');
  assert.equal(fs.existsSync(dest + '.part'), false);
});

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
