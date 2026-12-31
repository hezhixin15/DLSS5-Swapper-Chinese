'use strict';
// Run with electron scripts/test-renodx-tone-ui.js. Exercise the real F8
// surface and its preload, with a simulated game at the IPC boundary.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const protocol = require('../src/overlay-protocol');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'dlss5-tone-ui-')));
const timeout = setTimeout(() => { console.error('Overlay test timed out'); app.exit(1); }, 30000);

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: protocol.WIDTH, height: 1200,
    webPreferences: { preload: path.resolve(__dirname, '../overlay-preload.js'), backgroundThrottling: false }
  });
  const run = code => win.webContents.executeJavaScript(code);
  const commands = [];
  ipcMain.on('lab-overlay-control', (_, command) => commands.push(command));
  await win.loadFile(path.resolve(__dirname, '../src/renderer/overlay-panel.html'), { query: { lang: 'zh-CN' } });
  const tools = Array.from({ length: 15 }, (_, i) => ({
    id: 101 + i, kind: i >= 12 ? 4 : [2, 3, 10, 11].includes(i) ? 1 : 0,
    effect: 'RenoDX 7.0.0-rc8', name: 'Control ' + i, min: 0, max: 1, value: 0, step: 1,
    available: true, ...(i >= 12 ? { options: ['A', 'B'] } : {})
  }));
  Object.assign(tools[1], { name: 'Local Tone Intensity', max: 2, value: 0.71, step: 0.01 });
  Object.assign(tools[6], { name: 'Large-scale tone', max: 2, value: 1, step: 0.01, available: false });
  tools[11].name = 'Shape result';
  const publish = async (epoch = 1) => {
    win.webContents.send('lab-overlay-status', protocol.status({
      epoch, effects: true, tools: [], nrTools: tools, nrEnabled: true, nrAvailable: true, nrReason: ''
    }));
    await run('new Promise(resolve => requestAnimationFrame(() => resolve(true)))');
  };
  const shape = 'document.querySelector("input[data-live-id=\'112\']")';
  const slider = 'document.querySelector("input[type=range][data-live-id=\'107\']")';
  const number = 'document.querySelector("input[type=number][data-live-id=\'107\']")';
  // The interactive preview follows the same dependency but sends no IPC.
  await run(shape + '.click()');
  assert.equal(await run(slider + '.disabled'), false);
  assert.deepEqual(commands, []);
  await publish();
  assert.match(await run('document.querySelector(".ol-tone-hint").innerText'), /开启「调整结果」/);
  assert.equal(await run(slider + '.getClientRects().length'), 0);
  await run(shape + '.click()');
  assert.deepEqual(commands.shift(), { epoch: 1, id: 112, kind: 1, value: 1 });
  tools[11].value = 1;
  tools[6].available = true;
  await publish();
  assert.equal(await run(slider + '.closest("label").innerText.trim()'), '大尺度色调');
  assert.equal(await run(slider + '.disabled'), false);
  assert.equal(await run('document.querySelector("#olTone").value'), '0.71');
  await run(slider + '.value = "0.64"; ' + slider + '.dispatchEvent(new Event("input"))');
  assert.deepEqual(commands.shift(), { epoch: 1, id: 107, kind: 0, value: 0.64 });
  await run('document.querySelector(".ol-live-modes button").click()');
  await run(number + '.value = "1.32"; ' + number + '.dispatchEvent(new Event("change"))');
  assert.deepEqual(commands.shift(), { epoch: 1, id: 107, kind: 0, value: 1.32 });
  tools[6].available = false;
  tools[11].value = 0;
  await publish();
  assert.equal(await run(slider + '.getClientRects().length'), 0);
  tools[6].name = 'Global Tone Intensity';
  Object.assign(tools[11], { name: 'Enable Upscaling (WIP)', available: false });
  await publish(2);
  assert.match(await run('document.body.innerText'), /更新游戏内的 F8 插件/);
  assert.equal(await run(slider), null);
  for (const t of tools) t.effect = 'RenoDX 6.5.3';
  tools[6].available = true;
  await publish(3);
  assert.equal(await run(slider + '.closest("label").innerText.trim()'), '全局色调强度');
  assert.equal(await run(slider + '.disabled'), false);
  assert.deepEqual(commands, []);
  console.log('PASS F8 preview, result shaping, slider, numeric edit, older adapters and consumers');
  clearTimeout(timeout);
  app.exit(0);
}).catch(error => { console.error(error.message); app.exit(1); });
