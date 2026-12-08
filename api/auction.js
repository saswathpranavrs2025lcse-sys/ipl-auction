import { handleRequest } from '../server/handler.js';
import { blobStore } from '../server/blob-store.js';
import { bridgeStore } from '../server/bridge-store.js';
import { redisStore } from '../server/redis-store.js';

const {
  BLOB_READ_WRITE_TOKEN,
  UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN,
  KV_REST_API_URL,
  KV_REST_API_TOKEN,
  ROOM_BRIDGE_URL,
  ROOM_BRIDGE_TOKEN,
  ROOM_BRIDGE_KEY,
  GUEST_SESSION_KEY,
  GIPHY_WEB_API_KEY
} = process.env;
const redisUrl = (UPSTASH_REDIS_REST_URL || KV_REST_API_URL || '').trim();
const redisToken = (UPSTASH_REDIS_REST_TOKEN || KV_REST_API_TOKEN || '').trim();
const validRedis = /^https?:\/\//i.test(redisUrl) && redisToken.length > 0;
const redis = validRedis ? redisStore(redisUrl, redisToken) : null;
const blob = BLOB_READ_WRITE_TOKEN ? blobStore(BLOB_READ_WRITE_TOKEN) : null;
const primary = redis ?? blob;
const storageType = ROOM_BRIDGE_URL && ROOM_BRIDGE_TOKEN && ROOM_BRIDGE_KEY
  ? 'bridge'
  : redis ? 'redis' : blob ? 'blob' : 'none';
const store = ROOM_BRIDGE_URL && ROOM_BRIDGE_TOKEN && ROOM_BRIDGE_KEY
  ? bridgeStore({origin:ROOM_BRIDGE_URL,serviceToken:ROOM_BRIDGE_TOKEN,key:ROOM_BRIDGE_KEY},primary)
  : primary;

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/api/auction') {
      const route = url.searchParams.get('route') ?? '';
      if (!/^api\/[\w/-]+$/.test(route)) return new Response('Not found',{status:404});
      url.pathname = '/' + route;
      url.searchParams.delete('route');
      request = new Request(url,request);
    }
    return handleRequest(request,{
      store, storageType, giphyWebApiKey:GIPHY_WEB_API_KEY,
      sessionKey:GUEST_SESSION_KEY || redisToken || BLOB_READ_WRITE_TOKEN || ROOM_BRIDGE_KEY
    });
  }
};
