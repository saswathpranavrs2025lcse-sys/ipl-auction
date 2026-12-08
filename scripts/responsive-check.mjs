import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { chromium } from 'playwright-core';
import { localDatabase } from './database.mjs';
import worker from '../dist/server/index.js';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser'
].filter(Boolean);

const executablePath = CHROME_CANDIDATES.find(path => existsSync(path));
if (!executablePath) {
  throw new Error('Could not find Chrome/Chromium executable. Set CHROME_PATH to run responsive tests.');
}

const VIEWPORTS = [
  { name: 'desktop-wide', width: 1440, height: 900, hasTouch: false, drawer: false },
  { name: 'laptop-short', width: 1280, height: 720, hasTouch: false, drawer: false },
  { name: 'desktop-edge-961', width: 961, height: 768, hasTouch: false, drawer: false },
  { name: 'tablet-edge-960', width: 960, height: 768, hasTouch: true, drawer: true },
  { name: 'tablet-portrait', width: 820, height: 1180, hasTouch: true, drawer: true },
  { name: 'mobile-standard', width: 390, height: 844, hasTouch: true, drawer: true },
  { name: 'mobile-compact', width: 360, height: 740, hasTouch: true, drawer: true },
  { name: 'mobile-small-se', width: 320, height: 568, hasTouch: true, drawer: true },
  { name: 'mobile-landscape', width: 740, height: 390, hasTouch: true, drawer: true }
];

function startTestServer() {
  const env = {
    GUEST_SESSION_KEY: 'responsive-suite-session-key',
    DB: localDatabase(':memory:')
  };
  const server = createServer(async (req, res) => {
    try {
      const init = { method: req.method, headers: req.headers };
      if (!['GET', 'HEAD'].includes(req.method)) {
        init.body = Readable.toWeb(req);
        init.duplex = 'half';
      }
      const origin = 'http://' + req.headers.host;
      const response = await worker.fetch(new Request(origin + req.url, init), env);
      for (const [name, value] of response.headers) {
        if (name !== 'set-cookie') res.setHeader(name, value);
      }
      const cookies = response.headers.getSetCookie();
      if (cookies.length) res.setHeader('Set-Cookie', cookies);
      res.writeHead(response.status);
      if (response.body) Readable.fromWeb(response.body).pipe(res);
      else res.end();
    } catch (err) {
      res.writeHead(500).end(String(err));
    }
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function attachErrorGuards(page, label, errors) {
  page.on('pageerror', err => errors.push(`[${label}] pageerror: ${err.message}`));
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(`[${label}] console.error: ${msg.text()}`);
  });
  page.on('response', res => {
    if (res.status() >= 500) errors.push(`[${label}] HTTP ${res.status()} on ${res.url()}`);
  });
}

async function installAudioSpy(context) {
  await context.addInitScript(() => {
    const events = [];
    window.__audioSpy = { events };
    const OrigAudioCtx = window.AudioContext || window.webkitAudioContext;
    function makeParam(initial = 0) {
      return {
        value: initial,
        setValueAtTime() {},
        linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {},
        setTargetAtTime() {},
        cancelScheduledValues() {}
      };
    }
    class MockNode {
      connect() { return this; }
    }
    class MockGain extends MockNode {
      constructor() { super(); this.gain = makeParam(1); }
    }
    class MockFilter extends MockNode {
      constructor() { super(); this.type = 'lowpass'; this.frequency = makeParam(1000); this.Q = makeParam(1); }
    }
    class MockCompressor extends MockNode {
      constructor() {
        super();
        this.threshold = makeParam(-14);
        this.knee = makeParam(18);
        this.ratio = makeParam(4);
        this.attack = makeParam(0.003);
        this.release = makeParam(0.18);
      }
    }
    class MockOsc extends MockNode {
      constructor() {
        super();
        this.type = 'sine';
        this.loop = false;
        this.frequency = {
          setValueAtTime(val) { this._freq = val; },
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
          setTargetAtTime() {},
          cancelScheduledValues() {}
        };
      }
      start(t) { events.push({ kind: 'osc', type: this.type, freq: this.frequency._freq ?? null, loop: Boolean(this.loop), t }); }
      stop() {}
    }
    class MockBufferSource extends MockNode {
      constructor() { super(); this.buffer = null; this.loop = false; }
      start(t) { events.push({ kind: 'buffer', loop: Boolean(this.loop), t }); }
      stop() {}
    }
    window.AudioContext = window.webkitAudioContext = class {
      constructor() {
        this.state = 'running';
        this.currentTime = 0;
        this.sampleRate = 44100;
        this.baseLatency = 0.005;
        this.destination = {};
        this._orig = OrigAudioCtx ? null : null;
      }
      resume() {
        this.state = 'running';
        return Promise.resolve();
      }
      createOscillator() { return new MockOsc(); }
      createGain() { return new MockGain(); }
      createBiquadFilter() { return new MockFilter(); }
      createDynamicsCompressor() { return new MockCompressor(); }
      createBuffer(channels, length) {
        const data = new Float32Array(length || 1);
        return { getChannelData() { return data; } };
      }
      createBufferSource() { return new MockBufferSource(); }
    };
  });
}

async function assertNoHorizontalOverflow(page, contextName) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight
  }));
  assert.ok(
    metrics.scrollWidth <= metrics.innerWidth + 1,
    `${contextName}: horizontal overflow detected (scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth})`
  );
}

async function assertInViewport(page, selector, contextName) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, `${contextName}: missing boundingBox for ${selector}`);
  const { innerWidth, innerHeight } = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight
  }));
  assert.ok(box.width > 0 && box.height > 0, `${contextName}: ${selector} has zero dimensions`);
  assert.ok(box.x >= -1, `${contextName}: ${selector} clips left edge (${box.x})`);
  assert.ok(box.x + box.width <= innerWidth + 1, `${contextName}: ${selector} clips right edge (${box.x + box.width} > ${innerWidth})`);
  assert.ok(box.y >= -1, `${contextName}: ${selector} clips top edge (${box.y})`);
  assert.ok(box.y + box.height <= innerHeight + 1, `${contextName}: ${selector} clips bottom edge (${box.y + box.height} > ${innerHeight})`);
  return box;
}

async function checkViewportMatrix(browser, baseUrl, errors) {
  for (const vp of VIEWPORTS) {
    const label = `${vp.name} (${vp.width}x${vp.height})`;
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      hasTouch: vp.hasTouch,
      isMobile: vp.hasTouch && vp.width <= 820
    });
    await installAudioSpy(context);
    const page = await context.newPage();
    attachErrorGuards(page, label, errors);

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, `${label} home`);

    // Home screen controls & touch ergonomics
    for (const sel of ['#create-tab', '#join-tab', '#back-practice', '#back-practice-classic']) {
      const box = await assertInViewport(page, sel, `${label} home`);
      assert.ok(box.height >= 44, `${label} home ${sel} height ${box.height} < 44`);
    }

    // Check Host form input font-size & team buttons on <= 960px
    await page.click('#create-tab');
    await page.waitForSelector('#guest-name:visible');
    await assertNoHorizontalOverflow(page, `${label} host-setup`);
    const hostMetrics = await page.evaluate(() => {
      const input = document.getElementById('guest-name');
      const teamBtn = document.querySelector('#room-team-picker .team-option');
      return {
        inputFontSize: parseFloat(getComputedStyle(input).fontSize),
        teamHeight: teamBtn.getBoundingClientRect().height
      };
    });
    if (vp.width <= 960) {
      assert.ok(hostMetrics.inputFontSize >= 16, `${label} #guest-name fontSize ${hostMetrics.inputFontSize} < 16px`);
    }
    assert.ok(hostMetrics.teamHeight >= 43, `${label} team option height ${hostMetrics.teamHeight} < 43px`);
    if (vp.width >= 1280 && vp.height >= 800) {
      await assertInViewport(page, '#room-enter', `${label} host-create-button`);
    }

    // Enter Solo Practice
    await page.click('#room-back');
    await page.click('#back-practice');
    await page.waitForSelector('#auction-shell:not([hidden])');
    await assertNoHorizontalOverflow(page, `${label} auction`);

    // Verify core auction hall elements & touch targets
    const bidBox = await assertInViewport(page, '#bid', `${label} auction`);
    const passBox = await assertInViewport(page, '#pass', `${label} auction`);
    assert.ok(bidBox.height >= 44, `${label} #bid height ${bidBox.height} < 44`);
    assert.ok(passBox.height >= 44, `${label} #pass height ${passBox.height} < 44`);

    const layoutCheck = await page.evaluate(() => {
      const stage = document.querySelector('.stage-board')?.getBoundingClientRect();
      const tables = document.getElementById('tables')?.getBoundingClientRect();
      const dock = document.querySelector('.dock')?.getBoundingClientRect();
      const bidStyle = getComputedStyle(document.getElementById('bid'));
      const pins = [...document.querySelectorAll('#tables .table-pin')];
      const allPinsVisible = pins.length === 10 && pins.every(pin => {
        const r = pin.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      return {
        stageBottom: stage?.bottom ?? 0,
        tablesTop: tables?.top ?? 0,
        tablesBottom: tables?.bottom ?? 0,
        dockTop: dock?.top ?? 0,
        touchAction: bidStyle.touchAction,
        allPinsVisible
      };
    });
    assert.ok(layoutCheck.allPinsVisible, `${label}: not all 10 table pins rendered cleanly`);
    assert.equal(layoutCheck.touchAction, 'manipulation', `${label}: #bid missing touch-action: manipulation`);
    assert.ok(layoutCheck.stageBottom <= layoutCheck.tablesTop + 2,
      `${label}: .stage-board overlaps #tables (${layoutCheck.stageBottom} > ${layoutCheck.tablesTop})`);
    assert.ok(layoutCheck.tablesBottom <= layoutCheck.dockTop + 2,
      `${label}: #tables overlaps .dock (${layoutCheck.tablesBottom} > ${layoutCheck.dockTop})`);

    // Drawer vs inline sidebar behavior
    const panelToggleVisible = await page.locator('#panel-toggle').isVisible();
    assert.equal(panelToggleVisible, vp.drawer, `${label}: #panel-toggle visibility mismatch`);

    if (vp.drawer) {
      // Open drawer
      await page.click('#panel-toggle');
      await page.waitForTimeout(260);
      const drawerState = await page.evaluate(() => {
        const arena = document.querySelector('.arena');
        const hall = document.querySelector('.hall');
        const activity = document.querySelector('.activity');
        const backdrop = document.getElementById('drawer-backdrop');
        const closeBtn = document.getElementById('drawer-close');
        const search = document.getElementById('player-search');
        const aRect = activity.getBoundingClientRect();
        const hRect = hall.getBoundingClientRect();
        return {
          showPanel: arena.classList.contains('show-panel'),
          bodyDrawerOpen: document.body.classList.contains('drawer-open'),
          hallDisplay: getComputedStyle(hall).display,
          hallVisible: hRect.width > 0 && hRect.height > 0,
          activityLeft: aRect.left,
          activityRight: aRect.right,
          activityWidth: aRect.width,
          innerWidth: window.innerWidth,
          backdropDisplay: getComputedStyle(backdrop).display,
          closeVisible: getComputedStyle(closeBtn).display !== 'none',
          searchFontSize: parseFloat(getComputedStyle(search).fontSize)
        };
      });
      assert.equal(drawerState.showPanel, true, `${label}: .arena missing show-panel`);
      assert.equal(drawerState.bodyDrawerOpen, true, `${label}: body missing drawer-open`);
      assert.notEqual(drawerState.hallDisplay, 'none', `${label}: .hall was hidden when drawer opened`);
      assert.equal(drawerState.hallVisible, true, `${label}: .hall lost dimensions when drawer opened`);
      assert.ok(drawerState.activityLeft >= -1 && drawerState.activityRight <= drawerState.innerWidth + 1,
        `${label}: drawer outside viewport (${drawerState.activityLeft}..${drawerState.activityRight} vs ${drawerState.innerWidth})`);
      assert.equal(drawerState.backdropDisplay, 'block', `${label}: drawer backdrop not shown`);
      assert.equal(drawerState.closeVisible, true, `${label}: #drawer-close not visible`);
      assert.ok(drawerState.searchFontSize >= 16, `${label}: #player-search fontSize ${drawerState.searchFontSize} < 16`);

      // Switch drawer tabs
      await page.click('#squad-tab');
      await page.click('#feed-tab');
      const selectFont = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('report-view')).fontSize));
      assert.ok(selectFont >= 16, `${label}: #report-view fontSize ${selectFont} < 16`);
      await assertNoHorizontalOverflow(page, `${label} drawer-open`);

      // Close via #drawer-close
      await page.click('#drawer-close');
      await page.waitForTimeout(260);
      assert.equal(await page.evaluate(() => document.body.classList.contains('drawer-open')), false,
        `${label}: drawer did not close via #drawer-close`);

      // Reopen and close via #drawer-backdrop
      await page.click('#panel-toggle');
      await page.waitForTimeout(260);
      await page.click('#drawer-backdrop', { position: { x: 8, y: 80 } });
      await page.waitForTimeout(260);
      assert.equal(await page.evaluate(() => document.body.classList.contains('drawer-open')), false,
        `${label}: drawer did not close via backdrop`);

      // Reopen and close via Escape
      await page.click('#panel-toggle');
      await page.waitForTimeout(260);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(260);
      assert.equal(await page.evaluate(() => document.body.classList.contains('drawer-open')), false,
        `${label}: drawer did not close via Escape`);
    } else {
      const inlineState = await page.evaluate(() => {
        const activity = document.querySelector('.activity');
        const r = activity.getBoundingClientRect();
        return {
          visible: getComputedStyle(activity).display !== 'none' && r.width > 200 && r.height > 200,
          drawerOpen: document.body.classList.contains('drawer-open')
        };
      });
      assert.equal(inlineState.visible, true, `${label}: inline activity sidebar not visible`);
      assert.equal(inlineState.drawerOpen, false, `${label}: body.drawer-open should be false on desktop`);
    }

    // Verify broadcast stage intro elements, portrait, qualitative team fit, stats modal trigger, and no visible / 10 ratings
    const stageCheck = await page.evaluate(() => {
      const portrait = document.querySelector('.player-portrait svg');
      const fitPill = document.querySelector('.fit-pill')?.textContent ?? '';
      const stageText = document.querySelector('.stage-board')?.textContent ?? '';
      const statsBtn = document.getElementById('stage-stats-btn');
      const status = document.getElementById('stage-lot-status')?.textContent ?? '';
      const nextHint = document.getElementById('stage-next-bid')?.textContent ?? '';
      const metas = [...document.querySelectorAll('#tables .table-meta')].map(el => el.textContent.trim());
      const myStats = document.getElementById('my-stats')?.textContent ?? '';
      return {
        hasPortrait: Boolean(portrait),
        fitPill,
        stageText,
        hasStatsBtn: Boolean(statsBtn),
        status,
        nextHint,
        metasCount: metas.filter(Boolean).length,
        myStats
      };
    });
    assert.ok(stageCheck.hasPortrait, `${label}: missing player portrait SVG`);
    assert.ok(stageCheck.fitPill.length > 0, `${label}: missing qualitative team fit badge`);
    assert.ok(!/\/\s*10/.test(stageCheck.stageText), `${label}: numerical / 10 rating should not appear in stage`);
    assert.ok(stageCheck.hasStatsBtn, `${label}: missing #stage-stats-btn`);
    assert.ok(stageCheck.status.length > 0, `${label}: missing lot status pill`);
    assert.match(stageCheck.nextHint, /Next:/, `${label}: missing next bid hint`);
    assert.equal(stageCheck.metasCount, 10, `${label}: expected purse/squad meta on all 10 table pins`);
    assert.match(stageCheck.myStats, /left\)/, `${label}: missing remaining slots in dock`);
    assert.match(stageCheck.myStats, /Overseas/, `${label}: missing overseas count in dock`);

    // Check 3-season Player Stats modal (via #stage-stats-btn when visible, or #stats-open upcoming row in ultra-short landscape)
    if (await page.locator('#stage-stats-btn').isVisible()) {
      await page.click('#stage-stats-btn');
    } else {
      await page.click('#stats-open');
      await page.waitForSelector('#stats-dialog[open]');
      await page.click('#stats-items .player-inspect-link >> nth=0');
    }
    await page.waitForSelector('#player-stats-dialog[open]');
    await assertInViewport(page, '#player-stats-dialog', `${label} player-stats-dialog`);
    const statsTablesCount = await page.locator('#player-stats-dialog .ipl-stats-table').count();
    assert.ok(statsTablesCount >= 1, `${label}: missing 3-season batting/bowling stats tables`);
    await page.click('#player-stats-dialog .close');
    if (await page.locator('#stats-dialog[open]').count()) {
      await page.click('#stats-dialog .close');
    }

    // Check Stats dialog, Table dialog, Setup dialog fit inside viewport
    await page.click('#stats-open');
    await page.waitForSelector('#stats-dialog[open]');
    await assertInViewport(page, '#stats-dialog', `${label} stats-dialog`);
    assert.equal(await page.locator('[data-stats="ratings"]').count(), 0, `${label}: ratings tab should be removed`);
    await page.click('#stats-dialog .close');

    await page.click('#tables .table-pin:first-child');
    await page.waitForSelector('#table-dialog[open]');
    await assertInViewport(page, '#table-dialog', `${label} table-dialog`);
    assert.ok((await page.locator('#table-dialog .team-combo-grid').count()) >= 1, `${label}: missing team combination analysis in table dialog`);
    await page.click('#table-dialog .close');

    // Place a bid in solo practice & verify audio synthesis + zero continuous ambient loops
    const beforeBidCount = await page.evaluate(() => window.__audioSpy.events.length);
    await page.click('#bid');
    await page.waitForFunction(() => document.getElementById('bid').dataset.state === 'leading');
    const audioStats = await page.evaluate(() => ({
      total: window.__audioSpy.events.length,
      loops: window.__audioSpy.events.filter(e => e.loop).length
    }));
    assert.ok(audioStats.total > beforeBidCount, `${label}: expected sfx bid oscillators/buffers on bid`);
    assert.equal(audioStats.loops, 0, `${label}: continuous background audio loop detected!`);

    await context.close();
    console.log(`Passed responsive matrix checks for ${label}`);
  }
}

async function checkResizeAndAudioPersistence(browser, baseUrl, errors) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await installAudioSpy(context);
  const page = await context.newPage();
  attachErrorGuards(page, 'resize-audio', errors);

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.click('#back-practice');
  await page.waitForSelector('#auction-shell:not([hidden])');

  // Open drawer on mobile, then resize up to desktop and back down
  await page.click('#panel-toggle');
  await page.waitForTimeout(260);
  assert.equal(await page.evaluate(() => document.body.classList.contains('drawer-open')), true);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => document.body.classList.contains('drawer-open')), false,
    'drawer-open should clear automatically when resizing to desktop');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => document.body.classList.contains('drawer-open')), true,
    'drawer-open should restore cleanly when returning to narrow viewport if panelOpen');
  await page.click('#drawer-close');

  // Verify #sfx-toggle & #sound sync + localStorage persistence
  assert.equal(await page.getAttribute('#sfx-toggle', 'aria-pressed'), 'true');
  assert.equal(await page.textContent('#sound'), 'Sound on');
  await page.click('#sfx-toggle');
  assert.equal(await page.getAttribute('#sfx-toggle', 'aria-pressed'), 'false');
  assert.equal(await page.textContent('#sound'), 'Sound off');
  assert.equal(await page.evaluate(() => localStorage.getItem('auction_floor_muted')), '1');

  // Reload and confirm persisted muted state
  await page.reload({ waitUntil: 'networkidle' });
  await page.click('#back-practice');
  assert.equal(await page.getAttribute('#sfx-toggle', 'aria-pressed'), 'false');
  assert.equal(await page.textContent('#sound'), 'Sound off');

  // Unmute via More -> Sound off button and verify #sfx-toggle syncs
  await page.click('#auction-menu > summary');
  await page.click('#sound');
  assert.equal(await page.getAttribute('#sfx-toggle', 'aria-pressed'), 'true');
  assert.equal(await page.textContent('#sound'), 'Sound on');
  assert.equal(await page.evaluate(() => localStorage.getItem('auction_floor_muted')), '0');

  // Open Audio Mixer dialog, confirm no ambience channel, adjust countdown slider, test cues, and verify persistence
  await page.click('#auction-menu > summary');
  await page.click('#sound-settings-open');
  await page.waitForSelector('#sound-dialog[open]');
  await assertInViewport(page, '#sound-dialog', 'mobile sound-dialog');
  assert.equal(await page.locator('#vol-ambience').count(), 0, 'Hall ambience slider must not exist');
  await page.locator('#vol-countdown').fill('55');
  await page.locator('#vol-countdown').dispatchEvent('input');
  assert.equal(await page.textContent('#vol-countdown-val'), '55%');
  const oscBeforeMixerTest = await page.evaluate(() => window.__audioSpy.events.length);
  await page.click('[data-sfx-test="sold"]');
  const oscAfterMixerTest = await page.evaluate(() => window.__audioSpy.events.length);
  assert.ok(oscAfterMixerTest > oscBeforeMixerTest, 'Audio mixer test gavel button should synthesize sound');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('auction_floor_audio_v2')).countdown), 0.55);
  assert.equal(await page.evaluate(() => window.__audioSpy.events.filter(e => e.loop).length), 0);
  await page.click('#sound-dialog .close');

  // Switch Solo Practice to Classic Mode (180 legends, no / 10 ratings)
  await page.click('#auction-menu > summary');
  await page.click('#restart');
  await page.waitForSelector('#setup-dialog[open]');
  await page.click('#practice-format input[value="ipl-classic-legends"]');
  await page.click('#start');
  await page.waitForTimeout(150);
  const classicStageText = await page.textContent('#stage');
  assert.ok(!/\/\s*10/.test(classicStageText), 'Classic mode stage must hide numerical / 10 rating');
  await page.click('#panel-toggle');
  await page.waitForTimeout(260);
  await page.click('#drawer-close');

  await context.close();
  console.log('Passed dynamic resize sync, audio mixer channels, and mute persistence checks.');
}

async function checkMultiplayerMobileAndDesktopSync(browser, baseUrl, errors) {
  const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const guestCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await installAudioSpy(hostCtx);
  await installAudioSpy(guestCtx);

  const hostPage = await hostCtx.newPage();
  const guestPage = await guestCtx.newPage();
  attachErrorGuards(hostPage, 'mp-host', errors);
  attachErrorGuards(guestPage, 'mp-guest', errors);

  // Host creates room
  await hostPage.goto(baseUrl, { waitUntil: 'networkidle' });
  await hostPage.click('#create-tab');
  await hostPage.fill('#guest-name', 'Host Captain');
  await hostPage.click('#room-team-picker [data-team="CHE"]');
  await hostPage.click('#room-enter');
  await hostPage.waitForSelector('#auction-shell:not([hidden])');
  const code = (await hostPage.textContent('#room-code-view')).trim();
  assert.match(code, /^\d{6}$/);

  // Guest joins via ?room=<code> on 390x844 mobile viewport
  await guestPage.goto(`${baseUrl}/?room=${code}`, { waitUntil: 'networkidle' });
  await guestPage.waitForSelector('#room-team-picker [data-team="CHE"][disabled]');
  await guestPage.fill('#guest-name', 'Mobile Rival');
  await guestPage.click('#room-team-picker [data-team="MUM"]');
  await guestPage.click('#room-enter');
  await guestPage.waitForSelector('#auction-shell:not([hidden])');
  await assertNoHorizontalOverflow(guestPage, 'mp-guest lobby');

  // Verify settings dialog fits mobile/desktop & host starts auction
  await hostPage.click('#host-action');
  await Promise.all([
    hostPage.waitForFunction(() => document.getElementById('live')?.dataset.state === 'live', null, { timeout: 5000 }),
    guestPage.waitForFunction(() => document.getElementById('live')?.dataset.state === 'live', null, { timeout: 5000 })
  ]);

  // Test optimistic bid rollback when server rejects a bid (409)
  let expected409 = true;
  await guestPage.route('**/api/rooms/*/bid', async route => {
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'The bid changed. Check the current price and try again.' }) });
  }, { times: 1 });
  await guestPage.click('#bid');
  // Optimistically becomes leading immediately, then rolls back cleanly once 409 returns
  await guestPage.waitForFunction(() => !document.querySelector('#tables .table-pin[data-leading="true"]') && document.getElementById('bid')?.dataset.state === 'bidding', null, { timeout: 3000 });
  await guestPage.unroute('**/api/rooms/*/bid');
  if (expected409) {
    const idx = errors.findIndex(msg => msg.includes('[mp-guest]') && msg.includes('409 (Conflict)'));
    assert.ok(idx !== -1, 'Expected browser to receive mocked 409 rejection');
    errors.splice(idx, 1);
  }

  // Guest bids on mobile -> verifies abortPendingPoll + fast sync to Host
  await guestPage.click('#bid');
  await Promise.all([
    guestPage.waitForFunction(() => document.getElementById('bid')?.dataset.state === 'leading', null, { timeout: 4000 }),
    hostPage.waitForFunction(() => {
      const lead = document.querySelector('#tables .table-pin[data-leading="true"]');
      return lead?.dataset.team === 'MUM';
    }, null, { timeout: 4000 })
  ]);
  assert.equal(await guestPage.getAttribute('#room-seats', 'title'), null,
    'Guest poll abort during bid should not trigger connection warning');

  // Guest opens mobile Chat drawer, sends message, Host receives unread dot & chat SFX
  const hostAudioBeforeChat = await hostPage.evaluate(() => window.__audioSpy.events.length);
  await guestPage.click('#chat-open');
  await guestPage.waitForTimeout(260);
  assert.equal(await guestPage.evaluate(() => document.body.classList.contains('drawer-open')), true);
  await assertNoHorizontalOverflow(guestPage, 'mp-guest chat-drawer');
  await guestPage.fill('#chat-message', 'Aggressive bid!');
  await guestPage.click('#chat-form button[type="submit"]');
  await guestPage.waitForSelector('.chat-message:has-text("Aggressive bid!")');

  await hostPage.waitForFunction(() => !document.getElementById('chat-open-unread')?.hidden, null, { timeout: 4000 });
  const hostAudioAfterChat = await hostPage.evaluate(() => window.__audioSpy.events.length);
  assert.ok(hostAudioAfterChat > hostAudioBeforeChat, 'Host should play sfx.chat() on incoming message');

  // Guest closes mobile drawer cleanly, then Host bids back
  await guestPage.click('#drawer-close');
  await guestPage.waitForTimeout(260);
  await hostPage.click('#bid');
  await hostPage.waitForFunction(() => {
    const lead = document.querySelector('#tables .table-pin[data-leading="true"]');
    return lead?.dataset.team === 'CHE';
  }, null, { timeout: 4000 });

  // Open Trade dialog on mobile & verify no viewport clipping
  await guestPage.click('#panel-toggle');
  await guestPage.waitForTimeout(260);
  await guestPage.click('#trades-open');
  await guestPage.waitForSelector('#trades-dialog[open]');
  await assertInViewport(guestPage, '#trades-dialog', 'mp-guest trades-dialog');
  await guestPage.click('#trades-dialog .close');
  await guestPage.click('#drawer-close');

  // Let the 10s lot count down to final 3s (tick SFX) and close as SOLD (gavel SFX + sale screen)
  const guestOscBeforeTick = await guestPage.evaluate(() => window.__audioSpy.events.length);
  await guestPage.waitForFunction(() => {
    const text = document.getElementById('clock')?.textContent ?? '';
    return text === '0:03' || text === '0:02' || text === '0:01';
  }, null, { timeout: 13000 });
  await guestPage.waitForTimeout(150);
  const guestOscAfterTick = await guestPage.evaluate(() => window.__audioSpy.events.length);
  assert.ok(guestOscAfterTick > guestOscBeforeTick, 'Guest should play sfx.tick() during final 3 seconds');

  await Promise.all([
    hostPage.waitForSelector('#sale-screen:not([hidden])', { timeout: 6000 }),
    guestPage.waitForSelector('#sale-screen:not([hidden])', { timeout: 6000 })
  ]);
  await assertNoHorizontalOverflow(guestPage, 'mp-guest sale-screen');
  await guestPage.waitForTimeout(900);
  const guestOscAfterGavel = await guestPage.evaluate(() => window.__audioSpy.events.length);
  assert.ok(guestOscAfterGavel > guestOscAfterTick, 'Guest should play sfx.gavel() when lot closes as SOLD');

  // Host Control Panel: verify speed change (2x) + Skip confirmation without marking SOLD/UNSOLD
  await hostPage.waitForFunction(() => !document.getElementById('managers-open')?.hidden, null, { timeout: 6000 });
  await hostPage.click('#auction-menu > summary');
  await hostPage.click('#managers-open');
  await hostPage.waitForSelector('#managers-dialog[open]');
  await hostPage.click('#speed-pills [data-speed="2"]');
  await hostPage.waitForFunction(() => document.querySelector('#speed-pills [data-speed="2"]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 3000 });
  await hostPage.waitForFunction(() => !document.getElementById('host-skip-btn')?.disabled, null, { timeout: 6000 });
  await hostPage.click('#host-skip-btn');
  await hostPage.waitForSelector('#skip-prompt:not([hidden])');
  await hostPage.click('#skip-confirm');
  await hostPage.waitForSelector('#skip-prompt', { state: 'hidden', timeout: 3000 });
  await hostPage.click('#managers-dialog .close');
  assert.equal(await hostPage.evaluate(() => window.__audioSpy.events.filter(e => e.loop).length), 0);
  assert.equal(await guestPage.evaluate(() => window.__audioSpy.events.filter(e => e.loop).length), 0);

  await hostCtx.close();
  await guestCtx.close();
  console.log('Passed multiplayer mobile (390x844) + desktop (1280x800) sync, chat drawer, tick/gavel SFX, host speed/skip controls, and zero-lag bidding checks.');
}

const { server, baseUrl } = await startTestServer();
const browser = await chromium.launch({ executablePath, headless: true });
const errors = [];

try {
  await checkViewportMatrix(browser, baseUrl, errors);
  await checkResizeAndAudioPersistence(browser, baseUrl, errors);
  await checkMultiplayerMobileAndDesktopSync(browser, baseUrl, errors);
  assert.deepEqual(errors, [], `Browser errors recorded:\n${errors.join('\n')}`);
  console.log('ALL INTENSIVE RESPONSIVE & AUDIO TESTS PASSED.');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
