'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writePe } = require('./fixtures/pe');
const { install, restore } = require('../src/core/backend-manager');
const { getIni } = require('../src/core/feeder-config');

function fixture(t, { exe = 'HorizonZeroDawnRemastered.exe', hooks, slBits = 64, apiLabel } = {}) {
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
  const config = { gameDir, exePath, api: 'dxgi', apiLabel, bitness: 64, route: 'native',
    source: { hasNeuralRendering: true, addon, payload: [] } };
  return { config, ini, original, stream };
}

for (const exe of ['HorizonZeroDawnRemastered.exe', 'GTA5_Enhanced.exe']) {
  test(exe + ' repairs NGX-only mode on repeat native installs and restores the original INI', async t => {
    const { config, ini, original, stream } = fixture(t, { exe, hooks: '2', apiLabel: 'DirectX 12' });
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

test('fresh DX12 installs select Streamline only for known titles with the x64 plugins and respect safe mode', async t => {
  for (const [options, expected] of [
    [{ exe: 'HORIZONZERODAWNREMASTERED.EXE' }, '1'],
    [{ exe: 'gta5_ENHANCED.EXE' }, '1'],
    [{ exe: 'GTA5.exe', hooks: '2' }, '2'],
    [{ exe: 'GTA5_Enhanced.exe', hooks: '0' }, '0'],
    [{ exe: 'GTA5_Enhanced.exe', apiLabel: 'DirectX 11' }, null],
    [{ exe: 'GTA5_Enhanced.exe', slBits: 32 }, null],
    [{ apiLabel: 'DirectX 11', hooks: '2' }, '2'],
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

function warning(exePath, api = 'd3d12') {
  return [
    "Initializing crosire's ReShade version '6.8.0.2155' (64-bit) loaded from 'dxgi.dll' into '" + exePath + "' (0x1234) ...",
    'DLSS5 Generic: NR-VERDICT v3 state=NOT_ENGAGED stage=dlss_feature_seen seen=0 eligible=0 evals=0 presents=16871 api=' + api + ' path=inline',
    'DLSS5 Generic: sl.common.dll is loaded (creates=0 evaluates=0). Set EnableHooks=1 in the [RenoDX.DLSS5] section of ReShade.ini',
    'DLSS5 Generic: NR-CARD v1 card=streamline_setting tone=warn trigger=change',
    'NR_LAB_BRIDGE build=7.0.0-rc8 active=1 controls=14/15', ''
  ].join('\r\n');
}

test('a matching DX12 warning repairs other native games even with Streamline in a subdirectory', async t => {
  const { config, ini, original, stream } = fixture(t, { exe: 'Other.exe', hooks: '2' });
  const dir = path.dirname(ini);
  fs.mkdirSync(path.join(dir, 'Streamline'));
  for (const file of stream) fs.renameSync(file, path.join(dir, 'Streamline', path.basename(file)));
  const log = path.join(dir, 'ReShade.log');
  const text = warning(config.exePath);
  fs.writeFileSync(log, text);
  await install(config);
  assert.equal(fs.readFileSync(ini, 'utf8'), original.replace('EnableHooks=2', 'EnableHooks=1'));
  await restore(config.gameDir);
  assert.equal(fs.readFileSync(ini, 'utf8'), original);
  assert.equal(fs.readFileSync(log, 'utf8'), text);
});

test('unrelated, superseded or DX11 warnings and explicit safe mode never trigger the repair', async t => {
  for (const [options, makeLog] of [
    [{}, exe => warning(exe + '.other.exe')],
    [{}, exe => warning(exe, 'd3d11')],
    [{ apiLabel: 'DirectX 11' }, warning],
    [{ hooks: '0' }, warning],
    [{}, exe => warning(exe).replace('Set EnableHooks=1', 'Set EnableHooks=2')],
    [{}, exe => warning(exe).replace('seen=0', 'seen=5')],
    [{}, exe => warning(exe).replace('evals=0', 'evals=5')],
    [{}, exe => warning(exe).replace('card=streamline_setting', 'card=starting')],
    [{}, exe => warning(exe) + 'DLSS5 Generic: NR-CARD v1 card=active tone=good\n'],
    [{}, exe => warning(exe) + 'DLSS5 Generic: NR-VERDICT v3 state=ENGAGED seen=5 evals=5 api=d3d12\n'],
    [{}, exe => warning(exe) + "Initializing crosire's ReShade version '6.8.0' into 'launcher.exe' (0x1234) ...\n"]
  ]) {
    const { config, ini, original } = fixture(t, { exe: 'Other.exe', hooks: '2', ...options });
    fs.writeFileSync(path.join(path.dirname(ini), 'ReShade.log'), makeLog(config.exePath));
    await install(config);
    assert.equal(fs.readFileSync(ini, 'utf8'), original);
  }
});
