import assert from 'node:assert/strict';
import { localDatabase } from './database.mjs';
import worker from '../dist/server/index.js';
import { redisStore } from '../server/redis-store.js';
import { handleRequest } from '../server/handler.js';
import { advance, auctionSpeed, balance, bidExtension, classicFormat, lotCount, makeRoom, nextBid, nextLot, overseasCount, overseasLimit, playerAt, players, restartLot, roster, setSpeed, skipLot, squadLimit, teams, currentPool, currentRatingVersion, bid as placeBid } from '../public/game.js';
import { classicPlayers } from '../public/classic-players.js';

import { gifCategories, featuredGifs, giphySearchResults } from '../public/gifs.js';
import { bestXI, selectedXI, finalStandings, auctionHighlights, careerBreakdown, playerRating, playerRatingParts, playerTeamFit, iplMarketPrice, recentStatSummary, roomPlayerRatingParts, teamCombinationAnalysis, threeSeasonBreakdown } from '../public/scoring.js';

import { mockFormat } from '../public/mock-auction.js';

const origin = 'http://localhost:4173';
const env = {DB:localDatabase(),GUEST_SESSION_KEY:'local-integration-test-key'};
function call(path,{data, cookie, siteOrigin=origin}={}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (data !== undefined) Object.assign(headers,{Origin:siteOrigin,'Content-Type':'application/json'});
  return worker.fetch(new Request(origin+path,{
    method:data === undefined ? 'GET' : 'POST',
    headers,
    body:data === undefined ? undefined : JSON.stringify(data)
  }),env);
}
assert.match(await (await call('/')).text(),/Create or join a room/);
async function guest() {
  const response = await call('/api/me');
  assert.deepEqual(await response.json(),{ready:true});
  return response.headers.getSetCookie()[0].split(';',1)[0];
}
const host = await guest();
const friend = await guest();
const outsider = await guest();
const guestCookie = friend;
assert.notEqual(host,guestCookie);
assert.equal((await call('/api/rooms',{cookie:host,data:{team:'CHE'}})).status,400);

const created = await call('/api/rooms',{cookie:host,data:{team:'CHE',name:'Host'}});
assert.equal(created.status,201);
let {room} = await created.json();
assert.match(room.code,/^\d{6}$/);
assert.equal(room.status,'waiting');
assert.equal(room.settings.seconds,10);
for (const key of ['owner','members','order']) assert.ok(!(key in room));
const lobbyOrder = room.upcoming.map(({player}) => player[0]);
assert.equal(lobbyOrder.length,180);
assert.equal(new Set(lobbyOrder).size,180);
assert.deepEqual([...lobbyOrder].sort(),players.map(([name]) => name).sort());
assert.deepEqual(room.upcoming.map(({player}) => player[5]),players.map(player => player[5]));
const path = '/api/rooms/' + room.code;
assert.equal((await call(path,{cookie:outsider})).status,403);
assert.equal((await call(path+'/start',{cookie:host,data:{}})).status,409);
assert.equal((await call(path+'/join',{cookie:guestCookie,data:{team:'CHE',name:'Guest'}})).status,409);
assert.equal((await call(path+'/join',{cookie:guestCookie,data:{team:'MUM',name:'Guest'}})).status,200);
const settings = {seconds:10,purse:8000,squad:13,mystery:true,bonus:true};
assert.equal((await call(path+'/settings',{cookie:guestCookie,data:settings})).status,403);
assert.equal((await call(path+'/settings',{cookie:host,data:{...settings,squad:12}})).status,400);
assert.equal((await call(path+'/settings',{cookie:host,data:settings})).status,200);
assert.equal((await call(path+'/spectate',{cookie:outsider,data:{}})).status,409);
assert.equal(squadLimit({settings:{squad:14}}),14);
assert.equal((await call(path+'/chat',{cookie:guestCookie,data:{message:'Ready!'},siteOrigin:'https://unrelated.invalid'})).status,403);
assert.equal((await call(path+'/chat',{cookie:guestCookie,data:{message:'Ready!'}})).status,200);
const reaction = await call(path+'/chat',{cookie:host,data:{sticker:'laugh'}});
assert.equal(reaction.status,200);
assert.equal((await reaction.json()).room.chat.at(-1).sticker,'laugh');
const current = await (await call(path,{cookie:host})).json();
assert.ok(current.room.chat.some(entry => entry.message === 'Ready!'));
const localMessage = {message:'Another message',clientId:crypto.randomUUID()};
const compact = await (await call(path+'/chat',{cookie:guestCookie,data:localMessage})).json();
assert.deepEqual(Object.keys(compact),['entry']);
assert.equal(compact.entry.message,localMessage.message);
assert.equal(compact.entry.clientId,localMessage.clientId);
assert.deepEqual(await (await call(path+'/chat',{cookie:guestCookie,data:localMessage})).json(),compact);
for (const message of ['Third message','Fourth message']) {
  assert.equal((await call(path+'/chat',{cookie:guestCookie,data:{message}})).status,200);
}
assert.equal((await call(path+'/chat',{cookie:guestCookie,data:{message:'Too many'}})).status,429);
const started=await (await call(path+'/start',{cookie:host,data:{}})).json();
assert.equal(started.room.settings.seconds,10);
assert.equal(started.room.settings.squad,13);
assert.equal(started.room.status,'bidding');
assert.deepEqual([playerAt(started.room)[0],...started.room.upcoming.map(({player}) => player[0])],lobbyOrder);
const startedForGuest = (await (await call(path,{cookie:guestCookie})).json()).room;
assert.deepEqual(startedForGuest.upcoming,started.room.upcoming);
const watching = path+'?since='+started.room.revision;
const unchanged = await (await call(watching,{cookie:guestCookie})).json();
assert.equal(unchanged.unchanged,true);
assert.equal(unchanged.revision,started.room.revision);
assert.equal(typeof unchanged.serverNow,'number');
assert.equal((await call(watching,{cookie:outsider})).status,403);
const bid = {lot:0,amount:nextBid(started.room)};
const bids = await Promise.all([call(path+'/bid',{cookie:host,data:bid}),call(path+'/bid',{cookie:guestCookie,data:bid})]);
assert.deepEqual(bids.map(response => response.status).sort(),[200,409]);
const acceptedBid = await bids.find(response => response.ok).json();
assert.ok(acceptedBid.room.deadline >= started.room.deadline);
assert.ok(acceptedBid.room.deadline <= acceptedBid.serverNow+10000);
const updated = await (await call(watching,{cookie:guestCookie})).json();
assert.equal(updated.room.revision,acceptedBid.room.revision);
assert.equal(updated.room.deadline,acceptedBid.room.deadline);
assert.equal(updated.room.lead,acceptedBid.room.lead);
assert.equal((await call(path+'/pause',{cookie:guestCookie,data:{}})).status,403);
assert.equal((await (await call(path+'/pause',{cookie:host,data:{}})).json()).room.status,'paused');
assert.equal((await (await call(path+'/resume',{cookie:host,data:{}})).json()).room.status,'bidding');

const record = await env.DB.prepare('SELECT state FROM rooms WHERE code = ?').bind(room.code).first();
const internal = JSON.parse(record.state);
internal.lot = internal.order.findIndex(index => players[index][6]);
internal.lead = 'CHE';
internal.price = 250;
internal.deadline = Date.now()+5000;
await env.DB.prepare('UPDATE rooms SET state = ? WHERE code = ?').bind(JSON.stringify(internal),room.code).run();
room = (await (await call(path,{cookie:guestCookie})).json()).room;
assert.deepEqual(playerAt(room),players[internal.order[internal.lot]]);
assert.equal(typeof room.base,'number');
internal.deadline = Date.now()-100;
await env.DB.prepare('UPDATE rooms SET state = ? WHERE code = ?').bind(JSON.stringify(internal),room.code).run();
room = (await (await call(path+'?since='+internal.revision,{cookie:guestCookie})).json()).room;
assert.equal(room.status,'result');
assert.ok(playerAt(room));
assert.equal(room.results.at(-1).team,'CHE');
const resumed = await (await call(path+'/lookup',{cookie:guestCookie})).json();
assert.equal(resumed.room.code,room.code);
assert.equal(resumed.team,'MUM');
const tampered = host.slice(0,-2) + (host.at(-2) === 'A' ? 'B' : 'A') + host.at(-1);
assert.equal((await call(path,{cookie:tampered})).status,403);

const full = await (await call('/api/rooms',{cookie:host,data:{team:'CHE',name:'Host'}})).json();
const joinPath = '/api/rooms/' + full.room.code + '/join';
for (const [team] of teams.slice(1)) {
  const cookie = await guest();
  assert.equal((await call(joinPath,{cookie,data:{team,name:'Player '+team}})).status,200);
}
assert.equal((await call(joinPath,{cookie:outsider,data:{team:'CHE',name:'Eleventh player'}})).status,409);
const fullState = await (await call('/api/rooms/'+full.room.code,{cookie:host})).json();
assert.equal(Object.keys(fullState.room.seats).length,10);
assert.equal(lotCount(room),180);
for (let set=1;set<=18;set++) {
  const label = 'Set ' + String(set).padStart(2,'0');
  const group = players.filter(player => player[5] === label);
  assert.equal(group.length,10);
  const expected = [{BAT:7,WK:3},{AR:10},{FAST:7,SPIN:3}][(set-1)%3];
  for (const [role,count] of Object.entries(expected)) assert.equal(group.filter(player => player[7] === role).length,count);
  if (set > 3) {
    for (const role of Object.keys(expected)) {
      const earlier = players.filter(player => player[5] === 'Set '+String(set-3).padStart(2,'0') && player[7] === role);
      assert.ok(Math.max(...group.filter(player => player[7] === role).map(playerRating)) <= Math.min(...earlier.map(playerRating)));
    }
  }
}
assert.equal(started.room.pool,currentPool);
assert.notDeepEqual(full.room.upcoming.slice(0,10).map(({player}) => player[0]),lobbyOrder.slice(0,10));
assert.deepEqual(fullState.room.upcoming,full.room.upcoming);
const fullPath = '/api/rooms/'+full.room.code;
const spectatorLookup = await (await call(fullPath+'/lookup',{cookie:outsider})).json();
assert.equal(spectatorLookup.canSpectate,true);
const viewer = await (await call(fullPath+'/spectate',{cookie:outsider,data:{}})).json();
assert.equal(viewer.spectator,true);
assert.equal(viewer.team,null);
assert.equal(viewer.room.spectators,undefined);
for (const command of ['chat','bid','trade','confirmFinish','kick']) {
  assert.equal((await call(fullPath+'/'+command,{cookie:outsider,data:{}})).status,403);
}
const fullRecord = await env.DB.prepare('SELECT state FROM rooms WHERE code = ?').bind(full.room.code).first();
const previouslyShuffled = JSON.parse(fullRecord.state);
previouslyShuffled.order.push(...previouslyShuffled.order.splice(0,10));
await env.DB.prepare('UPDATE rooms SET state = ? WHERE code = ?').bind(JSON.stringify(previouslyShuffled),full.room.code).run();
const regrouped = (await (await call(fullPath,{cookie:host})).json()).room;
assert.deepEqual(regrouped.upcoming,full.room.upcoming);
const regroupedStart = (await (await call(fullPath+'/start',{cookie:host,data:{}})).json()).room;
assert.deepEqual([playerAt(regroupedStart),...regroupedStart.upcoming.map(({player}) => player)],
  full.room.upcoming.map(({player}) => player));
const lateViewer = await guest();
assert.equal((await (await call(fullPath+'/lookup',{cookie:lateViewer})).json()).canSpectate,true);
assert.equal((await (await call(fullPath+'/spectate',{cookie:lateViewer,data:{}})).json()).room.status,'bidding');
assert.equal((await (await call(fullPath,{cookie:outsider})).json()).spectator,true);


assert.ok(players.every(player => player[6]?.[0] > 0 && !player[7].startsWith('U')));
assert.equal(new Set(players.map(player => player[0])).size,180);
const clockRoom = makeRoom('900902','practice','CHE','Host',10000);
assert.equal(new Set(clockRoom.order).size,players.length);
assert.deepEqual(clockRoom.order.map(index => players[index][5]),players.map(player => player[5]));
assert.equal(playerAt(clockRoom),players[clockRoom.order[0]]);
const originalDeadline = clockRoom.deadline;
assert.equal(originalDeadline,20000);
const eightSecondsLeft = originalDeadline - 8000;
assert.equal(placeBid(clockRoom,'CHE',nextBid(clockRoom),eightSecondsLeft),undefined);
assert.equal(clockRoom.deadline-eightSecondsLeft,10000);
assert.match(placeBid(clockRoom,'CHE',nextBid(clockRoom),eightSecondsLeft),/already leads/);
assert.equal(clockRoom.deadline,eightSecondsLeft+10000);
const lateBidAt = clockRoom.deadline-1;
assert.equal(placeBid(clockRoom,'MUM',nextBid(clockRoom),lateBidAt),undefined);
assert.equal(clockRoom.deadline,lateBidAt+5001);
assert.match(placeBid(clockRoom,'CHE',nextBid(clockRoom),clockRoom.deadline),/closed/);
assert.equal(clockRoom.deadline,lateBidAt+5001);
const closeAt = clockRoom.deadline;
assert.equal(advance(clockRoom,closeAt),true);
assert.equal(clockRoom.nextAt,closeAt+4200);
assert.equal(advance(clockRoom,closeAt+4199),false);
assert.equal(advance(clockRoom,closeAt+4200),true);
assert.equal(clockRoom.status,'bidding');
assert.equal(clockRoom.deadline,closeAt+4200+10000);
const unsoldRoom = makeRoom('900903','practice','CHE','Host',10000);
advance(unsoldRoom,20000);
assert.equal(unsoldRoom.nextAt,24200);
assert.equal(advance(unsoldRoom,24200),true);
assert.equal(unsoldRoom.lot,1);
const [featured] = featuredGifs('kohli cricket');
assert.ok(featured.id && featured.preview.endsWith('200w.webp'));
assert.ok(featuredGifs().length >= 80);
assert.ok(featuredGifs('cat',false,'Animals').length >= 3);
for (const term of ['dance','pokemon','birthday','vadivelu','gaming','money']) assert.ok(featuredGifs(term).length,term);
assert.ok(gifCategories.every(category => featuredGifs('',false,category).length > 0));
assert.equal(featuredGifs('kohli',false,'Animals').length,0);
assert.deepEqual(featuredGifs('no matching gif'),[]);
const darkPicks = featuredGifs('',false,'Dark Humor');
const afterDark = featuredGifs('',false,'After Dark');
assert.ok(darkPicks.some(({title}) => title === 'Coffin dance'));
assert.ok(afterDark.some(({title}) => title.includes('wink')));
assert.equal(featuredGifs('coffin').length,0);
assert.ok(featuredGifs('coffin',false,'Dark Humor').length);
const remotePreview = 'https://media1.giphy.com/media/' + featured.id + '/200w.webp?cid=test';
assert.deepEqual(giphySearchResults([{id:featured.id,title:'Cricket',
  images:{fixed_width:{webp:remotePreview}}}]),[{id:featured.id,title:'Cricket',preview:remotePreview}]);
assert.deepEqual(giphySearchResults([{id:featured.id,images:{fixed_width:{url:'https://example.test/gif'}}}]),[]);
assert.deepEqual(await (await call('/api/gifs')).json(),{apiKey:null});
assert.deepEqual(await (await worker.fetch(new Request(origin+'/api/gifs'),{...env,GIPHY_WEB_API_KEY:'test-key'})).json(),{apiKey:'test-key'});
const {room:gifRoom}=await (await call('/api/rooms',{cookie:host,data:{team:'CHE',name:'GIF host'}})).json();
const gifResponse=await call('/api/rooms/'+gifRoom.code+'/chat',{cookie:host,data:{gif:featured.id}});
assert.equal(gifResponse.status,200);
assert.equal((await gifResponse.json()).room.chat.at(-1).gif,featured.id);
const gifPath = '/api/rooms/'+gifRoom.code;
assert.equal((await call(gifPath+'/join',{cookie:friend,data:{team:'MUM',name:'Photo guest'}})).status,200);
const pictureResponse = await call(gifPath+'/chat',{cookie:friend,data:{gif:afterDark[0].id,gifStill:true}});
assert.equal(pictureResponse.status,200);
const gifHistory = (await (await call(gifPath,{cookie:host})).json()).room.chat;
assert.equal(gifHistory.at(-2).gifStill,undefined);
assert.equal(gifHistory.at(-1).gif,afterDark[0].id);
assert.equal(gifHistory.at(-1).gifStill,true);
assert.equal(auctionHighlights(room).highest.team,'CHE');
assert.equal(auctionHighlights(room).best.team,'CHE');
assert.equal(squadLimit(room),13);
assert.equal(squadLimit({}),15);
assert.equal((await call(path+'/confirmFinish',{cookie:host,data:{}})).status,409);
assert.equal((await call(path+'/trade',{cookie:host,data:{team:'MUM',give:0,take:1}})).status,409);
assert.equal((await call(path+'/join',{cookie:outsider,data:{team:'KOL',name:'Guest 2'}})).status,409);

const tradeHost = await guest();
const tradeGuest = await guest();
const tradeObserver = await guest();
const {room:tradeLobby} = await (await call('/api/rooms',{cookie:tradeHost,data:{team:'CHE',name:'Swap host'}})).json();
const tradePath = '/api/rooms/'+tradeLobby.code;
const action = (command,cookie,data={}) => call(tradePath+'/'+command,{cookie,data});
const confirm = (cookie,version) => action('confirmFinish',cookie,{version,acceptIneligible:true});
assert.equal((await action('join',tradeGuest,{team:'MUM',name:'Swap guest'})).status,200);
assert.equal((await action('join',tradeObserver,{team:'KOL',name:'Observer'})).status,200);
assert.equal((await action('kick',tradeGuest,{team:'KOL'})).status,403);
assert.equal((await action('kick',tradeHost,{team:'CHE'})).status,400);
const tradeState = await (await action('start',tradeHost)).json();
const loaded = await env.DB.prepare('SELECT state FROM rooms WHERE code = ?').bind(tradeLobby.code).first();
const seeded = JSON.parse(loaded.state);
const saveTrade = state => env.DB.prepare('UPDATE rooms SET state = ? WHERE code = ?').bind(JSON.stringify(state),tradeLobby.code).run();
Object.assign(seeded,{
  lot:179,status:'bidding',deadline:Date.now()-10,lead:null,price:0,
  results:[{lot:0,team:'CHE',price:1000},{lot:1,team:'MUM',price:1200},{lot:2,team:'CHE',price:1100},
    {lot:3,team:'MUM',price:1100},{lot:4,team:null,price:0}]
});
await saveTrade(seeded);
let status = (await (await call(tradePath,{cookie:tradeHost})).json()).room;
assert.equal(status.status,'result');
async function skipScene() {
  const {state} = await env.DB.prepare('SELECT state FROM rooms WHERE code = ?').bind(tradeLobby.code).first();
  const next = JSON.parse(state);
  next.nextAt = Date.now()-1;
  await saveTrade(next);
  return (await (await call(tradePath,{cookie:tradeHost})).json()).room;
}
status = await skipScene();
assert.equal(status.lot,180);
assert.equal(status.reauctionStart,180);
assert.equal(lotCount(status),182);
assert.deepEqual(playerAt(status),tradeState.room.upcoming[3].player);
assert.deepEqual(playerAt(status,181),tradeState.room.upcoming[178].player);
const soldAgain = (await (await action('bid',tradeHost,{lot:180,amount:nextBid(status)})).json()).room;
assert.equal(soldAgain.lead,'CHE');
async function timeoutLot() {
  const {state} = await env.DB.prepare('SELECT state FROM rooms WHERE code = ?').bind(tradeLobby.code).first();
  const ending = JSON.parse(state);
  ending.deadline = Date.now()-1;
  await saveTrade(ending);
  return (await (await call(tradePath,{cookie:tradeHost})).json()).room;
}
status = await timeoutLot();
assert.equal(status.results.some(entry => entry.lot === 4),false);
assert.equal(status.results.find(entry => entry.lot === 180).team,'CHE');
status = await skipScene();
assert.equal(status.lot,181);
status = await timeoutLot();
assert.equal(status.results.some(entry => entry.lot === 179),false);
assert.equal(status.results.filter(entry => !entry.team).length,1);
status = await skipScene();
assert.equal(status.status,'review');
assert.deepEqual(status.upcoming,[]);
assert.deepEqual(finalStandings(status),[]);
assert.deepEqual(status.confirmed,[]);

const hostPurse = balance(status,'CHE');
const guestPurse = balance(status,'MUM');
let offer = (await (await action('trade',tradeHost,{team:'MUM',take:1})).json()).room.trades[0];
assert.equal(offer.stage,'request');
assert.equal(offer.give,undefined);
assert.deepEqual((await (await call(tradePath,{cookie:tradeObserver})).json()).room.trades,[]);
assert.equal((await action('tradeReply',tradeObserver,{id:offer.id,reply:'counter',give:0})).status,409);
assert.equal((await action('tradeReply',tradeHost,{id:offer.id,reply:'approve'})).status,409);
assert.equal((await action('tradeReply',tradeGuest,{id:offer.id,reply:'counter',give:1})).status,409);
status = (await (await action('tradeReply',tradeGuest,{id:offer.id,reply:'counter',give:0})).json()).room;
assert.equal(status.trades[0].cash,200);
assert.equal(status.trades[0].stage,'counter');
assert.equal(status.tradeCounts,undefined);
assert.equal(balance(status,'CHE'),hostPurse);
assert.equal((await action('tradeReply',tradeGuest,{id:offer.id,reply:'approve'})).status,409);
assert.equal((await confirm(tradeHost,0)).status,200);
status = (await (await action('tradeReply',tradeHost,{id:offer.id,reply:'approve'})).json()).room;
assert.deepEqual(status.confirmed,[]);
assert.equal((await confirm(tradeHost,0)).status,409);
assert.equal(status.results[0].team,'CHE');
assert.ok(roster(status,'MUM').some(entry => entry.lot === 0));
assert.ok(roster(status,'CHE').some(entry => entry.lot === 1));
const initialBalanceDiff = balance(status,'CHE') - hostPurse;
assert.ok([-200,-5200,4800].includes(initialBalanceDiff));
assert.ok([200,-4800,5200].includes(balance(status,'MUM') - guestPurse));
assert.equal(status.tradeCash.CHE,-200);
assert.equal(status.tradeCash.MUM,200);
assert.deepEqual(status.tradeCounts,{CHE:1,MUM:1});

offer = (await (await action('trade',tradeHost,{team:'MUM',take:0})).json()).room.trades[0];
status = (await (await action('tradeReply',tradeGuest,{id:offer.id,reply:'counter',give:1})).json()).room;
assert.equal(status.trades[0].cash,-200);
status = (await (await action('tradeReply',tradeHost,{id:offer.id,reply:'approve'})).json()).room;
assert.deepEqual(status.tradeCounts,{CHE:2,MUM:2});
assert.equal(balance(status,'CHE'),hostPurse);
assert.equal(balance(status,'MUM'),guestPurse);
for (const [give,take] of [[0,1],[1,0]]) {
  const request = await action('trade',tradeHost,{team:'MUM',take});
  assert.equal(request.status,200);
  const {id} = (await request.json()).room.trades[0];
  assert.equal((await action('tradeReply',tradeGuest,{id,reply:'counter',give})).status,200);
  const approval = await action('tradeReply',tradeHost,{id,reply:'approve'});
  assert.equal(approval.status,200);
  status = (await approval.json()).room;
}
assert.deepEqual(status.tradeCounts,{CHE:4,MUM:4});
assert.equal((await action('trade',tradeHost,{team:'MUM',take:1})).status,409);
assert.equal((await action('kick',tradeHost,{team:'KOL'})).status,200);
assert.equal((await call(tradePath,{cookie:tradeObserver})).status,403);
assert.equal((await confirm(tradeObserver,5)).status,403);
status = (await (await confirm(tradeHost,5)).json()).room;
assert.equal(status.status,'review');
assert.deepEqual(status.confirmed,['CHE']);
status = (await (await confirm(tradeHost,5)).json()).room;
assert.equal(status.status,'review');
status = (await (await confirm(tradeGuest,5)).json()).room;
assert.equal(status.status,'finished');
assert.deepEqual(status.confirmed,['CHE','MUM']);
assert.equal((await action('kick',tradeHost,{team:'MUM'})).status,409);

const bundleHost = await guest();
const bundleGuest = await guest();
const {room:bundleLobby} = await (await call('/api/rooms',{cookie:bundleHost,data:{
  team:'CHE',name:'Bundle host',settings:{seconds:10,purse:12000,mystery:false,bonus:false,squad:13}
}})).json();
const bundlePath = '/api/rooms/' + bundleLobby.code;
const bundleAction = (command,cookie,data={}) => call(bundlePath+'/'+command,{cookie,data});
assert.equal((await bundleAction('join',bundleGuest,{team:'MUM',name:'Bundle guest'})).status,200);
assert.equal((await bundleAction('start',bundleHost)).status,200);
const bundleRow = await env.DB.prepare('SELECT state FROM rooms WHERE code = ?').bind(bundleLobby.code).first();
const bundle = JSON.parse(bundleRow.state);
bundle.status = 'review';
bundle.results = [
  {lot:0,team:'CHE',price:100},{lot:1,team:'CHE',price:150},
  {lot:2,team:'MUM',price:300},{lot:3,team:'MUM',price:125}
];
const saveBundle = () => env.DB.prepare('UPDATE rooms SET state = ? WHERE code = ?')
  .bind(JSON.stringify(bundle),bundleLobby.code).run();
await saveBundle();
assert.equal((await bundleAction('trade',bundleHost,{team:'MUM',take:2,take2:2})).status,400);
let bundleOffer = (await (await bundleAction('trade',bundleHost,{team:'MUM',take:2,take2:3})).json()).room.trades[0];
assert.equal((await bundleAction('tradeReply',bundleGuest,{id:bundleOffer.id,reply:'counter',give:0,give2:1})).status,400);
assert.equal((await bundleAction('tradeReply',bundleGuest,{id:bundleOffer.id,reply:'counter',give:0})).status,200);
let bundled = (await (await bundleAction('tradeReply',bundleHost,{id:bundleOffer.id,reply:'approve'})).json()).room;
assert.deepEqual(roster(bundled,'CHE').map(x => x.lot),[1,2,3]);
assert.deepEqual(roster(bundled,'MUM').map(x => x.lot),[0]);
assert.equal(bundled.tradeCash.CHE,-325);
assert.equal(bundled.tradeCounts.CHE,1);
assert.equal(bundled.events[0].lot2,3);

bundleOffer = (await (await bundleAction('trade',bundleHost,{team:'MUM',take:0})).json()).room.trades[0];
assert.equal((await bundleAction('tradeReply',bundleGuest,{id:bundleOffer.id,reply:'counter',give:2,give2:3})).status,200);
bundled = (await (await bundleAction('tradeReply',bundleHost,{id:bundleOffer.id,reply:'approve'})).json()).room;
assert.deepEqual(roster(bundled,'CHE').map(x => x.lot),[0,1]);
assert.deepEqual(roster(bundled,'MUM').map(x => x.lot),[2,3]);
assert.equal(bundled.tradeCash.CHE,0);
assert.equal(bundled.tradeCounts.CHE,2);
assert.equal(bundled.events[0].otherLot2,3);
assert.equal((await bundleAction('tradeReply',bundleHost,{id:bundleOffer.id,reply:'approve'})).status,409);

bundle.results.push(...Array.from({length:11},(_,i) => ({lot:i+4,team:'CHE',price:30})));
await saveBundle();
bundleOffer = (await (await bundleAction('trade',bundleHost,{team:'MUM',take:2,take2:3})).json()).room.trades[0];
const capCounter = await bundleAction('tradeReply',bundleGuest,{id:bundleOffer.id,reply:'counter',give:0});
assert.equal(capCounter.status,409);
assert.match((await capCounter.json()).error,/open squad slot/);

const fastHost = await guest();
const fastGuest = await guest();
const fastOther = await guest();
const {room:fastLobby} = await (await call('/api/rooms',{cookie:fastHost,data:{
  team:'CHE',name:'Fast host',settings:{seconds:10,purse:8000,mystery:false,bonus:false}
}})).json();
const fastPath = '/api/rooms/'+fastLobby.code;
const fastAction = (command,cookie,data={}) => call(fastPath+'/'+command,{cookie,data});
assert.equal((await fastAction('join',fastGuest,{team:'MUM',name:'Fast guest'})).status,200);
assert.equal((await fastAction('join',fastOther,{team:'KOL',name:'Fast other'})).status,200);
assert.equal((await fastAction('finish',fastHost)).status,409);
assert.equal((await fastAction('start',fastHost)).status,200);
const fastSource = await env.DB.prepare('SELECT state FROM rooms WHERE code = ?').bind(fastLobby.code).first();
const activeAuction = JSON.parse(fastSource.state);
Object.assign(activeAuction,{lot:12,deadline:Date.now()+10000,results:[
  {lot:0,team:'CHE',price:1000},{lot:1,team:'MUM',price:1200},{lot:2,team:'CHE',price:6775}
]});
const saveFast = state => env.DB.prepare('UPDATE rooms SET state = ? WHERE code = ?').bind(JSON.stringify(state),fastLobby.code).run();
await saveFast(activeAuction);
assert.equal((await fastAction('finish',fastGuest)).status,403);
let activeState = (await (await call(fastPath,{cookie:fastHost})).json()).room;
const activeOffer = (await (await fastAction('trade',fastHost,{team:'MUM',give:0,take:1})).json()).room.trades[0];
activeState = (await (await fastAction('tradeReply',fastGuest,{id:activeOffer.id,reply:'counter',give:0})).json()).room;
assert.equal(activeState.trades[0].cash,200);
const priceOnStage = nextBid(activeState);
assert.equal((await fastAction('bid',fastHost,{lot:12,amount:priceOnStage})).status,200);
assert.equal((await fastAction('tradeReply',fastHost,{id:activeOffer.id,reply:'approve'})).status,409);
activeState = (await (await call(fastPath,{cookie:fastOther})).json()).room;
assert.equal((await fastAction('bid',fastOther,{lot:12,amount:nextBid(activeState)})).status,200);
activeState = (await (await fastAction('tradeReply',fastHost,{id:activeOffer.id,reply:'approve'})).json()).room;
assert.equal(activeState.status,'bidding');
assert.ok(roster(activeState,'CHE').some(entry => entry.lot === 1));
activeState = (await (await fastAction('kick',fastHost,{team:'KOL'})).json()).room;
assert.equal(activeState.lead,null);
assert.equal((await call(fastPath,{cookie:fastOther})).status,403);
assert.equal((await fastAction('bid',fastGuest,{lot:12,amount:nextBid(activeState)})).status,200);
assert.equal((await fastAction('pause',fastHost)).status,200);
activeState = (await (await fastAction('finish',fastHost)).json()).room;
assert.equal(activeState.status,'result');
assert.equal(activeState.finishRequested,true);
assert.equal(activeState.results.at(-1).team,'MUM');
assert.deepEqual(activeState.upcoming,[]);
assert.equal((await fastAction('pause',fastHost)).status,409);
const fastResult = JSON.parse((await env.DB.prepare('SELECT state FROM rooms WHERE code = ?').bind(fastLobby.code).first()).state);
fastResult.nextAt = Date.now()-1;
await saveFast(fastResult);
activeState = (await (await call(fastPath,{cookie:fastHost})).json()).room;
assert.equal(activeState.status,'review');
assert.equal(activeState.lot,12);
assert.equal(activeState.reauctionStart,undefined);
assert.equal((await (await fastAction('confirmFinish',fastHost,{version:0,acceptIneligible:true})).json()).room.status,'review');
assert.equal((await (await fastAction('confirmFinish',fastGuest,{version:0,acceptIneligible:true})).json()).room.status,'finished');

const selectionHost = await guest();
const selectionGuest = await guest();
const {room:selectionLobby} = await (await call('/api/rooms',{cookie:selectionHost,data:{team:'CHE',name:'Lineup host'}})).json();
const selectionPath = '/api/rooms/'+selectionLobby.code;
assert.equal((await call(selectionPath+'/join',{cookie:selectionGuest,data:{team:'MUM',name:'Lineup guest'}})).status,200);
const {state:selectionState} = await env.DB.prepare('SELECT state FROM rooms WHERE code = ?').bind(selectionLobby.code).first();
const choosing = JSON.parse(selectionState);
const domestic = (role,count) => choosing.order.map((index,lot) => ({player:players[index],lot}))
  .filter(({player}) => player[1] === 'India' && role.test(player[2])).slice(0,count).map(({lot}) => lot);
const [keeper] = domestic(/Wicketkeeper/,1);
const batters = domestic(/^Batter$/,5);
const bowling = domestic(/bowler/,7);
const chosenXI = [batters[0],keeper,...batters.slice(1,4),...bowling.slice(0,6)];
const impact = batters[4];
Object.assign(choosing,{status:'review',lot:179,confirmed:[],
  results:[...chosenXI,impact,bowling[6]].map(lot => ({lot,team:'CHE',price:100}))});
await env.DB.prepare('UPDATE rooms SET state = ? WHERE code = ?').bind(JSON.stringify(choosing),selectionLobby.code).run();
const lock = (cookie,data) => call(selectionPath+'/confirmFinish',{cookie,data:{version:0,...data}});
assert.equal((await lock(selectionHost,{order:chosenXI,impact:keeper})).status,409);
assert.equal((await lock(selectionHost,{order:[...chosenXI.slice(0,10),999],impact})).status,409);
const badOrder = [...chosenXI];
[badOrder[0],badOrder[7]] = [badOrder[7],badOrder[0]];
assert.equal((await lock(selectionHost,{order:badOrder,impact})).status,409);
const ownReview = (await (await lock(selectionHost,{order:chosenXI,impact})).json()).room;
assert.equal(ownReview.status,'review');
assert.deepEqual(ownReview.lineups.CHE,{order:chosenXI,impact});
assert.deepEqual(finalStandings(ownReview),[]);
assert.equal((await (await call(selectionPath,{cookie:selectionGuest})).json()).room.lineups,undefined);
assert.equal((await lock(selectionGuest,{})).status,409);
const resultsRoom = (await (await lock(selectionGuest,{acceptIneligible:true})).json()).room;
assert.equal(resultsRoom.status,'finished');
const [winning] = finalStandings(resultsRoom);
assert.equal(winning.id,'CHE');
assert.equal(winning.rank,1);
assert.deepEqual(winning.entries.map(item => item.lot),chosenXI);
assert.equal(winning.impact.lot,impact);
const expectedPlayerPoints = [...chosenXI,impact].reduce((sum,lot) => sum + playerRating(playerAt(resultsRoom,lot)),0) * .6 / 12;
assert.ok(Math.abs(winning.playerPoints-expectedPlayerPoints) < 1e-9);
assert.ok(winning.score <= 10);
assert.equal(winning.score,selectedXI({...resultsRoom,results:resultsRoom.results.filter(entry => entry.lot !== bowling[6])},
  'CHE',resultsRoom.lineups.CHE).score);
assert.notEqual(winning.score,selectedXI(resultsRoom,'CHE',{order:[keeper,...chosenXI.slice(2,6),batters[0],...chosenXI.slice(6)],impact}).score);

const guestLotLobby = await (await call('/api/rooms',{cookie:host,data:{team:'CHE',name:'Guest lot host'}})).json();
const guestLotPath = '/api/rooms/' + guestLotLobby.room.code;
const guestLotAction = (command,cookie,data={}) => call(guestLotPath+'/'+command,{cookie,data});
assert.equal((await guestLotAction('join',guestCookie,{team:'MUM',name:'Guest lot bidder'})).status,200);
const addition = {name:'Chai Champion 😹',basePrice:125};
assert.equal((await guestLotAction('addPlayer',host,addition)).status,409);
const withoutGuest = (await (await guestLotAction('start',host)).json()).room;
assert.equal((await guestLotAction('pause',host)).status,200);
assert.equal((await guestLotAction('addPlayer',guestCookie,addition)).status,403);
assert.equal((await guestLotAction('addPlayer',host,{...addition,name:'<img>'})).status,400);
assert.equal((await guestLotAction('addPlayer',host,{...addition,basePrice:0})).status,400);
const queued = (await (await guestLotAction('addPlayer',host,addition)).json()).room;
assert.equal(queued.status,'paused');
assert.equal(queued.lot,withoutGuest.lot);
assert.deepEqual(playerAt(queued),playerAt(withoutGuest));
assert.equal(lotCount(queued),181);
assert.equal(queued.upcoming[0].player[0],addition.name);
assert.equal(queued.upcoming[0].player[3],125);
assert.deepEqual(queued.upcoming[1].player,withoutGuest.upcoming[0].player);
const {state:guestLotState} = await env.DB.prepare('SELECT state FROM rooms WHERE code = ?').bind(queued.code).first();
const guestLotRecord = JSON.parse(guestLotState);
Object.assign(guestLotRecord,{status:'result',nextAt:Date.now()-10});
delete guestLotRecord.pause;
await env.DB.prepare('UPDATE rooms SET state = ? WHERE code = ?').bind(JSON.stringify(guestLotRecord),queued.code).run();
const onStage = (await (await call(guestLotPath,{cookie:guestCookie})).json()).room;
assert.equal(playerAt(onStage)[0],addition.name);
assert.equal(nextBid(onStage),125);
assert.equal((await guestLotAction('bid',guestCookie,{lot:onStage.lot,amount:125})).status,200);

const player = name => players.find(entry => entry[0] === name);
const kohli = player('Virat Kohli');
const bumrah = player('Jasprit Bumrah');
const warner = player('David Warner');
assert.equal(playerRating(warner),7.50);
assert.equal(warner[5],'Set 04');
assert.equal(roomPlayerRatingParts({status:'review'},warner).total,7.50);
assert.equal(roomPlayerRatingParts({status:'finished',ratingVersion:currentRatingVersion},warner).total,7.50);
assert.equal(roomPlayerRatingParts({status:'finished'},warner).total.toFixed(2),'5.88');
assert.equal(playerRating(['David Warner','India','Batter',30,'DW','Guest lot',null,'GUEST']),4);
const earlierRankedRoom = {pool:'ipl-ranked-v2'};
const earlierWarner = Array.from({length:lotCount(earlierRankedRoom)},(_,lot) => playerAt(earlierRankedRoom,lot))
  .find(entry => entry[0] === 'David Warner');
assert.equal(earlierWarner[5],'Set 10');
assert.ok(players.every(entry => recentStatSummary(entry).startsWith('Recent IPL ·')));
assert.match(recentStatSummary(kohli),/Last 10 matches.*runs.*SR/);
assert.match(recentStatSummary(bumrah),/Last 10 matches.*wkts.*Econ/);
assert.equal(recentStatSummary(['Virat Kohli','India','Batter',30,'VK','Guest lot',null,'GUEST']),
  'Recent IPL form unavailable');
const legacyRoom = {pool:'ipl-ranked-v1'};
assert.ok(Array.from({length:lotCount(legacyRoom)},(_,lot) => playerAt(legacyRoom,lot)[0]).includes('MS Dhoni'));
assert.equal(player('MS Dhoni'),undefined);
assert.equal(player('Andre Russell'),undefined);
assert.equal(player('Ravichandran Ashwin'),undefined);
assert.equal(iplMarketPrice(kohli),2100);
assert.equal(iplMarketPrice(bumrah),1800);
assert.ok(playerRating(kohli) > playerRating([...kohli.slice(0,6),[35,85,95,19,0,0,0]]));
assert.ok(playerRating(kohli) > playerRating(['No market match',...kohli.slice(1)]));
assert.ok(playerRating(bumrah) > playerRating([...bumrah.slice(0,6),[52,19,28,3,12,1209,2100]]));
assert.ok(players.every(entry => playerRating(entry) >= 0 && playerRating(entry) <= 10));

const kohliParts = playerRatingParts(kohli);
assert.equal(kohliParts.trackRecord,2.5);
assert.equal(kohliParts.demand,2.5);
assert.equal(kohliParts.total,playerRating(kohli));
assert.ok(players.every(entry => {
  const {performance,trackRecord,demand,adjustment,total} = playerRatingParts(entry);
  return performance <= 5 && trackRecord <= 2.5 && demand <= 2.5 &&
    total === performance + trackRecord + demand + adjustment;
}));
assert.equal(playerRatingParts(['No matching data','India','Batter',30]).provisional,true);
assert.equal(playerRatingParts(['No matching data','India','Batter',30]).demand,.875);
const gradeRoom = makeRoom('900901','practice','CHE','Host',0);
const fixed = [
  ...players.filter(([ ,country,role]) => country === 'India' && role === 'Wicketkeeper').slice(0,1),
  ...players.filter(([ ,country,role]) => country === 'India' && role === 'Batter').slice(0,4),
  ...players.filter(([ ,country,role]) => country === 'India' && role.toLowerCase().includes('bowler')).slice(0,5),
  ...players.filter(([ ,country,role]) => country === 'India' && role === 'All-rounder').slice(0,5),
];
gradeRoom.results = fixed.map((player,index) => ({lot:gradeRoom.order.indexOf(players.indexOf(player)),team:'CHE',price:100,index}));
const lineup = bestXI(gradeRoom,'CHE');
assert.equal(lineup.entries.length,11);
assert.equal(lineup.valid,true);
assert.ok(lineup.score > 0 && lineup.score <= 10);
assert.ok(lineup.playerPoints <= 6 && lineup.composition <= 4);
assert.ok(Math.abs(lineup.playerPoints - .6 * lineup.entries.reduce((sum,entry) => sum + roomPlayerRatingParts(gradeRoom,entry.player).total,0)/11) < 1e-9);
assert.equal(lineup.score,lineup.playerPoints + lineup.composition);
assert.equal(lineup.attack.length,5);
assert.equal(lineup.compositionParts.reduce((sum,[,,max]) => sum+max,0).toFixed(2),'4.00');
assert.deepEqual(finalStandings(gradeRoom),[]);
gradeRoom.mode = 'online';
gradeRoom.seats = {CHE:'Captain',MUM:'Guest',KOL:'Guest 2'};
gradeRoom.results.push(...gradeRoom.results.slice(0,10).map(entry => ({...entry,team:'MUM'})));
gradeRoom.results.push(...gradeRoom.results.slice(1,12).map(entry => ({...entry,team:'KOL'})));
gradeRoom.status = 'finished';
const standings = finalStandings(gradeRoom);
assert.equal(standings[0].id,'CHE');
assert.equal(standings[0].rank,1);
assert.equal(standings.find(entry => entry.id === 'MUM').rank,null);
assert.equal(standings.find(entry => entry.id === 'KOL').rank,null);
gradeRoom.status = 'bidding';
gradeRoom.settings = {squad:13};
assert.match(placeBid(gradeRoom,'CHE',nextBid(gradeRoom),1),/full/);
gradeRoom.results = gradeRoom.results.slice(1);
assert.equal(bestXI(gradeRoom,'CHE').valid,false);
const {room:mediaRoom} = await (await call('/api/rooms',{cookie:host,data:{team:'CHE',name:'Sticker host'}})).json();
const mediaPath = '/api/rooms/'+mediaRoom.code;
const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lRcAAAAASUVORK5CYII=','base64'));
async function upload(cookie,body) {
  return worker.fetch(new Request(origin+mediaPath+'/sticker',{method:'POST',headers:{Origin:origin,Cookie:cookie},body}),env);
}
assert.equal((await upload(outsider,png)).status,403);
assert.equal((await upload(host,new Uint8Array(12))).status,415);
assert.equal((await upload(host,new Uint8Array(512*1024+1))).status,413);
const uploaded = await upload(host,png);
assert.equal(uploaded.status,200);
const imageId = (await uploaded.json()).room.chat[0].image;
const image = await call(mediaPath+'/stickers/'+imageId,{cookie:host});
assert.equal(image.headers.get('content-type'),'image/png');
assert.deepEqual(new Uint8Array(await image.arrayBuffer()),png);
assert.equal((await call(mediaPath+'/stickers/'+imageId,{cookie:outsider})).status,403);
console.log('Passed 180-player pool, shuffle within scheduled sets, counter-bid timing, sale and value awards, squad cap and XI scoring.');
console.log('Passed guest sessions, room capacity, chat and private sticker uploads, bid concurrency, unsold replay, one-for-one and two-for-one trade approvals, kicking and confirmed XI plus Impact scoring.');

const mockHost = await guest();
const mockFriend = await guest();
const mockCreation = await call('/api/rooms',{cookie:mockHost,data:{name:'Mock Host',team:'PUN',format:mockFormat}});
assert.equal(mockCreation.status,201);
let mock = (await mockCreation.json()).room;
const mockPath = '/api/rooms/' + mock.code;
const mockPurses = {CHE:2805,DEL:3950,GUJ:875,KOL:4165,LUC:4745,MUM:3025,PUN:1860,RAJ:2705,BLR:1415,HYD:4015};
assert.equal(mock.upcoming.length,100);
assert.equal(new Set(mock.upcoming.map(({player}) => player[0])).size,100);
assert.equal(mock.results.length,184);
assert.equal(squadLimit(mock),25);
assert.equal(auctionHighlights(mock).highest,null);
assert.equal(auctionHighlights(mock).best,null);
assert.equal(roster(mock,'PUN').length,19);
assert.equal(overseasCount(mock,'BLR'),7);
for (const [team,amount] of Object.entries(mockPurses)) assert.equal(balance(mock,team),amount);
const retainedNames = new Set(mock.results.map(({lot}) => playerAt(mock,lot)[0]));
assert.ok(retainedNames.has('Hardik Pandya'));
const mockBumrah = mock.results.map(({lot}) => playerAt(mock,lot)).find(player => player[0] === 'Jasprit Bumrah');
const recentBumrah = roomPlayerRatingParts(mock,mockBumrah);
assert.equal(recentBumrah.provisional,false);
assert.equal(recentBumrah.total,recentBumrah.performance);
assert.notEqual(recentBumrah.total,playerRating(mockBumrah));
const stokes = mock.upcoming.find(({player}) => player[0] === 'Ben Stokes').player;
assert.deepEqual(roomPlayerRatingParts(mock,stokes),{performance:5,total:5,provisional:true});
assert.ok(mock.upcoming.every(({player}) => !retainedNames.has(player[0])));
assert.equal((await (await call(mockPath+'/lookup',{cookie:mockFriend})).json()).pool,mockFormat);
assert.equal((await call(mockPath+'/join',{cookie:mockFriend,data:{name:'Mock Friend',team:'BLR'}})).status,200);
const mockSettings = (await (await call(mockPath+'/settings',{cookie:mockHost,data:{
  seconds:15,purse:15000,bonus:true,squad:13,mystery:true
}})).json()).room.settings;
assert.deepEqual(mockSettings,{seconds:15,mystery:false,bonus:false,squad:25});
mock = (await (await call(mockPath+'/start',{cookie:mockHost,data:{}})).json()).room;
assert.equal(mock.status,'bidding');
assert.equal((await call(mockPath+'/addPlayer',{cookie:mockHost,data:{name:'Test Guest',basePrice:30}})).status,409);

const serverMock = makeRoom('TEST','online','BLR','Manager',Date.now(),mockFormat);
serverMock.status = 'bidding';
serverMock.deadline = Date.now()+12000;
const overseasLots = serverMock.order.map((_,lot) => lot).filter(lot => playerAt(serverMock,lot)[1] !== 'India');
serverMock.results.push({lot:overseasLots[0],team:'BLR',price:200});
serverMock.lot = overseasLots[1];
assert.equal(balance(serverMock,'BLR'),1215);
assert.equal(placeBid(serverMock,'BLR',playerAt(serverMock)[3],Date.now()),'Your overseas slots are full.');
serverMock.lot = serverMock.order.findIndex((_,lot) => playerAt(serverMock,lot)[1] === 'India');
assert.equal(placeBid(serverMock,'BLR',playerAt(serverMock)[3],Date.now()),undefined);
console.log('Passed mock shortlist, authentic purses and retentions, team selection, fixed roster settings and overseas bid cap.');

// Classic mode, configurable setup, host speed/skip/restart controls, 3-season & team-combo checks
assert.equal(classicPlayers.length,180);
assert.equal(new Set(classicPlayers.map(player => player[0])).size,180);
const classicHost = await guest();
const classicFriend = await guest();
const classicCreation = await call('/api/rooms',{cookie:classicHost,data:{name:'Classic Host',team:'CHE',format:classicFormat}});
assert.equal(classicCreation.status,201);
let classicRoom = (await classicCreation.json()).room;
const classicPath = '/api/rooms/' + classicRoom.code;
assert.equal(classicRoom.pool,classicFormat);
assert.equal(classicRoom.upcoming.length,180);
assert.equal(overseasLimit(classicRoom),8);
assert.equal(squadLimit(classicRoom),15);
assert.equal((await call(classicPath+'/join',{cookie:classicFriend,data:{name:'Classic Friend',team:'MUM'}})).status,200);
assert.equal((await call(classicPath+'/settings',{cookie:classicFriend,data:{purse:12000}})).status,403);
const classicSettingsRes = await call(classicPath+'/settings',{cookie:classicHost,data:{
  seconds:15,purse:12000,squad:25,overseas:6,poolSize:120,bonus:false,mystery:false
}});
assert.equal(classicSettingsRes.status,200);
classicRoom = (await classicSettingsRes.json()).room;
assert.equal(balance(classicRoom,'CHE'),12000);
assert.equal(squadLimit(classicRoom),25);
assert.equal(overseasLimit(classicRoom),6);
assert.equal(classicRoom.upcoming.length,120);

classicRoom = (await (await call(classicPath+'/start',{cookie:classicHost,data:{}})).json()).room;
assert.equal(classicRoom.status,'bidding');
assert.equal((await call(classicPath+'/speed',{cookie:classicFriend,data:{speed:2}})).status,403);
assert.equal((await call(classicPath+'/speed',{cookie:classicHost,data:{speed:5}})).status,400);
classicRoom = (await (await call(classicPath+'/speed',{cookie:classicHost,data:{speed:2}})).json()).room;
assert.equal(classicRoom.speed,2);
assert.equal(auctionSpeed(classicRoom),2);
assert.equal(bidExtension(classicRoom),2500);

const firstLot = classicRoom.lot;
assert.equal((await call(classicPath+'/restartLot',{cookie:classicFriend,data:{lot:firstLot}})).status,403);
classicRoom = (await (await call(classicPath+'/restartLot',{cookie:classicHost,data:{lot:firstLot}})).json()).room;
assert.equal(classicRoom.lot,firstLot);
assert.equal(classicRoom.events[0].kind,'restartLot');

assert.equal((await call(classicPath+'/skip',{cookie:classicFriend,data:{lot:firstLot}})).status,403);
classicRoom = (await (await call(classicPath+'/skip',{cookie:classicHost,data:{lot:firstLot}})).json()).room;
assert.equal(classicRoom.lot,firstLot + 1);
assert.equal(classicRoom.results.length,0);
assert.equal(classicRoom.skipped.length,1);
assert.equal(classicRoom.events[1].kind,'skip');

classicRoom = (await (await call(classicPath+'/pause',{cookie:classicHost,data:{}})).json()).room;
assert.equal(classicRoom.status,'paused');
assert.equal((await call(classicPath+'/nextLot',{cookie:classicHost,data:{}})).status,409);
assert.equal((await call(classicPath+'/nextLot',{cookie:classicFriend,data:{}})).status,403);
classicRoom = (await (await call(classicPath+'/resume',{cookie:classicHost,data:{}})).json()).room;
assert.equal(classicRoom.status,'bidding');

// Verify local skip -> reauction return round & nextLot during result phase
const localSkipRoom = makeRoom('777888','practice','CHE','Host',1000,classicFormat);
localSkipRoom.status = 'bidding';
localSkipRoom.deadline = 11000;
const skippedLot = localSkipRoom.lot;
assert.equal(skipLot(localSkipRoom,1500),null);
assert.deepEqual(localSkipRoom.skippedLots,[localSkipRoom.order[skippedLot]]);
assert.equal(localSkipRoom.results.length,0);
localSkipRoom.lot = localSkipRoom.order.length - 1;
localSkipRoom.status = 'result';
assert.equal(nextLot(localSkipRoom,2500),null);
assert.equal(localSkipRoom.status,'bidding');
assert.ok(localSkipRoom.reauctionStart != null);
assert.equal(playerAt(localSkipRoom)[0],playerAt(localSkipRoom,skippedLot)[0]);

// Verify verified 3-season Cricsheet stats, career breakdown, team combo & qualitative fit
const kohliPlayer = players.find(player => player[0] === 'Virat Kohli');
const kohli3s = threeSeasonBreakdown(kohliPlayer);
assert.deepEqual(kohli3s.seasons.map(s => s.year),['2024','2025','2026']);
assert.equal(kohli3s.hasIPL,true);
assert.ok(kohli3s.combined.matches > 0 && kohli3s.combined.bat.runs > 0);
const guest3s = threeSeasonBreakdown(['Guest Trial','India','Batter',30,0,0,null,'GUEST']);
assert.equal(guest3s.hasIPL,false);
assert.ok(guest3s.seasons.every(s => !s.participated));
const kohliCareer = careerBreakdown(kohliPlayer);
assert.ok(kohliCareer.seasonsPlayed >= 15 && kohliCareer.bat.runs > 7000);
const combo = teamCombinationAnalysis(gradeRoom,'CHE');
assert.equal(combo.dimensions.length,12);
assert.equal(combo.xiValid,false);
assert.ok(combo.summary.length > 0);
const fit = playerTeamFit(gradeRoom,'CHE',kohliPlayer);
assert.ok(['Critical squad requirement','Excellent team fit','Good team fit','Optional purchase','Low priority'].includes(fit.label));
assert.ok(fit.reason.length > 0);
console.log('Passed Classic mode, configurable setup, host speed/skip/restart/next controls, 3-season Cricsheet stats, and team fit analysis.');

// Verify redisStore adapter (create NX, load, CAS save, stickers, quota error handling)
const kv = new Map();
const mockRedisFetch = async (url, init) => {
  assert.equal(init.headers.Authorization,'Bearer test-redis-token');
  const args = JSON.parse(init.body);
  const [cmd] = args;
  let result = null;
  if (cmd === 'GET') result = kv.get(args[1]) ?? null;
  else if (cmd === 'SET') { kv.set(args[1],args[2]); result = 'OK'; }
  else if (cmd === 'DEL') { result = kv.delete(args[1]) ? 1 : 0; }
  else if (cmd === 'EVAL') {
    const [, script, nKeys, k1, k2, a1, a2, a3] = args;
    if (script.includes('TTL')) {
      kv.set(k1,k2);
      result = kv.get(k1) === k2 ? 1 : 0;
    } else if (script.includes('EXISTS')) {
      if (kv.has(k1)) result = 0;
      else { kv.set(k1,a1); kv.set(k2,a2); result = 1; }
    } else {
      if (kv.get(k2) !== a1) result = 0;
      else { kv.set(k1,a2); kv.set(k2,a3); result = 1; }
    }
  }
  return Response.json({result});
};
const rStore = redisStore('https://example.upstash.io','test-redis-token',mockRedisFetch);
const rEnv = {store:rStore,storageType:'redis',sessionKey:'redis-test-session-key'};
const rHealthRes = await handleRequest(new Request(origin+'/api/health'),rEnv);
assert.equal(rHealthRes.status,200);
assert.deepEqual(await rHealthRes.json(),{storage:'redis',status:'connected',multiplayer:'available'});
const notConfRes = await handleRequest(new Request(origin+'/api/health'),{});
assert.equal(notConfRes.status,503);
assert.deepEqual(await notConfRes.json(),{
  storage:'none',
  status:'not_configured',
  multiplayer:'unavailable',
  error:'Online multiplayer storage is not configured. Please configure Upstash Redis.'
});
const unconfRoomRes = await handleRequest(new Request(origin+'/api/me'),{});
assert.equal(unconfRoomRes.status,503);
assert.match((await unconfRoomRes.json()).error,/Upstash Redis/i);
const rHostRes = await handleRequest(new Request(origin+'/api/me'),rEnv);
assert.equal(rHostRes.status,200);
const rCookie = rHostRes.headers.getSetCookie()[0].split(';',1)[0];
const rCreate = await handleRequest(new Request(origin+'/api/rooms',{
  method:'POST',headers:{Origin:origin,Cookie:rCookie,'Content-Type':'application/json'},
  body:JSON.stringify({name:'Redis Host',team:'MUM'})
}),rEnv);
assert.equal(rCreate.status,201);
const rCode = (await rCreate.json()).room.code;
assert.equal(await rStore.create(rCode,{revision:0}),false);
const rLoaded = await rStore.load(rCode);
assert.equal(rLoaded.version,0);
assert.equal(await rStore.save(rCode,{...rLoaded.room,revision:1},{version:99}),false);
const rStickerRes = await handleRequest(new Request(origin+'/api/rooms/'+rCode+'/sticker',{
  method:'POST',headers:{Origin:origin,Cookie:rCookie},body:png
}),rEnv);
assert.equal(rStickerRes.status,200);
const rStickerId = (await rStickerRes.json()).room.chat[0].image;
const rStickerFetch = await handleRequest(new Request(origin+'/api/rooms/'+rCode+'/stickers/'+rStickerId,{
  headers:{Cookie:rCookie}
}),rEnv);
assert.equal(rStickerFetch.status,200);
assert.deepEqual(new Uint8Array(await rStickerFetch.arrayBuffer()),png);

const suspendedRes = await handleRequest(new Request(origin+'/api/rooms',{
  method:'POST',headers:{Origin:origin,Cookie:rCookie,'Content-Type':'application/json'},
  body:JSON.stringify({name:'Host',team:'MUM'})
}),{
  sessionKey:'k',
  store:{ async create() { throw new Error('Store is suspended: limits-exceeded-suspended'); } }
});
assert.equal(suspendedRes.status,503);
assert.match((await suspendedRes.json()).error,/Upstash Redis/i);
console.log('Passed redisStore CAS/sticker round-trip and quota suspension messaging.');
