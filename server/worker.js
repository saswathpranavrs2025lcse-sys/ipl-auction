import assets from './assets.generated.js';
import { sqlStore } from './sql-store.js';
import { handleRequest } from './handler.js';

function staticResponse(url) {
  const path = url.pathname === '/' ? '/index.html' : url.pathname;
  const asset = Object.hasOwn(assets,path) ? assets[path] : null;
  if (!asset) return new Response('Not found',{status:404});
  const [type,body] = asset;
  return new Response(Uint8Array.from(atob(body),character => character.charCodeAt(0)),{
    headers:{
      'Content-Type':type,'X-Content-Type-Options':'nosniff',
      'Cache-Control':path.startsWith('/assets/') ? 'public, max-age=86400' : 'no-cache',
      'Referrer-Policy':'same-origin',
      'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.giphy.com; connect-src 'self' https://api.giphy.com; base-uri 'none'; form-action 'self'; object-src 'none'"
    }
  });
}

export default {
  fetch(request,env) {
    return handleRequest(request,{store:sqlStore(env.DB),storageType:'sqlite',sessionKey:env.GUEST_SESSION_KEY,giphyWebApiKey:env.GIPHY_WEB_API_KEY},staticResponse);
  }
};
