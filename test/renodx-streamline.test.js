'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writePe } = require('./fixtures/pe');
const { install, restore } = require('../src/core/backend-manager');
const { getIni } = require('../src/core/feeder-config');

function fixture(t, { exe = 'Unknown-Win64-Shipping.exe', hooks, apiLabel, marker = 'D3D12CreateDevice' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swapper-streamline-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const gameDir = path.join(root, 'Game');
  const dir = path.join(gameDir, 'bin');
  const exePath = writePe(path.join(dir, exe), { text: marker });
  const addon = writePe(path.join(root, 'Payload', 'renodx-dlss5.addon64'));
  const ini = path.join(dir, 'ReShade.ini');
  const original = '[OTHER]\r\nEnableHooks=0\r\n[RenoDX.DLSS5]\r\nUiMode=modern\r\nNRIntensity=0.65\r\n' +
    (hooks == null ? '' : 'EnableHooks=' + hooks + '\r\n');
  fs.writeFileSync(ini, original);
  const config = { gameDir, exePath, api: 'dxgi', apiLabel, bitness: 64, route: 'native',
    source: { hasNeuralRendering: true, addon, payload: [] } };
  return { config, dir, ini, original };
}

test('any DX12 game gets Streamline on first install without a prior INI, log or local SDK', async t => {
  for (const options of [
    {},
    { exe: '自定义名称.exe', marker: 'D3D11CreateDevice', apiLabel: 'DirectX 12' }
  ]) {
    const { config, ini, dir } = fixture(t, options);
    fs.unlinkSync(ini);
    await install(config);
    const text = fs.readFileSync(ini, 'utf8');
    assert.equal(getIni(text, 'RenoDX.DLSS5', 'UiMode'), 'modern');
    assert.equal(getIni(text, 'RenoDX.DLSS5', 'EnableHooks'), '1');
    assert.equal(fs.readdirSync(dir).some(name => /^sl\..*\.dll$/i.test(name)), false);
    await restore(config.gameDir);
    assert.equal(fs.existsSync(ini), false);
  }
});

for (const [exe, pluginDir] of [
  ['HorizonZeroDawnRemastered.exe', '.'],
  ['GTA5_Enhanced.exe', '.'],
  ['DifferentGame.exe', 'Engine/Binaries/ThirdParty/Streamline']
]) {
  test(exe + ' repairs mode 2 once and restores the original INI without touching the SDK', async t => {
    const { config, dir, ini, original } = fixture(t, { exe, hooks: '2', apiLabel: 'DirectX 12' });
    const stream = ['sl.common.dll', 'sl.dlss.dll'].map(name => writePe(path.join(dir, pluginDir, name), { text: name }));
    const bytes = stream.map(f => fs.readFileSync(f));
    const changes = [];
    for (let i = 0; i < 2; ++i) {
      await install(config, event => {
        if (event.code === 'renodxStreamline') changes.push(event.params);
      });
      assert.equal(fs.readFileSync(ini, 'utf8'), original.replace('EnableHooks=2', 'EnableHooks=1'));
    }
    assert.deepEqual(changes, [{ EnableHooks: 1 }]);
    assert.deepEqual(stream.map(f => fs.readFileSync(f)), bytes);
    await restore(config.gameDir);
    assert.equal(fs.readFileSync(ini, 'utf8'), original);
  });
}

test('DX12 fixes missing and NGX-only settings, including a saved profile, without a game log', async t => {
  const { config, ini, original } = fixture(t);
  await install(config);
  assert.equal(getIni(fs.readFileSync(ini, 'utf8'), 'RenoDX.DLSS5', 'EnableHooks'), '1');
  fs.writeFileSync(ini, original + 'EnableHooks=2\r\n');
  await restore(config.gameDir);
  assert.equal(fs.readFileSync(ini, 'utf8'), original);
  await install(config);
  assert.equal(fs.readFileSync(ini, 'utf8'), original + 'EnableHooks=1\r\n');
  await restore(config.gameDir);
  assert.equal(fs.readFileSync(ini, 'utf8'), original);
});

test('shared DXGI proxy does not enable Streamline on DX11, ambiguous APIs or disabled hooks', async t => {
  for (const options of [
    { marker: 'D3D11CreateDevice' },
    { marker: 'D3D11CreateDevice', hooks: '2' },
    { exe: 'GTA5_Enhanced.exe', apiLabel: 'DirectX 11', hooks: '2' },
    { apiLabel: 'DirectX 11/12' },
    { hooks: '0' },
    { hooks: '1' }
  ]) {
    const { config, ini, original, dir } = fixture(t, options);
    for (const name of ['sl.common.dll', 'sl.dlss.dll']) writePe(path.join(dir, name));
    await install(config);
    assert.equal(fs.readFileSync(ini, 'utf8'), original, JSON.stringify(options));
    await restore(config.gameDir);
  }
});
