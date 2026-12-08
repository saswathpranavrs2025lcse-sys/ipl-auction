import { selectedXI } from '../public/scoring.js';
import { giphyIdPattern, stickers } from '../public/stickers.js';
import { duration, teams, poolFor, lotCount, orderedPool, playerAt, lotBase, mysteryLot, makeRoom, restoreSetOrder, startLot, addEvent, bid, advance, balance, roster, squadLimit, maxSquad, tradeLimit, tradeLots, finishAuction, requestFinish, canRequestFinish, canTrade, queueGuestPlayer, hasOpenBid, isMock, isClassic, classicFormat, overseasCount, overseasLimit, setSpeed, skipLot, restartLot, nextLot } from '../public/game.js';

import { mockFormat } from '../public/mock-auction.js';

export const roomCode = /^\d{6}$/;
export const defaults = {seconds:duration / 1000,purse:12000,mystery:false,bonus:true,squad:maxSquad};
export const json = (data,status=200) => Response.json(data,{
  status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
});
const error = (message,status=400) => json({error:message},status);
const knownTeam = id => teams.some(([team]) => team === id);
const isSpectator = (room,user) => (room.spectators ?? []).includes(user.subject);
const clientChatId = /^[a-f0-9-]{36}$/;
const getTeam = (room,user) => Object.keys(room.members).find(team => room.members[team] === user.subject);

function lockedLineups(room) {
  return (room.confirmed ?? []).filter(team => room.lineups?.[team]);
}

function tradeOffers(room) {
  return (room.trades ?? []).map(offer => offer.stage ? offer :
    {id:offer.id,from:offer.from,to:offer.to,take:offer.take,stage:'request'});
}

function snapshot(room,user) {
  if (room.status === 'waiting') restoreSetOrder(room);
  const {owner,members,order,kicked,lotBids,trades,lineups,spectators,skippedLots,...shared} = room;
  const team = getTeam(room,user);
  const activeLots = !room.finishRequested && !['finished','review'].includes(room.status);
  const upcomingStart = room.status === 'waiting' ? 0 : room.lot+1;
  const upcoming = [];
  if (room.order && activeLots) {
    for (let index=upcomingStart;index<lotCount(room);index++) {
      upcoming.push({lot:index,player:mysteryLot(room,index) ? null : playerAt(room,index)});
    }
  }
  const catalog = Object.fromEntries(room.results.map(({lot}) => [lot,playerAt(room,lot)]));
  for (const {lot,kind} of room.events) {
    if (Number.isInteger(lot) && (['sold','unsold'].includes(kind) || (!mysteryLot(room,lot) && lot <= room.lot))) {
      catalog[lot] = playerAt(room,lot);
    }
  }
  if (room.status !== 'waiting' && !mysteryLot(room)) catalog[room.lot] = playerAt(room);
  if (room.status !== 'waiting' && activeLots && room.lot + 1 < lotCount(room) && !mysteryLot(room,room.lot + 1)) {
    catalog[room.lot + 1] = playerAt(room,room.lot + 1);
  }
  const myTrades = tradeOffers(room).filter(offer => offer.from === team || offer.to === team);
  if (room.status === 'review') shared.confirmed = lockedLineups(room);
  const visibleLineups = room.status === 'finished' ? lineups : lineups?.[team] ? {[team]:lineups[team]} : undefined;
  const skipped = (skippedLots ?? []).map(src => poolFor(room)[src]).filter(Boolean);
  return {room:{...shared,lineups:visibleLineups,catalog,upcoming,skipped,trades:myTrades,lotTotal:lotCount(room),base:lotBase(room)},
    team:team ?? null,spectator:!team && isSpectator(room,user),isHost:owner === user.subject,serverNow:Date.now()};
}

function settingsFrom(data, classic = false) {
  if (!data || typeof data !== 'object') return null;
  const {seconds,purse,mystery,bonus,squad = maxSquad,overseas,poolSize} = data;
  if (![10,15,20,30,45].includes(seconds) || ![8000,10000,12000,15000].includes(purse) ||
    typeof mystery !== 'boolean' || typeof bonus !== 'boolean') return null;
  const validSquads = classic ? [13,14,15,18,25] : [13,14,15];
  if (!validSquads.includes(squad)) return null;
  const parsed = {seconds,purse,mystery,bonus,squad};
  if (classic) {
    if (overseas != null) {
      if (![4,6,8].includes(overseas)) return null;
      parsed.overseas = overseas;
    } else parsed.overseas = 8;
    if (poolSize != null) {
      if (![90,120,180].includes(poolSize)) return null;
      parsed.poolSize = poolSize;
    } else parsed.poolSize = 180;
  }
  return parsed;
}

function displayName(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g,' ') : '';
}

export async function createRoom(store,user,data) {
  const name = displayName(data.name);
  if (!name || name.length > 30) return error('Enter a name of up to 30 characters.');
  if (!knownTeam(data.team)) return error('Choose a franchise to create a room.');
  if (data.format != null && !['classic',mockFormat,classicFormat].includes(data.format)) return error('Choose a valid auction format.');
  const classic = data.format === classicFormat;
  const settings = data.settings ? settingsFrom(data.settings, classic) : defaults;
  if (!settings) return error('Choose valid auction settings.');
  for (let attempts=0;attempts<12;attempts++) {
    const random = crypto.getRandomValues(new Uint32Array(1))[0];
    const code = String(100000 + random % 900000);
    const room = makeRoom(code,'online',data.team,name,Date.now(),data.format,classic ? settings : {});
    Object.assign(room,{owner:user.subject,members:{[data.team]:user.subject},settings:isMock(room) || isClassic(room) ? room.settings : settings,chat:[],chatId:0,revision:0});
    if (await store.create(code,room)) return json(snapshot(room,user),201);
  }
  return error('A room code could not be assigned. Try again.',503);
}

export async function roomMembership(store,user,code,allowSpectator = false) {
  const record = await store.load(code);
  return Boolean(record && (getTeam(record.room,user) || (allowSpectator && isSpectator(record.room,user))));
}

function finishIfConfirmed(room) {
  if (Object.keys(room.seats).every(team => room.confirmed.includes(team))) {
    room.trades = [];
    finishAuction(room);
  }
}

function resetConfirmations(room) {
  room.confirmed = [];
  room.lineups = {};
  room.squadVersion = (room.squadVersion ?? 0) + 1;
}

function kickManager(room,team) {
  if (room.status === 'finished') return error('This auction has finished.',409);
  if (!knownTeam(team) || team === room.host || !Object.hasOwn(room.members,team)) {
    return error('Choose a seated manager other than the host.');
  }
  (room.kicked ??= []).push(room.members[team]);
  delete room.members[team];
  delete room.seats[team];
  room.trades = (room.trades ?? []).filter(offer => offer.from !== team && offer.to !== team);
  if (room.status === 'review') resetConfirmations(room);
  if (hasOpenBid(room) && room.lead === team) {
    const bids = room.lotBids ?? room.events.filter(event => event.kind === 'bid' && event.lot === room.lot).reverse();
    const osLimit = overseasLimit(room);
    const previous = bids.findLast(({team:bidder,price}) => Object.hasOwn(room.members,bidder) &&
      roster(room,bidder).length < squadLimit(room) && balance(room,bidder) >= price &&
      (osLimit == null || playerAt(room)[1] === 'India' || overseasCount(room,bidder) < osLimit));
    room.lead = previous?.team ?? null;
    room.price = previous?.price ?? 0;
    room.raised = previous ? [previous.team] : [];
  }
  addEvent(room,{kind:'kick',team});
  return true;
}

function tradeChange(room,team,command,data) {
  if (!canTrade(room)) return error('Trades are available from the start of bidding until results unlock.',409);
  const offers = tradeOffers(room);
  const existing = offers.find(item => item.id === data.id);
  if (command === 'tradeReply' && ['decline','cancel'].includes(data.reply)) {
    if (!existing || (data.reply === 'decline' ? existing.to : existing.from) !== team) {
      return error('Trade request is unavailable.',409);
    }
    room.trades = offers.filter(item => item !== existing);
    return true;
  }
  const proposed = command === 'trade';
  const countering = existing?.stage === 'request' && existing.to === team && data.reply === 'counter';
  const approving = existing?.stage === 'counter' && existing.from === team && data.reply === 'approve';
  const offer = proposed ? {from:team,to:data.team,take:data.take,take2:data.take2,stage:'request'} :
    countering ? {...existing,give:data.give,give2:data.give2,stage:'counter'} : approving ? existing : null;
  if (!offer) return error('Trade request is unavailable or awaiting the other manager.',409);
  const {from,to,give,give2,take,take2} = offer;
  if (!knownTeam(to) || !Object.hasOwn(room.members,to) || !Object.hasOwn(room.members,from) || from === to) {
    return error('Choose another active franchise.');
  }
  const counts = room.tradeCounts ?? {};
  if ((counts[from] ?? 0) >= tradeLimit || (counts[to] ?? 0) >= tradeLimit) {
    return error(`Each franchise can complete up to ${tradeLimit} trades.`,409);
  }
  const inLots = tradeLots(take,take2);
  const outLots = tradeLots(give,give2);
  if (!Number.isInteger(take) || (!proposed && !Number.isInteger(give)) ||
      new Set(inLots).size !== inLots.length || new Set(outLots).size !== outLots.length ||
      inLots.length + outLots.length > 3) {
    return error('Choose distinct players for a one-for-one or two-for-one trade.');
  }
  const fromSquad = roster(room,from);
  const toSquad = roster(room,to);
  const incoming = inLots.map(lot => toSquad.find(entry => entry.lot === lot));
  if (incoming.some(entry => !entry)) return error('A requested player is no longer available.',409);
  if (proposed) {
    if (!fromSquad.length) return error('Sign a player before requesting a trade.',409);
    if (offers.some(item => item.from === from)) return error('Cancel your open request before making another.',409);
    room.trades = [...offers,{...offer,id:crypto.randomUUID()}];
    return true;
  }
  const outgoing = outLots.map(lot => fromSquad.find(entry => entry.lot === lot));
  if (outgoing.some(entry => !entry)) return error('A player requested in return is no longer available.',409);
  const change = incoming.length - outgoing.length;
  if (change !== 0) {
    const receivesExtra = change > 0 ? from : to;
    const size = change > 0 ? fromSquad.length : toSquad.length;
    const pendingWin = Number(hasOpenBid(room) && room.lead === receivesExtra);
    if (size + 1 + pendingWin > squadLimit(room)) {
      return error('The franchise receiving two players needs an open squad slot, including room for any leading bid.',409);
    }
  }
  const cash = incoming.reduce((total,entry) => total + entry.price,0) -
    outgoing.reduce((total,entry) => total + entry.price,0);
  const next = {
    ...room,
    tradeOwners:{...room.tradeOwners,...Object.fromEntries(
      [...outLots.map(lot => [lot,to]),...inLots.map(lot => [lot,from])])},
    tradeCash:{...room.tradeCash,[from]:(room.tradeCash?.[from] ?? 0)-cash,[to]:(room.tradeCash?.[to] ?? 0)+cash}
  };
  const osLimit = overseasLimit(next);
  if (osLimit != null && [from,to].some(id => overseasCount(next,id) +
    Number(hasOpenBid(room) && room.lead === id && playerAt(room)[1] !== 'India') > osLimit)) {
    return error('Both franchises must have room for their overseas players and any leading bid.',409);
  }
  const canAfford = id => balance(next,id) >= (hasOpenBid(room) && room.lead === id ? room.price : 0);
  if (!canAfford(from) || !canAfford(to)) {
    return error('A franchise has insufficient purse for this trade after active bids and any variety bonus change.',409);
  }
  if (countering) {
    room.trades = offers.map(item => item === existing ? {...offer,cash} : item);
    return true;
  }

  Object.assign(room,{tradeOwners:next.tradeOwners,tradeCash:next.tradeCash,
    tradeCounts:{...counts,[from]:(counts[from] ?? 0)+1,[to]:(counts[to] ?? 0)+1}});
  if (room.status === 'review') resetConfirmations(room);
  const moved = new Set([...outLots,...inLots]);
  room.trades = offers.filter(item => ![item.give,item.give2,item.take,item.take2].some(lot => moved.has(lot)) &&
    (room.tradeCounts[item.from] ?? 0) < tradeLimit && (room.tradeCounts[item.to] ?? 0) < tradeLimit);
  addEvent(room,{kind:'trade',team:from,with:to,lot:take,lot2:take2,otherLot:give,otherLot2:give2,price:cash});
  return true;
}

function makeChange(room,user,command,data,now) {
  const team = getTeam(room,user);
  if (command === 'spectate') {
    if (team || isSpectator(room,user)) return false;
    if (Object.keys(room.members).length < teams.length) return error('Spectator seats open when all nine franchises are taken.',409);
    (room.spectators ??= []).push(user.subject);
    return true;
  }
  if (command === 'join') {
    if (team) return false;
    if (room.status !== 'waiting') return error('This auction has already started.',409);
    const name = displayName(data.name);
    if (!name || name.length > 30) return error('Enter a name of up to 30 characters.');
    if (Object.keys(room.members).length >= teams.length) return error('This auction room has reached its participant limit.',409);
    if (!knownTeam(data.team)) return error('Choose a franchise to join.');
    if (room.members[data.team]) return error('That franchise table is already taken.',409);
    room.members[data.team] = user.subject;
    if (room.spectators) room.spectators = room.spectators.filter(subject => subject !== user.subject);
    room.seats[data.team] = name;
    addEvent(room,{kind:'join',team:data.team});
    return true;
  }
  if (!team) return error('Join this room first.',403);
  if (command === 'chat' || command === 'uploadedSticker') {
    const message = typeof data.message === 'string' ? data.message.trim() : '';
    const sticker = typeof data.sticker === 'string' && Object.hasOwn(stickers,data.sticker) ? data.sticker : null;
    const image = command === 'uploadedSticker' ? data.id : null;
    const gif = typeof data.gif === 'string' && giphyIdPattern.test(data.gif) ? data.gif : null;
    if ((!message && !sticker && !image && !gif) || message.length > 500) return error('Enter a message or choose a sticker.');
    if (room.chat.filter(entry => entry.team === team && now-entry.at < 2000).length >= 4) {
      return error('Wait a moment before sending another message.',429);
    }
    const gifContent = data.gifStill === true ? {gif,gifStill:true} : {gif};
    const content = image ? {image} : sticker ? {sticker} : gif ? gifContent : {message};
    const clientId = typeof data.clientId === 'string' && clientChatId.test(data.clientId) ? data.clientId : undefined;
    room.chat.push({id:++room.chatId,team,name:room.seats[team],...content,at:now,clientId});
    if (room.chat.length > 100) room.chat.shift();
    return true;
  }
  if (command === 'confirmFinish') {
    if (room.status !== 'review') return error('Confirm after the bidding rounds.',409);
    if (data.version !== (room.squadVersion ?? 0)) return error('Squads changed. Review the latest squads before confirming.',409);
    room.confirmed = lockedLineups(room);
    if (room.confirmed.includes(team)) return false;
    const squad = roster(room,team).map(({lot}) => lot);
    let lineup;
    if (squad.length < 12) {
      if (data.acceptIneligible !== true) return error('You need 12 signed players to field an XI and Impact Player.',409);
      lineup = {order:squad.slice(0,11),impact:null};
    } else {
      const {order,impact} = data;
      if (!Array.isArray(order) || order.length !== 11 ||
        new Set([...order,impact]).size !== 12 || ![...order,impact].every(lot => squad.includes(lot))) {
        return error('Select 11 distinct starters and a separate Impact Player from your squad.',409);
      }
      lineup = {order,impact};
      const verdict = selectedXI(room,team,lineup);
      if (!verdict.valid && data.acceptIneligible !== true) return error(verdict.notes.join('. ') + '.',409);
    }
    (room.lineups ??= {})[team] = lineup;
    room.confirmed.push(team);
    finishIfConfirmed(room);
    return true;
  }
  if (command === 'trade' || command === 'tradeReply') return tradeChange(room,team,command,data);
  if (command === 'bid') {
    if (data.lot !== room.lot) return error('This lot has already closed.',409);
    const problem = bid(room,team,data.amount,now);
    return problem ? error(problem,409) : true;
  }
  if (!['settings','start','pause','resume','kick','finish','addPlayer','speed','skip','restartLot','nextLot'].includes(command)) return error('Unknown room action.',404);
  if (user.subject !== room.owner) return error('Only the room host can do that.',403);
  if (command === 'speed') {
    if (!setSpeed(room,data.speed,now)) return error('Choose a valid speed: 0.5x, 1x, 1.5x, 2x or 3x.');
    return true;
  }
  if (command === 'skip') {
    const problem = skipLot(room,now);
    return problem ? error(problem,409) : true;
  }
  if (command === 'restartLot') {
    const problem = restartLot(room,now);
    return problem ? error(problem,409) : true;
  }
  if (command === 'nextLot') {
    const problem = nextLot(room,now);
    return problem ? error(problem,409) : true;
  }
  if (command === 'addPlayer') {
    if (isMock(room)) return error('This mock uses the official auction shortlist.',409);
    if (!canRequestFinish(room)) return error('Guest players can be added during bidding or a pause.',409);
    if (Object.keys(room.seats).every(id => roster(room,id).length >= squadLimit(room))) {
      return error('Every squad is full.',409);
    }
    const name = displayName(data.name);
    const {basePrice} = data;
    if (!name || name.length > 40 || !/^[\p{L}\p{M}\p{N}\p{Extended_Pictographic} .’_-]+$/u.test(name)) {
      return error('Use up to 40 letters, numbers, spaces or simple punctuation for the guest name.');
    }
    if (!Number.isInteger(basePrice) || basePrice < 1 || basePrice > 15000) {
      return error('Enter a whole number from 1 to 15000 in lakh.',400);
    }
    queueGuestPlayer(room,name,basePrice);
    return true;
  }
  if (command === 'kick') return kickManager(room,data.team);
  if (command === 'finish') {
    if (!canRequestFinish(room)) return error('This auction cannot close bidding right now.',409);
    requestFinish(room,now);
    return true;
  }
  if (command === 'settings') {
    if (room.status !== 'waiting') return error('Settings are locked after the auction starts.',409);
    if (isMock(room)) {
      if (![10,15,20,30,45].includes(data.seconds)) return error('Choose a valid bid timer.');
      room.settings.seconds = data.seconds;
      return true;
    }
    const settings = settingsFrom(data, isClassic(room));
    if (!settings) return error('Choose valid auction settings.');
    room.settings = settings;
    if (isClassic(room)) {
      const pool = poolFor(room);
      const maxSet = settings.poolSize === 90 ? 'Set 09' : settings.poolSize === 120 ? 'Set 12' : 'Set 99';
      const subset = pool.map((p,i) => p[5] <= maxSet ? i : -1).filter(i => i >= 0);
      for (let i=subset.length-1;i>0;i--) {
        const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i+1);
        [subset[i],subset[j]] = [subset[j],subset[i]];
      }
      room.order = subset;
      restoreSetOrder(room);
    }
    return true;
  }
  if (command === 'start') {
    if (room.status !== 'waiting') return error('The auction has already started.',409);
    if (Object.keys(room.members).length < 2) return error('Seat at least two franchises before starting.',409);
    if (!orderedPool(room) && room.settings.mystery) {
      room.order = poolFor(room).map((_,index) => index);
      for (let i=room.order.length-1;i>0;i--) {
        const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i+1);
        [room.order[i],room.order[j]] = [room.order[j],room.order[i]];
      }
    }
    restoreSetOrder(room);
    startLot(room,now);
    return true;
  }
  if (command === 'pause') {
    if (!['bidding','result'].includes(room.status) || room.pause || room.finishRequested) return error('The auction cannot be paused right now.',409);
    room.pause = {remaining:(room.deadline ?? room.nextAt) - now, phase:room.status};
    room.status = 'paused';
    room.deadline = null;
    room.nextAt = null;
    addEvent(room,{kind:'pause'});
    return true;
  }
  if (room.status !== 'paused' || !room.pause) return error('The auction is already running.',409);
  const {remaining,phase} = room.pause;
  room.status = phase;
  room[phase === 'bidding' ? 'deadline' : 'nextAt'] = now + Math.max(0,remaining);
  delete room.pause;
  addEvent(room,{kind:'resume'});
  return true;
}

export async function handleRoom(store,user,code,command,data) {
  if (!roomCode.test(code)) return error('Enter a six-digit room code.');
  for (let attempt=0;attempt<8;attempt++) {
    const record = await store.load(code);
    if (!record) return error('Invalid or expired room code.',404);
    const room = record.room;
    if (room.kicked?.includes(user.subject)) return error('The host removed you from this room.',403);
    const team = getTeam(room,user);
    const watching = isSpectator(room,user);
    if (command === 'lookup') {
      if (team || watching) return json(snapshot(room,user));
      const taken = Object.keys(room.members);
      const canSpectate = taken.length === teams.length;
      if (room.status !== 'waiting' && !canSpectate) return error('This room is no longer accepting new teams.',409);
      return json({code,taken,canSpectate,settings:room.settings,pool:room.pool});
    }
    if (!team && !['join','spectate'].includes(command) && !(watching && command === 'state')) {
      return watching ? error('Spectators can watch the room only.',403) : error('Join this room first.',403);
    }
    const compactChat = command === 'chat' && typeof data.clientId === 'string' && clientChatId.test(data.clientId);
    if (compactChat) {
      const previous = room.chat.find(entry => entry.team === team && entry.clientId === data.clientId);
      if (previous) return json({entry:previous});
    }
    const now = Date.now();
    const advanced = advance(room,now);
    const changed = command === 'state' ? false : makeChange(room,user,command,data,now);
    if (changed instanceof Response) return changed;
    if (!advanced && !changed) {
      if (command === 'state' && data.since === room.revision) {
        return json({unchanged:true,revision:room.revision,serverNow:Date.now()});
      }
      return json(snapshot(room,user));
    }
    room.revision = record.version + 1;
    if (await store.save(code,room,record)) {
      return compactChat ? json({entry:room.chat.at(-1)}) : json(snapshot(room,user));
    }
  }
  return error('The room is busy. Try again.',409);
}
