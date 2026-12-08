const TTL_SECONDS = 60 * 60 * 24 * 7;

const CREATE_LUA = [
  "if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end",
  "redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[3]))",
  "redis.call('SET', KEYS[2], ARGV[2], 'EX', tonumber(ARGV[3]))",
  'return 1'
].join('\n');

const SAVE_LUA = [
  "local ver = redis.call('GET', KEYS[2])",
  'if not ver or ver ~= ARGV[1] then return 0 end',
  "redis.call('SET', KEYS[1], ARGV[2], 'EX', tonumber(ARGV[4]))",
  "redis.call('SET', KEYS[2], ARGV[3], 'EX', tonumber(ARGV[4]))",
  'return 1'
].join('\n');

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(encoded) {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const HEALTH_LUA = [
  "redis.call('SET', KEYS[1], ARGV[1], 'EX', 30)",
  "local v = redis.call('GET', KEYS[1])",
  "local ttl = redis.call('TTL', KEYS[1])",
  "if v ~= ARGV[1] or ttl <= 0 then return 0 end",
  'return 1'
].join('\n');

export function redisStore(url, token, fetchImpl = fetch) {
  const endpoint = String(url).replace(/\/+$/, '');
  const headers = {
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json'
  };
  const roomKey = code => 'room:' + code;
  const verKey = code => 'roomver:' + code;
  const stickerKey = (code, id) => 'sticker:' + code + ':' + id;

  async function command(args) {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(args),
      cache: 'no-store',
      signal: AbortSignal.timeout(4500)
    });
    if (!response.ok) {
      throw new Error('Redis store returned HTTP ' + response.status);
    }
    const payload = await response.json();
    if (payload.error) {
      throw new Error('Redis command failed: ' + payload.error);
    }
    return payload.result;
  }

  return {
    async putSticker(code, id, type, bytes) {
      const value = JSON.stringify({ type, data: bytesToBase64(bytes) });
      await command(['SET', stickerKey(code, id), value, 'EX', TTL_SECONDS]);
    },
    async getSticker(code, id) {
      const raw = await command(['GET', stickerKey(code, id)]);
      if (!raw) return null;
      const { type, data } = JSON.parse(raw);
      return { body: base64ToBytes(data), type };
    },
    async deleteSticker(code, id) {
      await command(['DEL', stickerKey(code, id)]);
    },
    async create(code, room) {
      const created = await command([
        'EVAL', CREATE_LUA, 2, roomKey(code), verKey(code),
        JSON.stringify(room), String(room.revision ?? 0), String(TTL_SECONDS)
      ]);
      return Number(created) === 1;
    },
    async load(code) {
      const raw = await command(['GET', roomKey(code)]);
      if (!raw) return null;
      const room = JSON.parse(raw);
      return { room, version: room.revision ?? 0 };
    },
    async save(code, room, record) {
      const expected = String(record?.version ?? room.revision ?? 0);
      const saved = await command([
        'EVAL', SAVE_LUA, 2, roomKey(code), verKey(code),
        expected, JSON.stringify(room), String(room.revision), String(TTL_SECONDS)
      ]);
      return Number(saved) === 1;
    },
    async health() {
      const stamp = String(Date.now());
      const ok = await command(['EVAL', HEALTH_LUA, 1, 'auction:health', stamp]);
      return Number(ok) === 1;
    }
  };
}
