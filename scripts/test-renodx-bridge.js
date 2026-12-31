'use strict';
// Run after npm run overlay:build. Uses the release add-on, with a private
// APPDATA and a hidden DX11 or DX12 window. No game process or game files required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const protocol = require('../src/overlay-protocol');
const { CONSUMER } = require('../src/core/renodx-release');
const { configureRenoDx } = require('../src/core/feeder-config');
const lock = require('../payload.lock.json');
const root = path.resolve(__dirname, '..');
const file = (...parts) => path.join(root, ...parts);

async function main() {
  const dx12 = process.argv.includes('--dx12');
  const api = dx12 ? 'DX12' : 'DX11';
  const dir = fs.mkdtempSync(file('dist', 'nr-host-'));
  const profile = path.join(dir, 'dlss5-swapper');
  const secret = crypto.randomBytes(16).toString('hex');
  const server = net.createServer();
  let connections = 0, updated = false, failure;
  try {
    fs.mkdirSync(profile);
    fs.writeFileSync(path.join(profile, 'overlay-bridge.endpoint'), secret);
    const oldIni = [
      '[RenoDX.DLSS5]', 'UiMode=modern', 'UiLanguage=zh-CN', 'EnableHooks=2', 'NeuralUplift=1',
      'NRLocalStructure=1', 'NRLocalTone=0.71', 'NRLookMode=0', 'NRLookTone=1', ''
    ].join('\n');
    const configured = configureRenoDx(oldIni, { dx12 });
    assert.equal(configured, dx12 ? oldIni.replace('EnableHooks=2', 'EnableHooks=1') : oldIni);
    fs.writeFileSync(path.join(dir, 'ReShade.ini'), configured);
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
      ['c++', '-target', 'x86_64-windows-gnu', '-std=c++17', '-O2',
        file('overlay', dx12 ? 'smoke-host-dx12.cpp' : 'smoke-host.cpp'),
        '-o', host, dx12 ? '-ld3d12' : '-ld3d11', '-ldxgi', '-lgdi32', '-luser32'], { env, windowsHide: true });
    server.on('connection', socket => {
      const attempt = ++connections;
      let pending = Buffer.alloc(0), sent = false, toneSent = false;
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
            for (const id of [101, 102, 103, 112]) assert.ok(tools.some(t => t.id === id));
            const structure = tools.find(t => t.id === 101);
            const shape = tools.find(t => t.id === 112);
            const tone = status.nrTools.find(t => t.id === 107);
            assert.equal(shape.name, 'Shape result');
            assert.equal(tone.name, 'Large-scale tone');
            assert.equal(tools.find(t => t.id === 102).value, 0.71);
            const command = (id, kind, value) => protocol.command(status, { epoch: status.epoch, id, kind, value });
            if (!sent) {
              console.log('F8 open', attempt, 'controls', tools.length, 'structure', structure.value);
              if (attempt === 1) {
                assert.equal(structure.value, 1);
                assert.equal(shape.value, 0);
                assert.equal(tone.available, false);
                assert.throws(() => command(107, 0, 0.6), /Unsupported command/);
                socket.write(command(101, 0, 0.43));
                socket.write(command(112, 1, 1));
              } else {
                assert.equal(structure.value, 0.43);
                assert.equal(shape.value, 1);
                assert.ok(tone.available);
                assert.equal(tone.value, 0.64);
                updated = true;
              }
              sent = true;
            }
            if (attempt === 1 && !toneSent && shape.value === 1 && tone.available) {
              assert.deepEqual([tone.min, tone.max, tone.value], [0, 2, 1]);
              socket.write(command(107, 0, 0.64));
              toneSent = true;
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
    assert.equal(code, 0, api + ' host failed');
    if (failure) throw failure;
    const log = fs.readFileSync(path.join(dir, 'ReShade.log'), 'utf8');
    const ini = fs.readFileSync(path.join(dir, 'ReShade.ini'), 'utf8');
    console.log(log.match(/NR_LAB_BRIDGE .*/g)?.slice(0, 2), 'connections', connections);
    assert.ok(log.includes('NR_LAB_BRIDGE build=' + CONSUMER.version + ' active=1'));
    assert.ok(log.includes('NR_LAB_READBACK Structure Intensity=0.4300'));
    assert.ok(log.includes('NR_LAB_READBACK Large-scale tone=0.6400'));
    assert.equal(log.includes('EnableHooks=2: NGX hooks only'), !dx12);
    if (dx12) assert.ok(!log.includes('card=streamline_setting'));
    assert.equal(connections, 2);
    assert.ok(updated, 'F8 must read back the edit after reopening');
    assert.ok(/^UiMode=modern$/m.test(ini), 'Home layout changed');
    assert.match(ini, dx12 ? /^EnableHooks=1$/m : /^EnableHooks=2$/m);
    assert.match(ini, /^NRLookMode=1$/m);
    assert.match(ini, /^NRLookTone=0\.64/m);
    assert.match(ini, /^NRLocalTone=0\.71/m);
    assert.doesNotMatch(ini, /^NRGlobalTone=/m);
    assert.ok(/^NRLocalStructure=0\.43/m.test(ini), 'RenoDX did not save the edit');
    console.log('PASS', api, 'RenoDX structure and large-scale tone, reopen and modern layout');
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
