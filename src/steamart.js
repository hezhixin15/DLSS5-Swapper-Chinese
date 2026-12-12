'use strict';
// Cover art, banners and game details from Steam's public store endpoints.
//
// No account, no key, no registration - which is the whole point. The previous
// source was IGDB, which sits behind Twitch credentials that cannot ship with
// the app, so artwork only ever appeared on the one machine that had them.
// Everyone who downloaded the build saw initials.
//
// Steam publishes the same three assets for every app id, and its store search
// resolves a name to an id, so a game bought on GOG or Epic still finds its
// art as long as it also exists on Steam - which is nearly all of them.
const fs = require('fs');
const path = require('path');

// library_hero is 1920x620, near enough to the 3.35:1 banner that almost
// nothing is cropped. header is the fallback for the handful of older apps
// that never got a hero image.
const asset = (id, file) =>
  `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${id}/${file}`;

let lastCall = 0;

// Steam's store API is rate limited; this keeps a comfortable distance.
async function throttle() {
  const wait = 320 - (Date.now() - lastCall);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
}

// Folder names carry edition suffixes and scene tags that no store matches.
function cleanName(name) {
  return name
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(repack|fitgirl|dodi|elamigos|codex|rune|empress|plaza|skidrow|multi\d*)\b/gi, ' ')
    .replace(/[_\-–—:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Some games install into a build-tag folder instead of a titled one - World
// of Warcraft uses _retail_ and _forever_ - and searching the tag finds a
// different game. The folder one level up carries the actual title.
function nameForFolder(dir) {
  const base = path.basename(dir);
  if (!/^_.+_$/.test(base)) return base;
  const parent = path.dirname(dir);
  if (path.dirname(parent) === parent) return base;
  const name = path.basename(parent);
  return name && !/^_.+_$/.test(name) ? name : base;
}

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

// A search for "Control" happily returns "Star Control", so the closest title
// wins rather than the first row.
function pick(rows, query) {
  const q = norm(query);
  const qWords = new Set(q.split(' '));
  let best = null;
  let bestScore = -1;

  for (const row of rows) {
    if (row.type && row.type !== 'app') continue;
    const n = norm(row.name || '');
    // A single word is not evidence: "forever" prefix-matched "Forever Ago"
    // (104 points) and put that cover on a World of Warcraft folder (#11).
    // One word must name the title outright, or lead into a sequel number
    // only - so "Overwatch" still finds "Overwatch 2".
    if (qWords.size === 1 && n !== q) {
      const rest = n.startsWith(`${q} `) ? n.slice(q.length + 1) : '';
      if (!/^(?:\d+|[ivx]+)$/.test(rest)) continue;
    }
    const words = n.split(' ');
    const shared = words.filter((w) => qWords.has(w)).length;

    let score = 0;
    if (n === q) score += 120;
    else if (n.startsWith(q) || q.startsWith(n)) score += 70;
    score += (shared / Math.max(qWords.size, 1)) * 40;
    // Extra words mean a different, longer title.
    score -= Math.max(0, words.length - qWords.size) * 6;

    if (score > bestScore) { bestScore = score; best = row; }
  }
  return bestScore > 10 ? best : null;
}

async function getJson(url) {
  await throttle();
  const res = await fetch(url, { headers: { 'Accept-Language': 'en' } });
  if (!res.ok) throw new Error(`Steam replied ${res.status}`);
  return res.json();
}

async function findAppId(name) {
  const query = cleanName(name);
  if (!query) return null;
  const j = await getJson(
    `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(query)}&cc=us&l=en`
  );
  const hit = pick(j.items || [], query);
  return hit ? { id: hit.id, name: hit.name } : null;
}

// Details are a bonus: the art is what matters, so a failure here is not one.
async function detailsFor(appid) {
  try {
    const j = await getJson(
      `https://store.steampowered.com/api/appdetails?appids=${appid}&cc=us&l=english`
    );
    // Steam keys the reply by its own canonical app id, which is not always the
    // one that was asked for - WARDOGS answers under 4840670 while reporting
    // steam_appid 1867240. Taking the single entry keeps the record instead of
    // losing the lot to a key mismatch.
    const row = j && (j[String(appid)] || Object.values(j)[0]);
    if (!row || !row.success || !row.data) return null;
    const d = row.data;
    return {
      name: d.name || null,
      summary: d.short_description || null,
      released: (d.release_date && /\d{4}/.test(d.release_date.date || ''))
        ? Number((d.release_date.date.match(/\d{4}/) || [])[0])
        : null,
      rating: (d.metacritic && d.metacritic.score) || null,
      genres: (d.genres || []).map((g) => g.description).slice(0, 3),
      // Newer apps file their art under a per-asset content hash, so the path
      // this module builds itself 404s for them. This one arrives ready to use,
      // hash and all.
      headerUrl: d.header_image || null
    };
  } catch {
    return null;
  }
}

// `appid` is passed straight through for Steam games, where the launcher
// already knows it - no search, so no chance of matching the wrong game.
async function look(name, appid) {
  let id = appid || null;
  let searchName = null;
  if (!id) {
    const found = await findAppId(name);
    if (!found) return null;
    id = found.id;
    searchName = found.name;
  }

  const info = await detailsFor(id);
  return {
    appid: id,
    name: (info && info.name) || searchName || name,
    summary: (info && info.summary) || null,
    released: (info && info.released) || null,
    rating: (info && info.rating) || null,
    genres: (info && info.genres) || [],
    coverUrl: asset(id, 'library_600x900.jpg'),
    heroUrl: asset(id, 'library_hero.jpg'),
    // The store's own header beats a hand-built path: plenty of games ship no
    // library_hero at all, and a new one may have no library_600x900 either, so
    // this is often the only shape left to show.
    heroFallbackUrl: (info && info.headerUrl) || asset(id, 'header.jpg')
  };
}

async function download(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  // A missing asset can come back as a tiny placeholder rather than a 404.
  if (buf.length < 2000) throw new Error('asset too small to be artwork');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return dest;
}

// Nothing to configure, so it is always on.
const available = () => true;

module.exports = { available, look, download, cleanName, nameForFolder };
