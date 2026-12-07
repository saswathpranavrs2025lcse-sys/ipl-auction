import { currentRatingVersion, playerAt, playerCategory, roleGroup, roster, teams, isMock } from './game.js';

import { marketValues } from './market-values.js';
import { recentForm } from './recent-form.js';
import { seasonForm } from './mock-season-form.js';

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
const roomSkills = (room,player) => isMock(room) ? skills(player,seasonSample(player),true) : skills(player);

export function roomPlayerRatingParts(room,player,stats = roomSkills(room,player)) {
  if (isMock(room)) {
    const sample = seasonSample(player);
    const performance = performanceRating(player,stats);
    return {performance,total:performance,provisional:(sample?.[0] ?? 0) < 4};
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
  'Daniel Sams','Arshad Khan','Vijay Shankar','Kyle Mayers']);
const spin = new Set(['Rashid Khan','Ravindra Jadeja','Axar Patel','Washington Sundar','Sunil Narine',
  'Abhishek Sharma','Liam Livingstone','Krunal Pandya','Shahbaz Ahmed','Riyan Parag','Shahrukh Khan',
  'Will Jacks','Mitchell Santner','Kamindu Mendis','Matthew Short','Anukul Roy','Harpreet Brar','Glenn Maxwell',
  'Ravichandran Ashwin','Wanindu Hasaranga','Moeen Ali','Aiden Markram','Sikandar Raza','Harsh Dubey',
  'Krishnappa Gowtham','Vipraj Nigam','Mohammad Nabi','Lalit Yadav','Deepak Hooda','Rachin Ravindra']);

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
