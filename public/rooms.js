import { teams, orderedPool, canRequestFinish, format, isMock, isClassic, classicFormat, mockSquadLimit } from './game.js';

import { mockFormat, mockTeams } from './mock-auction.js';

const $ = id => document.getElementById(id);
const validCode = /^\d{6}$/;
const seatsTotal = teams.length;
const teamById = Object.fromEntries(teams.map(team => [team[0],team]));
const storageKey = 'auctionRecentRooms';
function recentRooms() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(saved) ? saved : [];
  }
  catch { return []; }
}

async function request(path,data,signal) {
  const sentAt = Date.now();
  const timeout = AbortSignal.timeout(12000);
  const requestSignal = signal ? AbortSignal.any([signal,timeout]) : timeout;
  const response = await fetch(path,data === undefined ? {cache:'no-store',signal:requestSignal} : {
    method:'POST',signal:requestSignal,headers:{'Content-Type':data instanceof Blob ? (data.type || 'application/octet-stream') : 'application/json'},
    body:data instanceof Blob ? data : JSON.stringify(data)
  });
  const receivedAt = Date.now();
  if (response.status === 204) return null;
  let payload;
  try { payload = await response.json(); }
  catch { throw new Error('The room service is temporarily unavailable.'); }
  if (!response.ok) throw Object.assign(new Error(payload.error || 'The room service is temporarily unavailable.'),{status:response.status});
  if (Number.isFinite(payload.serverNow)) {
    const estimatedTripToClient = Math.min(150,(receivedAt - sentAt) / 2);
    payload.clockOffset = payload.serverNow - receivedAt + estimatedTripToClient;
  }
  return payload;
}

export function onlineRooms({onRoom,onPractice,notify,crest,isChatOpen}) {
  let ready = false;
  let active = null;
  let timer = null;
  let polling = false;
  let activePollController = null;
  let failedPolls = 0;
  let mode = 'home';
  let auctionFormat = 'classic';
  let unavailableReason = '';
  let lookup = null;
  let chosen = null;
  let busy = false;
  let lookupRequest = 0;
  const startingUrl = new URL(location.href);
  const passedCode = startingUrl.searchParams.get('room');
  const passedSolo = startingUrl.searchParams.get('solo');
  const invite = validCode.test(passedCode ?? '') ? passedCode : null;

  function showStatus(copy='') {
    $('room-status').textContent = copy;
  }

  function replaceRoomUrl(code) {
    const url = new URL(location.href);
    for (const key of ['auth','online','room','setup']) url.searchParams.delete(key);
    if (code) url.searchParams.set('room',code);
    history.replaceState(null,'',url);
  }

  function renderBar() {
    $('room-bar').hidden = !active;
    $('resume-room').hidden = !active;
    if (!active) {
      $('home-trades').textContent = 'Trade players';
      return;
    }
    const {room,isHost} = active;
    $('room-code-view').textContent = $('invite-code').textContent = room.code;
    const text = 'Join my IPL auction. Room code: ' + room.code + '\n' + inviteUrl(room.code);
    $('whatsapp-invite').href = 'https://wa.me/?text=' + encodeURIComponent(text);
    const seated = Object.keys(room.seats).length;
    $('room-seats').textContent = seated + '/' + seatsTotal + ' seated' +
      (isMock(room) ? ' · 2026 Mock Auction' : isClassic(room) ? ' · Classic Legends' : '') +
      (room.speed && room.speed !== 1 ? ' · ' + room.speed + 'x' : '') +
      (active.spectator ? ' · Spectating' : '') + (room.status === 'waiting' && seated < 2 ? ' · 2 to start' : '');
    $('settings-open').hidden = !isHost || room.status !== 'waiting';
    $('host-action').disabled = room.status === 'waiting' && Object.keys(room.seats).length < 2;
    const finish = $('finish-auction');
    const showHostFinish = isHost && (canRequestFinish(room) || room.finishRequested);
    finish.hidden = active.spectator || (room.status !== 'review' && !showHostFinish);
    finish.disabled = Boolean(room.finishRequested);
    finish.textContent = room.status === 'review' ? (room.confirmed?.includes(active.team) ? 'Confirmed' : 'Pick XI')
      : room.finishRequested ? 'Finishing…' : 'Finish game';
    const actions = {waiting:['Start auction','start'],bidding:['Pause','pause'],result:['Pause','pause'],paused:['Resume','resume']};
    const action = actions[room.status];
    $('host-action').hidden = !isHost || !action || Boolean(room.finishRequested);
    if (action) {
      $('host-action').textContent = action[0];
      $('host-action').dataset.command = action[1];
    }
  }

  function apply(snapshot) {
    if (active && active.room.code === snapshot.room.code && active.room.revision > snapshot.room.revision) return;
    const changed = active?.room.code !== snapshot.room.code || active.room.revision !== snapshot.room.revision;
    active = snapshot;
    if (changed || $('room-seats').hasAttribute('title')) renderBar();
    onRoom(snapshot,changed);
  }

  function abortPendingPoll() {
    if (activePollController) {
      activePollController.abort();
      activePollController = null;
    }
  }

  function queuePoll(delay) {
    clearTimeout(timer);
    if (!active || document.hidden) return;
    const phase = active.room.status;
    let regular = phase === 'finished' ? 45000 : phase === 'waiting' ? 1600 : 1200;
    if (phase === 'bidding' || phase === 'result') {
      const boundary = phase === 'bidding' ? active.room.deadline : active.room.nextAt;
      const remaining = boundary - (Date.now() + active.clockOffset);
      regular = remaining <= 1200 ? Math.max(200,Math.min(450,remaining + 50)) : 900;
    }
    if (isChatOpen()) regular = Math.min(regular,phase === 'finished' ? 3000 : 500);
    const retry = Math.min(60000,1500 * 2 ** failedPolls);
    timer = setTimeout(poll,failedPolls ? retry : delay ?? regular);
  }

  async function poll() {
    const code = active?.room.code;
    if (!code) return;
    if (polling) return queuePoll(200);
    polling = true;
    const controller = new AbortController();
    activePollController = controller;
    try {
      const snapshot = await request('/api/rooms/' + code + '?since=' + active.room.revision,undefined,controller.signal);
      if (active?.room.code === code) {
        failedPolls = 0;
        if (!snapshot.unchanged) apply(snapshot);
        else if (snapshot.revision === active.room.revision) {
          apply({...active,serverNow:snapshot.serverNow,clockOffset:snapshot.clockOffset});
        }
        $('room-seats').removeAttribute('title');
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (active?.room.code === code) {
        if (error.status === 403 || error.status === 404) {
          active = null;
          clearTimeout(timer);
          replaceRoomUrl(null);
          document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
          try {
            localStorage.setItem(storageKey,JSON.stringify(recentRooms().filter(room => room.code !== code)));
          } catch {}
          renderBar();
          await open();
          showStatus(error.message);
          return;
        }
        failedPolls = error.status === 503 ? Math.max(failedPolls + 1,5) : failedPolls + 1;
        $('room-seats').textContent = error.status === 503 ? 'Storage quota reached · Play Solo Practice' : 'Connection interrupted · retrying';
        $('room-seats').title = 'Room progress will sync once room storage is available.';
      }
    } finally {
      if (activePollController === controller) activePollController = null;
      polling = false;
    }
    if (active?.room.code === code) queuePoll();
  }

  function inviteUrl(code) {
    const url = new URL('/',location.origin);
    url.searchParams.set('room',code);
    return url.href;
  }

  function showAuction() {
    $('room-home').hidden = true;
    $('auction-shell').hidden = false;
    document.body.classList.add('in-auction');
    $('panel-toggle').hidden = false;
    for (const id of ['stats-open','sfx-toggle','auction-menu']) $(id).hidden = false;
    $('restart').hidden = !!active;
    $('chat-open').hidden = !active;
    window.dispatchEvent(new CustomEvent('auction:hall-visibility', { detail: { visible: true } }));
  }

  function enter(snapshot) {
    failedPolls = 0;
    apply(snapshot);
    try {
      const entry = {code:snapshot.room.code,team:snapshot.team,spectator:snapshot.spectator};
      localStorage.setItem(storageKey,JSON.stringify([entry,...recentRooms().filter(room => room.code !== entry.code)].slice(0,8)));
      if (!snapshot.spectator) localStorage.setItem('auctionGuestName',snapshot.room.seats[snapshot.team]);
    } catch {}
    replaceRoomUrl(snapshot.room.code);
    showAuction();
    queuePoll();
  }

  function goPractice(format = 'classic') {
    clearTimeout(timer);
    abortPendingPoll();
    active = null;
    replaceRoomUrl(null);
    renderBar();
    onPractice(format);
    showAuction();
  }

  function updateEnter() {
    $('room-enter').disabled = !ready || !chosen || !$('guest-name').value.trim() || busy;
  }

  function renderPicker() {
    const hosting = mode === 'create';
    const home = mode === 'home';
    const mock = hosting ? auctionFormat === mockFormat : isMock(lookup);
    const legends = hosting ? auctionFormat === classicFormat : isClassic(lookup);
    $('room-landing').hidden = $('room-recent').hidden = !home;
    $('room-guest').hidden = home;
    $('rooms-title').textContent = home ? 'Create or join a room' : hosting ? 'Host auction' : 'Join auction';
    $('auction-format').hidden = !hosting;
    $('room-format-note').hidden = (!mock && !legends) || mode !== 'join';
    if (legends) $('room-format-note').textContent = 'Classic Legends · Fantasy historical auction (180 IPL icons)';
    else if (mock) $('room-format-note').textContent = '2026 Mock Auction · Official IPL 2027 starting squads and purses';
    $('room-lookup').hidden = mode !== 'join';
    const canWatch = mode === 'join' && lookup?.canSpectate;
    $('watch-room').hidden = !canWatch;
    $('watch-room').disabled = busy;
    $('room-team-area').hidden = !hosting && (!lookup || canWatch);
    $('room-enter').textContent = mode === 'create' ? 'Create room' : 'Join room ' + (lookup?.code ?? '');
    updateEnter();
    const occupied = mode === 'join' ? lookup?.taken ?? [] : [];
    $('room-team-picker').innerHTML = teams.map(team => {
      const taken = occupied.includes(team[0]);
      return '<button type="button" class="team-option" style="--team:'+team[2]+'" data-team="'+team[0]+'" aria-pressed="'+
        (chosen === team[0])+'"'+(taken ? ' disabled title="Table taken"' : '')+'>'+crest(team)+'<span>'+team[1]+
        (mock ? '<small>'+format(mockTeams[team[0]][0])+' · '+(mockSquadLimit-mockTeams[team[0]][1].length)+' open</small>' : '')+'</span></button>';
    }).join('');
    renderRetainedPreview(mock);
  }

  function renderRetainedPreview(mock = mode === 'create' ? auctionFormat === mockFormat : isMock(lookup)) {
    const preview = $('retained-preview');
    preview.hidden = !mock || !chosen;
    if (preview.hidden) {
      preview.open = false;
      return;
    }
    const [,names] = mockTeams[chosen];
    $('retained-summary').textContent = 'Starting squad · ' + names.length + ' retained';
    $('retained-players').replaceChildren(...names.map(name => {
      const item = document.createElement('li');
      item.textContent = name.endsWith('*') ? name.slice(0,-1) + ' · Overseas' : name;
      return item;
    }));
  }

  function navigate(mode) {
    const url = new URL(location.href);
    url.searchParams.delete('room');
    if (mode === 'home') url.searchParams.delete('setup');
    else url.searchParams.set('setup',mode === 'create' ? 'host' : 'join');
    history.pushState(null,'',url);
    setMode(mode);
    $(mode === 'join' ? 'join-code' : 'rooms-title').focus();
  }

  function setMode(value) {
    lookupRequest++;
    mode = value;
    chosen = null;
    lookup = null;
    showStatus(unavailableReason);
    renderPicker();
  }

  function savedRooms() {
    const rooms = recentRooms().filter(room => validCode.test(room?.code) && (room.spectator || Object.hasOwn(teamById,room?.team)));
    $('room-history').hidden = !rooms.length;
    $('saved-rooms').replaceChildren(...rooms.map(room => {
      const button = document.createElement('button');
      button.className = 'saved-room';
      button.dataset.code = room.code;
      button.textContent = room.code + ' · ' + (room.spectator ? 'Spectator' : teamById[room.team][1]);
      return button;
    }));
  }

  async function findRoom(code) {
    if (!validCode.test(code)) return showStatus('Enter a six-digit room code.');
    lookup = null;
    chosen = null;
    const ticket = ++lookupRequest;
    showStatus('Finding room…');
    renderPicker();
    try {
      const result = await request('/api/rooms/' + code + '/lookup');
      if (ticket !== lookupRequest) return;
      showStatus();
      if (result.room) return enter(result);
      lookup = result;
      renderPicker();
    } catch (error) { if (ticket === lookupRequest) showStatus(error.message); }
  }

  async function open(code=null) {
    abortPendingPoll();
    $('room-home').hidden = false;
    $('auction-shell').hidden = true;
    document.body.classList.remove('in-auction');
    window.dispatchEvent(new CustomEvent('auction:hall-visibility', { detail: { visible: false } }));
    $('panel-toggle').hidden = true;
    for (const id of ['chat-open','stats-open','sfx-toggle','auction-menu']) $(id).hidden = true;
    $('auction-menu').open = false;
    $('resume-room').hidden = !active;
    ready = false;
    const setup = new URL(location.href).searchParams.get('setup');
    setMode(code || setup === 'join' ? 'join' : setup === 'host' ? 'create' : 'home');
    if (code) $('join-code').value = code;
    if (!$('guest-name').value) {
      try { $('guest-name').value = localStorage.getItem('auctionGuestName') ?? ''; }
      catch {}
    }
    savedRooms();
    showStatus('Connecting to rooms…');
    try {
      const [,health] = await Promise.all([request('/api/me'),request('/api/health')]);
      if (health?.multiplayer !== 'available') {
        throw new Error(health?.error || 'Online multiplayer is unavailable right now.');
      }
      unavailableReason = '';
      ready = true;
      updateEnter();
      showStatus();
      if (code) await findRoom(code);
    } catch (error) {
      unavailableReason = error.message;
      ready = false;
      updateEnter();
      showStatus(unavailableReason);
    }
  }

  async function command(name,data={}) {
    if (!active) return false;
    const code = active.room.code;
    abortPendingPoll();
    try {
      const snapshot = await request('/api/rooms/' + code + '/' + name,data);
      if (active?.room.code === code) {
        apply(snapshot);
        queuePoll();
      }
      return true;
    } catch (error) {
      notify(error.message);
      queuePoll(0);
      return false;
    }
  }

  $('rooms-open').onclick = () => { replaceRoomUrl(null); open(); };
  $('create-tab').onclick = () => navigate('create');
  $('join-tab').onclick = () => navigate('join');
  $('room-back').onclick = () => navigate('home');
  $('auction-format').onchange = event => {
    auctionFormat = event.target.value;
    renderPicker();
    $('auction-format').querySelector(':checked').focus();
  };
  window.addEventListener('popstate',() => {
    const code = new URL(location.href).searchParams.get('room');
    open(validCode.test(code ?? '') ? code : null);
  });
  $('room-lookup').onsubmit = event => {
    event.preventDefault();
    findRoom($('join-code').value.trim());
  };
  $('room-team-picker').onclick = event => {
    const button = event.target.closest('[data-team]');
    if (!button || button.disabled) return;
    chosen = button.dataset.team;
    for (const option of $('room-team-picker').children) option.setAttribute('aria-pressed',option.dataset.team === chosen);
    updateEnter();
    renderRetainedPreview();
  };
  $('guest-name').oninput = updateEnter;
  $('room-enter').onclick = async () => {
    const name = $('guest-name').value.trim();
    if (!ready || !name || !chosen || busy) return;
    busy = true;
    const submittedMode = mode;
    const submittedRoom = lookup?.code;
    $('room-enter').disabled = true;
    showStatus();
    try {
      const joining = submittedMode === 'join';
      const path = joining ? '/api/rooms/' + submittedRoom + '/join' : '/api/rooms';
      const snapshot = await request(path,{team:chosen,name,...(joining ? {} : {format:auctionFormat})});
      enter(snapshot);
    } catch (error) { showStatus(error.message); }
    finally { busy = false; updateEnter(); }
  };
  $('watch-room').onclick = async () => {
    if (busy || !lookup?.canSpectate) return;
    busy = true;
    $('watch-room').disabled = true;
    try { enter(await request('/api/rooms/' + lookup.code + '/spectate',{})); }
    catch (error) { showStatus(error.message); }
    finally { busy = false; $('watch-room').disabled = false; }
  };
  $('saved-rooms').onclick = async event => {
    const button = event.target.closest('[data-code]');
    if (!button) return;
    try { enter(await request('/api/rooms/' + button.dataset.code)); }
    catch (error) { showStatus(error.message); }
  };
  $('back-practice').onclick = () => goPractice('classic');
  $('back-practice-classic')?.addEventListener('click',() => goPractice(classicFormat));
  $('resume-room').onclick = () => { if (active) enter(active); };
  $('host-action').onclick = event => command(event.currentTarget.dataset.command);
  $('share-room').onclick = () => $('invite-dialog').showModal();
  $('copy-invite').onclick = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl(active.room.code));
      $('invite-dialog').close();
      notify('Room invite copied.');
    } catch {
      notify('Share room code ' + active.room.code + '.');
    }
  };
  $('settings-open').onclick = () => {
    const form = $('settings-form');
    form.elements.squad.value = active.room.settings.squad ?? 15;
    const mock = isMock(active.room);
    const legends = isClassic(active.room);
    $('mystery-setting').hidden = orderedPool(active.room);
    $('mock-settings-note').hidden = !mock;
    form.querySelectorAll('[data-classic-setting]').forEach(control => { control.hidden = mock; });
    form.querySelectorAll('[data-legends-setting]').forEach(control => { control.hidden = !legends; });
    form.querySelectorAll('[data-legends-option]').forEach(opt => { opt.hidden = !legends; opt.disabled = !legends; });
    if (!legends && Number(form.elements.squad.value) > 15) form.elements.squad.value = '15';
    for (const [key,value] of Object.entries(active.room.settings)) {
      const control = form.elements.namedItem(key);
      if (!control) continue;
      if (control.type === 'checkbox') control.checked = value;
      else control.value = value;
    }
    $('settings-dialog').showModal();
  };
  $('settings-form').onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('button[type=submit]');
    submit.disabled = true;
    const {seconds,purse,mystery,bonus,squad,overseas,poolSize} = form.elements;
    const payload = {seconds:Number(seconds.value),purse:Number(purse.value),mystery:mystery.checked,bonus:bonus.checked,squad:Number(squad.value)};
    if (isClassic(active.room)) {
      payload.overseas = Number(overseas.value);
      payload.poolSize = Number(poolSize.value);
    }
    if (await command('settings',payload)) {
      $('settings-dialog').close();
      notify('Auction settings saved.');
    }
    submit.disabled = false;
  };
  document.addEventListener('visibilitychange',() => { if (!document.hidden && active) queuePoll(0); });

  async function sendChat(data) {
    const code = active?.room.code;
    if (!code) throw new Error('Join a room before sending a message.');
    abortPendingPoll();
    const {entry} = await request('/api/rooms/' + code + '/chat',data);
    if (active?.room.code === code) queuePoll(0);
    return entry;
  }

  if (passedSolo === 'classic' || passedSolo === classicFormat) goPractice(classicFormat);
  else open(invite);
  return {command,sendChat,open,hasActiveRoom:() => !!active,refresh:() => queuePoll(0),abortPoll:abortPendingPoll};
}
