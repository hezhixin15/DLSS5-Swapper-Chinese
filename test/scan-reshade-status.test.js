'use strict';
// #10: "ReShade: Not installed" while the game was loading it. In a folder
// that holds more than one executable, the install can go beside the one the
// person selected while the status only looked beside the automatic pick.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanGame } = require('../src/core/scan');

// Minimal PE with an RT_VERSION resource, same shape as scan-deep-dlss.test.js.
// `mentions` writes a UTF-16 string into the blob so inspectReShade can
// recognise a fake ReShade proxy.
function peFile(file, options = {}) {
  const is64 = options.bitness !== 32;
  const size = options.exe ? 300 * 1024 : 4096;
  const buf = Buffer.alloc(size);
  const peAt = 0x80;
  const optAt = peAt + 24;
  const optSize = is64 ? 240 : 224;
  buf.writeUInt16LE(0x5a4d, 0);
  buf.writeUInt32LE(peAt, 0x3c);
  buf.writeUInt32LE(0x00004550, peAt);
  buf.writeUInt16LE(is64 ? 0x8664 : 0x014c, peAt + 4);
  buf.writeUInt16LE(options.version ? 1 : 0, peAt + 6);
  buf.writeUInt16LE(optSize, peAt + 20);
  buf.writeUInt16LE(is64 ? 0x20b : 0x10b, optAt);

  if (options.version) {
    const dataDirectory = optAt + (is64 ? 112 : 96);
    buf.writeUInt32LE(0x1000, dataDirectory + 16);
    buf.writeUInt32LE(0x200, dataDirectory + 20);
    const section = optAt + optSize;
    buf.write('rsrc', section, 'ascii');
    buf.writeUInt32LE(0x800, section + 8);
    buf.writeUInt32LE(0x1000, section + 12);
    buf.writeUInt32LE(0x800, section + 16);
    buf.writeUInt32LE(0x200, section + 20);

    const base = 0x200;
    const directory = (at) => buf.writeUInt16LE(1, base + at + 14);
    directory(0x00);
    buf.writeUInt32LE(16, base + 0x10);
    buf.writeUInt32LE(0x80000020, base + 0x14);
    directory(0x20);
    buf.writeUInt32LE(1, base + 0x30);
    buf.writeUInt32LE(0x80000040, base + 0x34);
    directory(0x40);
    buf.writeUInt32LE(1033, base + 0x50);
    buf.writeUInt32LE(0x60, base + 0x54);
    buf.writeUInt32LE(0x1100, base + 0x60);
    buf.writeUInt32LE(0x200, base + 0x64);
    const version = options.version.split('.').map(Number);
    buf.writeUInt32LE(0xfeef04bd, 0x300);
    buf.writeUInt32LE(((version[0] << 16) | version[1]) >>> 0, 0x308);
    buf.writeUInt32LE(((version[2] << 16) | version[3]) >>> 0, 0x30c);
    if (options.mentions) Buffer.from(options.mentions + '\0', 'utf16le').copy(buf, 0x380);
  }
  if (options.exe) buf.write('D3D12CreateDevice', 0x1000, 'ascii');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
}

function layout(t) {
  const gameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dlss5-reshade-status-'));
  t.after(() => fs.rmSync(gameDir, { recursive: true, force: true }));
  const rootExe = path.join(gameDir, 'cod.exe');
  const subExe = path.join(gameDir, 'sp26', 'sp26-cod.exe');
  peFile(rootExe, { exe: true });
  peFile(subExe, { exe: true });
  fs.mkdirSync(path.join(gameDir, '_DLSS5_Backup'), { recursive: true });
  fs.writeFileSync(path.join(gameDir, '_DLSS5_Backup', 'manifest.json'), JSON.stringify({
    version: 1,
    route: 'native',
    game: { dir: gameDir, exe: path.join('sp26', 'sp26-cod.exe'), api: 'dxgi' },
    reshade: { installedByUs: true, file: 'dxgi.dll' }
  }));
  return { gameDir, rootExe, subExe };
}

test('ReShade beside the installed executable is found when auto-pick chooses another (#10)', async (t) => {
  const { gameDir, rootExe } = layout(t);
  peFile(path.join(gameDir, 'sp26', 'dxgi.dll'), { version: '6.8.0.2155', mentions: 'ReShade' });

  const scan = await scanGame(gameDir);
  assert.equal(scan.chosen.path, rootExe, 'the automatic pick is the other executable');
  assert.equal(scan.reshade.installed, true, 'the recorded install location is checked first');
  assert.equal(scan.reshade.file, 'dxgi.dll');
  assert.equal(scan.reshade.version, '6.8.0.2155');
});

test('a stale install record does not hide ReShade beside the automatic pick', async (t) => {
  const { gameDir } = layout(t);
  peFile(path.join(gameDir, 'dxgi.dll'), { version: '6.8.0.2155', mentions: 'ReShade' });

  const scan = await scanGame(gameDir);
  assert.equal(scan.reshade.installed, true, 'the automatic pick still answers when the record points elsewhere');
});
