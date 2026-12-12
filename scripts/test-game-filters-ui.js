'use strict';

// Run with npm run test:ui. The hidden window uses synthetic metadata and an
// isolated profile; no real library, game files or network calls are involved.
const { app, BrowserWindow, Menu, nativeImage } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'dlss5-filter-ui-')));
const timeout = setTimeout(() => { console.error('UI test timed out'); app.exit(1); }, 60000);

app.whenReady().then(async () => {
  const gameMenu = require('../src/core/game-menu');
  const nativeMenu = Menu.buildFromTemplate(gameMenu.template({
    name: 'Game & Emulator', labels: gameMenu.labelsFor({ open: 'فتح مجلد اللعبة' }), busy: false, restorable: true
  }, () => {}));
  assert.equal(nativeMenu.getMenuItemById('restore').enabled, true);
  assert.equal(nativeMenu.getMenuItemById('open').label, 'فتح مجلد اللعبة');
  const win = new BrowserWindow({
    show: false, width: 1280, height: 900,
    webPreferences: {
      preload: path.join(__dirname, '../test/fixtures/game-filters-preload.js'),
      contextIsolation: true, nodeIntegration: false, backgroundThrottling: false
    }
  });
  const errors = [];
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 3) { errors.push(message); console.error('[renderer]', message); }
  });
  await win.loadFile(path.join(__dirname, '../src/renderer/index.html'));
  const run = (code) => win.webContents.executeJavaScript(code)
    .catch((error) => { console.error('FAILED SCRIPT:', code); throw error; });
  await run(`new Promise(resolve => {
    const check = () => state.games.length === 9 && $('statusText').textContent === t('ready')
      ? resolve() : setTimeout(check, 10);
    check();
  })`);
  await run(`show('games')`);
  const swtorOptions = await run(`installOptions({ recommendedRoute: 'feeder' }, { bitness: 64, api: 'd3d9', apiLabel: 'DirectX 9' }, 'SWTOR')`);
  assert.match(swtorOptions, /value="feeder" selected/);
  assert.doesNotMatch(swtorOptions, /value="native"/);
  assert.match(await run(`installOptions({}, { bitness: 32, api: 'd3d8', apiLabel: 'DirectX 8' }, 'DX8')`), /value="feeder" selected/);
  assert.match(swtorOptions, /value="optiscaler" disabled/);
  assert.match(await run(`installOptions({ antiCheatWarning: true }, null, 'NoExecutable')`), /anti-cheat-warning/);
  assert.match(await run(`installOptions({}, { bitness: 32, api: 'd3d10', apiLabel: 'DirectX 10', antiCheatWarning: true }, 'DX10')`), /anti-cheat-warning/);
  const count = () => run(`document.querySelectorAll('#groups .card').length`);
  const select = (id, value) => run(`$('${id}').value = ${JSON.stringify(value)}; $('${id}').dispatchEvent(new Event('change'));`);
  const search = (query) => run(`$('gameSearch').focus(); $('gameSearch').value = ${JSON.stringify(query)}; $('gameSearch').dispatchEvent(new Event('input'));`);
  const clear = () => run(`$('clearGameFilters').click()`);

  assert.equal(await count(), 9);
  await search('TRUCK');
  assert.equal(await count(), 3);
  assert.equal(await run(`document.activeElement.id`), 'gameSearch');
  await select('gameApi', 'DirectX 12');
  assert.equal(await count(), 2);
  await select('gameDlss', 'present');
  await select('gameAddon', 'present');
  assert.equal(await count(), 1);
  assert.equal(await run(`$('gamesCount').textContent`), '1 of 9 shown');
  assert.equal(await run(`$('groups').querySelector('.name').textContent`), 'Euro Truck Simulator');
  assert.equal(await run(`state.games.length`), 9);
  await select('gameDlss', 'version:310.8.0.0');
  assert.equal(await count(), 0);
  assert.equal(await run(`Boolean($('groups').querySelector('.games-empty'))`), true);
  assert.equal(await run(`[...$('gameDlss').options].some(o => o.value === 'version:2.2.16')`), true);
  await clear();
  assert.equal(await count(), 9);
  assert.equal(await run(`$('gameSearch').value`), '');
  assert.equal(await run(`$('clearGameFilters').disabled`), true);

  await select('gameApi', 'dx11-dx12');
  assert.equal(await count(), 5);
  await clear();
  await select('gameApi', 'no-graphics-exe');
  assert.equal(await count(), 1);
  await clear();
  await select('gameDlss', 'present');
  assert.equal(await count(), 3);
  assert.equal(await run(`[...$('groups').querySelectorAll('.card')].find(c => c.querySelector('.name').textContent === 'Unknown DLSS version').querySelector('.status').textContent.includes('DLSS present')`), true);
  await clear();
  await run(`$('gameQuickFilters').querySelector('[data-filter="api"]').focus(); $('gameQuickFilters').querySelector('[data-filter="api"]').click()`);
  assert.equal(await count(), 3);
  assert.equal(await run(`document.activeElement.dataset.filter`), 'api');
  assert.equal(await run(`$('gameApi').value`), 'DirectX 12');
  await run(`$('gameQuickFilters').querySelector('[data-value="present"]').click()`);
  assert.equal(await count(), 2);
  await clear();
  await run(`$('groups').querySelector('[data-ready-filter]').focus(); $('groups').querySelector('[data-ready-filter]').click()`);
  assert.equal(await count(), 8);
  assert.equal(await run(`$('gameDlss').value`), 'ready');
  assert.equal(await run(`document.activeElement.dataset.readyFilter`), 'My folders');

  // New scan results must respect active filters without losing text/focus.
  await clear();
  await search('truck');
  await select('gameDlss', 'version:2.2.16');
  await run(`state.games.push({ name: 'New Truck', dir: 'C:\\\\FixtureGames\\\\new', launcher: 'My folders', cached: null }); renderGames()`);
  assert.equal(await count(), 1);
  await run(`state.games.at(-1).cached = { ok: true, api: 'DirectX 12', dlss: '2.2.16' }; renderGames()`);
  assert.equal(await count(), 2);
  assert.equal(await run(`document.activeElement.id`), 'gameSearch');
  await run(`state.games.at(-1).cached.dlss = '3.10.0'; state.games[0].cached.dlss = '3.10.0'; renderGames()`);
  assert.equal(await count(), 0);
  assert.equal(await run(`$('gameDlss').value`), 'version:2.2.16');
  await run(`state.games.pop(); state.games[0].cached.dlss = '2.2.16'; renderGames()`);

  const output = path.join(__dirname, '../dist/ui-tests');
  fs.mkdirSync(output, { recursive: true });
  await clear();
  await search('truck');
  await select('gameApi', 'dx11-dx12');
  await select('gameDlss', 'present');
  // Capture the actual renderer, including narrow-window and RTL layouts.
  const languageChecks = await run(`LANGS.map(({ code, dir }) => {
    applyLang(code);
    const strings = window.featureI18n.strings(code);
    return {
      code,
      translated: $('gameSearch').placeholder === strings.searchGamesHint && $('clearGameFilters').textContent.trim() === strings.clearFilters,
      preserved: $('gameSearch').value === 'truck' && $('gameApi').value === 'dx11-dx12' && $('gameDlss').value === 'present',
      direction: document.documentElement.dir === dir,
      warning: installOptions({ antiCheatWarning: true }, { bitness: 64, api: 'd3d9' }, 'Fixture').includes(esc(strings.antiCheatWarning))
    };
  })`);
  assert.equal(languageChecks.length, 38);
  for (const check of languageChecks) {
    for (const key of ['translated', 'preserved', 'direction', 'warning']) assert.equal(check[key], true, check.code + ': ' + key);
  }
  for (const [lang, theme, width] of [['en', 'light', 1280], ['en', 'dark', 1040], ['ar', 'dark', 1040], ['ja', 'light', 1040], ['fa', 'dark', 1040]]) {
    win.setSize(width, 900);
    await run(`applyLang('${lang}'); document.documentElement.dataset.theme = '${theme}'; new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));`);
    assert.equal(await count(), 2);
    assert.equal(await run(`$('gameSearch').value`), 'truck');
    assert.equal(await run(`$('gameApi').value`), 'dx11-dx12');
    assert.equal(await run(`$('gameDlss').value`), 'present');
    assert.equal(await run(`document.documentElement.dir`), ['ar', 'fa', 'ur'].includes(lang) ? 'rtl' : 'ltr');
    assert.equal(await run(`Array.from(document.querySelectorAll('.game-filters input, .game-filters select, #clearGameFilters')).every(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 50; })`), true);
    // Allow the hidden window's compositor to present the new language too.
    await new Promise(resolve => setTimeout(resolve, 150));
    const screenshot = await win.webContents.capturePage();
    fs.writeFileSync(path.join(output, `filters-${lang}-${theme}.png`), screenshot.toPNG());
  }
  await clear();
  await search('السيارات');
  assert.equal(await count(), 1);
  await clear();
  await run(`window.fixtureGames = state.games; state.games = Array.from({ length: 1000 }, (_, i) => ({ ...fixtureGames[i % 9], name: 'Library Game ' + i, dir: 'C:\\\\FixtureGames\\\\large' + i })); renderGames()`);
  assert.equal(await count(), 1000);
  await search('Library Game 999');
  assert.equal(await count(), 1);
  await run(`state.games = window.fixtureGames; delete window.fixtureGames; renderGames()`);
  await clear();

  // Store categories are a presentation preference: one grid when off,
  // original sources when on, without a library reload or filter reset.
  await run(`(async () => { applyLang('en'); state.games.forEach((g, i) => { g.launcher = ['Steam', 'Epic Games', 'GOG'][i % 3]; }); renderGames(); await renderSettings(); })()`);
  assert.equal(await run(`document.querySelectorAll('#groups .group-head').length`), 3);
  const libraryReads = await run(`window.lab.testLibraryReads()`);
  await search('truck');
  await select('gameApi', 'dx11-dx12');
  await select('gameDlss', 'present');
  await run(`(async () => { await $('setGroupGames').onclick(); show('games'); })()`);
  assert.equal(await run(`$('setGroupGames').getAttribute('aria-checked')`), 'false');
  assert.equal(await run(`document.querySelectorAll('#groups .group-head').length`), 0);
  assert.equal(await run(`document.querySelectorAll('#groups .grid').length`), 1);
  assert.equal(await count(), 2);
  assert.deepEqual(await run(`[...document.querySelectorAll('#groups .name')].map(e => e.textContent)`), ['American Truck Simulator', 'Euro Truck Simulator']);
  assert.equal(await run(`$('gameSearch').value`), 'truck');
  assert.equal(await run(`$('gameDlss').value`), 'present');
  assert.equal(await run(`window.lab.boot().then(boot => boot.groupGamesByStore)`), false);
  assert.equal(await run(`window.lab.testLibraryReads()`), libraryReads);
  await clear();
  assert.equal(await count(), 9);
  assert.equal(await run(`document.querySelectorAll('#groups .grid').length`), 1);
  await run(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  fs.writeFileSync(path.join(output, 'unified-games.png'), (await win.webContents.capturePage()).toPNG());
  await search('No matching title');
  assert.equal(await count(), 0);
  assert.equal(await run(`Boolean($('groups').querySelector('.games-empty'))`), true);
  await clear();
  await run(`(async () => { await renderSettings(); await $('setGroupGames').onclick(); })()`);
  assert.equal(await run(`$('setGroupGames').getAttribute('aria-checked')`), 'true');
  assert.equal(await run(`document.querySelectorAll('#groups .group-head').length`), 3);
  assert.equal(await count(), 9);
  assert.equal(await run(`window.lab.testLibraryReads()`), libraryReads);
  await run(`(async () => { applyLang('ar'); show('settings'); await renderSettings(); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); })()`);
  assert.equal(await run(`$('setGroupGames').getAttribute('aria-label')`), 'تقسيم الألعاب حسب المتجر');
  fs.writeFileSync(path.join(output, 'grouping-settings-ar.png'), (await win.webContents.capturePage()).toPNG());

  // Manual API selection is independent of detection and never auto-installs.
  await run(`applyLang('en'); show('games'); openSheet(state.games[0].dir)`);
  const apiReady = () => run(`new Promise(resolve => { const check = () => $('apiChoice') && !$('apiChoice').disabled ? resolve() : setTimeout(check, 15); check(); })`);
  await apiReady();
  assert.equal(await run(`$('apiChoice').value`), 'auto');
  assert.equal(await run(`$('apiChoice').options.length`), 9);
  const beforeApi = await run(`window.lab.testInstallCalls().length`);
  for (const value of ['d3d9', 'd3d11', 'd3d12', 'vulkan', 'opengl', 'd3d10']) {
    await select('apiChoice', value);
    await apiReady();
    assert.equal(await run(`$('apiChoice').value`), value);
    assert.equal(await run(`$('doInstall').disabled`), value === 'd3d10');
    assert.equal(await run(`window.lab.testInstallCalls().length`), beforeApi);
    if (value === 'vulkan') {
      assert.match(await run(`$('apiHint').textContent`), /shared ReShade layer/);
      assert.doesNotMatch(await run(`$('backendHint').textContent`), /must not be active/);
      await run(`document.getAnimations().forEach(animation => animation.finish()); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
      assert.equal(await run(`getComputedStyle($('overlay')).opacity`), '1');
      fs.writeFileSync(path.join(output, 'manual-vulkan-en.png'), (await win.webContents.capturePage()).toPNG());
    }
  }
  // Correct a DX10/OpenGL misclassification; preserve the selected label and
  // route after closing the sheet and changing language.
  await run(`window.lab.testDetectedApi({ api: 'opengl', apiLabel: 'OpenGL', bitness: 64 }); openSheet(state.games[0].dir)`);
  await apiReady();
  await select('apiChoice', 'd3d11'); await apiReady();
  assert.match(await run(`document.querySelector('#sheet .specs').textContent`), /DirectX 11/);
  assert.equal(await run(`$('routeChoice').value`), 'feeder');
  await run(`closeSheet(); applyLang('ar'); openSheet(state.games[0].dir)`);
  await apiReady();
  assert.equal(await run(`$('apiChoice').value`), 'd3d11');
  assert.match(await run(`$('apiChoice').options[0].textContent`), /تلقائي/);
  await run(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  await run(`document.getAnimations().forEach(animation => animation.finish())`);
  fs.writeFileSync(path.join(output, 'manual-api-ar.png'), (await win.webContents.capturePage()).toPNG());
  await select('apiChoice', 'auto'); await apiReady();
  assert.match(await run(`document.querySelector('#sheet .specs').textContent`), /OpenGL/);
  await run(`window.lab.testApiSaveFailure(true)`);
  await select('apiChoice', 'vulkan'); await apiReady();
  assert.equal(await run(`$('apiChoice').value`), 'auto', 'failed save does not claim the choice was saved');
  assert.equal(await run(`$('job').textContent.includes(t('errApiSave'))`), true);
  await run(`window.lab.testApiSaveFailure(false); window.lab.testDetectedApi({ api: 'dxgi', apiLabel: 'DirectX 12', bitness: 64 }); closeSheet(); applyLang('en'); show('about')`);
  for (const value of ['github', 'zhGithub', 'zhGitee', 'panBaidu', 'panQuark', 'pan139']) await run(`document.querySelector('[data-project="${value}"]').click()`);
  assert.deepEqual(await run(`window.lab.testProjectLinks()`), ['github', 'zhGithub', 'zhGitee', 'panBaidu', 'panQuark', 'pan139']);
  assert.equal(await run(`$('projectLinkError').classList.contains('hidden')`), true);
  await run(`window.lab.testProjectLinkFailure(true); document.querySelector('[data-project="zhGithub"]').click()`);
  assert.equal(await run(`$('projectLinkError').classList.contains('hidden')`), false);
  await run(`window.lab.testProjectLinkFailure(false); document.querySelector('[data-project="zhGithub"]').click(); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  fs.writeFileSync(path.join(output, 'about-links-en.png'), (await win.webContents.capturePage()).toPNG());
  // The Chinese edition is offered from both repositories, each by name.
  await run(`applyLang('zh'); show('about'); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  assert.match(await run(`document.querySelector('[data-project="zhGithub"]').textContent`), /前往中文增强版 GitHub 仓库/);
  assert.match(await run(`document.querySelector('[data-project="zhGitee"]').textContent`), /前往中文增强版 Gitee 仓库/);
  assert.match(await run(`document.querySelector('[data-project="panBaidu"]').textContent`), /百度网盘（提取码 1234）/);
  fs.writeFileSync(path.join(output, 'about-links-zh.png'), (await win.webContents.capturePage()).toPNG());

  // The backend selector is opt-in: changing the control must not install.
  await run(`applyLang('en'); show('games'); openSheet(state.games[0].dir)`);
  const sheetReady = () => run(`new Promise(resolve => { const check = () => $('backendChoice') && !jobRunning ? resolve() : setTimeout(check, 15); check(); })`);
  await sheetReady();
  assert.equal(await run(`$('backendChoice').value`), 'reshade');
  assert.equal(await run(`window.lab.testInstallCalls().length`), 0);
  await select('backendChoice', 'optiscaler');
  await sheetReady();
  assert.equal(await run(`$('backendChoice').value`), 'optiscaler');
  assert.equal(await run(`Boolean($('routeChoice'))`), false);
  assert.equal(await run(`window.lab.testInstallCalls().length`), 0);
  assert.match(await run(`$('doInstall').textContent`), /OptiScaler/);
  assert.match(await run(`$('backendHint').textContent`), /RTX 50/);
  await run(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  fs.writeFileSync(path.join(output, 'optiscaler-en.png'), (await win.webContents.capturePage()).toPNG());
  // The pinned archive can arrive three ways: fetched from GitHub here, from
  // the maintainer's cloud drive (browser), or from a file already downloaded.
  assert.equal(await run(`Boolean($('optiDownload') && $('optiCloud') && $('optiImport'))`), true);
  assert.equal(await run(`$('optiImport').textContent`), 'Import local file');
  await run(`$('optiImport').scrollIntoView({ block: 'center' }); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  fs.writeFileSync(path.join(output, 'opti-sources-en.png'), (await win.webContents.capturePage()).toPNG());
  // A file from anywhere is accepted by its digest, and the build it names
  // becomes the game's choice so the install uses the imported copy.
  await run(`$('optiImport').click()`);
  await run(`new Promise(resolve => { const check = () => window.lab.testOptiImportCalls() ? resolve() : setTimeout(check, 15); check(); })`);
  assert.match(await run(`$('job').textContent`), /Verified: OptiScaler 0\.1\.1\.5-dlssnr is ready/);
  assert.equal(await run(`$('optiBuild').value`), '0.1.1.5-dlssnr');
  // The cloud button explains the import step before it opens the browser.
  await run(`$('optiCloud').click()`);
  assert.equal(await run(`Boolean(document.querySelector('.ask[open]'))`), true);
  assert.match(await run(`document.querySelector('.ask-copy p').textContent`), /Import local file/);
  await run(`document.querySelector('.ask [data-ask="confirm"]').click()`);
  await run(`new Promise(resolve => setTimeout(resolve, 50))`);
  assert.equal(await run(`window.lab.testProjectLinks().at(-1)`), 'optiCloud');
  // Asking for the GitHub copy leaves the install to the ordinary button.
  await run(`$('optiDownload').click()`);
  await run(`new Promise(resolve => { const check = () => window.lab.testOptiPrepareCalls().length ? resolve() : setTimeout(check, 15); check(); })`);
  assert.equal(await run(`window.lab.testOptiPrepareCalls().length`), 1);
  // The same row in the Chinese edition, through a fresh render.
  await run(`applyLang('zh'); openSheet(state.games[0].dir, true)`);
  await sheetReady();
  assert.equal(await run(`$('optiImport').textContent`), '导入本地文件');
  await run(`$('optiDownload').scrollIntoView({ block: 'center' }); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  fs.writeFileSync(path.join(output, 'opti-sources-zh.png'), (await win.webContents.capturePage()).toPNG());
  await run(`applyLang('en'); openSheet(state.games[0].dir, true)`);
  await sheetReady();
  await run(`window.lab.testHoldInstall(); $('doInstall').click()`);
  assert.equal(await run(`jobRunning`), true);
  assert.equal(await run(`$('backendChoice').disabled && $('doRestore').disabled`), true);
  await run(`$('doInstall').click()`);
  assert.equal(await run(`window.lab.testInstallCalls().length`), 1);
  // The OptiScaler archive is 125 MB from GitHub and the window used to show
  // one static line for the whole attempt. The bar rewrites its own line:
  // text bar, percentage, and megabytes moved so far.
  await run(`window.lab.testJob({ code: 'optiDownloading', params: {} }); window.lab.testJob({ code: 'optiProgress', params: { received: 46 * 1048576, total: 125 * 1048576 } })`);
  assert.match(await run(`$('job').textContent`), /Downloading OptiScaler… 36% █{9}░{15} 46\.0 \/ 125\.0 MB/);
  await run(`window.lab.testJob({ code: 'optiProgress', params: { received: 100 * 1048576, total: 125 * 1048576 } })`);
  assert.match(await run(`$('job').textContent`), /80% █{19}░{5}/);
  assert.equal(await run(`$('job').textContent.split('\\n').filter(line => line.includes('█')).length`), 1,
    'the bar rewrites its line rather than piling one per update');
  await run(`window.lab.testJob({ code: 'optiProgress', params: { received: 125 * 1048576, total: 125 * 1048576 } })`);
  assert.match(await run(`$('job').textContent`), /100% █{24} 125\.0 \/ 125\.0 MB/);
  await run(`$('job').scrollIntoView({ block: 'center' }); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  fs.writeFileSync(path.join(output, 'opti-progress-en.png'), (await win.webContents.capturePage()).toPNG());
  await run(`applyLang('zh'); window.lab.testJob({ code: 'optiProgress', params: { received: 60 * 1048576, total: 125 * 1048576 } }); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  assert.match(await run(`$('job').textContent`), /正在下载 OptiScaler… 48% /);
  await run(`$('job').scrollIntoView({ block: 'center' }); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  fs.writeFileSync(path.join(output, 'opti-progress-zh.png'), (await win.webContents.capturePage()).toPNG());
  await run(`applyLang('en')`);
  await run(`window.lab.testFinishInstall(); new Promise(resolve => setTimeout(resolve, 500))`);
  await sheetReady();
  assert.equal(await run(`window.lab.testInstallCalls()[0].route`), 'optiscaler');
  assert.equal(await run(`sheetDetails.installedRoute`), 'optiscaler');
  await select('backendChoice', 'reshade');
  await sheetReady();
  assert.equal(await run(`$('routeChoice').value`), 'native');
  assert.equal(await run(`$('doInstall').textContent`), 'Apply backend change');
  await run(`$('doInstall').click(); new Promise(resolve => setTimeout(resolve, 500))`);
  await sheetReady();
  assert.equal(await run(`window.lab.testInstallCalls()[1].route`), 'native');
  assert.equal(await run(`sheetDetails.installedRoute`), 'native');
  assert.match(await run(`$('backendHint').textContent`), /No effects found/);
  const callsBeforeProtection = await run(`window.lab.testInstallCalls().length`);
  for (const [issue, lang] of [['errManagedModpack', 'ar']]) {
    await run(`window.lab.testInstallIssue('${issue}'); applyLang('${lang}'); openSheet(state.games[0].dir, true)`);
    await sheetReady();
    assert.equal(await run(`$('doInstall').disabled`), true);
    assert.equal(await run(`$('doRestore').disabled`), false);
    assert.equal(await run(`document.querySelector('#sheet [role="alert"]').textContent`), await run(`t('${issue}')`));
    await run(`$('doInstall').click()`);
    assert.equal(await run(`window.lab.testInstallCalls().length`), callsBeforeProtection);
    await run(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    fs.writeFileSync(path.join(output, `${issue}-${lang}.png`), (await win.webContents.capturePage()).toPNG());
  }
  await run(`window.lab.testInstallIssue(null); applyLang('en'); openSheet(state.games[0].dir, true)`);
  await sheetReady();
  assert.equal(await run(`$('doInstall').disabled`), false);
  for (const [lang, theme] of [['en', 'light'], ['ar', 'dark']]) {
    await run(`window.lab.testAntiCheatWarning(true); applyLang('${lang}'); document.documentElement.dataset.theme = '${theme}'; openSheet(state.games[0].dir, true)`);
    await sheetReady();
    assert.equal(await run(`$('doInstall').disabled`), false, 'anti-cheat is optional, not blocked');
    assert.equal(await run(`$('doRestore').disabled`), false);
    assert.equal(await run(`document.querySelector('.anti-cheat-warning b').textContent`), await run(`t('antiCheatWarningTitle')`));
    assert.equal(await run(`document.querySelector('.anti-cheat-warning span').textContent`), await run(`t('antiCheatWarning')`));
    assert.equal(await run(`getComputedStyle(document.querySelector('.anti-cheat-warning')).color`), theme === 'light' ? 'rgb(165, 29, 39)' : 'rgb(255, 157, 165)');
    await run(`document.querySelector('.anti-cheat-warning').scrollIntoView({ block: 'center' }); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    fs.writeFileSync(path.join(output, `anti-cheat-${lang}-${theme}.png`), (await win.webContents.capturePage()).toPNG());
  }
  assert.equal(await run(`window.lab.testInstallCalls().length`), callsBeforeProtection, 'showing a warning never installs');
  await run(`window.lab.testAntiCheatWarning(false); applyLang('en'); openSheet(state.games[0].dir, true)`);
  await sheetReady();
  assert.equal(await run(`document.querySelector('.anti-cheat-warning')`), null);
  await select('backendChoice', 'optiscaler');
  await sheetReady();
  await run(`applyLang('ar')`);
  await sheetReady();
  assert.equal(await run(`$('backendChoice').value`), 'optiscaler');
  assert.equal(await run(`document.documentElement.dir`), 'rtl');
  assert.match(await run(`$('doInstall').textContent`), /تطبيق/);
  await run(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  fs.writeFileSync(path.join(output, 'optiscaler-ar.png'), (await win.webContents.capturePage()).toPNG());

  // Clipboard is stubbed in the preload: these checks never change the real clipboard.
  assert.equal(await run(`$('copyJob').disabled`), false);
  await run(`$('copyJob').onclick()`);
  assert.match(await run(`window.lab.testCopiedText()`), /done - 1 replaced, 5 added/);
  assert.match(await run(`window.lab.testCopiedText()`), /FixtureGames/);
  assert.equal(await run(`getComputedStyle($('job')).userSelect`), 'text');

  // A game too new for a portrait capsule ships only the wide banner - Steam
  // publishes no library_600x900 for it at all, so the fetched record has a
  // hero and no cover. The small cover has to letterbox that banner: cropping
  // a logo that spans it down to a 2:3 slice would leave three letters of it,
  // and two initials are worse than either.
  const art = (width, height) => {
    const bitmap = Buffer.alloc(width * height * 4);
    for (let i = 0; i < bitmap.length; i += 4) {
      bitmap[i] = 40; bitmap[i + 1] = 96; bitmap[i + 2] = 168; bitmap[i + 3] = 255;
    }
    return nativeImage.createFromBitmap(bitmap, { width, height }).toDataURL();
  };
  const banner = art(616, 353);
  const coverBox = `$('sheet').querySelector('.head .cover')`;
  await run(`window.lab.testArtFetch({ appid: 1867240, name: 'WARDOGS', released: 2025, genres: [], cover: null, hero: ${JSON.stringify(banner)} })`);
  await run(`closeSheet(); applyLang('en'); openSheet(state.games[0].dir, true)`);
  await sheetReady();
  assert.equal(await run(`${coverBox}.classList.contains('wide')`), true);
  assert.equal(await run(`${coverBox}.querySelectorAll('img').length`), 1);
  assert.equal(await run(`${coverBox}.textContent.trim()`), '', 'art is shown instead of initials');
  assert.equal(await run(`getComputedStyle(${coverBox}.querySelector('img')).objectFit`), 'contain');
  assert.match(await run(`${coverBox}.getAttribute('style')`), /--bgimg:\s*url/);
  await run(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  fs.writeFileSync(path.join(output, 'cover-wide-only-en.png'), (await win.webContents.capturePage()).toPNG());
  // The control case: a real portrait capsule still fills the box.
  await run(`window.lab.testArtFetch({ appid: 870780, name: 'CONTROL Ultimate Edition', released: 2019, genres: [], cover: ${JSON.stringify(art(600, 900))}, hero: ${JSON.stringify(banner)} })`);
  await run(`closeSheet(); openSheet(state.games[0].dir, true)`);
  await sheetReady();
  assert.equal(await run(`${coverBox}.classList.contains('wide')`), false);
  assert.equal(await run(`getComputedStyle(${coverBox}.querySelector('img')).objectFit`), 'cover');

  // The grid draws the same fallback: a wide record is art, not two initials.
  // And a lookup the sheet already made must fill the card behind it without
  // a reload. A poster the person chose is never replaced.
  const gridCard = `[...document.querySelectorAll('#groups .card')].find(card => card.dataset.dir === state.games[0].dir)`;
  const recentCard = `[...document.querySelectorAll('#recents .rcard')].find(card => card.dataset.dir === state.games[0].dir)`;
  await run(`closeSheet(); applyLang('en'); show('games');
    state.games.forEach(g => { g.poster = { url: ${JSON.stringify(banner)}, tall: true, custom: false }; });
    state.games[0].poster = null;
    state.recents = [{ dir: state.games[0].dir, at: Date.now() }];
    state.art = true;
    window.lab.testArtFetch({ appid: 1867240, name: 'WARDOGS', released: 2025, genres: [], cover: null, hero: ${JSON.stringify(banner)} });
    renderGames(); renderRecent();`);
  await run(`fetchArt()`);
  assert.equal(await run(`state.games[0].poster.tall`), false);
  assert.equal(await run(`Boolean(${gridCard} && ${gridCard}.querySelector('.poster.wide'))`), true);
  assert.equal(await run(`Boolean(${recentCard} && ${recentCard}.querySelector('img'))`), true);

  // The control: a real portrait capsule stays portrait in the grid too.
  await run(`state.games[0].poster = null;
    window.lab.testArtFetch({ appid: 870780, name: 'CONTROL Ultimate Edition', released: 2019, genres: [], cover: ${JSON.stringify(art(600, 900))}, hero: ${JSON.stringify(banner)} });
    fetchArt()`);
  assert.equal(await run(`state.games[0].poster.tall`), true);
  assert.equal(await run(`Boolean(${gridCard} && ${gridCard}.querySelector('.poster.wide'))`), false);

  // Opening the sheet is enough: both the card and the recent row fill in.
  await run(`state.games[0].poster = null; renderGames();
    state.recents = [{ dir: state.games[0].dir, at: Date.now() }]; renderRecent();
    window.lab.testArtFetch({ appid: 1867240, name: 'WARDOGS', released: 2025, genres: [], cover: null, hero: ${JSON.stringify(banner)} });`);
  await run(`openSheet(state.games[0].dir)`);
  assert.equal(await run(`state.games[0].poster.tall`), false);
  assert.equal(await run(`Boolean(${gridCard} && ${gridCard}.querySelector('.poster.wide'))`), true);
  assert.equal(await run(`Boolean(${recentCard} && ${recentCard}.querySelector('img'))`), true);

  // A poster the person chose wins over anything fetched.
  await run(`state.games[0].poster = { url: ${JSON.stringify(banner)}, tall: true, custom: true }; renderGames();
    window.lab.testArtFetch({ appid: 870780, name: 'CONTROL Ultimate Edition', released: 2019, genres: [], cover: ${JSON.stringify(art(600, 900))}, hero: null });`);
  await run(`openSheet(state.games[0].dir)`);
  assert.equal(await run(`state.games[0].poster.custom`), true);
  assert.equal(await run(`state.games[0].poster.url`), banner);

  await run(`closeSheet(); state.art = false; state.games.forEach(g => { delete g.poster; });
    window.lab.testArtFetch({ none: true }); renderGames();`);
  await run(`closeSheet(); applyLang('en'); show('history'); renderHistory()`);
  assert.equal(await run(`document.querySelectorAll('.hist-row').length`), 2, 'install updates History without reopening the app');
  await run(`$('copyHistory').onclick()`);
  assert.match(await run(`window.lab.testCopiedText()`), /OptiScaler DLSS-NR/);
  assert.match(await run(`window.lab.testCopiedText()`), /ReShade \/ RenoDX/);
  assert.equal(await run(`getComputedStyle(document.querySelector('.hist-row .d')).userSelect`), 'text');
  await run(`window.lab.testHistory([
    { name: '<img src=x onerror=alert(1)> & Game', dir: 'D:\\\\Games\\\\<test>', exe: 'bin/Game.exe', route: 'feeder', api: 'd3d9', date: '2026-09-02T19:12:00.000Z', replaced: 1, added: 5, action: 'restore' },
    { name: 'محاكي الألعاب', dir: 'D:\\\\Games\\\\Emulator', date: '2026-09-01T12:00:00.000Z', replaced: 0, added: 8, action: 'install', imported: true }
  ]); renderHistory()`);
  assert.equal(await run(`document.querySelectorAll('#history img').length`), 0);
  assert.match(await run(`$('history').textContent`), /restored/);
  assert.match(await run(`$('history').textContent`), /Backup record/);
  await run(`$('copyHistory').onclick()`);
  assert.match(await run(`window.lab.testCopiedText()`), /<img src=x onerror=alert\(1\)> & Game/);
  assert.doesNotMatch(await run(`window.lab.testCopiedText()`), /&lt;/);
  await run(`new Promise(resolve => setTimeout(resolve, 150))`);
  fs.writeFileSync(path.join(output, 'history-en.png'), (await win.webContents.capturePage()).toPNG());
  await run(`state.theme = 'dark'; $('themeBtn').click(); new Promise(resolve => setTimeout(resolve, 150))`);
  assert.equal(await run(`document.documentElement.dataset.theme`), 'light');
  fs.writeFileSync(path.join(output, 'history-light.png'), (await win.webContents.capturePage()).toPNG());
  await run(`applyLang('ar'); renderHistory()`);
  assert.equal(await run(`$('copyHistory').textContent`), 'نسخ الهستري');
  await run(`$('copyHistory').onclick()`);
  assert.equal(await run(`$('copyFeedback').textContent`), 'تم النسخ إلى الحافظة');
  await run(`new Promise(resolve => setTimeout(resolve, 150))`);
  fs.writeFileSync(path.join(output, 'history-ar.png'), (await win.webContents.capturePage()).toPNG());
  await run(`window.lab.testHistoryFailure(true); renderHistory()`);
  assert.equal(await run(`$('copyHistory').disabled`), true);
  assert.equal(await run(`$('history').textContent`), await run(`t('historyLoadFailed')`));
  await run(`window.lab.testHistoryFailure(false); window.lab.testHistory([]); renderHistory()`);
  assert.equal(await run(`$('copyHistory').disabled`), true);
  assert.equal(await run(`$('history').textContent`), await run(`t('histEmpty')`));
  await run(`show('home'); $('clearLog').click()`);
  assert.equal(await run(`$('copyLog').disabled`), true);
  await run(`for(let index = 0; index < 55; index++) log('Log <entry> ' + index); $('copyLog').onclick()`);
  assert.equal(await run(`document.querySelectorAll('#log .log-row').length`), 40);
  assert.equal((await run(`window.lab.testCopiedText()`)).split('\n').length, 55, 'copies ALL entries, not only the last 40 displayed');
  assert.match(await run(`window.lab.testCopiedText()`), /Log <entry> 0\n/);
  assert.match(await run(`window.lab.testCopiedText()`), /Log <entry> 54$/);
  assert.equal(await run(`getComputedStyle(document.querySelector('#log .m')).userSelect`), 'text');
  await run(`window.lab.testCopyFailure(true); $('copyLog').onclick()`);
  assert.equal(await run(`$('copyFeedback').textContent`), await run(`t('copyFailed')`));
  await run(`$('clearLog').click()`);
  assert.equal(await run(`$('copyLog').disabled`), true);
  // Right-click is delegated to current cards, including after filters/renders.
  // The menu is drawn in the page rather than by the operating system, so the
  // test opens it and clicks its own entry, and answers the app's own
  // confirmation for the two entries that throw work away.
  await run(`window.lab.testCopyFailure(false); applyLang('en'); show('games'); state.recents = [{ dir: state.games[0].dir, at: Date.now() }]; renderRecent();`);
  const openMenu = (selector) => run(`(async () => {
    const card = document.querySelector(${JSON.stringify(selector)});
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 900, clientY: 650 });
    card.dispatchEvent(event);
    await new Promise(resolve => {
      const check = () => document.querySelector('#gameMenu [data-menu]') ? resolve() : setTimeout(check, 10);
      check();
    });
    const buttons = [...document.querySelectorAll('#gameMenu [data-menu]')];
    return {
      prevented: event.defaultPrevented,
      name: document.querySelector('#gameMenu .ctx-name b').textContent,
      labels: Object.fromEntries(buttons.map(button => [button.dataset.menu, button.textContent.trim()])),
      disabled: buttons.filter(button => button.disabled).map(button => button.dataset.menu)
    };
  })()`);
  const closeMenu = () => run(`(async () => {
    document.querySelector('#gameMenu [data-menu]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await new Promise(resolve => { const check = () => contextMenuOpen ? setTimeout(check, 10) : resolve(); check(); });
  })()`);
  const clickMenu = (action, answer = 'confirm') => run(`(async () => {
    document.querySelector('#gameMenu [data-menu="${action}"]').click();
    let answered = false;
    await new Promise(resolve => {
      const check = () => {
        const dialog = document.querySelector('dialog.ask');
        if (!answered && dialog && dialog.open) { answered = true; dialog.querySelector('[data-ask="${answer}"]').click(); }
        if (!contextMenuOpen) return resolve();
        setTimeout(check, 10);
      };
      check();
    });
  })()`);
  const first = '#groups .card';
  const firstDir = await run(`document.querySelector('${first}').dataset.dir`);
  const recentDir = await run(`state.games[0].dir`);
  const readsBeforeMenu = await run(`window.lab.testLibraryReads()`);
  const firstMenu = await openMenu(first);
  assert.equal(firstMenu.prevented, true);
  assert.deepEqual(firstMenu.disabled, []);
  await clickMenu('copy');
  assert.equal(await run(`window.lab.testCopiedText()`), firstDir);
  assert.equal(await run(`$('overlay').classList.contains('hidden')`), true, 'right-click does not open details by itself');
  await openMenu(first);
  await clickMenu('open');
  assert.deepEqual(await run(`window.lab.testActionCalls().at(-1)`), { action: 'open', dir: firstDir });
  await openMenu(first);
  await clickMenu('scan');
  assert.deepEqual(await run(`window.lab.testActionCalls().at(-1)`), { action: 'scan', dir: firstDir });
  assert.equal(await run(`window.lab.testLibraryReads()`), readsBeforeMenu, 'rescan does not sweep the whole library');
  await openMenu(first);
  await clickMenu('poster');
  assert.equal(await run(`state.games.find(g => g.dir === ${JSON.stringify(firstDir)}).poster.custom`), true);
  await openMenu(first);
  await clickMenu('details');
  assert.equal(await run(`sheetGame.dir`), firstDir);
  await run(`closeSheet(); show('home'); applyLang('ar')`);
  const recentMenu = await openMenu('#recents .rcard');
  assert.equal(recentMenu.name, await run(`state.games.find(g => g.dir === ${JSON.stringify(recentDir)}).name`));
  assert.equal(recentMenu.labels.open, 'فتح مجلد اللعبة');
  await clickMenu('copy');
  assert.equal(await run(`window.lab.testCopiedText()`), recentDir);
  const keyboardMenu = await run(`(async () => {
    const card = document.querySelector('#recents .rcard'); card.focus();
    card.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }));
    await new Promise(resolve => { const check = () => document.querySelector('#gameMenu [data-menu]') ? resolve() : setTimeout(check, 10); check(); });
    const name = document.querySelector('#gameMenu .ctx-name b').textContent;
    document.querySelector('#gameMenu [data-menu]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await new Promise(resolve => { const check = () => contextMenuOpen ? setTimeout(check, 10) : resolve(); check(); });
    return name;
  })()`);
  assert.equal(keyboardMenu, await run(`state.games.find(g => g.dir === ${JSON.stringify(recentDir)}).name`));
  const restoresBefore = await run(`window.lab.testActionCalls().filter(c => c.action === 'restore').length`);
  await openMenu('#recents .rcard');
  await closeMenu();
  assert.equal(await run(`window.lab.testActionCalls().filter(c => c.action === 'restore').length`), restoresBefore);
  await run(`jobRunning = true`);
  const busyMenu = await openMenu('#recents .rcard');
  assert.equal(busyMenu.disabled.includes('restore'), true, 'a job in flight disables the entries that would fight it');
  await run(`document.querySelector('#gameMenu [data-menu="restore"]').click()`);
  await closeMenu();
  assert.equal(await run(`window.lab.testActionCalls().filter(c => c.action === 'restore').length`), restoresBefore);
  await run(`jobRunning = false`);
  await openMenu('#recents .rcard');
  await clickMenu('restore');
  assert.equal(await run(`window.lab.testActionCalls().filter(c => c.action === 'restore').length`), restoresBefore + 1);
  assert.equal(await run(`window.lab.testActionCalls().find(c => c.action === 'restore').dir`), recentDir);
  assert.match(await run(`$('job').textContent`), /originals restored/);
  assert.equal(await run(`window.lab.history().then(r => r.rows.at(-1).action)`), 'restore');
  await run(`closeSheet(); state.recents = [{ dir: state.games[0].dir, at: Date.now() }]; renderRecent();`);
  await openMenu('#recents .rcard');
  await clickMenu('hide');
  assert.equal(await run(`state.games.some(g => g.dir === ${JSON.stringify(recentDir)})`), false);
  assert.equal(await run(`document.querySelectorAll('#recents .rcard').length`), 0);
  assert.deepEqual(await run(`window.lab.testActionCalls().at(-1)`), { action: 'hide', dir: recentDir });
  await run(`new Promise(resolve => setTimeout(resolve, 450))`);
  assert.equal(await run(`$('overlay').classList.contains('hidden')`), true, 'a completed job must not reopen a dismissed sheet');
  // Clearing the cache throws away work the app did for the user, so it is
  // asked about first, and every scan result is gone afterwards, so the
  // library has to be rescanned.
  const askOpen = () => run(`new Promise(resolve => {
    const check = () => document.querySelector('dialog.ask')?.open ? resolve() : setTimeout(check, 10);
    check();
  })`);
  const askAnswer = (kind) => run(`document.querySelector('dialog.ask [data-ask="${kind}"]').click()`);
  const askCopy = () => run(`({
    title: document.querySelector('dialog.ask #askTitle').textContent,
    body: document.querySelector('dialog.ask .ask-copy p').textContent,
    confirm: document.querySelector('dialog.ask .ask-go').textContent,
    cancel: document.querySelector('dialog.ask .ask-ghost').textContent
  })`);
  const cacheCalls = () => run(`window.lab.testClearCacheCalls()`);
  const said = async (key, ...args) => {
    const call = `t(${[key, ...args].map((value) => JSON.stringify(value)).join(', ')})`;
    return run(`state.log.some(entry => entry.m === ${JSON.stringify(await run(call))})`);
  };
  // A hidden window still has to present the frame that is being captured,
  // otherwise the file holds whatever was on screen before the change, and a
  // modal dialog lives on a layer of its own that needs a frame of its own.
  const shot = async (name) => {
    await run(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))`);
    await new Promise(resolve => setTimeout(resolve, 600));
    await win.webContents.capturePage();
    fs.writeFileSync(path.join(output, name), (await win.webContents.capturePage()).toPNG());
  };

  await run(`closeSheet(); applyLang('en'); show('settings'); renderSettings()`);
  assert.equal(await run(`$('setClearCache').textContent`), await run(`t('setClearCacheBtn')`));
  assert.equal(await run(`$('setClearCache').closest('.set-row').textContent.includes(${JSON.stringify(await run(`t('setClearCacheHint')`))})`), true);
  assert.equal(await cacheCalls(), 0);
  await run(`$('view-settings').scrollTop = $('view-settings').scrollHeight`);
  await shot('settings-cache-en.png');

  await run(`$('setClearCache').click()`);
  await askOpen();
  assert.deepEqual(await askCopy(), {
    title: await run(`t('setClearCache')`),
    body: await run(`t('clearCacheBody')`),
    confirm: await run(`t('clearCacheConfirm')`),
    cancel: await run(`t('cancel')`)
  });
  // Backing out of the question leaves the cache and the library alone.
  const readsBeforeCancel = await run(`window.lab.testLibraryReads()`);
  await askAnswer('cancel');
  await run(`new Promise(resolve => setTimeout(resolve, 60))`);
  assert.equal(await cacheCalls(), 0);
  assert.equal(await run(`window.lab.testLibraryReads()`), readsBeforeCancel);
  assert.equal(await run(`$('setClearCache').disabled`), false);

  // Confirming clears once, says so, and rescans the library.
  await run(`$('setClearCache').click()`);
  await askOpen();
  await askAnswer('confirm');
  await run(`new Promise(resolve => setTimeout(resolve, 300))`);
  assert.equal(await cacheCalls(), 1);
  assert.equal(await said('clearCacheDone'), true);
  assert.equal(await run(`window.lab.testLibraryReads()`), readsBeforeCancel + 1);
  assert.equal(await run(`$('setClearCache').disabled`), false);

  // A busy app reports it instead of pretending the cache was cleared.
  await run(`window.lab.testClearCacheResult({ ok: false, code: 'errJobBusy' })`);
  const readsBeforeBusy = await run(`window.lab.testLibraryReads()`);
  await run(`$('setClearCache').click()`);
  await askOpen();
  await askAnswer('confirm');
  await run(`new Promise(resolve => setTimeout(resolve, 150))`);
  assert.equal(await cacheCalls(), 2);
  assert.equal(await said('errJobBusy'), true);
  assert.equal(await run(`window.lab.testLibraryReads()`), readsBeforeBusy, 'a refused clear does not rescan');

  // Files another process still holds open are reported, not hidden.
  await run(`window.lab.testClearCacheResult({ ok: true, removed: ['art'], failed: ['components', 'crash.log'] })`);
  await run(`$('setClearCache').click()`);
  await askOpen();
  await askAnswer('confirm');
  await run(`new Promise(resolve => setTimeout(resolve, 300))`);
  assert.equal(await said('clearCachePartial', 2), true);

  // The Chinese wording is the one the feature was specified with.
  await run(`window.lab.testClearCacheResult(null); applyLang('zh')`);
  await run(`new Promise(resolve => setTimeout(resolve, 60))`);
  await run(`show('settings'); renderSettings()`);
  assert.equal(await run(`$('setClearCache').textContent`), '清理');
  await run(`$('setClearCache').click()`);
  await askOpen();
  assert.deepEqual(await askCopy(), {
    title: '清理应用缓存',
    body: '确认删除吗？删除之后相关的游戏会重新扫描，需要一些时间。',
    confirm: '确认删除',
    cancel: '取消'
  });
  await shot('settings-cache-zh.png');
  await askAnswer('cancel');
  await run(`new Promise(resolve => setTimeout(resolve, 60))`);
  assert.equal(await cacheCalls(), 3);
  await run(`applyLang('en'); show('settings'); renderSettings()`);

  // The title bar is drawn by the page, so the maximise button cannot read the
  // state off a native frame: main pushes it. The suite plays main here and
  // reads the glyph the user would actually see, not the click it just made.
  await run(`applyLang('en'); window.lab.testWindowState(true)`);
  assert.equal(await run(`$('winMax').classList.contains('restore')`), true);
  assert.equal(await run(`$('winMax').title`), 'Restore');
  assert.equal(await run(`getComputedStyle($('winMax').querySelector('.ico-max')).display`), 'none');
  assert.equal(await run(`getComputedStyle($('winMax').querySelector('.ico-restore')).display`), 'block');
  // A language with no wording of its own falls back to English rather than
  // painting "undefined" into the tooltip.
  await run(`applyLang('fr')`);
  assert.equal(await run(`$('winMax').title`), 'Restore');
  await run(`applyLang('zh')`);
  assert.equal(await run(`$('winMax').title`), '还原', 'switching language keeps the label on the state the window is in');
  await run(`window.lab.testWindowState(false)`);
  assert.equal(await run(`$('winMax').title`), '最大化');
  assert.equal(await run(`$('winMax').classList.contains('restore')`), false);
  assert.equal(await run(`getComputedStyle($('winMax').querySelector('.ico-restore')).display`), 'none');
  assert.equal(await run(`getComputedStyle($('winMax').querySelector('.ico-max')).display !== 'none'`), true);
  await run(`$('winMax').click()`);
  assert.deepEqual(await run(`window.lab.testWindowCalls()`), ['maximize']);
  await run(`applyLang('en')`);

  assert.deepEqual(errors, []);
  console.log('PASS: filters and warnings in all 38 languages; library grouping, optional backends, History/copy, context actions, keyboard access, restore guards, cache clearing, the drawn title bar and light/dark/RTL layouts.');
  console.log(`Screenshots: ${output}`);
  clearTimeout(timeout);
  win.destroy();
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timeout); app.exit(1); });
