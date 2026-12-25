'use strict';
// ReShade 6.8.0 has no switch for its update check or its startup banner: it
// contacts api.github.com on every launch and shows the splash for five
// seconds. These two small patches, pinned to the exact shipped digest, skip
// that request and the banner. Rendering, add-ons, effects and the overlay
// are untouched; load errors still go to ReShade.log.
const fs = require('fs');
const crypto = require('crypto');

// Each offset is a file offset in the pinned 6.8.0.2155 binary.
const PROFILES = new Map([
  ['0cee63f9c9f13f3ac909c5b4903f4dbb4b719a7ab3b4f13b0deaf83c814b94f7', {
    name: 'ReShade64 6.8.0.2155',
    patches: [
      // check_for_update: jump over the WinINet block to the end of the check
      { offset: 0x83edc, from: Buffer.from('0f8574010000', 'hex'), to: Buffer.from('e97501000090', 'hex') },
      // draw_gui: skip drawing the Splash Window
      { offset: 0xd08e4, from: Buffer.from('0f84e7090000', 'hex'), to: Buffer.from('e9e809000090', 'hex') }
    ]
  }],
  ['da430e0a9c6eecefa0d1b27d05e16c426fb5d04e808b194d914eaac4b31bc0f8', {
    name: 'ReShade32 6.8.0.2155',
    patches: [
      { offset: 0x69338, from: Buffer.from('0f8524010000', 'hex'), to: Buffer.from('e92501000090', 'hex') },
      { offset: 0xa65ad, from: Buffer.from('0f84af090000', 'hex'), to: Buffer.from('e9b009000090', 'hex') }
    ]
  }]
]);

function plan(file, profiles = PROFILES) {
  let bytes;
  try { bytes = fs.readFileSync(file); } catch { return { changes: [], already: false, reason: 'absent' }; }
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');
  const profile = profiles.get(digest);
  if (!profile) return { changes: [], already: false, reason: 'unknown' };
  let already = 0;
  const changes = [];
  for (const patch of profile.patches) {
    const current = bytes.subarray(patch.offset, patch.offset + patch.from.length);
    if (current.equals(patch.to)) { already++; continue; }
    if (!current.equals(patch.from)) return { changes: [], already: false, reason: 'mismatch' };
    changes.push(patch);
  }
  return { changes, already: already > 0, reason: changes.length ? '' : 'already', profile: profile.name };
}

function apply(file, planned) {
  if (!planned || !planned.changes.length) return false;
  const bytes = fs.readFileSync(file);
  for (const patch of planned.changes) {
    const current = bytes.subarray(patch.offset, patch.offset + patch.from.length);
    if (!current.equals(patch.from)) throw new Error('ReShade changed while patching');
    patch.to.copy(bytes, patch.offset);
  }
  try { fs.chmodSync(file, 0o666); } catch { /* already writable */ }
  fs.writeFileSync(file, bytes);
  return true;
}

module.exports = { plan, apply, PROFILES };
