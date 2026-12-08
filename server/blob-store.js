import { del, get, head, put, BlobPreconditionFailedError, BlobError } from '@vercel/blob';

export function blobStore(token) {
  const pathname = code => 'rooms/' + code + '.json';
  const options = {access:'private',token};
  const stickerPath = (code,id) => 'stickers/' + code + '/' + id;
  return {
    async putSticker(code,id,type,bytes) {
      await put(stickerPath(code,id),bytes,{...options,contentType:type,allowOverwrite:false});
    },
    async getSticker(code,id) {
      const result = await get(stickerPath(code,id),options);
      return result?.statusCode === 200 ? {body:result.stream,type:result.blob.contentType} : null;
    },
    async deleteSticker(code,id) {
      await del(stickerPath(code,id),{token});
    },
    async create(code,room) {
      try {
        await put(pathname(code),JSON.stringify(room),{...options,contentType:'application/octet-stream',allowOverwrite:false});
        return true;
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError || (error instanceof BlobError && /already exists/i.test(error.message))) return false;
        throw error;
      }
    },
    async load(code) {
      const path = pathname(code);
      const result = await get(path,{...options,useCache:false,abortSignal:AbortSignal.timeout(2500),headers:{'accept-encoding':'identity'}});
      if (!result || result.statusCode === 404) return null;
      if (result.statusCode !== 200) throw new Error('Could not read room');
      const room = await new Response(result.stream).json();
      const etag = result.blob.etag;
      const needsHead = etag.startsWith('W/') || Boolean(result.headers.get('content-encoding'));
      return {room,version:room.revision,etag,needsHead};
    },
    async save(code,room,record) {
      let etag = record.etag;
      if (record.needsHead) {
        // Resolve the authoritative storage ETag only when actually writing, avoiding
        // paid/quota-limited Blob HEAD operations on read-only state polls.
        const metadata = await head(pathname(code),{token});
        const identity = value => value.replace(/^W\//,'').replace(/-(br|gzip|deflate|zstd)"$/,'"');
        if (identity(etag) === identity(metadata.etag)) etag = metadata.etag;
      }
      if (!etag) throw new Error('Room version unavailable');
      try {
        await put(pathname(code),JSON.stringify(room),{...options,contentType:'application/octet-stream',allowOverwrite:true,ifMatch:etag});
        return true;
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError) return false;
        throw error;
      }
    },
    async health() {
      const result = await get(pathname('000000'),{...options,useCache:true,abortSignal:AbortSignal.timeout(2500)});
      return !result || result.statusCode === 200 || result.statusCode === 404;
    }
  };
}
