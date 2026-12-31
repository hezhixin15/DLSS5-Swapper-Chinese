'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writePe } = require('./fixtures/pe');
const { install, restore } = require('../src/core/backend-manager');
const { getIni } = require('../src/core/feeder-config');

function fixture(t, { exe = 'HorizonZeroDawnRemastered.exe', hooks, slBits = 64 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swapper-streamline-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const gameDir = path.join(root, 'Game');
  const dir = path.join(gameDir, 'bin');
  const exePath = writePe(path.join(dir, exe), { text: 'D3D12CreateDevice' });
  const addon = writePe(path.join(root, 'Payload', 'renodx-dlss5.addon64'));
  const stream = ['sl.common.dll', 'sl.dlss.dll'].map(name =>
    writePe(path.join(dir, name), { bitness: slBits, text: name }));
  const ini = path.join(dir, 'ReShade.ini');
  const original = '[OTHER]\r\nEnableHooks=0\r\n[RenoDX.DLSS5]\r\nUiMode=modern\r\nNRIntensity=0.65\r\n' +
    (hooks == null ? '' : 'EnableHooks=' + hooks + '\r\n');
  fs.writeFileSync(ini, original);
  const config = { gameDir, exePath, api: 'dxgi', bitness: 64, route: 'native',
    source: { hasNeuralRendering: true, addon, payload: [] } };
  return { config, ini, original, stream };
}

test('native Horizon Remastered repairs NGX-only mode even with a modern Home panel and restores the original INI', async t => {
  const { config, ini, original, stream } = fixture(t, { hooks: '2' });
  const bytes = stream.map(f => fs.readFileSync(f));
  for (let i = 0; i < 2; ++i) {
    await install(config);
    assert.equal(fs.readFileSync(ini, 'utf8'), original.replace('EnableHooks=2', 'EnableHooks=1'));
  }
  assert.deepEqual(stream.map(f => fs.readFileSync(f)), bytes);
  await restore(config.gameDir);
  assert.equal(fs.readFileSync(ini, 'utf8'), original);
});

test('native Horizon Remastered sets Streamline mode on a fresh install without changing other titles or safe mode', async t => {
  for (const [options, expected] of [
    [{ exe: 'HORIZONZERODAWNREMASTERED.EXE' }, '1'],
    [{ exe: 'AnotherGame.exe', hooks: '2' }, '2'],
    [{ slBits: 32 }, null],
    [{ hooks: '0' }, '0'],
    [{ hooks: '1' }, '1']
  ]) {
    const { config, ini } = fixture(t, options);
    if (options.hooks == null) fs.unlinkSync(ini);
    await install(config);
    const text = fs.readFileSync(ini, 'utf8');
    assert.equal(getIni(text, 'RenoDX.DLSS5', 'UiMode'), 'modern');
    assert.equal(getIni(text, 'RenoDX.DLSS5', 'EnableHooks'), expected, JSON.stringify(options));
    await restore(config.gameDir);
    if (options.hooks == null) assert.equal(fs.existsSync(ini), false);
  }
});
