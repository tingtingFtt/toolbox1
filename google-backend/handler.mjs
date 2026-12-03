import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const AUTHORIZATION = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const PREFIX = '/api/google-auth';
class AuthError extends Error { constructor(status, message) { super(message); this.status = status; } }
const random = () => randomBytes(32).toString('base64url');
const proofPattern = /^[A-Za-z0-9_-]{43,128}$/;
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
function webUrl(value) {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) || url.username || url.password || url.hash || url.search) throw new Error('invalid URL');
  return url;
}
function configuration(env) {
  const front = webUrl(env.GOOGLE_FRONTEND_URL || 'https://tingtingftt.github.io/toolbox1/');
  const configured = !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI);
  if (!configured) return { front, configured: false };
  const callback = webUrl(env.GOOGLE_REDIRECT_URI);
  if (!callback.pathname.endsWith(`${PREFIX}/callback`) || !/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(env.GOOGLE_CLIENT_ID)) throw new Error('invalid OAuth configuration');
  return { front, callback, configured: true, clientId: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET };
}
function readJson(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw new AuthError(415, '请使用 JSON 请求');
  if (Number(req.headers['content-length']) > 8192) { req.resume(); throw new AuthError(413, '授权请求过大'); }
  return new Promise((resolve, reject) => {
    let body = '', size = 0, failed = false;
    req.on('data', chunk => { size += chunk.length; if (size > 8192) { if (!failed) reject(new AuthError(413, '授权请求过大')); failed = true; return; } body += chunk; });
    req.on('end', () => { if (failed) return; try { const parsed = JSON.parse(body); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(); resolve(parsed); } catch { reject(new AuthError(400, '授权请求格式错误')); } });
    req.on('error', () => reject(new AuthError(400, '授权请求已中断')));
  });
}
/** In-memory, short-lived authorization codes only. No refresh tokens, user passwords or permanent token sessions. */
export function createGoogleAuthHandler({ env = process.env, fetchImpl = fetch, now = Date.now, passthrough = false } = {}) {
  const attempts = new Map(), tickets = new Map(), limits = new Map();
  const clean = () => { for (const store of [attempts, tickets, limits]) for (const [id, item] of store) if (item.expiresAt <= now()) store.delete(id); };
  return async (req, res, next) => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (!url.pathname.startsWith(PREFIX + '/')) { if (passthrough && next) return next(); res.statusCode = 404; res.end(); return; }
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('Pragma', 'no-cache'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Content-Type-Options', 'nosniff');
    const json = (status, value) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(value)); };
    try {
      clean();
      let config;
      try { config = configuration(env); } catch { throw new AuthError(503, 'Google 登录服务配置无效，请检查服务端环境变量'); }
      const origin = req.headers.origin;
      if (origin === config.front.origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
      if (req.method === 'OPTIONS') {
        if (origin !== config.front.origin) throw new AuthError(403, '不允许此网页使用授权服务');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.statusCode = 204; res.end(); return;
      }
      if (url.pathname === `${PREFIX}/config` && req.method === 'GET') {
        if (origin && origin !== config.front.origin) throw new AuthError(403, '不允许此网页使用授权服务');
        json(200, { configured: config.configured, ...(config.configured ? { clientId: config.clientId, returnUrl: config.front.href } : {} ) }); return;
      }
      if (!config.configured) throw new AuthError(503, 'Google 登录服务尚未配置客户端 ID、客户端密钥和回调地址');
      if (url.pathname === `${PREFIX}/callback` && req.method === 'GET') {
        const state = url.searchParams.get('state'), attempt = attempts.get(state);
        const target = new URL(config.front);
        const fragment = new URLSearchParams({ google_drive_login: '1' });
        if (!attempt || url.searchParams.getAll('state').length !== 1) fragment.set('error', 'invalid_state');
        else {
          attempts.delete(state); fragment.set('state', attempt.nonce);
          if (url.searchParams.has('error')) fragment.set('error', url.searchParams.get('error') === 'access_denied' ? 'access_denied' : 'authorization_failed');
          else {
            const code = url.searchParams.get('code');
            if (!code || code.length > 8192 || url.searchParams.getAll('code').length !== 1) fragment.set('error', 'authorization_failed');
            else {
              if (tickets.size >= 512) throw new AuthError(429, '登录请求较多，请稍后重试');
              const ticket = random(); tickets.set(ticket, { ...attempt, code, expiresAt: now() + 90000 }); fragment.set('ticket', ticket);
            }
          }
        }
        target.hash = fragment.toString(); res.statusCode = 303; res.setHeader('Location', target.href); res.end(); return;
      }
      if (req.method !== 'POST') throw new AuthError(405, '不支持此请求方式');
      if (origin !== config.front.origin) throw new AuthError(403, '不允许此网页使用授权服务');
      const ip = req.socket.remoteAddress || 'unknown', limit = limits.get(ip) || { count: 0, expiresAt: now() + 60000 };
      if (limit.count++ >= 30 || limits.size >= 2048 && !limits.has(ip)) throw new AuthError(429, '登录请求过于频繁，请稍后重试');
      limits.set(ip, limit);
      const body = await readJson(req);
      if (url.pathname === `${PREFIX}/start`) {
        if (typeof body.nonce !== 'string' || typeof body.challenge !== 'string' || !proofPattern.test(body.nonce) || !/^[A-Za-z0-9_-]{43}$/.test(body.challenge || '')) throw new AuthError(400, '登录校验参数无效');
        if (attempts.size >= 512) throw new AuthError(429, '登录请求较多，请稍后重试');
        const state = random(); attempts.set(state, { nonce: body.nonce, challenge: body.challenge, expiresAt: now() + 10 * 60 * 1000 });
        const auth = new URL(AUTHORIZATION);
        auth.search = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.callback.href, response_type: 'code', scope: SCOPE, state, code_challenge: body.challenge, code_challenge_method: 'S256', access_type: 'online', include_granted_scopes: 'false', prompt: 'select_account' }).toString();
        json(200, { authorizationUrl: auth.href }); return;
      }
      if (url.pathname !== `${PREFIX}/exchange`) throw new AuthError(404, '授权接口不存在');
      const ticket = tickets.get(body.ticket);
      if (!ticket || typeof body.ticket !== 'string' || typeof body.verifier !== 'string' || !proofPattern.test(body.verifier) || !equal(ticket.nonce, body.nonce) || !equal(ticket.challenge, createHash('sha256').update(body.verifier).digest('base64url'))) throw new AuthError(400, '登录已失效或校验失败，请重新登录');
      tickets.delete(body.ticket); // Consume before the network request; parallel exchanges cannot replay it.
      let response, data;
      try {
        response = await fetchImpl(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: config.clientId, client_secret: config.secret, code: ticket.code, code_verifier: body.verifier, redirect_uri: config.callback.href, grant_type: 'authorization_code' }), signal: AbortSignal.timeout(20000) });
        data = await response.json();
      } catch { throw new AuthError(502, 'Google 授权交换失败，请重新登录'); }
      if (!response.ok) throw new AuthError(502, 'Google 拒绝本次授权，请检查回调配置后重新登录');
      const expiresIn = Number(data.expires_in);
      if (typeof data.access_token !== 'string' || !data.access_token || data.access_token.length > 8192 || !Number.isFinite(expiresIn) || expiresIn < 60 || expiresIn > 86400 || String(data.token_type).toLowerCase() !== 'bearer' || !String(data.scope || '').split(' ').includes(SCOPE)) throw new AuthError(403, 'Google 未授予完整的 Drive 应用数据权限，请重新授权');
      json(200, { clientId: config.clientId, accessToken: data.access_token, expiresIn, scope: data.scope });
    } catch (error) { json(error instanceof AuthError ? error.status : 500, { error: error instanceof AuthError ? error.message : 'Google 登录服务暂时不可用，请稍后重试' }); }
  };
}
