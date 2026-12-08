import { teams, poolFor, lotCount, lotSet, playerCategory, duration, lotDuration, bidExtension, lotBase, mysteryLot, playerAt, squadLimit, tradeLimit, tradeLots, canTrade, canRequestFinish, earnedBonus, format, makeRoom, balance, roster, nextBid, bid, advance, practiceBid, isMock, isClassic, classicFormat, auctionSpeed, setSpeed, skipLot, restartLot, nextLot, requestFinish, overseasCount, overseasLimit } from './game.js';
import { onlineRooms } from './rooms.js';
import { giphyIdPattern, stickers, stickerLimit } from './stickers.js';
import { featuredGifs, gifCategories, separateGifPacks, gifMedia, giphySearchResults } from './gifs.js';
import { bowlingStyle, finalStandings, selectedXI, statSummary, recentStatSummary, mockStatSummary, threeSeasonBreakdown, careerBreakdown, teamCombinationAnalysis, playerTeamFit, auctionHighlights } from './scoring.js';
import { sfx } from './sfx.js';

const $ = id => document.getElementById(id);
const gavel = '<path d="m8 13 5-5m-7 2 6-6 3 3-6 6zm5 5 6-6 3 3-6 6zm4 0 6 6M3 21h9"/>';
const icons = {
  gavel,
  trophy: '<path d="M7 3h10v6a5 5 0 0 1-10 0V3ZM7 5H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4m-5 3v5m-5 2h10l-1-2H8z"/>',
  medal: '<path d="m4 3 4 8m0-8 4 7m8-7-4 8m0-8-4 7m6 7a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z"/><path d="m12 14 .8 1.7 1.9.2-1.4 1.3.4 1.8-1.7-.9-1.7.9.4-1.8-1.4-1.3 1.9-.2z"/>',
};
function icon(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[name] + '</svg>';
}
const teamById = Object.fromEntries(teams.map(team => [team[0],team]));
const franchiseCodes = {CHE:'CSK',MUM:'MI',BLR:'RCB',KOL:'KKR',HYD:'SRH',DEL:'DC',PUN:'PBKS',RAJ:'RR',GUJ:'GT',LUC:'LSG'};
function crest(team, describe = false) {
  return '<img class="crest" src="./assets/teams/' + team[0].toLowerCase() + '.webp" alt="' +
    (describe ? team[1] : '') + '">';
}
function gavelMarkup() {
  return '<span class="gavel-impact"></span><img class="hammer-model" src="./assets/auction-gavel.webp" alt="" draggable="false">';
}
const color = team => 'style="--team:' + team[2] + '"';
const stat = (label,value) => '<div><small>' + label + '</small><strong>' + value + '</strong></div>';
let myId = 'CHE';
let selected = myId;
let practiceFormat = 'classic';
let inspected = null;
let room;
let live = false;
let tab = 'feed';
let passed = false;
let nextBot = 0;
let lastTickSecond = null;
let lastAudioBidKey = '';
let lastAudioChatId = 0;
let lastIncomingTrades = 0;
let lastIntroKey = '';
let lastPurseWarnLot = -1;
let stageLotKey = '';
let skipConfirmOpen = false;
let toastTimer;
let clockOffset = 0;
let seenChat = 0;
let renderedChat = null;
const sendingChat = new Map();
let poolPage = 1;
let poolRendered = null;
let report = 'feed';
let statsView = 'upcoming';
let saleKey = '';
let saleTimeout;
let strikeTimeout;
let leadAnimationKey = '';
let drawRoom;
let drawnLot;
let drawTimeout;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let pendingSticker = null;
let gifRequest;
let gifConfig;
let gifChoices = [];
let selectedGifCategory = '';
let bidInFlight = false;
let bidFeedbackTimer;
let bidRipple;
let panelOpen = false;
let standings = [];
let ceremonyTimer;
let tradeShowcaseTimer;
let tradeShowcaseDelay;
let reactionTimer;
let finalTeam;
let roomIsHost = false;
let kickTarget;
let managerListKey;
let tradeOffersKey;
let lineupDraft = [];
let lineupKey;
let lineupSubmission;
const shared = () => room.mode === 'online';

function reset() {
  clockOffset = 0;
  clearBidFeedback();
  saleKey = '';
  leadAnimationKey = '';
  drawnLot = null;
  lastTickSecond = null;
  lastAudioBidKey = '';
  lastAudioChatId = 0;
  lastIncomingTrades = 0;
  lastIntroKey = '';
  lastPurseWarnLot = -1;
  stageLotKey = '';
  skipConfirmOpen = false;
  clearTimeout(saleTimeout);
  clearTimeout(strikeTimeout);
  $('sale-screen').hidden = true;
  resetResults();
  myId = selected;
  room = makeRoom('PRACTICE','practice',myId,'You',Date.now(),practiceFormat);
  live = false;
  passed = false;
  tab = 'feed';
  setPanel(false);
  render();
}

function startClock() {
  if (live) return;
  live = true;
  room.deadline = Date.now() + lotDuration(room);
  nextBot = Date.now() + Math.round(3700 / auctionSpeed(room));
}

function playBidAudio(lot, price, isMine = false) {
  const key = room.code + ':' + lot + ':' + price;
  if (key === lastAudioBidKey) return;
  lastAudioBidKey = key;
  if (isMine) sfx.bidConfirm(price, 2500);
  else sfx.rivalBid(price, 2500);
}

function syncSoundControls() {
  const settings = sfx.getSettings();
  const isMuted = settings.muted;
  const menuBtn = $('sound');
  if (menuBtn) {
    menuBtn.textContent = isMuted ? 'Sound off' : 'Sound on';
    menuBtn.setAttribute('aria-pressed', !isMuted);
    menuBtn.setAttribute('aria-label', isMuted ? 'Enable auction sounds' : 'Mute auction sounds');
  }
  const topBtn = $('sfx-toggle');
  if (topBtn) {
    topBtn.textContent = isMuted ? '🔇' : '🔊';
    topBtn.setAttribute('aria-pressed', !isMuted);
    topBtn.setAttribute('aria-label', isMuted ? 'Enable auction sounds' : 'Mute auction sounds');
    topBtn.title = isMuted ? 'Sound off' : 'Sound on';
  }
  const muteSwitch = $('sound-mute-switch');
  if (muteSwitch) muteSwitch.checked = isMuted;
  for (const ch of ['bids', 'countdown', 'announcements']) {
    const pct = Math.round((settings[ch] ?? 0.8) * 100);
    const slider = $('vol-' + ch);
    const readout = $('vol-' + ch + '-val');
    if (slider) slider.value = String(pct);
    if (readout) readout.textContent = pct + '%';
  }
}

const countryCodes = {
  India:'IND', Australia:'AUS', England:'ENG', 'South Africa':'SA',
  'New Zealand':'NZ', 'West Indies':'WI', 'Sri Lanka':'SL',
  Afghanistan:'AFG', Zimbabwe:'ZIM', Overseas:'OS'
};

function esc(text) {
  return String(text ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}

function roleTint(role = '') {
  const lower = role.toLowerCase();
  if (lower.includes('keeper')) return '#67c8ff';
  if (lower.includes('all-rounder')) return '#f3bd64';
  if (lower.includes('bowler')) return '#ff7b82';
  return '#74e0a8';
}

function roleStyleLabel(player) {
  if (!player) return '';
  const role = player[2] ?? '';
  if (role === 'All-rounder') {
    const style = bowlingStyle(player);
    if (style === 'pace') return 'All-rounder · Pace';
    if (style === 'spin') return 'All-rounder · Spin';
  }
  return role;
}

function playerPortrait(player) {
  if (!player) {
    return '<div class="player-portrait" style="--role-tint:#8fa3bf"><svg viewBox="0 0 80 80" aria-hidden="true">' +
      '<circle cx="40" cy="29" r="14" fill="#23344d"/><path d="M16 74c2-16 12-24 24-24s22 8 24 24Z" fill="#1c2a3f"/>' +
      '<text x="40" y="45" text-anchor="middle" fill="#f3bd64" font-size="22" font-weight="800" font-family="system-ui,sans-serif">?</text>' +
      '</svg><span class="player-country-tag">MYST</span></div>';
  }
  const [name,country,role,,initials] = player;
  const tint = roleTint(role);
  const badge = countryCodes[country] ?? country.slice(0,3).toUpperCase();
  const mono = initials || name.split(/\s+/).slice(0,2).map(part => part[0]).join('').toUpperCase() || 'PL';
  return '<div class="player-portrait" style="--role-tint:' + tint + '"><svg viewBox="0 0 80 80" aria-hidden="true">' +
    '<circle cx="40" cy="28" r="14" fill="' + tint + '" fill-opacity="0.24" stroke="' + tint + '" stroke-opacity="0.65" stroke-width="1.5"/>' +
    '<path d="M15 74c2-16 12-24 25-24s23 8 25 24Z" fill="' + tint + '" fill-opacity="0.2" stroke="' + tint + '" stroke-opacity="0.55" stroke-width="1.5"/>' +
    '<text x="40" y="34" text-anchor="middle" fill="#f6f8fb" font-size="13" font-weight="800" font-family="system-ui,sans-serif">' + esc(mono) + '</text>' +
    '</svg><span class="player-country-tag">' + esc(badge) + '</span></div>';
}

function lotStatusInfo(status, team, mystery, remainingMs) {
  if (status === 'paused') return ['PAUSED', 'default'];
  if (status === 'result') return [team ? 'SOLD' : 'UNSOLD', team ? 'sold' : 'default'];
  if (mystery) return ['MYSTERY LOT', 'live'];
  if (live && status === 'bidding' && remainingMs <= 2000) return ['GOING TWICE!', 'urgent'];
  if (live && status === 'bidding' && remainingMs <= 5000) return ['GOING ONCE', 'urgent'];
  return ['ON THE BLOCK', 'live'];
}

function fitTone(label) {
  if (label === 'Critical squad requirement') return 'critical';
  if (label === 'Excellent team fit') return 'excellent';
  if (label === 'Good team fit') return 'good';
  if (label === 'Optional purchase') return 'optional';
  return 'low';
}

function battingTableHtml(rows) {
  return '<div class="stats-table-wrap"><table class="ipl-stats-table"><thead><tr>' +
    '<th>Season</th><th>M</th><th>Inns</th><th>Runs</th><th>Avg</th><th>SR</th><th>HS</th><th>50s</th><th>100s</th><th>4s</th><th>6s</th>' +
    '</tr></thead><tbody>' + rows.map(({ label, bat, na, total }) => {
      if (na || !bat) {
        return '<tr' + (total ? ' class="total-row"' : '') + '><td>' + esc(label) + '</td><td colspan="10" class="na-cell">' +
          (na ? 'N/A (Did not participate)' : 'No batting innings') + '</td></tr>';
      }
      return '<tr' + (total ? ' class="total-row"' : '') + '><td>' + esc(label) + '</td><td>' + bat.matches + '</td><td>' + bat.innings +
        '</td><td>' + bat.runs + '</td><td>' + bat.avg + '</td><td>' + bat.sr + '</td><td>' + bat.hsText + '</td><td>' +
        bat.fifties + '</td><td>' + bat.hundreds + '</td><td>' + bat.fours + '</td><td>' + bat.sixes + '</td></tr>';
    }).join('') + '</tbody></table></div>';
}

function bowlingTableHtml(rows) {
  return '<div class="stats-table-wrap"><table class="ipl-stats-table"><thead><tr>' +
    '<th>Season</th><th>M</th><th>Overs</th><th>Wkts</th><th>Avg</th><th>Econ</th><th>SR</th><th>Best</th><th>4W</th><th>5W</th>' +
    '</tr></thead><tbody>' + rows.map(({ label, bowl, na, total }) => {
      if (na || !bowl) {
        return '<tr' + (total ? ' class="total-row"' : '') + '><td>' + esc(label) + '</td><td colspan="9" class="na-cell">' +
          (na ? 'N/A (Did not participate)' : 'Did not bowl') + '</td></tr>';
      }
      return '<tr' + (total ? ' class="total-row"' : '') + '><td>' + esc(label) + '</td><td>' + bowl.matches + '</td><td>' + bowl.overs +
        '</td><td>' + bowl.wickets + '</td><td>' + bowl.avg + '</td><td>' + bowl.econ + '</td><td>' + bowl.sr + '</td><td>' +
        bowl.best + '</td><td>' + bowl.fourWkts + '</td><td>' + bowl.fiveWkts + '</td></tr>';
    }).join('') + '</tbody></table></div>';
}

function openPlayerStats(player) {
  if (!player) return;
  const recent = threeSeasonBreakdown(player);
  const career = careerBreakdown(player);
  const classicMode = isClassic(room);
  const teamTag = recent.recentTeam || player[8] || 'IPL Pool';
  $('player-stats-header').innerHTML = '<div class="player-stats-hero">' + playerPortrait(player) +
    '<div><h2 id="player-stats-title">' + esc(player[0]) + '</h2>' +
    '<p class="player-meta">' + esc([player[1], roleStyleLabel(player), 'Recent team: ' + teamTag].join(' · ')) + '</p>' +
    '<span class="stats-mode-tag">' + (classicMode ? 'Classic Legends · Fantasy Historical Mode (IPL 2008–2026)' :
      'Regular Mode · Latest 3 Completed IPL Seasons (2024–2026)') + '</span></div></div>';

  const fit = myId ? playerTeamFit(room, myId, player) : null;
  const fitBanner = fit ? '<div class="stats-trend-note"><span class="fit-pill" data-fit="' + fitTone(fit.label) + '">' +
    esc(fit.label) + '</span> ' + esc(fit.reason) + '</div>' : '';

  const batRows = recent.seasons.map(s => ({ label: 'IPL ' + s.year, na: !s.participated, bat: s.line?.bat }));
  if (recent.combined) batRows.push({ label: '2024–26 Combined', bat: recent.combined.bat, total: true });
  const bowlRows = recent.seasons.map(s => ({ label: 'IPL ' + s.year, na: !s.participated, bowl: s.line?.bowl }));
  if (recent.combined) bowlRows.push({ label: '2024–26 Combined', bowl: recent.combined.bowl, total: true });

  let careerHtml = '';
  if (classicMode && career) {
    careerHtml = '<h3 class="list-heading">IPL Career Summary (2008–2026 · ' + career.seasonsPlayed + ' seasons)</h3>' +
      battingTableHtml([{ label: 'Career Batting', bat: career.bat, total: true }]) +
      bowlingTableHtml([{ label: 'Career Bowling', bowl: career.bowl, total: true }]);
  }

  const noIplNote = !recent.hasIPL
    ? '<p class="empty">IPL match records unavailable for this player (no IPL appearances recorded in Cricsheet; non-IPL T20 figures are not mixed here).</p>'
    : '';

  $('player-stats-body').innerHTML = fitBanner +
    '<div class="stats-trend-note"><strong>Performance trend:</strong> ' + esc(recent.trend) + '</div>' +
    noIplNote + careerHtml +
    '<h3 class="list-heading">Last 3 Completed IPL Seasons — Batting (2024, 2025, 2026)</h3>' + battingTableHtml(batRows) +
    '<h3 class="list-heading">Last 3 Completed IPL Seasons — Bowling (2024, 2025, 2026)</h3>' + bowlingTableHtml(bowlRows);

  $('player-stats-dialog').showModal();
}

function stageStatsSnippet(player) {
  if (!player) return '';
  if (isMock(room)) return mockStatSummary(player);
  if (isClassic(room)) {
    const career = careerBreakdown(player);
    if (!career) return 'Career IPL records unavailable';
    const parts = [career.matches + ' IPL matches (' + career.seasonsPlayed + ' seasons)'];
    if (career.bat) parts.push(career.bat.runs + ' runs · Avg ' + career.bat.avg + ' · SR ' + career.bat.sr);
    if (career.bowl) parts.push(career.bowl.wickets + ' wkts · Econ ' + career.bowl.econ);
    return parts.join(' · ');
  }
  const recent = threeSeasonBreakdown(player);
  if (!recent.combined) return 'No IPL appearances in 2024–2026';
  const parts = ['2024–26: ' + recent.combined.matches + 'M'];
  if (recent.combined.bat) parts.push(recent.combined.bat.runs + 'R · SR ' + recent.combined.bat.sr);
  if (recent.combined.bowl) parts.push(recent.combined.bowl.wickets + 'W · Econ ' + recent.combined.bowl.econ);
  return parts.join(' · ');
}

function renderStage() {
  const status = room.status;
  const liveBid = live && status === 'bidding';
  const copy = {waiting:'Lobby',finished:'Complete',result:'Lot closed',paused:'Paused',review:'Squad review',bidding:liveBid ? 'Live bidding' : 'Ready'};
  const indicator = $('live');
  indicator.dataset.state = liveBid ? 'live' : status;
  indicator.textContent = copy[status];

  if (status === 'waiting') {
    stageLotKey = '';
    const seats = Object.keys(room.seats).length;
    $('stage').innerHTML = '<div class="stage-board lobby-stage"><h2>' + (isMock(room) ? '2026 Mock Auction' : isClassic(room) ? 'Classic Legends (Fantasy)' : 'Auction lobby') + '</h2>' +
      '<p class="player-meta">' + seats + ' of ' + teams.length + ' franchises seated</p>' +
      '<p class="stage-note">' + (seats < 2 ? 'Invite one more manager to start bidding.' :
        'Bidding begins when the host starts the auction.') + '</p></div>';
    return;
  }

  if (status === 'review') {
    stageLotKey = '';
    $('stage').innerHTML = '<div class="stage-board lobby-stage"><h2>Review your squad</h2>' +
      '<p class="player-meta">' + room.confirmed.length + ' of ' + Object.keys(room.seats).length + ' managers confirmed</p>' +
      '<p class="stage-note">' + (myId ? 'Pick your playing XI and Impact Player to unlock the results.' :
        'Results open after all managers confirm their lineups.') + '</p>' +
      (myId ? '<button id="stage-trades" class="secondary" type="button">Trade players</button>' : '') + '</div>';
    if (myId) $('stage-trades').onclick = () => openRoomDialog('trades-dialog',renderTrades);
    return;
  }

  const finished = status === 'finished';
  if (finished) {
    stageLotKey = '';
    $('stage').innerHTML = '<div class="stage-board lobby-stage"><h2>Auction complete</h2>' +
      '<p class="player-meta">' + room.results.filter(result => result.team && !result.retained).length + ' players sold</p>' +
      '<p class="stage-note">Open Results to see the standings and every playing XI.</p></div>';
    return;
  }

  const player = playerAt(room);
  const [name,country] = player ?? ['Mystery player',''];
  const base = format(lotBase(room));
  const nextAmount = format(nextBid(room));
  const team = room.lead ? teamById[room.lead] : null;
  const closed = status === 'result';
  const mystery = !player;
  const price = team ? format(room.price) : closed ? 'Unsold' : base;
  const priceLabel = closed ? team ? 'Sold for' : 'Result' : team ? 'Current highest bid' : 'Opening bid';
  const detail = team ? crest(team) + esc(team[1]) + (closed ? '' : ' · Leading') :
    (closed ? 'No bids' : 'No bids yet');
  const remaining = status === 'paused' && room.pause?.phase === 'bidding' ? room.pause.remaining :
    status === 'bidding' ? live ? Math.max(0,room.deadline - Date.now() - clockOffset) : lotDuration(room) : 0;
  const [statusText,statusTone] = lotStatusInfo(status,team,mystery,remaining);

  const key = [room.code,room.lot,closed ? 'result' : 'open',mystery ? 'm' : player?.[0]].join(':');
  if (key === stageLotKey && $('stage-price')) {
    $('stage-price-label').textContent = priceLabel;
    $('stage-price').textContent = price;
    const teamEl = $('stage-price-team');
    if (team) teamEl.style.setProperty('--team',team[2]);
    else teamEl.style.removeProperty('--team');
    teamEl.innerHTML = detail;
    const nextHint = $('stage-next-bid');
    if (nextHint) nextHint.textContent = closed ? '' : 'Next: ' + nextAmount;
    const statusEl = $('stage-lot-status');
    if (statusEl) {
      statusEl.textContent = statusText;
      statusEl.dataset.tone = statusTone;
    }
    return;
  }

  const isNewIntro = status === 'bidding' && lastIntroKey !== room.code + ':' + room.lot;
  if (isNewIntro) {
    lastIntroKey = room.code + ':' + room.lot;
    if (live && !$('auction-shell').hidden) {
      const highProfile = lotBase(room) >= 150 || /Set 01|Marquee/i.test(player?.[5] ?? '');
      sfx.playerIntro(highProfile);
      sfx.micCue();
    }
  }
  stageLotKey = key;

  const recentTeam = player ? (threeSeasonBreakdown(player).recentTeam || player[8]) : '';
  const meta = player ? [country,roleStyleLabel(player),recentTeam ? 'Recent: ' + recentTeam : ''].filter(Boolean).join(' · ') :
    'Revealed when this lot closes';
  const inReplay = room.reauctionStart != null && room.lot >= room.reauctionStart;
  const roundStart = inReplay ? room.reauctionStart : 0;
  const lot = 'Lot ' + (room.lot + 1 - roundStart) + ' / ' + (lotCount(room) - roundStart);
  const category = [lotSet(room,room.lot,player),player?.[7] && playerCategory(player)].filter(Boolean).join(' · ');
  const fit = player && myId ? playerTeamFit(room,myId,player) : null;
  const scoutLine = stageStatsSnippet(player);
  const scoutHtml = player ? '<div class="stage-scout">' +
    (fit ? '<span class="fit-pill" data-fit="' + fitTone(fit.label) + '" title="' + esc(fit.reason) + '">' + esc(fit.label) + '</span>' : '') +
    '<button type="button" id="stage-stats-btn" class="stage-stats-btn">Season stats</button>' +
    '<span class="stage-form">' + esc(scoutLine) + '</span></div>' : '';
  const timerLabel = closed ? 'Lot status' : status === 'paused' ? 'Timer paused' : 'Time left';

  $('stage').innerHTML = '<div class="stage-board' + (isNewIntro ? ' stage-intro' : '') + '"><div class="stage-set"><span>' + lot + '</span><span>' + esc(category) +
    '</span><span id="stage-lot-status" class="lot-status-pill" data-tone="' + statusTone + '">' + statusText + '</span></div>' +
    '<div class="stage-hero">' + playerPortrait(player) + '<div class="stage-bio"><h2>' + esc(name) + '</h2><p class="player-meta">' + esc(meta) + '</p>' + scoutHtml + '</div></div>' +
    '<div class="price-row"><div class="lead-price"><span id="stage-price-label">' + priceLabel + '</span><strong id="stage-price">' + price +
    '</strong><span id="stage-price-team" class="price-team" ' + (team ? color(team) : '') + '>' + detail + '</span></div>' +
    '<div><small>Base price</small><strong>' + base + '</strong><small id="stage-next-bid" class="next-bid-hint">' + (closed ? '' : 'Next: ' + nextAmount) + '</small></div>' +
    '<div class="stage-clock"><span>' + timerLabel + '</span><strong id="clock">' + (closed ? 'Closed' : '—') +
    '</strong></div></div>' + (closed ? '' : '<div class="timer-bar"><span id="timer"></span></div>') + '</div>';
  if (player && $('stage-stats-btn')) {
    $('stage-stats-btn').onclick = () => openPlayerStats(player);
  }
}

function renderLotDraw() {
  const overlay = $('lot-draw');
  const sameRoom = drawRoom === room.code;
  if (!sameRoom || room.status === 'waiting') drawnLot = null;
  drawRoom = room.code;

  if (!live || room.status !== 'bidding') {
    clearTimeout(drawTimeout);
    overlay.hidden = true;
    return;
  }
  if (drawnLot === room.lot) return;
  drawnLot = room.lot;
  clearTimeout(saleTimeout);
  clearTimeout(strikeTimeout);
  $('sale-screen').hidden = true;
  clearTimeout(drawTimeout);
  overlay.hidden = true;
  if (!sameRoom || $('auction-shell').hidden || document.hidden || reducedMotion.matches) return;

  $('draw-lot').textContent = 'Lot ' + (room.lot + 1);
  $('draw-player').textContent = playerAt(room)?.[0] ?? 'Mystery player';
  overlay.hidden = false;
  drawTimeout = setTimeout(() => { overlay.hidden = true; },Math.round(1050 / auctionSpeed(room)));
}

function renderClock() {
  const total = lotDuration(room);
  const remaining = room.status === 'paused' && room.pause?.phase === 'bidding' ? room.pause.remaining :
    room.status === 'bidding' ? live ? Math.max(0,room.deadline - Date.now() - clockOffset) : total : 0;
  const clock = $('clock');
  const seconds = Math.ceil(remaining / 1000);
  const label = seconds ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0') : '—';
  if (clock && room.status !== 'result') {
    if (clock.textContent !== label) clock.textContent = label;
    clock.classList.toggle('urgent',remaining > 0 && remaining <= 5000 && room.status === 'bidding');
  }
  const statusEl = $('stage-lot-status');
  if (statusEl && room.status === 'bidding') {
    const mystery = !playerAt(room);
    const [statusText,statusTone] = lotStatusInfo('bidding',room.lead ? teamById[room.lead] : null,mystery,remaining);
    if (statusEl.textContent !== statusText) statusEl.textContent = statusText;
    if (statusEl.dataset.tone !== statusTone) statusEl.dataset.tone = statusTone;
  }
  if (room.status === 'bidding' && live && seconds > 0 && seconds <= 5) {
    if (seconds !== lastTickSecond) {
      lastTickSecond = seconds;
      if (seconds <= 2) sfx.finalWarning(seconds);
      else sfx.tick(seconds);
    }
  } else {
    lastTickSecond = null;
  }
  const timer = $('timer');
  if (!timer) return;
  timer.style.transform = 'scaleX(' + Math.min(1,remaining / total) + ')';
  timer.classList.toggle('urgent',remaining <= 5000);
}

function compactPurse(amount) {
  return amount >= 100 ? '₹' + (amount / 100).toFixed(amount % 100 === 0 ? 0 : 1) + 'Cr' : '₹' + amount + 'L';
}

function renderTables() {
  const leading = room.status === 'bidding' ? room.lead : null;
  if (!$('tables').children.length) {
    $('tables').innerHTML = teams.map(team =>
      '<button class="table-pin" data-team="' + team[0] + '" aria-haspopup="dialog" aria-label="' + team[1] + ' table" title="' + team[1] + '" ' +
      color(team) + '><span class="team-mark" aria-hidden="true">' + crest(team) +
      '<span class="table-gavel gavel-strike"></span></span><span class="table-code" aria-hidden="true">' +
      franchiseCodes[team[0]] + '</span><span class="table-meta" aria-hidden="true"></span></button>').join('');
  }
  const limit = squadLimit(room);
  const mock = isMock(room);
  const key = leading ? [room.code,room.lot,leading,room.price].join(':') : '';
  for (const table of $('tables').children) {
    const id = table.dataset.team;
    const isLeading = id === leading;
    const count = roster(room,id).length;
    const purseLeft = balance(room,id);
    const overseas = overseasCount(room,id);
    table.dataset.mine = id === myId;
    table.dataset.leading = isLeading;
    table.dataset.open = shared() && !Object.hasOwn(room.seats,id);
    const osLimit = overseasLimit(room);
    table.title = teamById[id][1] + ' · ' + format(purseLeft) + ' · ' + count + '/' + limit + ' players' +
      (osLimit != null ? ' · ' + overseas + '/' + osLimit + ' overseas' : overseas ? ' · ' + overseas + ' overseas' : '');
    table.setAttribute('aria-label',teamById[id][1] + ' table, ' + format(purseLeft) + ', ' + count + ' of ' + limit + ' players' +
      (id === myId ? ', your franchise' : '') + (isLeading ? ', leading bid' : ''));
    const metaEl = table.querySelector('.table-meta');
    if (metaEl) metaEl.textContent = compactPurse(purseLeft) + ' · ' + count + '/' + limit;
    const slot = table.querySelector('.table-gavel');
    if (isLeading && key !== leadAnimationKey) slot.innerHTML = gavelMarkup();
    else if (!isLeading && slot.firstChild) slot.replaceChildren();
  }
  leadAnimationKey = key;
}

function feedItem(entry) {
  const team = teamById[entry.team];
  const player = playerAt(room,entry.lot)?.[0] ?? 'Mystery player';
  const copy = {
    room: shared() ? ['Room created','Share the room code to invite friends'] : ['Practice room opened','Nine rival tables are seated'],
    join: [team?.[1] + ' joined','Franchise table seated'],
    pause: ['Auction paused','The host paused the countdown'],
    resume: ['Auction resumed','Bidding is back on'],
    bonus: [team?.[1] + ' earned ' + format(entry.price), 'Variety bonus · Three roles signed'],
    lot: [player + ' on stage','Lot ' + (entry.lot + 1)],
    bid: [team?.[1] + ' bids ' + format(entry.price),player],
    sold: [player + ' sold to ' + team?.[1],format(entry.price)],
    unsold: [player + ' went unsold','No bids received'],
    kick: [team?.[1] + ' manager removed','Removed by the room host'],
    skip: [player + ' skipped','Moved to later round by host'],
    restartLot: [player + ' intro restarted','Reset by host'],
    speed: ['Auction speed set to ' + entry.price + 'x','Updated by host'],
    reauction: ['Unsold & skipped round','Remaining players return once'],
    review: ['Bidding complete','Trade players and confirm your squads'],
    trade: [team?.[1] + ' trades with ' + teamById[entry.with]?.[1],
      tradeNames(entry.otherLot,entry.otherLot2) + ' ↔ ' + tradeNames(entry.lot,entry.lot2) + (entry.price ? ' · ' + format(Math.abs(entry.price)) + ' in cash' : '')],
    finish: ['Auction complete','Results unlocked']
  }[entry.kind];
  return '<div class="feed-row"' + (team ? ' ' + color(team) : '') + '><span class="mark">' +
    (team ? crest(team) : icon('gavel')) + '</span><div><strong>' + copy[0] + '</strong><small>' + copy[1] + '</small></div></div>';
}

function teamComboHtml(id) {
  if (!id) return '';
  const combo = teamCombinationAnalysis(room, id);
  return '<section class="team-combo-box"><h3>Team combination analysis</h3><p class="team-combo-summary">' +
    esc(combo.summary) + '</p><div class="team-combo-grid">' +
    combo.dimensions.map(dim => '<div class="combo-item"><div class="combo-item-head"><strong>' + esc(dim.label) +
      '</strong><span class="combo-badge" data-status="' + esc(dim.status) + '">' + esc(dim.status) +
      '</span></div><small>' + esc(dim.detail) + '</small></div>').join('') +
    '</div></section>';
}

function rosterRows(id) {
  const signings = roster(room,id);
  const rows = signings.length ? signings.map(({lot,price,retained}) => {
    const player = playerAt(room,lot);
    return '<div class="lineup-row"><div><button type="button" class="player-inspect-link" data-inspect-lot="' + lot + '">' + esc(player[0]) + '</button><small>' + esc(roleStyleLabel(player))
      + '</small></div><b>' + (retained ? 'Retained' : format(price)) + '</b></div>';
  }).join('') : '<p class="empty">No players signed yet.</p>';
  return rows + teamComboHtml(id);
}

const placement = ['Champion','Runner-up','Third place'];
const resultStatus = result => result.rank ? placement[result.rank-1] ?? 'Placed ' + result.rank :
  'Ineligible lineup';

function renderResultTeam() {
  const result = standings.find(entry => entry.id === finalTeam);
  if (!result) return;
  const team = teamById[result.id];
  const starters = new Set([...result.entries.map(entry => entry.lot),result.impact?.lot]);
  const attack = new Set(result.attack.map(entry => entry.lot));
  const bench = roster(room,result.id).filter(({lot}) => !starters.has(lot));
  const row = ({player,lot,price,retained},index) => {
    const duties = result.impact?.lot === lot ? 'Impact Player · ' + roleStyleLabel(player) :
      ['No. ' + (index+1),lot === result.keeper?.lot ? 'WK' : roleStyleLabel(player),
        attack.has(lot) ? 'Bowling option' : ''].filter(Boolean).join(' · ');
    return '<div class="lineup-row rated-player"><div><strong>' + esc(player[0]) + '</strong><small>' + esc(duties) +
      '</small></div><b>' + (retained ? 'Retained' : format(price)) + '</b></div>';
  };
  const combo = teamCombinationAnalysis(room, result.id);
  const breakdown = result.compositionParts.map(([label,points,max]) => {
    const ratio = max > 0 ? points / max : 0;
    const verdict = ratio >= 0.8 ? 'Strong' : ratio >= 0.55 ? 'Solid' : 'Needs depth';
    return '<div><dt>' + label + '</dt><dd>' + verdict +
      '</dd><progress aria-label="' + label + '" value="' + points + '" max="' + max + '"></progress></div>';
  }).join('');
  $('results-team').style.setProperty('--team',team[2]);
  $('results-team').innerHTML = '<div class="result-team-title" ' + color(team) + '>' + crest(team) +
    '<div><h3>' + team[1] + '</h3><p>' + resultStatus(result) + ' · ' + roster(room,result.id).length +
    ' signed · ' + result.overseas + ' overseas in selection</p></div></div>' +
    (result.notes.length ? '<p class="result-reason">' + result.notes.join(' · ') + '</p>' : '') +
    '<div class="result-metrics">' + stat('Standing',resultStatus(result)) +
    stat('Lineup balance',combo.summary) + stat('Squad size',roster(room,result.id).length + ' / ' + squadLimit(room)) + '</div>' +
    '<dl class="composition-list">' + breakdown + '</dl><h3 class="list-heading">' +
    (result.entries.length === 11 ? 'Selected playing XI' : 'Available players') + '</h3>' +
    (result.entries.length ? result.entries.map(row).join('') : '<p class="empty">No players signed.</p>') +
    (result.impact ? '<h3 class="list-heading">Impact Player</h3>' + row(result.impact) : '') +
    (bench.length ? '<h3 class="list-heading">Bench</h3>' +
      bench.map(({lot,price,retained}) => {
        const player = playerAt(room,lot);
        return '<div class="lineup-row"><div><strong>' + esc(player[0]) + '</strong><small>' + esc(roleStyleLabel(player)) +
          '</small></div><b>' + (retained ? 'Retained' : format(price)) + '</b></div>';
      }).join('') : '');
}

function openResults(id = standings[0]?.id) {
  if (room.status !== 'finished' || !id) return;
  finalTeam = id;
  $('no-winner').hidden = standings.some(entry => entry.rank);
  const top = standings.filter(result => result.rank && result.rank <= 3);
  $('results-podium').hidden = !top.length;
  $('results-podium').innerHTML = top.map(result => {
    const team = teamById[result.id];
    return '<button type="button" class="result-medal" data-result-team="' + result.id +
      '" data-place="' + result.rank + '" ' + color(team) + '><span>' + placement[result.rank-1] + '</span>' +
      crest(team) + '<strong>' + team[1] + '</strong><b>' + roster(room,result.id).length + ' players</b></button>';
  }).join('');
  $('results-list').innerHTML = standings.map(result => {
    const team = teamById[result.id];
    return '<button class="rank-team" type="button" data-result-team="' + result.id + '" aria-pressed="' +
      (result.id === finalTeam) + '"><span class="result-rank">' +
      (result.rank === 1 ? icon('trophy') : result.rank ?? '—') + '</span>' + crest(team) +
      '<span><strong>' + team[1] + '</strong><small>' + resultStatus(result) + '</small></span><b>' +
      (result.rank ? '#' + result.rank : '—') + '</b></button>';
  }).join('');
  renderResultTeam();
  const dialog = $('results-dialog');
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}

function resetResults() {
  clearTimeout(ceremonyTimer);
  clearTimeout(reactionTimer);
  closeTradeShowcase();
  standings = [];
  $('auction-reaction').hidden = true;
  for (const id of ['results-dialog','podium-dialog']) {
    if ($(id).open) $(id).close();
  }
}

function endPodium() {
  clearTimeout(ceremonyTimer);
  if ($('podium-dialog').open) $('podium-dialog').close();
  openResults();
}

function playPodium() {
  if ($('auction-shell').hidden || room.status !== 'finished') return;
  const winners = standings.filter(entry => entry.rank && entry.rank <= 3).reverse();
  if (!winners.length) return openResults();
  const dialog = $('podium-dialog');
  const card = $('podium-card');
  const confetti = $('podium-confetti');
  clearTimeout(ceremonyTimer);
  if ($('results-dialog').open) $('results-dialog').close();
  if (!dialog.open) dialog.showModal();

  function countdown() {
    const result = winners.shift();
    dialog.dataset.place = result.rank;
    dialog.dataset.phase = 'countdown';
    dialog.style.removeProperty('--podium-team');
    confetti.replaceChildren();
    card.innerHTML = '<div class="podium-countdown"><p>' + placement[result.rank-1] +
      ' reveal</p><strong id="podium-count">5</strong></div>';
    const count = $('podium-count');
    const revealAt = performance.now() + 5000;

    function tick() {
      const remaining = revealAt - performance.now();
      if (remaining <= 0) {
        reveal(result);
        return;
      }
      const seconds = Math.ceil(remaining / 1000);
      if (count.textContent !== String(seconds)) count.textContent = seconds;
      ceremonyTimer = setTimeout(tick,remaining - (seconds-1)*1000);
    }
    tick();
  }

  function reveal(result) {
    const team = teamById[result.id];
    dialog.dataset.phase = 'reveal';
    dialog.style.setProperty('--podium-team',team[2]);
    confetti.innerHTML = Array.from({length:result.rank === 1 ? 56 : result.rank === 2 ? 34 : 24},(_,i) =>
      '<i style="--x:' + (i * 37 % 100) + '%;--delay:' + (i % 13) * 88 +
      'ms;--drift:' + ((i % 7) - 3)*24 + 'px;--tilt:' + (i * 101 % 360) + 'deg"></i>').join('');
    card.innerHTML = '<div class="podium-entry"><p>' + placement[result.rank-1] + '</p><div class="podium-award">' +
      icon(result.rank === 1 ? 'trophy' : 'medal') + '</div><div class="podium-platform"></div>' +
      crest(team) + '<h2 id="podium-name">' + team[1] + '</h2><b>' + roster(room,result.id).length +
      ' <small>players signed</small></b></div>';
    sfx.fanfare();
    ceremonyTimer = setTimeout(winners.length ? countdown : endPodium,result.rank === 1 ? 7000 : 4800);
  }
  countdown();
}

function finishResults(delay = 0) {
  standings = finalStandings(room);
  tab = 'feed';
  report = 'feed';
  $('report-view').value = report;
  setPanel(true);
  if (!$('auction-shell').hidden) ceremonyTimer = setTimeout(playPodium,delay);
}

function reaction(emoji,copy) {
  const badge = $('auction-reaction');
  if ($('auction-shell').hidden) return;
  clearTimeout(reactionTimer);
  badge.innerHTML = '<span><b>' + emoji + '</b> ' + copy + '</span>';
  badge.hidden = false;
  reactionTimer = setTimeout(() => { badge.hidden = true; },2200);
}

function lotReaction(event) {
  if (event?.kind === 'unsold') reaction('🦗','Even the crickets passed');
  if (event?.kind === 'bonus') reaction('🧾','The accountant approves');

}

function closeTradeShowcase() {
  clearTimeout(tradeShowcaseTimer);
  clearTimeout(tradeShowcaseDelay);
  const dialog = $('trade-showcase');
  if (dialog.open) dialog.close();
}

function tradeNames(first,second) {
  return tradeLots(first,second).map(lot => playerAt(room,lot)?.[0] ?? 'Player').join(' + ');
}

function tradePlayerCard(team,names,caption) {
  return '<div class="trade-player-card" ' + color(team) + '>' + crest(team) + '<div><small>' + caption +
    '</small><strong>' + names + '</strong><span>' + team[1] + '</span></div></div>';
}

function showCompletedTrade(entry) {
  if ($('auction-shell').hidden) return;
  const from = teamById[entry.team];
  const to = teamById[entry.with];
  if (!from || !to) return;
  closeTradeShowcase();
  const dialog = $('trade-showcase');
  dialog.style.setProperty('--trade-from',from[2]);
  dialog.style.setProperty('--trade-to',to[2]);
  $('trade-showcase-content').innerHTML = '<div class="trade-burst" aria-hidden="true"></div>' +
    '<div class="trade-showcase-copy"><span class="trade-confirm-mark" aria-hidden="true">✓</span><h2>Trade complete</h2>' +
    '<div class="trade-matchup">' + tradePlayerCard(from,tradeNames(entry.lot,entry.lot2),'Receives') +
    '<span class="trade-swap-symbol" aria-hidden="true">⇄</span>' +
    tradePlayerCard(to,tradeNames(entry.otherLot,entry.otherLot2),'Receives') + '</div><p>' +
    tradeCashLabel(entry.price,entry.team,entry.with) + '</p></div>';
  if ($('trades-dialog').open && [entry.team,entry.with].includes(myId)) dialog.showModal();
  else dialog.show();
  sfx.trade();
  tradeShowcaseTimer = setTimeout(closeTradeShowcase,4000);
}

$('trade-showcase-close').onclick = closeTradeShowcase;

function upcomingPlayers() {
  if (room.finishRequested || ['review','finished'].includes(room.status)) return [];
  const start = room.status === 'waiting' ? 0 : room.lot+1;
  const rows = room.upcoming ?? Array.from({length:lotCount(room)-start},(_,index) => {
    const lot = start+index;
    return {lot,player:mysteryLot(room,lot) ? null : playerAt(room,lot)};
  });
  const seed = Number(room.code) || 180;
  // Keep the shuffled display order stable as lots leave the list.
  const displayRank = lot => {
    const hash = Math.imul(lot + seed,0x9e3779b1);
    return Math.imul(hash ^ (hash >>> 16),0x85ebca6b) >>> 0;
  };
  return [...rows].sort((a,b) => displayRank(a.lot) - displayRank(b.lot));
}

function upcomingList(rows, empty) {
  if (!rows.length) return '<p class="empty">' + empty + '</p>';
  return '<div class="upcoming-list-head"><span>Player</span><span>Base price</span></div>' +
    rows.map(({lot,player}) => '<div class="pool-row upcoming-row">' +
      (player ? '<button type="button" class="player-inspect-link" data-inspect-lot="' + lot + '"><strong>' +
        player[0] + '</strong></button>' : '<strong>Mystery player</strong>') +
      '<b>' + (player ? format(player[3]) : '—') + '</b></div>').join('');
}

function renderPool(resetScroll = false) {
  const start = room.status === 'waiting' ? 0 : room.lot+1;
  const query = $('player-search').value.trim().toLowerCase();
  const rows = upcomingPlayers().filter(({player}) => !query ||
    (player?.[0] ?? 'Mystery player').toLowerCase().includes(query));
  const pageSize = 25;
  poolPage = Math.min(poolPage,Math.max(1,Math.ceil(rows.length/pageSize)));
  const key = [room.code,room.finishRequested,['review','finished'].includes(room.status),room.reauctionStart,start,query,poolPage].join(':');
  if (key === poolRendered) return;
  poolRendered = key;
  const current = rows.slice((poolPage-1)*pageSize,poolPage*pageSize);
  $('activity-body').innerHTML = upcomingList(current,query ? 'No matching players.' : 'No upcoming players.') +
    (rows.length > pageSize ? '<div class="pool-pagination"><button class="secondary" data-pool-page="' + (poolPage-1) + '"' +
      (poolPage === 1 ? ' disabled' : '') + '>Previous</button><span>' + poolPage + ' / ' + Math.ceil(rows.length/pageSize) +
      '</span><button class="secondary" data-pool-page="' + (poolPage+1) + '"' +
      (poolPage*pageSize >= rows.length ? ' disabled' : '') + '>Next</button></div>' : '');
  if (resetScroll) $('activity-body').scrollTop = 0;
}

function renderReport(view = report) {
  if (view === 'feed') return room.events.slice(0,12).map(feedItem).join('') ||
    '<p class="empty">No auction activity yet.</p>';
  if (view === 'teams') {
    return '<h3 class="list-heading">Available purse</h3>' + teams.map(([id,name]) => {
      const empty = shared() && !isMock(room) && !Object.hasOwn(room.seats,id);
      return '<div class="report-team">' + crest(teamById[id]) + '<span><strong>' + name +
        '</strong><small>' + (empty ? 'Open table' : roster(room,id).length + '/' + squadLimit(room) + ' signed') +
        '</small></span><b>' + (empty ? '—' : format(balance(room,id))) + '</b></div>';
    }).join('');
  }
  if (view === 'skipped') {
    const skipped = (room.skipped ?? room.skippedLots ?? []).slice().reverse();
    return '<h3 class="list-heading">' + skipped.length + ' skipped</h3>' +
      (skipped.length ? skipped.map(entry => {
        const player = Array.isArray(entry) ? entry : typeof entry === 'number' ? poolFor(room)[entry] : playerAt(room,entry.lot);
        if (!player) return '';
        return '<div class="pool-row"><div><button type="button" class="player-inspect-link" data-inspect-player="' +
          player[0] + '"><strong>' + player[0] + '</strong></button><small>Returns later · ' +
          (player[2] ?? '') + '</small></div><b>' + format(player[3]) + '<small>Reserve</small></b></div>';
      }).join('') : '<p class="empty">No skipped players.</p>');
  }
  if (view === 'sold' || view === 'unsold') {
    const sold = view === 'sold';
    const results = room.results.filter(entry => !entry.retained && Boolean(entry.team) === sold).reverse();
    return '<h3 class="list-heading">' + results.length + (sold ? ' sold' : ' unsold') + '</h3>' +
      (results.length ? results.map(({lot,team,price}) => {
        const player = playerAt(room,lot);
        return '<div class="pool-row"><div><button type="button" class="player-inspect-link" data-inspect-lot="' +
          lot + '"><strong>' + player[0] + '</strong></button><small>' +
          (team ? teamById[team][1] : 'No bids · ' + lotSet(room,lot,player)) + '</small></div><b>' +
          format(team ? price : player[3]) + (team ? '' : '<small>Reserve</small>') + '</b></div>';
      }).join('') : '<p class="empty">No players ' + (sold ? 'sold' : 'unsold') + ' yet.</p>');
  }
  const {highest,best} = auctionHighlights(room);
  const award = (title,entry) => '<div class="award"><small>' + title + '</small><strong>' +
    (entry ? (entry.player?.[0] ?? 'Mystery player') + '</strong><span>' + teamById[entry.team][1] +
      ' · ' + format(entry.price) + (entry.live ? ' · Live' : '') + '</span>' : '—</strong>') + '</div>';
  return '<div class="awards">' + award('Highest bid',highest) + award('Best pick · value for price',best) + '</div>';
}

function renderStats() {
  const items = $('stats-items');
  for (const button of document.querySelectorAll('[data-stats]')) {
    button.setAttribute('aria-pressed',button.dataset.stats === statsView);
  }
  if (statsView !== 'upcoming') {
    items.innerHTML = renderReport(statsView);
    return;
  }
  items.innerHTML = upcomingList(upcomingPlayers(),'No upcoming players.');
}

function showSale(result) {
  if (!result?.team || result.retained) return;
  const key = room.code + ':' + result.lot;
  if (saleKey === key) return;
  const player = playerAt(room,result.lot);
  if (!player) return;
  const team = teamById[result.team];
  saleKey = key;
  const screen = $('sale-screen');
  const speed = auctionSpeed(room);
  clearTimeout(saleTimeout);
  clearTimeout(strikeTimeout);
  screen.style.setProperty('--sold-team',team[2]);
  $('sale-target').innerHTML = crest(team);
  $('sale-gavel').innerHTML = gavelMarkup();
  $('sale-hero').innerHTML = '<span class="sale-label">SOLD</span>' + crest(team) +
    '<h2>' + player[0] + '</h2><p>Sold to <strong>' + team[1] + '</strong> for</p><b>' +
    format(result.price) + '</b>';
  screen.hidden = true;
  requestAnimationFrame(() => {
    if (saleKey === key) screen.hidden = false;
  });
  strikeTimeout = setTimeout(() => {
    if (result.team === myId) sfx.teamWin();
    else sfx.sold();
  },reducedMotion.matches ? 0 : Math.round(780 / speed));
  saleTimeout = setTimeout(() => { screen.hidden = true; },Math.round(3850 / speed));
}

const narrowHall = matchMedia('(max-width: 960px)');

function setPanel(open) {
  panelOpen = open;
  document.querySelector('.arena').classList.toggle('show-panel',open);
  syncNavigation();
}

function syncNavigation() {
  const chatOpen = panelOpen && tab === 'chat';
  const playersOpen = panelOpen && !chatOpen;
  document.body.classList.toggle('drawer-open',panelOpen && narrowHall.matches);
  $('panel-toggle').setAttribute('aria-pressed',playersOpen);
  $('panel-toggle').textContent = playersOpen ? 'Hall' : 'Players';
  $('chat-open').setAttribute('aria-pressed',chatOpen);
  $('chat-label').textContent = narrowHall.matches && chatOpen ? 'Hall' : 'Chat';
  $('chat-open-unread').hidden = !shared() || room.chatId <= seenChat;
}

function chatRow(entry) {
  const team = teamById[entry.team];
  const row = document.createElement('div');
  row.className = 'chat-message';
  row.style.setProperty('--team',team[2]);
  row.insertAdjacentHTML('afterbegin',crest(team));
  const content = document.createElement('div');
  content.className = 'chat-content';
  const name = document.createElement('strong');
  name.textContent = entry.name + ' · ' + team[1];
  content.append(name);
  const reaction = Object.hasOwn(stickers,entry.sticker) ? stickers[entry.sticker] : null;
  if (reaction) {
    const element = document.createElement('span');
    element.className = 'chat-reaction';
    element.setAttribute('role','img');
    element.setAttribute('aria-label',reaction[1]);
    element.textContent = reaction[0];
    content.append(element);
  } else if (typeof entry.gif === 'string' && giphyIdPattern.test(entry.gif)) {
    const image = document.createElement('img');
    image.className = 'chat-sticker';
    const still = entry.gifStill === true;
    image.src = gifMedia(entry.gif,still || reducedMotion.matches ? '200w_s.gif' : '200w.gif');
    image.alt = (still ? 'GIPHY picture from ' : 'GIPHY reaction from ') + entry.name;
    image.referrerPolicy = 'no-referrer';
    image.loading = entry.clientId && sendingChat.has(entry.clientId) ? 'eager' : 'lazy';
    content.append(image);
  } else if (entry.image && /^[a-f0-9-]{36}$/.test(entry.image)) {
    const image = document.createElement('img');
    image.className = 'chat-sticker';
    image.src = '/api/rooms/' + room.code + '/stickers/' + entry.image;
    image.alt = 'Sticker from ' + entry.name;
    image.loading = 'lazy';
    content.append(image);
  } else {
    const text = document.createElement('p');
    text.textContent = entry.message;
    content.append(text);
  }
  row.append(content);
  const status = document.createElement('button');
  status.type = 'button';
  status.className = 'chat-delivery';
  status.hidden = true;
  content.append(status);
  return row;
}

function renderChat() {
  const confirmed = room.chat;
  for (const entry of confirmed) if (entry.team === myId && entry.clientId) sendingChat.delete(entry.clientId);
  const merged = [...confirmed,...sendingChat.values()]
    .sort((a,b) => (a.id ?? Infinity) - (b.id ?? Infinity));
  const key = room.code + ':' + room.chatId + ':' + merged.filter(entry => entry.clientId)
    .map(entry => entry.clientId + ':' + (entry.delivery ?? entry.id)).join(',');
  if (key === renderedChat) return;
  const preserveNodes = renderedChat?.startsWith(room.code + ':');
  renderedChat = key;
  const body = $('activity-body');
  const pinned = !body.querySelector('.chat-message') || body.scrollHeight - body.scrollTop - body.clientHeight < 55;
  if (!merged.length) {
    body.innerHTML = '<p class="empty">No messages yet.</p>';
    return;
  }
  if (!preserveNodes || !body.querySelector('.chat-message')) body.replaceChildren();
  const existing = new Map([...body.children].map(row => [row.dataset.entry,row]));
  merged.forEach((entry,index) => {
    const id = entry.team + ':' + (entry.clientId ?? entry.id);
    const row = existing.get(id) ?? chatRow(entry);
    row.dataset.entry = id;
    const delivery = row.querySelector('.chat-delivery');
    delivery.hidden = !entry.delivery;
    delivery.disabled = entry.delivery === 'sending';
    delivery.textContent = entry.delivery === 'failed' ? 'Retry sending' : 'Sending…';
    delivery.onclick = () => sendFastChat(entry.payload,entry.clientId);
    if (body.children[index] !== row) body.insertBefore(row,body.children[index] ?? null);
    existing.delete(id);
  });
  for (const row of existing.values()) row.remove();
  if (pinned) body.scrollTop = body.scrollHeight;
}

async function sendFastChat(payload,clientId = crypto.randomUUID()) {
  if (!shared() || !myId) return;
  const code = room.code;
  sendingChat.set(clientId,{...payload,clientId,team:myId,name:room.seats[myId],payload,delivery:'sending'});
  if (tab === 'chat') renderChat();
  try {
    const entry = await online.sendChat({...payload,clientId});
    if (room.code === code && sendingChat.has(clientId)) sendingChat.set(clientId,entry);
  } catch (error) {
    if (room.code === code && sendingChat.has(clientId)) {
      sendingChat.set(clientId,{...sendingChat.get(clientId),delivery:'failed'});
      notify(error.message);
    }
  }
  if (room.code === code && tab === 'chat') renderChat();
}

function renderActivity() {
  const chat = tab === 'chat' && shared();
  const pool = tab === 'pool';
  $('activity-body').closest('.activity').classList.toggle('chat-active',chat);
  if (chat) seenChat = room.chatId;
  syncNavigation();
  $('pool-tab').setAttribute('aria-pressed',pool);
  $('pool-tools').hidden = !pool;
  $('report-tools').hidden = tab !== 'feed';
  $('feed-tab').setAttribute('aria-pressed',tab === 'feed');
  $('squad-tab').setAttribute('aria-pressed',tab === 'squad');
  $('squad-tab').hidden = shared() && !myId;
  $('chat-form').hidden = !chat || !myId;
  if (!chat) {
    closeStickerTray();
    closeGifTray();
  }
  $('upcoming').hidden = chat || pool || tab === 'squad' || room.status === 'finished';
  if (pool) {
    renderedChat = null;
    renderPool();
    return;
  }
  poolRendered = null;
  if (chat) {
    renderChat();
  } else {
    renderedChat = null;
    $('activity-body').innerHTML = tab === 'feed' ? renderReport() : rosterRows(myId);
  }
  if (chat) return;

  if (room.status === 'waiting') {
    const settings = room.settings;
    const extras = [settings.mystery ? 'Mystery lots' : '',settings.bonus ? 'Variety bonus' : ''].filter(Boolean);
    $('upcoming').innerHTML = isMock(room)
      ? '<small>2026 MOCK AUCTION</small><strong>' + lotCount(room) + ' shortlisted players</strong><span>' + settings.seconds +
        's timer · 25 squad places · 8 overseas max</span>'
      : '<small>ROOM SETTINGS</small><strong>' + settings.seconds + 's timer · ' + format(settings.purse) +
        ' purse</strong><span>' + squadLimit(room) + ' player slots' + (extras.length ? ' · ' + extras.join(' · ') : '') + '</span>';
  } else {
    const remaining = room.finishRequested ? 0 : (room.upcoming?.length ?? lotCount(room) - room.lot - 1);
    $('upcoming').innerHTML = '<small>PLAYER POOL</small><strong>' +
      (remaining ? remaining + ' upcoming' : room.status === 'review' ? 'Bidding closed' : 'Final lot on stage') + '</strong>';
  }
}

function renderDock() {
  if (shared() && !myId) {
    $('my-table').textContent = 'Spectator';
    $('my-table').style.removeProperty('--team');
    $('my-stats').textContent = room.status === 'finished' ? 'Auction complete' : 'Watching the auction';
    $('pass').hidden = true;
    $('bid').hidden = room.status !== 'finished';
    $('bid').disabled = room.status !== 'finished';
    $('bid').dataset.state = 'other';
    $('bid-label').textContent = 'Results';
    $('bid-price').hidden = true;
    $('podium-replay').hidden = !standings.some(entry => entry.rank);
    return;
  }
  $('pass').hidden = false;
  $('bid').hidden = false;
  const team = teamById[myId];
  const turn = room.status === 'bidding';
  const amount = nextBid(room);
  const count = roster(room,myId).length;
  const limit = squadLimit(room);
  const finished = room.status === 'finished';
  $('my-table').innerHTML = crest(team) + '<div><small>Your franchise</small><strong>' + team[1] + '</strong></div>';
  $('my-table').style.setProperty('--team',team[2]);
  const oLimit = overseasLimit(room);
  const overseas = overseasCount(room,myId);
  const remainingPurse = balance(room,myId);
  const slotsLeft = Math.max(0, limit - count);
  const overseasFull = oLimit !== null && overseas >= oLimit && playerAt(room)?.[1] !== 'India';
  $('my-stats').innerHTML = stat('Purse',format(remainingPurse)) +
    stat('Squad',count + ' / ' + limit + ' (' + slotsLeft + ' left)') +
    stat('Overseas',oLimit !== null ? overseas + ' / ' + oLimit : String(overseas));
  if (turn && live && room.lead !== myId && lastPurseWarnLot !== room.lot && (remainingPurse < 1000 || amount > remainingPurse)) {
    lastPurseWarnLot = room.lot;
    sfx.purseWarning();
  }
  $('pass').disabled = !turn || passed || room.lead === myId;
  $('pass').textContent = passed ? 'Passed' : 'Pass';
  const review = room.status === 'review';
  $('bid').disabled = (!turn && !finished && !review) || (turn && (passed || (room.lead !== myId && amount > balance(room,myId)) || count >= limit || overseasFull));
  const stageLabel = {waiting:'Waiting for host',paused:'Paused',result:'Lot closed'};
  $('podium-replay').hidden = !finished || !standings.some(entry => entry.rank);
  const button = $('bid');
  const leading = turn && room.lead === myId;
  const ready = turn && !leading && !button.disabled;
  button.dataset.state = leading ? 'leading' : ready ? 'bidding' : 'other';
  $('bid-label').textContent = finished ? 'Results' : review ? (room.confirmed.includes(myId) ? 'View lineup' : 'Pick playing XI') :
    !turn ? stageLabel[room.status] : leading ? 'You lead' : count >= limit ? 'Squad full' :
    overseasFull ? 'Overseas full' : passed ? 'Passed' : amount > balance(room,myId) ? 'Purse too low' : 'Bid';
  $('bid-price').hidden = !ready && !leading;
  $('bid-price').textContent = ready || leading ? format(leading ? room.price : amount) : '';
}

function renderTableDialog() {
  const team = teamById[inspected];
  $('table-title').innerHTML = crest(team) + '<div><h2 id="table-name">' + team[1] +
    '</h2><p class="table-owner"></p></div>';
  const owner = shared() ? room.seats[inspected] : inspected === myId ? 'You' : 'Computer';
  $('table-title').querySelector('.table-owner').textContent = owner ? 'Managed by ' + owner : 'Unclaimed seat';
  $('table-title').style.setProperty('--team',team[2]);
  $('table-details').innerHTML = '<div class="dialog-summary"><strong>' + format(balance(room,inspected)) +
    ' remaining</strong><span>' + roster(room,inspected).length + ' / ' + squadLimit(room) + ' players</span></div>' +
    (shared() && earnedBonus(room,inspected) ? '<p>Variety bonus earned.</p>' : '') +
    rosterRows(inspected) + (room.status === 'finished' && standings.some(entry => entry.id === inspected)
      ? '<button id="table-results" class="secondary" type="button">View final XI and score</button>' : '');
}

function openRoomDialog(id,renderDialog = () => {}) {
  $('auction-menu').open = false;
  const dialog = $(id);
  dialog.querySelector('[data-room-message]').textContent = '';
  renderDialog();
  dialog.showModal();
}

function managerRows(list,createControl) {
  list.replaceChildren(...Object.entries(room.seats).map(([team,name]) => {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = franchiseCodes[team] + ' · ' + name;
    row.append(label);
    const control = createControl(team);
    if (control) row.append(control);
    return row;
  }));
}

function renderFinish() {
  managerRows($('finish-managers'),team => {
    const label = document.createElement('strong');
    label.textContent = room.confirmed.includes(team) ? 'Confirmed' : 'Waiting';
    return label;
  });
  const confirmed = room.confirmed.includes(myId);
  const squad = roster(room,myId);
  const playerLots = squad.map(({lot}) => lot);
  const stored = room.lineups?.[myId];
  const key = JSON.stringify([room.code,playerLots,stored,confirmed]);
  if (key !== lineupKey) {
    lineupKey = key;
    if (stored) lineupDraft = [...stored.order,stored.impact];
    lineupDraft = Array.from({length:12},(_,index) => playerLots.includes(lineupDraft[index]) ? lineupDraft[index] : null);
    const fields = $('lineup-fields');
    fields.replaceChildren();
    if (squad.length >= 12) {
      const options = squad.map(({lot}) => {
        const [name,,role] = playerAt(room,lot);
        return [name + ' · ' + role,lot];
      });
      for (const [index,lot] of lineupDraft.entries()) {
        const label = document.createElement('label');
        label.className = 'lineup-field';
        const title = index === 11 ? 'Impact Player' : (index+1) + ' · ' +
          (index < 2 ? 'Opener' : index < 6 ? 'Middle order' : index < 8 ? 'Lower order' : 'Bowling / tail');
        label.textContent = title;
        const select = document.createElement('select');
        setTradeOptions(select,'Choose player',options);
        select.value = lot ?? '';
        select.disabled = confirmed;
        select.onchange = () => {
          const chosen = select.value === '' ? null : Number(select.value);
          const previousSlot = chosen === null ? -1 : lineupDraft.indexOf(chosen);
          if (previousSlot !== -1 && previousSlot !== index) {
            lineupDraft[previousSlot] = lineupDraft[index];
            fields.querySelectorAll('select')[previousSlot].value = lineupDraft[index] ?? '';
          }
          lineupDraft[index] = chosen;
          renderFinish();
        };
        label.append(select);
        fields.append(label);
      }
    }
  }
  const ready = lineupDraft.length === 12 && lineupDraft.every(lot => lot !== null);
  const short = squad.length < 12;
  const lineup = ready ? {order:lineupDraft.slice(0,11),impact:lineupDraft[11]} : null;
  const verdict = !short && lineup ? selectedXI(room,myId,lineup) : null;
  const ineligible = short || (verdict && !verdict.valid);
  $('lineup-status').textContent = short ? 'You signed ' + squad.length + '/12 players. Confirm to finish as ineligible.' :
    !ready ? lineupDraft.filter(lot => lot !== null).length + '/12 selected' :
    verdict.valid ? 'Lineup is eligible.' : verdict.notes.join(' · ');
  lineupSubmission = ready || short ? {...lineup,version:room.squadVersion ?? 0,acceptIneligible:Boolean(ineligible)} : null;
  const button = $('confirm-finish');
  button.disabled = confirmed || !lineupSubmission;
  button.textContent = confirmed ? 'Waiting for other managers' : ineligible ? 'Confirm as ineligible' : 'Confirm lineup';
}

function renderManagers() {
  const onlineMode = shared();
  const canControl = !onlineMode || roomIsHost;
  const inBiddingOrPaused = room.status === 'bidding' || room.status === 'paused';
  const flowPanel = $('host-flow-panel');
  if (flowPanel) {
    flowPanel.hidden = !canControl || room.status === 'finished' || room.status === 'review';
    const currentSpeed = auctionSpeed(room);
    for (const button of $('speed-pills').querySelectorAll('[data-speed]')) {
      const val = Number(button.dataset.speed);
      button.setAttribute('aria-pressed',val === currentSpeed);
      button.disabled = !canControl || room.status === 'finished' || room.status === 'review';
    }
    $('host-flow-pause').disabled = !canControl || !inBiddingOrPaused;
    $('host-flow-pause').textContent = room.status === 'paused' ? 'Resume auction' : 'Pause auction';
    $('host-skip-btn').disabled = !canControl || !inBiddingOrPaused;
    $('host-restart-lot').disabled = !canControl || !inBiddingOrPaused;
    $('host-next-lot').disabled = !canControl || room.status !== 'result';
    $('host-end-auction').hidden = onlineMode ? !canRequestFinish(room) : room.results.length === 0;
    $('host-end-auction').disabled = !canControl;
    if (!inBiddingOrPaused) skipConfirmOpen = false;
    $('skip-prompt').hidden = !skipConfirmOpen;
    if (skipConfirmOpen) {
      const player = playerAt(room);
      $('skip-message').textContent = 'Skip ' + (player ? player[0] : 'current player') +
        '? They will return in a later round without being marked SOLD or UNSOLD.';
    }
  }
  $('guest-player-form').hidden = !onlineMode || !roomIsHost || !canRequestFinish(room) || isMock(room) || isClassic(room);
  const key = JSON.stringify([onlineMode,room.code,Object.entries(room.seats)]);
  if (managerListKey !== key) {
    managerListKey = key;
    if (!onlineMode) {
      $('manager-seats').replaceChildren();
    } else {
      managerRows($('manager-seats'),team => {
        if (team === myId) return null;
        const button = document.createElement('button');
        button.className = 'secondary';
        button.type = 'button';
        button.textContent = 'Remove';
        button.onclick = () => {
          kickTarget = team;
          $('managers-dialog').querySelector('[data-room-message]').textContent = '';
          renderManagers();
          $('kick-confirm').focus();
        };
        return button;
      });
    }
  }
  if (!onlineMode || !Object.hasOwn(room.seats,kickTarget ?? '')) kickTarget = null;
  $('kick-prompt').hidden = !kickTarget;
  if (kickTarget) {
    $('kick-message').textContent = 'Remove ' + room.seats[kickTarget] + ' from ' + teamById[kickTarget][1] + '?';
  }
}

function setTradeOptions(select,placeholder,options) {
  if (select.options.length === options.length + 1 && options.every(([label,value],index) => {
    const option = select.options[index+1];
    return option.value === String(value) && option.text === label;
  })) return;
  const previous = select.value;
  select.replaceChildren(new Option(placeholder,''),...options.map(([label,value]) => new Option(label,value)));
  if (options.some(([,value]) => String(value) === previous)) select.value = previous;
}

function playerOptions(id) {
  return roster(room,id).map(({lot,price,retained}) => [playerAt(room,lot)[0] + ' · ' + (retained ? 'Retained' : format(price)),lot]);
}

function syncTradeForm() {
  const form = $('trade-form');
  const {team,take,take2} = form.elements;
  const options = playerOptions(team.value);
  setTradeOptions(take,'Choose player',options);
  const secondary = take.value ? options.filter(([,lot]) => String(lot) !== take.value) : [];
  setTradeOptions(take2,'No second player',secondary);
  take2.disabled = !secondary.length;
  form.querySelector('button[type=submit]').disabled = !take.value;
}

function tradeCashLabel(cash,from,to) {
  return cash === 0 ? 'No cash needed.' :
    franchiseCodes[cash > 0 ? from : to] + ' pays ' + format(Math.abs(cash)) + ' from the purse.';
}

function renderTrades() {
  const count = room.tradeCounts?.[myId] ?? 0;
  const form = $('trade-form');
  $('trade-meter').max = tradeLimit;
  $('trade-meter').value = count;
  const {team} = form.elements;
  const joined = online.hasActiveRoom() && Boolean(myId);
  const offers = joined ? room.trades ?? [] : [];
  const available = joined && canTrade(room);
  const partners = Object.keys(room.seats).filter(id => id !== myId && roster(room,id).length &&
    (room.tradeCounts?.[id] ?? 0) < tradeLimit);
  const yourSquad = myId ? roster(room,myId) : [];
  const hasOffer = offers.some(offer => offer.from === myId);
  const status = room.status === 'finished' ? 'Trading is closed because results are open.' :
    !available ? 'Trading opens once the auction starts.' :
    count >= tradeLimit ? 'You have used all your trades.' :
    hasOffer ? 'You have an open request. Cancel it to make another.' :
    !yourSquad.length || !partners.length ? 'A swap needs one signed player from each franchise.' :
    'Request one or two players. The other manager chooses the return, then you approve the trade.';
  $('trades-status').textContent = joined ? count + ' of ' + tradeLimit + ' trades used. ' + status :
    shared() && !myId ? 'Spectators can watch trades on the auction floor.' :
    'Create or join an auction room to trade players with another franchise.';
  form.hidden = !available || count >= tradeLimit || hasOffer || !yourSquad.length || !partners.length;
  if (!form.hidden) {
    setTradeOptions(team,'Choose franchise',partners.map(id => [teamById[id][1],id]));
    syncTradeForm();
  }

  const offersKey = JSON.stringify([joined && room.code,offers,
    offers.filter(offer => offer.to === myId && offer.stage === 'request').map(offer => playerOptions(offer.from))]);
  if (offersKey === tradeOffersKey) return;
  tradeOffersKey = offersKey;
  $('trade-offers').replaceChildren(...offers.map(({id,from,to,give,give2,take,take2,cash,stage}) => {
    const received = to === myId;
    const countered = stage === 'counter';
    const row = document.createElement('div');
    row.className = 'trade-offer';
    const title = document.createElement('strong');
    title.textContent = received ? 'Request from ' + franchiseCodes[from] :
      countered ? 'Counteroffer from ' + franchiseCodes[to] : 'Waiting for ' + franchiseCodes[to];
    const details = document.createElement('div');
    details.className = 'trade-matchup';
    details.innerHTML = tradePlayerCard(teamById[from],tradeNames(take,take2),'Requests') +
      (countered ? '<span class="trade-swap-symbol" aria-hidden="true">⇄</span>' +
        tradePlayerCard(teamById[to],tradeNames(give,give2),'Requests') : '');
    row.dataset.stage = stage;
    row.append(title,details);

    function addReply(reply,label,details) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = reply === 'approve' || reply === 'counter' ? 'primary' : 'secondary';
      button.textContent = label;
      button.onclick = async () => {
        button.disabled = true;
        if (await online.command('tradeReply',{id,reply,...details?.()})) {
          if (reply === 'approve') notify('Trade completed.');
          if (reply === 'counter') notify('Counteroffer sent for final approval.');
        }
        button.disabled = false;
      };
      row.append(button);
      return button;
    }

    if (countered) {
      const note = document.createElement('p');
      note.className = 'trade-settlement';
      note.textContent = tradeCashLabel(cash,from,to);
      row.append(note);
      if (!received) addReply('approve','Approve swap');
      else {
        const waiting = document.createElement('p');
        waiting.textContent = 'Awaiting final approval from ' + franchiseCodes[from] + '.';
        row.append(waiting);
      }
    } else if (received) {
      const label = document.createElement('label');
      label.className = 'lineup-field';
      label.textContent = 'Player you want in return';
      const select = document.createElement('select');
      setTradeOptions(select,'Choose player',playerOptions(from));
      label.append(select);
      row.append(label);
      const second = document.createElement('select');
      if (take2 === undefined && select.options.length > 2) {
        const secondLabel = document.createElement('label');
        secondLabel.className = 'lineup-field';
        secondLabel.textContent = 'Second player in return (optional)';
        secondLabel.append(second);
        row.append(secondLabel);
      }
      const summary = document.createElement('p');
      row.append(summary);
      const send = addReply('counter','Approve and counter',() => ({
        give:Number(select.value),give2:second.value ? Number(second.value) : undefined
      }));
      const update = () => {
        const extra = select.value ? playerOptions(from).filter(([,lot]) => String(lot) !== select.value) : [];
        setTradeOptions(second,'No second player',extra);
        second.disabled = !extra.length;
        const fromSquad = roster(room,from);
        const toSquad = roster(room,to);
        const selected = [select.value,second.value].filter(Boolean).map(value =>
          fromSquad.find(({lot}) => String(lot) === value));
        const requested = tradeLots(take,take2).map(id => toSquad.find(({lot}) => lot === id));
        send.disabled = !select.value || selected.some(entry => !entry) || requested.some(entry => !entry);
        summary.textContent = send.disabled ? '' : tradeCashLabel(
          requested.reduce((sum,entry) => sum + entry.price,0) -
          selected.reduce((sum,entry) => sum + entry.price,0),from,to);
      };
      select.onchange = second.onchange = update;
      update();
    }
    addReply(received ? 'decline' : 'cancel',received ? 'Decline' : 'Cancel request');
    return row;
  }));
}

function render() {
  $('auction-shell').style.setProperty('--auction-speed',String(auctionSpeed(room)));
  renderStage();
  renderLotDraw();
  renderClock();
  renderTables();
  renderDock();
  renderActivity();
  if ($('stats-dialog').open) renderStats();
  if (room.status === 'result') showSale(room.results.at(-1));
  if ($('table-dialog').open) renderTableDialog();
  $('trades-open').hidden = !shared() || !myId || room.status === 'finished';
  const incoming = (room.trades ?? []).filter(offer =>
    offer.stage === 'counter' ? offer.from === myId : offer.to === myId).length;
  $('trades-open').textContent = incoming ? 'Trade (' + incoming + ')' : 'Trade';
  $('home-trades').textContent = incoming ? 'Trade players (' + incoming + ')' : 'Trade players';
  $('managers-open').hidden = (shared() && !roomIsHost) || room.status === 'finished' || room.status === 'review';
  if ($('trades-dialog').open) renderTrades();
  if ($('managers-dialog').open) renderManagers();
  if ($('finish-dialog').open && room.status === 'review') renderFinish();
  if ($('finish-request-dialog').open && !canRequestFinish(room)) $('finish-request-dialog').close();
}

function notify(message) {
  const dialogMessage = document.querySelector('dialog[open] [data-room-message]');
  if (dialogMessage) {
    dialogMessage.textContent = message;
    return;
  }
  $('toast').textContent = message;
  $('toast').classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('visible'),2500);
}

function selectResultTeam(event) {
  const button = event.target.closest('[data-result-team]');
  if (!button) return;
  finalTeam = button.dataset.resultTeam;
  for (const item of $('results-list').children) item.setAttribute('aria-pressed',item.dataset.resultTeam === finalTeam);
  renderResultTeam();
  $('results-team').focus();
}
$('results-list').onclick = $('results-podium').onclick = selectResultTeam;
$('skip-podium').onclick = endPodium;
$('podium-dialog').addEventListener('cancel',event => {
  event.preventDefault();
  endPodium();
});
$('podium-replay').onclick = playPodium;
$('table-details').onclick = event => {
  const inspect = event.target.closest('[data-inspect-lot], [data-inspect-player]');
  if (inspect) {
    const lotAttr = inspect.dataset.inspectLot;
    const lotIdx = lotAttr !== undefined ? Number(lotAttr) : null;
    const player = lotIdx !== null ? playerAt(room,lotIdx) : poolFor(room).find(p => p[0] === inspect.dataset.inspectPlayer);
    if (player) openPlayerStats(player,lotIdx);
    return;
  }
  if (!event.target.closest('#table-results')) return;
  $('table-dialog').close();
  openResults(inspected);
};
$('stats-items').onclick = event => {
  const inspect = event.target.closest('[data-inspect-lot], [data-inspect-player]');
  if (!inspect) return;
  const lotAttr = inspect.dataset.inspectLot;
  const lotIdx = lotAttr !== undefined ? Number(lotAttr) : null;
  const player = lotIdx !== null ? playerAt(room,lotIdx) : poolFor(room).find(p => p[0] === inspect.dataset.inspectPlayer);
  if (player) openPlayerStats(player,lotIdx);
};
$('stats-open').onclick = () => {
  renderStats();
  $('stats-items').scrollTop = 0;
  $('stats-dialog').showModal();
};
for (const button of document.querySelectorAll('[data-stats]')) {
  button.onclick = () => {
    statsView = button.dataset.stats;
    renderStats();
    $('stats-items').scrollTop = 0;
  };
}

$('panel-toggle').onclick = () => {
  if (panelOpen && tab !== 'chat') return setPanel(false);
  if (tab === 'chat' || (room.status !== 'finished' && tab === 'feed')) tab = 'pool';
  setPanel(true);
  renderActivity();
};
$('drawer-close').onclick = $('drawer-backdrop').onclick = () => setPanel(false);
document.addEventListener('keydown',event => {
  if (event.key === 'Escape' && panelOpen && narrowHall.matches && !document.querySelector('dialog[open]')) {
    setPanel(false);
  }
});
$('chat-open').onclick = () => {
  if (narrowHall.matches && panelOpen && tab === 'chat') {
    tab = 'feed';
    setPanel(false);
    return renderActivity();
  }
  tab = 'chat';
  setPanel(true);
  renderActivity();
  online.refresh();
};
const auctionMenu = $('auction-menu');
auctionMenu.addEventListener('click',event => {
  if (event.target.closest('button')) auctionMenu.open = false;
});
document.addEventListener('click',event => {
  if (!auctionMenu.contains(event.target)) auctionMenu.open = false;
});
narrowHall.addEventListener('change',syncNavigation);
$('pool-tab').onclick = () => { tab = 'pool'; renderActivity(); };
$('player-search').oninput = () => { poolPage = 1; renderPool(true); };
$('activity-body').onclick = event => {
  const inspect = event.target.closest('[data-inspect-lot], [data-inspect-player]');
  if (inspect) {
    const lotAttr = inspect.dataset.inspectLot;
    const lotIdx = lotAttr !== undefined ? Number(lotAttr) : null;
    const player = lotIdx !== null ? playerAt(room,lotIdx) : poolFor(room).find(p => p[0] === inspect.dataset.inspectPlayer);
    if (player) openPlayerStats(player,lotIdx);
    return;
  }
  const page = event.target.closest('[data-pool-page]');
  if (page) {
    poolPage = Number(page.dataset.poolPage);
    renderPool(true);
    return;
  }
};
$('report-view').onchange = () => { report = $('report-view').value; renderActivity(); $('activity-body').scrollTop = 0; };
$('feed-tab').onclick = () => { tab = 'feed'; renderActivity(); };
$('squad-tab').onclick = () => { tab = 'squad'; renderActivity(); };
$('tables').onclick = event => {
  const table = event.target.closest('[data-team]');
  if (!table) return;
  inspected = table.dataset.team;
  renderTableDialog();
  $('table-dialog').showModal();
};


function renderPicker() {
  $('team-picker').innerHTML = teams.map(team => '<button type="button" class="team-option" data-select="' + team[0] +
    '" aria-pressed="' + (selected === team[0]) + '" ' + color(team) + '>' + crest(team) + team[1] + '</button>').join('');
}

function openSetup() {
  selected = myId;
  for (const input of $('practice-format')?.querySelectorAll('input[type="radio"]') ?? []) {
    input.checked = input.value === practiceFormat;
  }
  renderPicker();
  $('setup-dialog').showModal();
}

$('practice-format')?.addEventListener('change', event => {
  const input = event.target.closest('input[type="radio"]');
  if (input) practiceFormat = input.value;
});

$('team-picker').onclick = event => {
  const option = event.target.closest('[data-select]');
  if (!option) return;
  selected = option.dataset.select;
  for (const button of $('team-picker').children) button.setAttribute('aria-pressed',button.dataset.select === selected);
};
for (const button of document.querySelectorAll('dialog .close')) button.onclick = () => button.closest('dialog').close();
$('start').onclick = () => { $('setup-dialog').close(); reset(); notify('Your new auction is ready.'); };
$('restart').onclick = () => shared() ? online.open() : openSetup();
async function handleSoundToggle() {
  try {
    await sfx.toggleMute();
  } catch (error) {
    notify(error.message);
  }
  syncSoundControls();
}
$('sound').onclick = handleSoundToggle;
$('sfx-toggle').onclick = handleSoundToggle;
$('sound-settings-open')?.addEventListener('click', () => {
  syncSoundControls();
  $('sound-dialog').showModal();
});
$('sound-mute-switch')?.addEventListener('change', async event => {
  try {
    await sfx.setMuted(event.target.checked);
  } catch (error) {
    notify(error.message);
  }
  syncSoundControls();
});
for (const ch of ['bids', 'countdown', 'announcements']) {
  $('vol-' + ch)?.addEventListener('input', event => {
    sfx.setChannelVolume(ch, Number(event.target.value) / 100);
    const readout = $('vol-' + ch + '-val');
    if (readout) readout.textContent = event.target.value + '%';
  });
}
$('sound-dialog')?.addEventListener('click', async event => {
  const testBtn = event.target.closest('[data-sfx-test]');
  if (!testBtn) return;
  try { await sfx.unlock(); } catch {}
  const cue = testBtn.dataset.sfxTest;
  if (cue === 'bidConfirm') sfx.bidConfirm(450, 2500);
  else if (cue === 'sold') sfx.sold();
  else if (cue === 'playerIntro') sfx.playerIntro(true);
});
window.addEventListener('auction:hall-visibility', event => {
  if (event.detail?.visible) sfx.preload();
});
syncSoundControls();

function clearBidFeedback() {
  clearTimeout(bidFeedbackTimer);
  $('bid').removeAttribute('data-accepted');
  $('bid-feedback').textContent = '';
}

function pressBid(button) {
  clearBidFeedback();
  if (reducedMotion.matches) return;
  bidRipple?.cancel();
  bidRipple = button.querySelector('.bid-ripple').animate([
    {transform:'translate(-50%,-50%) scale(.3)',opacity:.85},
    {transform:'translate(-50%,-50%) scale(3.6)',opacity:0}
  ],{duration:560,easing:'cubic-bezier(.12,.55,.24,1)'});
}

function showAcceptedBid() {
  $('bid').setAttribute('data-accepted','');
  $('bid-feedback').textContent = 'Bid accepted.';
  bidFeedbackTimer = setTimeout(clearBidFeedback,1200);
}

$('bid').onclick = async event => {
  if (room.status === 'finished') return openResults();
  if (room.status === 'review') return openRoomDialog('finish-dialog',renderFinish);
  if (bidInFlight) return;
  if (room.lead === myId) {
    if (shared()) online.refresh();
    return;
  }
  const button = event.currentTarget;
  pressBid(button);
  if (shared()) {
    const {code,lot,revision} = room;
    const amount = nextBid(room);
    const prev = {lead:room.lead,price:room.price,deadline:room.deadline,raised:[...(room.raised ?? [])]};
    playBidAudio(lot,amount,true);
    // Optimistic UI update for zero-lag response while server remains authoritative.
    room.lead = myId;
    room.price = amount;
    room.deadline = Math.min((room.deadline ?? Date.now()) + bidExtension(room),Date.now() + clockOffset + lotDuration(room));
    room.raised = [myId];
    renderStage();
    renderTables();
    renderDock();
    bidInFlight = true;
    button.setAttribute('aria-busy','true');
    try {
      const accepted = await online.command('bid',{lot,amount});
      if (!accepted) {
        if (room.code === code && room.lot === lot && room.revision === revision) {
          lastAudioBidKey = '';
          Object.assign(room,prev);
          renderStage();
          renderTables();
          renderDock();
        }
      } else if (room.code === code && room.lot === lot && !$('auction-shell').hidden) {
        showAcceptedBid();
      }
    } finally {
      bidInFlight = false;
      button.removeAttribute('aria-busy');
    }
    return;
  }
  startClock();
  const amount = nextBid(room);
  const error = bid(room,myId,amount,Date.now());
  if (error) return notify(error);
  nextBot = Date.now() + Math.round(3500 / auctionSpeed(room));
  playBidAudio(room.lot,amount,true);
  render();
  showAcceptedBid();
};
$('pass').onclick = () => {
  if (!shared()) startClock();
  passed = true;
  notify('Your table passed on ' + (playerAt(room)?.[0] ?? 'the mystery player') + '.');
  reaction('🫖','Paddle down. Tea break');
  render();
};
reset();

const online = onlineRooms({
  crest,notify,isChatOpen:() => tab === 'chat' && !$('auction-shell').hidden,
  onRoom({room:snapshot,team,isHost,clockOffset:offset},changed) {
    clockOffset = offset;
    if (!changed) return;
    const newRoom = snapshot.code !== room.code;
    roomIsHost = isHost;
    if (newRoom) {
      kickTarget = null;
      sendingChat.clear();
      $('trade-form').reset();
      lineupDraft = [];
      lineupKey = null;
      tab = 'feed';
      setPanel(false);
      seenChat = snapshot.chatId;
      lastAudioChatId = snapshot.chatId;
      lastAudioBidKey = '';
      lastTickSecond = null;
      lastIncomingTrades = (snapshot.trades ?? []).filter(offer =>
        offer.stage === 'counter' ? offer.from === team : offer.to === team).length;
    }
    if (newRoom || snapshot.lot !== room.lot) {
      passed = false;
      skipConfirmOpen = false;
      lastTickSecond = null;
      lastPurseWarnLot = -1;
      clearBidFeedback();
    }
    const latest = snapshot.events[0];
    const previousEvent = room.events[0]?.n;
    if (!newRoom && latest && latest.n !== previousEvent) {
      if (latest.kind === 'bid') playBidAudio(latest.lot,latest.price,latest.team === team);
      if (latest.kind === 'unsold') sfx.unsold();
      if (latest.kind === 'restartLot') {
        passed = false;
        drawnLot = null;
        stageLotKey = '';
        lastIntroKey = '';
        lastTickSecond = null;
        sfx.micCue();
      }
      if (latest.kind === 'skip') {
        passed = false;
        skipConfirmOpen = false;
        drawnLot = null;
        stageLotKey = '';
        lastIntroKey = '';
        lastTickSecond = null;
      }
    }
    if (!newRoom && snapshot.chatId > lastAudioChatId) {
      const newestChat = snapshot.chat.at(-1);
      if (newestChat && newestChat.team !== team) sfx.chat();
      lastAudioChatId = snapshot.chatId;
    }
    const nextIncomingTrades = (snapshot.trades ?? []).filter(offer =>
      offer.stage === 'counter' ? offer.from === team : offer.to === team).length;
    if (!newRoom && nextIncomingTrades > lastIncomingTrades) sfx.trade();
    lastIncomingTrades = nextIncomingTrades;
    const finished = snapshot.status === 'finished' && room.status !== 'finished';
    const finalSale = !newRoom && finished && snapshot.results.length > room.results.length;
    if (newRoom) {
      resetResults();
      saleKey = '';
      clearTimeout(saleTimeout);
      clearTimeout(strikeTimeout);
      $('sale-screen').hidden = true;
    }
    room = snapshot;
    myId = team;
    live = true;
    if (finished) {
      closeTradeShowcase();
      for (const id of ['finish-dialog','finish-request-dialog','trades-dialog','managers-dialog']) {
        if ($(id).open) $(id).close();
      }
      finishResults(finalSale && !reducedMotion.matches ? 3950 : 0);
    }
    render();
    if (!newRoom && !finished && latest?.n !== previousEvent) lotReaction(latest);
    if (!newRoom && !finished) {
      const trade = snapshot.events.find(event => event.kind === 'trade' && event.n > (previousEvent ?? 0));
      if (trade) {
        if ($('sale-screen').hidden) showCompletedTrade(trade);
        else {
          clearTimeout(tradeShowcaseDelay);
          tradeShowcaseDelay = setTimeout(() => showCompletedTrade(trade),3950);
        }
      }
    }
    if (finalSale) showSale(room.results.at(-1));
  },
  onPractice(format = 'classic') {
    practiceFormat = format;
    reset();
  }
});
$('finish-auction').onclick = () => {
  if (room.status === 'review') openRoomDialog('finish-dialog',renderFinish);
  else if (roomIsHost && canRequestFinish(room)) openRoomDialog('finish-request-dialog');
};
$('request-finish').onclick = async event => {
  const button = event.currentTarget;
  button.disabled = true;
  if (await online.command('finish') && room.status === 'review') openRoomDialog('finish-dialog',renderFinish);
  button.disabled = false;
};
$('confirm-finish').onclick = async event => {
  const button = event.currentTarget;
  button.disabled = true;
  $('finish-dialog').querySelector('[data-room-message]').textContent = '';
  await online.command('confirmFinish',lineupSubmission);
  if ($('finish-dialog').open) renderFinish();
};
$('managers-open').onclick = () => {
  kickTarget = null;
  skipConfirmOpen = false;
  openRoomDialog('managers-dialog',renderManagers);
};
$('speed-pills')?.addEventListener('click', async event => {
  const btn = event.target.closest('[data-speed]');
  if (!btn) return;
  const speed = Number(btn.dataset.speed);
  if (shared()) {
    await online.command('speed',{speed});
  } else if (setSpeed(room,speed,Date.now())) {
    render();
    notify('Auction speed set to ' + speed + '×.');
  }
  if ($('managers-dialog').open) renderManagers();
});
$('host-flow-pause')?.addEventListener('click', () => {
  $('pause').click();
  if ($('managers-dialog').open) renderManagers();
});
$('host-skip-btn')?.addEventListener('click', () => {
  skipConfirmOpen = true;
  renderManagers();
  $('skip-confirm')?.focus();
});
$('skip-cancel')?.addEventListener('click', () => {
  skipConfirmOpen = false;
  renderManagers();
});
$('skip-confirm')?.addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  skipConfirmOpen = false;
  if (shared()) {
    await online.command('skip',{lot:room.lot});
  } else if (!skipLot(room,Date.now())) {
    passed = false;
    drawnLot = null;
    stageLotKey = '';
    lastIntroKey = '';
    nextBot = Date.now() + Math.round(2800 / auctionSpeed(room));
    render();
    notify('Player skipped and returned to a later round.');
  }
  button.disabled = false;
  if ($('managers-dialog').open) renderManagers();
});
$('host-restart-lot')?.addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  if (shared()) {
    await online.command('restartLot',{lot:room.lot});
  } else if (!restartLot(room,Date.now())) {
    passed = false;
    drawnLot = null;
    stageLotKey = '';
    lastIntroKey = '';
    nextBot = Date.now() + Math.round(2800 / auctionSpeed(room));
    sfx.micCue();
    render();
    notify('Lot introduction restarted.');
  }
  button.disabled = false;
  if ($('managers-dialog').open) renderManagers();
});
$('host-next-lot')?.addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  if (shared()) {
    await online.command('nextLot');
  } else if (!nextLot(room,Date.now())) {
    passed = false;
    clearTimeout(saleTimeout);
    clearTimeout(strikeTimeout);
    $('sale-screen').hidden = true;
    nextBot = Date.now() + Math.round(3200 / auctionSpeed(room));
    render();
  }
  button.disabled = false;
  if ($('managers-dialog').open) renderManagers();
});
$('host-end-auction')?.addEventListener('click', () => {
  $('managers-dialog').close();
  if (shared()) {
    $('finish-auction').click();
  } else {
    requestFinish(room,Date.now());
    if (room.status !== 'finished') room.status = 'finished';
    finishResults();
    render();
  }
});
$('guest-player-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const {name,basePrice} = form.elements;
  const button = event.submitter;
  button.disabled = true;
  if (await online.command('addPlayer',{name:name.value,basePrice:Number(basePrice.value)})) {
    form.reset();
    notify('Guest player queued.');
  }
  button.disabled = false;
};
$('kick-cancel').onclick = () => {
  kickTarget = null;
  renderManagers();
};
$('kick-confirm').onclick = async event => {
  const button = event.currentTarget;
  button.disabled = true;
  const target = kickTarget;
  if (target && await online.command('kick',{team:target})) notify(franchiseCodes[target] + ' manager removed.');
  button.disabled = false;
};
$('trades-open').onclick = $('home-trades').onclick = () => openRoomDialog('trades-dialog',renderTrades);
$('trade-form').onchange = syncTradeForm;
$('trade-form').onsubmit = async event => {
  event.preventDefault();
  const {team,take,take2} = event.currentTarget.elements;
  event.submitter.disabled = true;
  if (await online.command('trade',{team:team.value,take:Number(take.value),take2:take2.value ? Number(take2.value) : undefined})) {
    notify('Trade request sent.');
  }
  syncTradeForm();
};
function closeStickerTray() {
  $('sticker-tray').hidden = true;
  $('stickers-open').setAttribute('aria-expanded',false);
  $('sticker-preview').hidden = true;
  $('sticker-file').value = '';
  pendingSticker = null;
}

$('stickers-open').onclick = () => {
  if (!$('sticker-tray').hidden) return closeStickerTray();
  closeGifTray();
  $('sticker-tray').hidden = false;
  $('stickers-open').setAttribute('aria-expanded',true);
};

$('reaction-grid').replaceChildren(...Object.entries(stickers).map(([id,[emoji,label]]) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  button.textContent = emoji;
  button.title = label;
  button.setAttribute('aria-label',label);
  button.onclick = async () => {
    button.disabled = true;
    sendFastChat({sticker:id});
    closeStickerTray();
    button.disabled = false;
  };
  return button;
}));

$('sticker-file').onchange = () => {
  const file = $('sticker-file').files[0];
  pendingSticker = null;
  $('sticker-preview').hidden = true;
  if (!file) return;
  if (file.size > stickerLimit || !['image/png','image/jpeg','image/gif','image/webp'].includes(file.type)) {
    notify('Choose a PNG, JPEG, GIF or WebP sticker under 512 KB.');
    return;
  }
  pendingSticker = file;
  const reader = new FileReader();
  reader.onload = () => {
    if (pendingSticker !== file || $('sticker-tray').hidden) return;
    $('sticker-preview-image').src = reader.result;
    $('sticker-preview').hidden = false;
  };
  reader.readAsDataURL(file);
};

$('send-sticker').onclick = async event => {
  if (!pendingSticker || !shared()) return;
  const button = event.currentTarget;
  button.disabled = true;
  if (await online.command('sticker',pendingSticker)) closeStickerTray();
  button.disabled = false;
};

function closeGifTray() {
  gifRequest?.abort();
  $('gif-tray').hidden = true;
  $('gifs-open').setAttribute('aria-expanded',false);
}

function showGifs(items, status) {
  $('gif-status').textContent = status;
  gifChoices = items;
  $('gif-grid').replaceChildren();
  showMoreGifs();
}

function showMoreGifs() {
  const grid = $('gif-grid');
  const offset = grid.childElementCount;
  grid.append(...gifChoices.slice(offset,offset+18).map(({id,title,preview}) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gif-result';
    button.setAttribute('aria-label','Send ' + title);
    button.title = title;
    const image = document.createElement('img');
    image.src = preview;
    image.alt = '';
    image.referrerPolicy = 'no-referrer';
    image.loading = 'lazy';
    const caption = document.createElement('span');
    caption.textContent = title;
    button.append(image,caption);
    button.onclick = () => {
      const gifStill = separateGifPacks.has(selectedGifCategory) && $('gif-as-picture').checked;
      sendFastChat({gif:id,gifStill});
      closeGifTray();
      $('gifs-open').focus();
    };
    return button;
  }));
  $('gif-more').hidden = grid.childElementCount >= gifChoices.length;
}

function highlightGifCategory(category) {
  selectedGifCategory = category;
  $('gif-picture-option').hidden = !separateGifPacks.has(category);
  $('gif-as-picture').checked = category === 'After Dark';
  for (const button of $('gif-categories').children) {
    button.setAttribute('aria-pressed',button.dataset.category === category);
  }
}

function browseGifs(category = '') {
  gifRequest?.abort();
  $('giphy-query').value = '';
  highlightGifCategory(category);
  showGifs(featuredGifs('',reducedMotion.matches,category),category ? category + ' · Tap to send' : 'Featured GIFs · Tap to send');
}

$('gif-categories').replaceChildren(...['',...gifCategories].map(category => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  button.dataset.category = category;
  button.classList.toggle('gif-mature-pack',separateGifPacks.has(category));
  button.textContent = category || 'All';
  button.onclick = () => browseGifs(category);
  return button;
}));

$('gif-more').onclick = () => {
  const offset = $('gif-grid').childElementCount;
  showMoreGifs();
  $('gif-grid').children[offset]?.focus();
};

$('gifs-open').onclick = () => {
  if (!$('gif-tray').hidden) return closeGifTray();
  closeStickerTray();
  $('gif-tray').hidden = false;
  $('gifs-open').setAttribute('aria-expanded',true);
  $('gif-tray').scrollTop = 0;
  $('gif-categories').scrollLeft = 0;
  browseGifs();
};

$('gif-tray').addEventListener('keydown',event => {
  if (event.key === 'Escape') {
    closeGifTray();
    $('gifs-open').focus();
  }
});

$('giphy-search').onsubmit = async event => {
  event.preventDefault();
  gifRequest?.abort();
  const request = new AbortController();
  gifRequest = request;
  const query = $('giphy-query').value.trim();
  if (separateGifPacks.has(selectedGifCategory)) {
    const matches = featuredGifs(query,reducedMotion.matches,selectedGifCategory);
    return showGifs(matches,matches.length ? 'Tap to send' : 'No matches in ' + selectedGifCategory);
  }
  if (!query) return browseGifs();
  highlightGifCategory('');
  const local = featuredGifs(query,reducedMotion.matches);
  showGifs(local,local.length ? 'Featured matches' : 'Searching…');
  let unavailable = false;
  try {
    gifConfig ??= fetch('/api/gifs',{signal:AbortSignal.timeout(5000)})
      .then(response => response.ok ? response.json() : Promise.reject()).catch(() => {
        gifConfig = null;
        return {};
      });
    const {apiKey} = await gifConfig;
    if (request.signal.aborted) return;
    if (apiKey) {
      const url = new URL('https://api.giphy.com/v1/gifs/search');
      url.search = new URLSearchParams({api_key:apiKey,q:query,limit:'20'});
      const response = await fetch(url,{signal:AbortSignal.any([request.signal,AbortSignal.timeout(6500)])});
      if (!response.ok) throw new Error('GIPHY search unavailable');
      const {data} = await response.json();
      if (request.signal.aborted) return;
      const results = giphySearchResults(data,reducedMotion.matches);
      return showGifs(results,results.length ? 'Tap a GIF to send it' : 'No GIFs found. Try another search.');
    }
  } catch {
    if (request.signal.aborted) return;
    unavailable = true;
  }
  showGifs(local,local.length ? 'Featured matches · Tap to send' : unavailable ?
    'GIPHY search is unavailable. Browse a category.' : 'No featured matches. Try “laugh”, “cat”, or “dance”.');
};

$('chat-form').onsubmit = event => {
  event.preventDefault();
  const input = $('chat-message');
  const message = input.value.trim();
  if (!message || !shared() || !myId) return;
  input.value = '';
  sendFastChat({message});
  input.focus();
};

setInterval(() => {
  if (document.hidden || $('auction-shell').hidden) return;
  if (shared()) {
    if (room.status === 'bidding') renderClock();
    return;
  }
  if (!live || room.status === 'finished') return;
  const now = Date.now();
  if (advance(room,now)) {
    if (room.status === 'result') {
      if (!room.lead) sfx.unsold();
      lotReaction(room.events[0]);
    }
    if (room.status === 'finished') finishResults();
    if (room.status === 'bidding') {
      passed = false;
      nextBot = now + Math.round(3800 / auctionSpeed(room));
    }
    render();
  } else if (room.status === 'bidding' && now >= nextBot) {
    nextBot = now + Math.round((2200 + Math.random()*1800) / auctionSpeed(room));
    if (practiceBid(room,now)) {
      playBidAudio(room.lot,room.price,false);
      render();
    }
  }
  renderClock();
},100);
