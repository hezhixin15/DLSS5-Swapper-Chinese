'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

test('native route switches the generic RenoDX consumer to the localized modern UI, and Restore puts ReShade.ini back', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dlss5-classic-ui-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const gameDir = path.join(root, 'Game');
  const sourceDir = path.join(root, 'Payload');
  fs.mkdirSync(gameDir, { recursive: true });
  fs.mkdirSync(sourceDir, { recursive: true });
  const exePath = path.join(gameDir, 'game.exe');
  fs.writeFileSync(exePath, 'fake executable');
  const iniPath = path.join(gameDir, 'ReShade.ini');
  const originalIni = '[GENERAL]\r\nPerformanceMode=1\r\n';
  fs.writeFileSync(iniPath, originalIni);
  const addon = path.join(sourceDir, 'renodx-dlss5.addon64');
  fs.writeFileSync(addon, 'addon');

  const scanPath = require.resolve('../src/core/scan');
  const applyPath = require.resolve('../src/core/apply');
  const originalScan = require.cache[scanPath];
  t.after(() => {
    delete require.cache[applyPath];
    if (originalScan) require.cache[scanPath] = originalScan;
    else delete require.cache[scanPath];
  });
  const reshade = { installed: true, file: 'dxgi.dll', kind: 'proxy', version: '6.8.0', addonSupport: true };
  require.cache[scanPath] = {
    id: scanPath, filename: scanPath, loaded: true,
    exports: {
      inspectReShade: () => reshade,
      scanGame: async () => ({ dlssFiles: [], streamlineFiles: [], reshade })
    }
  };
  const { applySwap, restore } = require('../src/core/apply');
  await applySwap({
    gameDir, exePath, api: 'dxgi', bitness: 64, route: 'native',
    source: { hasNeuralRendering: true, addon, payload: [] },
    reshadeSetup: null, installReShade: false, addMissingDlss: false, upgradeReShade: false
  });

  const text = fs.readFileSync(iniPath, 'utf8');
  assert.match(text, /^\[RenoDX\.DLSS5\]$/m);
  assert.match(text, /^UiMode=modern$/m);
  assert.match(text, /^PerformanceMode=1$/m);

  await restore(gameDir);
  assert.equal(fs.readFileSync(iniPath, 'utf8'), originalIni);
});
