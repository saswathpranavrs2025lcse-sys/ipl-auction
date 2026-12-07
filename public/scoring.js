import { currentRatingVersion, currentPool, playerAt, playerCategory, roleGroup, roster, teams, isMock, isClassic, squadLimit, overseasLimit, overseasCount } from './game.js';

import { marketValues } from './market-values.js';
import { recentForm } from './recent-form.js';
import { seasonForm } from './mock-season-form.js';
import { RECENT_IPL_SEASONS, seasonStats, careerStats } from './season-stats.js';

const clamp = (value,min,max) => Math.max(min,Math.min(max,value));
const scale = (value,low,high) => clamp((value - low) / (high - low),0,1);
const playerKey = name => name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g,'');

export function iplMarketPrice(player) {
  return player[7] === 'GUEST' ? null : marketValues[playerKey(player[0])] ?? null;
}

function skills(player, sample = player[6], season = false) {
  if (!sample) return {batting:5,bowling:5,opening:5,middleOrder:5,secondSkill:0};
  const [matches,runs,balls,outs,wickets,legal,conceded] = sample;
  // Small samples start near the role baseline and earn more weight with playing time.
  const average = scale(runs / Math.max(outs,1),12,48);
  const strikeRate = scale(100 * runs / Math.max(balls,1),95,175);
  const production = scale(runs / Math.max(matches,1),5,42);
  const battingImpact = .4 * average + .35 * strikeRate + .25 * production;
  const bowlingImpact = .45 * scale(24 * wickets / Math.max(legal,1),.35,1.65)
    + .4 * scale(6 * conceded / Math.max(legal,1),11.5,6.8)
    + .15 * scale(legal / Math.max(matches,1),4,21);
  const batScore = impact => 4.5 + Math.min(1,balls / (season ? 200 : 650)) * (2 + 7 * impact - 4.5);
  const batting = batScore(battingImpact);
  const opening = batScore(.4 * average + .2 * strikeRate + .4 * production);
  const middleOrder = batScore(.35 * average + .5 * strikeRate + .15 * production);
  const bowling = 4.5 + Math.min(1,legal / (season ? 180 : 500)) * (2 + 7 * bowlingImpact - 4.5);

  const secondSkill = scale(Math.min(batting,bowling),4.5,8) * scale(Math.min(balls,legal),0,season ? 100 : 250);
  return {batting,bowling,opening,middleOrder,secondSkill};
}

function performanceRating(player, {batting,bowling,secondSkill} = skills(player)) {
  switch (roleGroup(player[2])) {
    case 'bowler': return bowling;
    case 'all-rounder': return Math.max(batting,bowling) + secondSkill;
    default: return batting;
  }
}

export function playerRatingParts(player, stats = skills(player), applyAdjustment = true) {
  const market = iplMarketPrice(player);
  const matches = player[6]?.[0];
  const performance = .5 * performanceRating(player,stats);
  // The track record reaches its maximum at 70 matches. Very low samples still get partial credit.
  const trackRecord = matches == null ? .625 : 2.5 * Math.min(1,Math.sqrt(matches / 70));
  // Published prices measure auction demand. Use a provisional baseline when the price is missing.
  const demand = market == null ? .875 : 2.5 * scale(Math.log(market),Math.log(30),Math.log(2000));
  const calculated = performance + trackRecord + demand;
  const total = applyAdjustment && player[7] !== 'GUEST' && playerKey(player[0]) === 'davidwarner' ?
    7.50 : calculated;
  return {performance,trackRecord,demand,adjustment:total - calculated,total,
    provisional:matches == null || market == null};
}

export const playerRating = player => playerRatingParts(player).total;
const seasonSample = player => seasonForm[playerKey(player[0])] ?? null;

function formatOvers(legalBalls) {
  return Math.floor(legalBalls / 6) + '.' + (legalBalls % 6);
}

function tupleToLine(t) {
  if (!t || !t[0]) return null;
  const [matches, inns, runs, balls, outs, hs, hsNo, fifties, hundreds, fours, sixes,
    bowlM, legal, conc, wkts, bestW, bestR, fourW, fiveW] = t;
  const hasBat = inns > 0 || balls > 0;
  const hasBowl = bowlM > 0 || legal > 0;
  return {
    matches,
    bat: hasBat ? {
      matches,
      innings: inns,
      runs,
      balls,
      avg: outs ? (runs / outs).toFixed(2) : (runs > 0 ? '—' : '0.00'),
      sr: balls ? (100 * runs / balls).toFixed(2) : '0.00',
      hs,
      hsNotOut: Boolean(hsNo),
      hsText: hs + (hsNo ? '*' : ''),
      fifties,
      hundreds,
      fours,
      sixes
    } : null,
    bowl: hasBowl ? {
      matches: bowlM,
      overs: formatOvers(legal),
      legalBalls: legal,
      runsConceded: conc,
      wickets: wkts,
      avg: wkts ? (conc / wkts).toFixed(2) : '—',
      econ: legal ? (6 * conc / legal).toFixed(2) : '0.00',
      sr: wkts ? (legal / wkts).toFixed(1) : '—',
      bestWkts: bestW,
      bestRuns: bestR,
      best: bestW > 0 || bowlM > 0 ? `${bestW}/${bestR}` : '—',
      fourWkts: fourW,
      fiveWkts: fiveW
    } : null
  };
}

function mergeTuples(list) {
  const out = new Array(19).fill(0);
  for (const t of list) {
    if (!t) continue;
    for (const i of [0,1,2,3,4,7,8,9,10,11,12,13,14,17,18]) out[i] += t[i];
    if (t[5] > out[5] || (t[5] === out[5] && t[6] > out[6])) {
      out[5] = t[5];
      out[6] = t[6];
    }
    if (t[15] > out[15] || (t[15] === out[15] && (out[15] === 0 || t[16] < out[16]))) {
      out[15] = t[15];
      out[16] = t[16];
    }
  }
  return out;
}

export function threeSeasonBreakdown(player) {
  if (!player || player[7] === 'GUEST') {
    return {
      seasons: RECENT_IPL_SEASONS.map(year => ({ year, participated: false, line: null })),
      combined: null,
      recentTeam: null,
      trend: 'No IPL match records (guest player)',
      hasIPL: false
    };
  }
  const record = seasonStats[playerKey(player[0])];
  const seasons = RECENT_IPL_SEASONS.map(year => {
    const raw = record?.s?.[year] ?? null;
    return { year, participated: Boolean(raw && raw[0] > 0), raw, line: tupleToLine(raw) };
  });
  const active = seasons.filter(s => s.participated);
  const combinedRaw = active.length ? mergeTuples(active.map(s => s.raw)) : null;
  const combined = tupleToLine(combinedRaw);
  let trend = 'No IPL appearances in 2024–2026';
  if (active.length === 1) {
    trend = `Played ${active[0].year} IPL only`;
  } else if (active.length >= 2) {
    const first = active[0];
    const last = active.at(-1);
    const role = roleGroup(player[2]);
    if (role === 'bowler') {
      const w1 = first.raw[14], w2 = last.raw[14];
      trend = w2 > w1 ? `Rising wicket-taking (${first.year}: ${w1} → ${last.year}: ${w2} wkts)`
        : w2 < w1 ? `Dip in wickets (${first.year}: ${w1} → ${last.year}: ${w2} wkts)`
        : `Consistent wickets (${first.year}: ${w1} → ${last.year}: ${w2} wkts)`;
    } else {
      const r1 = first.raw[2], r2 = last.raw[2];
      trend = r2 > r1 ? `Upward scoring trend (${first.year}: ${r1} → ${last.year}: ${r2} runs)`
        : r2 < r1 ? `Lower output recently (${first.year}: ${r1} → ${last.year}: ${r2} runs)`
        : `Steady run output (${first.year}: ${r1} → ${last.year}: ${r2} runs)`;
    }
  }
  return {
    seasons,
    combined,
    recentTeam: record?.t ?? player[8] ?? null,
    trend,
    hasIPL: Boolean(record && (active.length > 0 || careerStats[playerKey(player[0])]))
  };
}

export function careerBreakdown(player) {
  if (!player || player[7] === 'GUEST') return null;
  const raw = careerStats[playerKey(player[0])];
  if (!raw) return null;
  const line = tupleToLine(raw);
  return {
    ...line,
    seasonsPlayed: raw[19] ?? 0,
    recentTeam: seasonStats[playerKey(player[0])]?.t ?? player[8] ?? null
  };
}

function threeSeasonSample(player) {
  if (!player || player[7] === 'GUEST') return null;
  const record = seasonStats[playerKey(player[0])];
  if (!record?.s) return null;
  const rows = RECENT_IPL_SEASONS.map(y => record.s[y]).filter(Boolean);
  if (!rows.length) return null;
  const m = mergeTuples(rows);
  return [m[0], m[2], m[3], m[4], m[14], m[12], m[13]];
}

function careerSample(player) {
  if (!player || player[7] === 'GUEST') return null;
  const raw = careerStats[playerKey(player[0])];
  if (!raw) return player[6] ?? null;
  return [raw[0], raw[2], raw[3], raw[4], raw[14], raw[12], raw[13]];
}

function classicRatingParts(player, stats) {
  const raw = player[7] === 'GUEST' ? null : careerStats[playerKey(player[0])];
  if (!raw) {
    return { performance: 2.5, trackRecord: 0.625, demand: 0.875, adjustment: 0, total: 4.0, provisional: true };
  }
  const [matches, inns, runs, balls, outs,,, fifties, hundreds,,,, legal, conc, wkts,,, fourW, fiveW, seasonsPlayed] = raw;
  const role = roleGroup(player[2]);
  const batAvg = runs / Math.max(outs, 1);
  const batSr = balls ? (100 * runs / balls) : 0;
  const bowlAvg = wkts ? (conc / wkts) : 45;
  const bowlEcon = legal ? (6 * conc / legal) : 11;
  const batScore = 4.5 + Math.min(1, balls / 1800) * (2.5 + 7 * (
    0.35 * scale(batAvg, 15, 45) +
    0.30 * scale(batSr, 105, 165) +
    0.20 * scale(runs, 200, 5500) +
    0.15 * scale(fifties + 2 * hundreds, 1, 45)
  ) - 4.5);
  const bowlScore = 4.5 + Math.min(1, legal / 1400) * (2.5 + 7 * (
    0.40 * scale(wkts, 10, 180) +
    0.35 * scale(bowlEcon, 10.5, 6.7) +
    0.15 * scale(bowlAvg, 40, 19) +
    0.10 * scale(fourW + 2 * fiveW, 0, 6)
  ) - 4.5);
  const dualBonus = scale(Math.min(batScore, bowlScore), 5.0, 8.2) * scale(Math.min(balls, legal), 0, 650);
  const perfBase = role === 'bowler' ? bowlScore : role === 'all-rounder' ? Math.max(batScore, bowlScore) + dualBonus : batScore;
  const performance = 0.55 * perfBase;
  const longevity = 2.5 * (0.6 * Math.min(1, Math.sqrt(matches / 160)) + 0.4 * Math.min(1, seasonsPlayed / 14));
  const impact = 2.0 * (role === 'bowler' ? scale(wkts, 15, 180) : role === 'all-rounder' ? 0.5 * scale(runs, 300, 3000) + 0.5 * scale(wkts, 15, 140) : scale(runs, 400, 5500));
  const total = Math.min(10, performance + longevity + impact);
  return { performance, trackRecord: longevity, demand: impact, adjustment: 0, total, provisional: matches < 10 };
}

const roomSkills = (room,player) => {
  if (isMock(room)) return skills(player,seasonSample(player),true);
  if (isClassic(room)) return skills(player,careerSample(player),false);
  if (room?.pool === currentPool && room?.status !== 'finished') {
    const sample3 = threeSeasonSample(player);
    if (sample3) return skills(player,sample3,false);
  }
  return skills(player);
};

export function roomPlayerRatingParts(room,player,stats = roomSkills(room,player)) {
  if (isMock(room)) {
    const sample = seasonSample(player);
    const performance = performanceRating(player,stats);
    return {performance,total:performance,provisional:(sample?.[0] ?? 0) < 4};
  }
  if (isClassic(room)) {
    return classicRatingParts(player,stats);
  }
  if (room?.pool === currentPool && room?.status !== 'finished') {
    const sample3 = threeSeasonSample(player);
    if (sample3) {
      return playerRatingParts([player[0],player[1],player[2],player[3],player[4],player[5],sample3,player[7],player[8]],stats,true);
    }
  }
  return playerRatingParts(player,stats,room.status !== 'finished' || room.ratingVersion === currentRatingVersion);
}

export function mockStatSummary(player) {
  const sample = seasonSample(player);
  return sample ? 'IPL 2026 · ' + statSummary(player,sample) : 'No matched IPL 2026 appearances';
}

export function statSummary(player,stats = player[6]) {
  if (!stats) return 'No matched IPL stats';
  const [matches,runs,balls,outs,wickets,legal,conceded] = stats;
  const performance = [];
  if (balls) performance.push(runs + ' runs' + (outs ? ' · Avg ' + (runs/outs).toFixed(1) : '') + ' · SR ' + (100*runs/balls).toFixed(1));
  if (legal) performance.push(wickets + ' wkts · Econ ' + (6*conceded/legal).toFixed(1));
  return [matches + (matches === 1 ? ' match' : ' matches'),...performance].join(' · ');
}

export function recentStatSummary(player) {
  const sample = player[7] === 'GUEST' ? null : recentForm[playerKey(player[0])];
  if (!sample) return 'Recent IPL form unavailable';
  const [start,end,matches,runs,balls,outs,wickets,legal,conceded] = sample;
  const stats = [(matches === 1 ? '1 match' : 'Last ' + matches + ' matches'),
    start === end ? end : start + ' to ' + end];
  if (balls) stats.push(runs + ' runs' + (outs ? ' · Avg ' + (runs/outs).toFixed(1) : ' · No dismissals') +
    ' · SR ' + (100*runs/balls).toFixed(1));
  if (legal) stats.push(wickets + ' wkts · Econ ' + (6*conceded/legal).toFixed(1));
  if (!balls && !legal) stats.push('No batting or bowling figures');
  return 'Recent IPL · ' + stats.join(' · ');
}

// Marquee and common all-rounder listings may omit a bowling style.
const pace = new Set(['Jasprit Bumrah','Hardik Pandya','Shivam Dube','Mitchell Marsh','Marcus Stoinis',
  'Sam Curran','Romario Shepherd','Corbin Bosch','Marco Jansen','Azmatullah Omarzai','Jason Holder',
  'Jamie Overton','Nitish Kumar Reddy','Venkatesh Iyer','Ramandeep Singh','Andre Russell','Kieron Pollard',
  'Dwayne Bravo','Cameron Green','Ben Stokes','Pat Cummins','Shardul Thakur','David Willey',
  'Daniel Sams','Arshad Khan','Vijay Shankar','Kyle Mayers','Shane Watson','Jacques Kallis',
  'Irfan Pathan','Albie Morkel','Chris Morris','James Faulkner','Moises Henriques','Rajat Bhatia',
  'Stuart Binny','Dwayne Smith','Daniel Christian','Thisara Perera','Lasith Malinga','Dale Steyn',
  'Zaheer Khan','Ashish Nehra','Morne Morkel','Mitchell Starc','Mitchell Johnson','Brett Lee']);
const spin = new Set(['Rashid Khan','Ravindra Jadeja','Axar Patel','Washington Sundar','Sunil Narine',
  'Abhishek Sharma','Liam Livingstone','Krunal Pandya','Shahbaz Ahmed','Riyan Parag','Shahrukh Khan',
  'Will Jacks','Mitchell Santner','Kamindu Mendis','Matthew Short','Anukul Roy','Harpreet Brar','Glenn Maxwell',
  'Ravichandran Ashwin','Wanindu Hasaranga','Moeen Ali','Aiden Markram','Sikandar Raza','Harsh Dubey',
  'Krishnappa Gowtham','Vipraj Nigam','Mohammad Nabi','Lalit Yadav','Deepak Hooda','Rachin Ravindra',
  'Shakib Al Hasan','JP Duminy','Yuvraj Singh','Andrew Symonds','Tillakaratne Dilshan','Sanath Jayasuriya',
  'Kedar Jadhav','David Hussey','Johan Botha','Shane Warne','Muttiah Muralitharan','Anil Kumble',
  'Harbhajan Singh','Amit Mishra','Piyush Chawla','Imran Tahir','Pragyan Ojha']);

export function bowlingStyle(player) {
  const category = (playerCategory(player) + ' ' + player[2]).toLowerCase();
  if (category.includes('fast') || pace.has(player[0])) return 'pace';
  if (category.includes('spin') || spin.has(player[0])) return 'spin';
  return '';
}

function evaluate(entries, selection) {
  const batting = entries.filter(entry => entry.role !== 'bowler').sort((a,b) => b.opening-a.opening);
  const bowling = entries.filter(entry => entry.role === 'bowler' || entry.role === 'all-rounder')
    .sort((a,b) => b.bowling-a.bowling);
  const keeper = batting.filter(entry => entry.role === 'keeper').sort((a,b) => b.batting-a.batting)[0];
  const overseas = entries.filter(({player}) => player[1] !== 'India').length;
  const impact = selection?.impact;
  const rated = impact ? [...entries,impact] : entries;
  const playerPoints = rated.reduce((sum,entry) => sum + entry.rating.total,0) * .6 / (selection ? 12 : 11);
  const notes = [];
  if (entries.length < 11) notes.push('Needs ' + (11-entries.length) + ' more to field an XI');
  if (!keeper) notes.push('No wicketkeeper');
  if (bowling.length < 5) notes.push('Needs at least five bowling options');
  if (batting.length < 4) notes.push('Needs at least four batting options');
  if (overseas > 4) notes.push('Exceeds four overseas players');

  if (selection) {
    if (!impact) notes.push('Needs a separate Impact Player');
    if (impact && impact.player[1] !== 'India' && overseas >= 4) notes.push('The Impact Player must be Indian with four overseas players in the XI');
    if (entries.slice(0,2).some(entry => entry.role === 'bowler')) notes.push('Select batting options at both opening positions');
  }
  const top = selection ? entries.slice(0,2) : batting.slice(0,3);
  const remainingBatters = batting.slice(3).sort((a,b) => b.middleOrder-a.middleOrder);
  const middle = selection ? entries.slice(2,6) : remainingBatters.slice(0,3);
  const depth = selection ? entries.slice(6,8) : remainingBatters.slice(3,5);
  const attack = bowling.slice(0,5);
  const styles = new Set(attack.map(entry => entry.style).filter(Boolean));
  const strength = (group,stat,size) => group.reduce((sum,entry) => sum +
    (selection && stat !== 'bowling' && entry.role === 'bowler' ? 0 : entry[stat]),0) / (size * 10);
  const attackMax = selection ? .8 : 1.2;
  // Component maxima add up to four, keeping the public 60/40 split exact.
  const compositionParts = [
    ['Wicketkeeper',keeper ? .4 : 0,.4],
    ['Top order',.8 * strength(top,'opening',selection ? 2 : 3),.8],
    ['Middle order',.6 * strength(middle,'middleOrder',selection ? 4 : 3),.6],
    ['Batting depth',.4 * strength(depth,'batting',2),.4],
    ['Five bowling options',attackMax * strength(attack,'bowling',5),attackMax],
    ['Pace and spin',.2 * styles.size,.4],
    ['Overseas limit',overseas <= 4 && entries.length === 11 ? .2 : 0,.2]
  ];
  if (selection) {
    const impactStrength = impact ? performanceRating(impact.player,impact) / 10 : 0;
    compositionParts.push(['Impact Player',.4 * impactStrength,.4]);
  }
  const composition = compositionParts.reduce((sum,[,points]) => sum+points,0);
  const order = [...top,...middle,...depth];
  const positions = selection ? entries : [...order,...entries.filter(entry => !order.includes(entry))
    .sort((a,b) => b.batting-a.batting)];
  return {entries:positions,impact,attack,keeper,overseas,notes,valid:!notes.length,
    playerPoints,composition,compositionParts,score:playerPoints+composition};
}

function squadEntries(room,team) {
  return roster(room,team).map(entry => {
    const player = playerAt(room,entry.lot);
    const stats = roomSkills(room,player);
    return {...entry,player,role:roleGroup(player[2]),style:bowlingStyle(player),...stats,
      rating:roomPlayerRatingParts(room,player,stats)};
  });
}

export function selectedXI(room,team,lineup) {
  const byLot = new Map(squadEntries(room,team).map(entry => [entry.lot,entry]));
  const entries = lineup.order.map(lot => byLot.get(lot)).filter(Boolean);
  return evaluate(entries,{impact:byLot.get(lineup.impact)});
}

export function bestXI(room,team) {
  const pool = squadEntries(room,team);
  let best;
  const size = Math.min(pool.length,11);
  function choose(index,chosen) {
    if (chosen.length === size) {
      const result = evaluate(chosen);
      if (!best || (result.valid && !best.valid) || (result.valid === best.valid && result.score > best.score)) best = result;
      return;
    }
    for (let i=index;i<=pool.length-(size-chosen.length);i++) choose(i+1,[...chosen,pool[i]]);
  }
  choose(0,[]);
  return best;
}

export function finalStandings(room) {
  if (room.status !== 'finished') return [];
  const ids = room.mode === 'online' ? Object.keys(room.seats) : teams.map(([id]) => id);
  let rank = 0;
  return ids.map(id => {
    const lineup = room.lineups?.[id];
    return {id,...(lineup ? selectedXI(room,id,lineup) : bestXI(room,id))};
  })
    .sort((a,b) => Number(b.valid)-Number(a.valid) || b.score-a.score ||
      b.composition-a.composition || a.id.localeCompare(b.id))
    .map(result => ({...result,rank:result.valid ? ++rank : null}));
}

export function auctionHighlights(room) {
  let highest = null;
  let best = null;
  for (const entry of room.results) {
    if (!entry.team || entry.retained) continue;
    const player = playerAt(room,entry.lot);
    const value = performanceRating(player,roomSkills(room,player)) / Math.sqrt(entry.price / 100);
    const result = {...entry,player,value};
    if (!highest || entry.price > highest.price) highest = result;
    if ((isMock(room) ? seasonSample(player) : player[6]) && (!best || value > best.value)) best = result;
  }
  if (room.lead && room.status !== 'finished' && (!highest || room.price > highest.price)) {
    highest = {team:room.lead,price:room.price,player:playerAt(room),live:true};
  }
  return {highest,best};
}

export function teamCombinationAnalysis(room, team) {
  const entries = squadEntries(room, team);
  const limit = squadLimit(room);
  const osCap = overseasLimit(room) ?? 4;
  const keepers = entries.filter(e => e.role === 'keeper');
  const batters = entries.filter(e => e.role !== 'bowler');
  const allRounders = entries.filter(e => e.role === 'all-rounder');
  const paceBowlers = entries.filter(e => e.style === 'pace');
  const spinBowlers = entries.filter(e => e.style === 'spin');
  const indianCount = entries.filter(e => e.player[1] === 'India').length;
  const overseas = entries.length - indianCount;
  const openers = batters.filter(e => e.opening >= 6.4);
  const middle = batters.filter(e => e.middleOrder >= 6.4);
  const finishers = entries.filter(e => (e.role === 'all-rounder' || e.role === 'keeper' || e.role === 'batter') && e.middleOrder >= 6.6);
  const deathBowlers = paceBowlers.filter(e => e.bowling >= 6.4);
  const powerplayBowlers = entries.filter(e => (e.style === 'pace' || e.style === 'spin') && e.bowling >= 6.2);
  const xi = entries.length >= 11 ? bestXI(room, team) : null;

  const statusFor = (count, goodAt, solidAt, criticalZero = false) =>
    count >= goodAt ? 'Strong' : count >= solidAt ? 'Solid' : (criticalZero && count === 0) ? 'Critical gap' : 'Needs depth';

  const dimensions = [
    { label: 'Opening strength', status: statusFor(openers.length, 3, 2, true), detail: `${openers.length} top-order option(s)` },
    { label: 'Middle-order strength', status: statusFor(middle.length, 3, 2), detail: `${middle.length} middle-order batter(s)` },
    { label: 'Finishing ability', status: statusFor(finishers.length, 3, 2), detail: `${finishers.length} late-overs hitter(s)` },
    { label: 'Wicketkeeping depth', status: statusFor(keepers.length, 2, 1, true), detail: keepers.length ? `${keepers.length} keeper(s) signed` : 'No specialist wicketkeeper yet' },
    { label: 'Fast bowling', status: statusFor(paceBowlers.length, 4, 2, true), detail: `${paceBowlers.length} pace option(s)` },
    { label: 'Spin bowling', status: statusFor(spinBowlers.length, 3, 2), detail: `${spinBowlers.length} spin option(s)` },
    { label: 'Powerplay bowling', status: statusFor(powerplayBowlers.length, 3, 2), detail: `${powerplayBowlers.length} new-ball option(s)` },
    { label: 'Death bowling', status: statusFor(deathBowlers.length, 2, 1), detail: `${deathBowlers.length} death-overs pacer(s)` },
    { label: 'All-rounder balance', status: statusFor(allRounders.length, 3, 2), detail: `${allRounders.length} all-rounder(s)` },
    { label: 'Indian / overseas balance', status: overseas > osCap ? 'Critical gap' : indianCount >= Math.max(4, entries.length - osCap) ? 'Strong' : 'Solid', detail: `${indianCount} IND · ${overseas} Overseas` },
    { label: 'Backup options', status: statusFor(Math.max(0, entries.length - 11), 3, 1), detail: `${Math.max(0, entries.length - 11)} bench cover (${Math.max(0, limit - entries.length)} slots open)` },
    { label: 'Playing XI readiness', status: xi?.valid ? 'Strong' : entries.length >= 11 ? 'Needs depth' : 'Critical gap', detail: xi?.valid ? 'Eligible 11 ready' : xi?.notes?.[0] ?? `Need ${Math.max(0, 12 - entries.length)} more for XI + Impact` }
  ];

  const critical = dimensions.filter(d => d.status === 'Critical gap').map(d => d.label);
  const summary = critical.length ? `Priority needs: ${critical.slice(0, 3).join(', ')}` : 'Well-balanced squad structure';
  return { dimensions, summary, xiValid: Boolean(xi?.valid) };
}

export function playerTeamFit(room, team, player) {
  if (!player || !team) return { label: 'Optional purchase', reason: 'Scouting fit unavailable' };
  const entries = squadEntries(room, team);
  const limit = squadLimit(room);
  if (entries.length >= limit) return { label: 'Low priority', reason: 'Your squad slots are full.' };

  const osLimit = overseasLimit(room);
  const osCount = overseasCount(room, team);
  const isOverseas = player[1] !== 'India';
  if (osLimit != null && isOverseas && osCount >= osLimit) {
    return { label: 'Low priority', reason: 'Your overseas slots are full.' };
  }

  const role = roleGroup(player[2]);
  const style = bowlingStyle(player);
  const keepers = entries.filter(e => e.role === 'keeper').length;
  const bowlers = entries.filter(e => e.role === 'bowler' || e.role === 'all-rounder').length;
  const batters = entries.filter(e => e.role !== 'bowler').length;
  const paceCount = entries.filter(e => e.style === 'pace').length;
  const spinCount = entries.filter(e => e.style === 'spin').length;
  const allRounders = entries.filter(e => e.role === 'all-rounder').length;

  const stats = roomSkills(room, player);
  const quality = roomPlayerRatingParts(room, player, stats).total;
  const slotsLeft = limit - entries.length;
  const lateAuctionTight = slotsLeft <= 3;

  // Critical squad requirements first
  if (role === 'keeper' && keepers === 0) {
    return { label: 'Critical squad requirement', reason: 'Your squad currently has no specialist wicketkeeper.' };
  }
  if ((role === 'bowler' || role === 'all-rounder') && bowlers < 5 && slotsLeft <= (5 - bowlers) + 1) {
    return { label: 'Critical squad requirement', reason: `Need ${5 - bowlers} more bowling option(s) to complete a legal attack.` };
  }
  if (role !== 'bowler' && batters < 4 && slotsLeft <= (4 - batters) + 1) {
    return { label: 'Critical squad requirement', reason: `Need ${4 - batters} more batting option(s) for XI eligibility.` };
  }
  if (style === 'pace' && paceCount === 0 && entries.length >= 4) {
    return { label: 'Critical squad requirement', reason: 'Adds essential pace bowling depth to your attack.' };
  }
  if (style === 'spin' && spinCount === 0 && entries.length >= 5) {
    return { label: 'Critical squad requirement', reason: 'Addresses missing spin bowling variety.' };
  }

  // Fit reasons & internal quality evaluation (never exposing numbers)
  const fillsRoleNeed =
    (role === 'keeper' && keepers < 2) ||
    (role === 'all-rounder' && allRounders < 3) ||
    (style === 'pace' && paceCount < 4) ||
    (style === 'spin' && spinCount < 2) ||
    (role === 'batter' && batters < 6);

  if (isOverseas && osCount >= 4 && !isMock(room)) {
    return quality >= 7.2
      ? { label: 'Optional purchase', reason: 'Strong overseas talent, though 4+ overseas starters already compete for XI spots.' }
      : { label: 'Low priority', reason: 'Exceeds 4 overseas starters; consider Indian depth first.' };
  }

  if (fillsRoleNeed && quality >= 6.8) {
    const detail = role === 'all-rounder' ? 'Strengthens all-rounder balance and batting/bowling flexibility.'
      : style === 'pace' ? 'Upgrades fast-bowling and death-overs depth.'
      : style === 'spin' ? 'Bolsters middle-overs spin control.'
      : role === 'keeper' ? 'Provides specialist wicketkeeping cover and batting depth.'
      : 'Adds proven top/middle-order batting strength.';
    return { label: 'Excellent team fit', reason: detail };
  }

  if (fillsRoleNeed || quality >= 6.5) {
    return {
      label: 'Good team fit',
      reason: fillsRoleNeed ? 'Fills a useful squad depth role at your table.' : 'High-impact addition that upgrades your playing XI.'
    };
  }

  if (lateAuctionTight && !fillsRoleNeed) {
    return { label: 'Low priority', reason: 'Limited slots left; this role is already well covered.' };
  }

  return quality >= 5.5
    ? { label: 'Optional purchase', reason: 'Useful squad backup if secured near base price.' }
    : { label: 'Low priority', reason: 'Depth option only; your core combination already covers this role.' };
}
