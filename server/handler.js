import { guest } from './auth.js';
import { json, createRoom, handleRoom, roomMembership } from './rooms.js';

import { stickerLimit } from '../public/stickers.js';

async function boundedBytes(request,limit) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const pieces = [];
  let length = 0;
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      return null;
    }
    pieces.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const piece of pieces) {
    bytes.set(piece,offset);
    offset += piece.byteLength;
  }
  return bytes;
}

function stickerType(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const text = (start,end) => String.fromCharCode(...bytes.subarray(start,end));
  if ([137,80,78,71,13,10,26,10].every((byte,index) => bytes[index] === byte)) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (['GIF87a','GIF89a'].includes(text(0,6))) return 'image/gif';
  if (text(0,4) === 'RIFF' && text(8,12) === 'WEBP') return 'image/webp';
  return null;
}

async function uploadSticker(request,store,user,code) {
  if (!(await roomMembership(store,user,code))) return json({error:'Join this room first.'},403);
  const bytes = await boundedBytes(request,stickerLimit);
  if (!bytes) return json({error:'Choose a sticker under 512 KB.'},413);
  const type = stickerType(bytes);
  if (!type) return json({error:'Choose a PNG, JPEG, GIF or WebP sticker.'},415);

  const id = crypto.randomUUID();
  await store.putSticker(code,id,type,bytes);
  const response = await handleRoom(store,user,code,'uploadedSticker',{id});
  if (!response.ok) await store.deleteSticker(code,id).catch(() => {});
  return response;
}

async function getBody(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return null;
  const bytes = await boundedBytes(request,4096);
  if (!bytes) return null;
  try {
    const value=JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

async function route(request,env,serveStatic) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  if (!path.startsWith('/api/')) {
    return method === 'GET' ? serveStatic(url) : json({error:'Method not allowed.'},405);
  }
  if (method === 'GET' && path === '/api/gifs') return json({apiKey:env.giphyWebApiKey || null});
  if (method === 'GET' && path === '/api/health') {
    const storage = env.storageType || (env.DB ? 'sqlite' : env.store ? 'custom' : 'none');
    if (!env.store || !env.sessionKey) {
      return json({
        storage:'none',
        status:'not_configured',
        multiplayer:'unavailable',
        error:'Online multiplayer storage is not configured. Please configure Upstash Redis.'
      },503);
    }
    try {
      const ok = env.store.health ? await env.store.health() : true;
      return json({
        storage,
        status:ok ? 'connected' : 'unavailable',
        multiplayer:ok ? 'available' : 'unavailable',
        ...(ok ? {} : {error:'Online auction service is temporarily unavailable. Please try again.'})
      },ok ? 200 : 503);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const blobDown = storage === 'blob';
      const suspended = blobDown || /suspend|quota|limit/i.test(msg);
      return json({
        storage,
        status:suspended ? 'quota_exceeded' : 'unavailable',
        multiplayer:'unavailable',
        error:suspended
          ? 'Online room Blob storage quota reached or suspended. Configure Upstash Redis in Vercel, or play Solo Practice.'
          : 'Online auction service is temporarily unavailable. Please try again.'
      },503);
    }
  }
  if (!env.store || !env.sessionKey) return json({error:'Online multiplayer storage is not configured. Please configure Upstash Redis.'},503);
  if (method === 'POST' && request.headers.get('Origin') !== url.origin) return json({error:'Invalid request origin.'},403);
  const user = await guest(request,env.sessionKey);
  const response = await roomRequest(request,env.store,path,method,user);
  if (user.cookie) response.headers.append('Set-Cookie',user.cookie);
  return response;
}

async function roomRequest(request,store,path,method,user) {
  if (method === 'GET' && path === '/api/me') return json({ready:true});
  if (method === 'POST' && path === '/api/rooms') {
    const data = await getBody(request);
    return data ? createRoom(store,user,data) : json({error:'Invalid request.'},400);
  }
  const media = path.match(/^\/api\/rooms\/(\d{6})\/stickers\/([a-f0-9-]{36})$/);
  if (media && method === 'GET') {
    const [,code,id] = media;
    if (!(await roomMembership(store,user,code,true))) return json({error:'Join this room first.'},403);
    const image = await store.getSticker(code,id);
    return image ? new Response(image.body,{headers:{
      'Content-Type':image.type,'Cache-Control':'private, max-age=300','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'none'; sandbox"
    }}) : json({error:'Sticker not found.'},404);
  }
  const match = path.match(/^\/api\/rooms\/(\d{6})(?:\/(\w+))?$/);
  if (!match) return json({error:'Page not found.'},404);
  const [,code,command='state'] = match;
  if (method === 'POST' && command === 'sticker') return uploadSticker(request,store,user,code);
  if (method === 'GET' && ['state','lookup'].includes(command)) {
    const since = new URL(request.url).searchParams.get('since');
    return handleRoom(store,user,code,command,{since:since !== null && /^\d+$/.test(since) ? Number(since) : null});
  }
  if (method === 'POST' && ['join','spectate','settings','start','bid','chat','pause','resume','finish','confirmFinish','kick','trade','tradeReply','addPlayer','speed','skip','restartLot','nextLot'].includes(command)) {
    const data = await getBody(request);
    return data ? handleRoom(store,user,code,command,data) : json({error:'Invalid request.'},400);
  }
  return json({error:'Method not allowed.'},405);
}

export async function handleRequest(request,env,serveStatic = () => json({error:'Page not found.'},404)) {
    try {
      return await route(request,env,serveStatic);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      console.error('Auction request failed',err instanceof Error ? err.name + ': ' + msg : 'unknown');
      if (env.storageType !== 'redis' && /suspend|quota|limit/i.test(msg)) {
        return json({error:'Online room storage quota reached. Play Solo Practice anytime, or connect Upstash Redis in Vercel Storage.'},503);
      }
      return json({error:'Online auction service is temporarily unavailable. Please try again.'},503);
    }
}
