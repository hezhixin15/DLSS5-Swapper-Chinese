'use strict';
// Run after npm run overlay:build. Uses the release add-on, with a private
// APPDATA and a hidden DX11 window. No game process or game files required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const protocol = require('../src/overlay-protocol');
const { CONSUMER } = require('../src/core/renodx-release');
const lock = require('../payload.lock.json');
const root = path.resolve(__dirname, '..');
const file = (...parts) => path.join(root, ...parts);

async function main() {
  const dir = fs.mkdtempSync(file('dist', 'nr-host-'));
  const profile = path.join(dir, 'dlss5-swapper');
  const secret = crypto.randomBytes(16).toString('hex');
  const server = net.createServer();
  let connections = 0, updated = false, failure;
  try {
    fs.mkdirSync(profile);
    fs.writeFileSync(path.join(profile, 'overlay-bridge.endpoint'), secret);
    fs.writeFileSync(path.join(dir, 'ReShade.ini'), '[RenoDX.DLSS5]\nUiMode=modern\nUiLanguage=zh-CN\nNeuralUplift=1\nNRLocalStructure=1\n');
    function stage(source, target, hash) {
      const bytes = fs.readFileSync(file('payload', source));
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), hash);
      fs.writeFileSync(path.join(dir, target), bytes);
    }
    const dll = 'reshade-vulkan/ReShade64.dll';
    stage(dll, 'dxgi.dll', lock.roots.payload.files.find(f => f.path === dll).sha256);
    stage(CONSUMER.file, CONSUMER.file, CONSUMER.sha256);
    const addon = 'dlss5-lab-overlay.addon64';
    fs.copyFileSync(file('dist', 'overlay', addon), path.join(dir, addon));
    const host = path.join(dir, 'host.exe');
    const env = { ...process.env, APPDATA: dir, DLSS_LAB_TEST_F8: '1', DLSS_LAB_SMOKE_LIVE: '1',
      ZIG_GLOBAL_CACHE_DIR: file('tools', 'zig-cache'), ZIG_LOCAL_CACHE_DIR: file('tools', 'zig-local-cache') };
    execFileSync(file('tools', 'zig-x86_64-windows-0.14.1', 'zig.exe'),
      ['c++', '-target', 'x86_64-windows-gnu', '-std=c++17', '-O2', file('overlay', 'smoke-host.cpp'),
        '-o', host, '-ld3d11', '-ldxgi', '-lgdi32', '-luser32'], { env, windowsHide: true });
    server.on('connection', socket => {
      const attempt = ++connections;
      let pending = Buffer.alloc(0), sent = false;
      socket.on('error', () => socket.destroy());
      socket.on('data', bytes => {
        pending = Buffer.concat([pending, bytes]);
        try {
          while (pending.length >= 8) {
            if (pending.readUInt32LE(0) === protocol.INPUT_MAGIC) {
              if (pending.length < 20) return;
              const event = protocol.input(pending.subarray(0, 20));
              pending = pending.subarray(20);
              if (event.value === protocol.HELLO_VALUE) socket.write(protocol.helloReply());
              continue;
            }
            assert.equal(pending.readUInt32LE(0), 0x31534c44);
            const end = pending.readUInt32LE(4) + 8;
            if (pending.length < end) return;
            const status = protocol.status(JSON.parse(pending.toString('utf8', 8, end)));
            pending = pending.subarray(end);
            if (!status.nrAvailable) continue;
            const tools = status.nrTools.filter(t => t.available);
            for (const id of [101, 102, 103]) assert.ok(tools.some(t => t.id === id));
            const structure = tools.find(t => t.id === 101);
            if (!sent) {
              console.log('F8 open', attempt, 'controls', tools.length, 'structure', structure.value);
              if (attempt === 1) {
                assert.equal(structure.value, 1);
                socket.write(protocol.command(status, { epoch: status.epoch, id: 101, kind: 0, value: 0.43 }));
              } else {
                assert.equal(structure.value, 0.43);
                updated = true;
              }
              sent = true;
            }
          }
        } catch (error) { failure ||= error; socket.destroy(); }
      });
    });
    await new Promise((resolve, reject) => {
      server.once('error', () => reject(Error('Cannot open isolated test pipe')));
      server.listen('\\\\.\\pipe\\dlss5-swapper-overlay-' + secret, resolve);
    });
    const code = await new Promise((resolve, reject) => {
      const child = spawn(host, [], { env, cwd: dir, windowsHide: true, timeout: 30000 });
      child.on('error', reject);
      child.on('close', resolve);
    });
    assert.equal(code, 0, 'DX11 host failed');
    if (failure) throw failure;
    const log = fs.readFileSync(path.join(dir, 'ReShade.log'), 'utf8');
    const ini = fs.readFileSync(path.join(dir, 'ReShade.ini'), 'utf8');
    console.log(log.match(/NR_LAB_BRIDGE .*/g)?.slice(0, 2), 'connections', connections);
    assert.ok(log.includes('NR_LAB_BRIDGE build=' + CONSUMER.version + ' active=1'));
    assert.ok(log.includes('NR_LAB_READBACK Structure Intensity=0.4300'));
    assert.equal(connections, 2);
    assert.ok(updated, 'F8 must read back the edit after reopening');
    assert.ok(/^UiMode=modern$/m.test(ini), 'Home layout changed');
    assert.ok(/^NRLocalStructure=0\.43/m.test(ini), 'RenoDX did not save the edit');
    console.log('PASS DX11 RenoDX edit, reopen and modern layout');
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
