import { acceptGoogleDriveToken, disconnectGoogleDrive, GOOGLE_DRIVE_SCOPE } from './googleDriveAuth';
declare const __GOOGLE_AUTH_BASE_URL__: string | undefined;
const PENDING_KEY = 'toolbox_google_redirect:v1';
const CONFIG_KEY = 'tavern_vault_cloud_sync_config';
interface PendingLogin { nonce: string; verifier: string; clientId: string; baseUrl: string; returnUrl: string; createdAt: number }
export interface GoogleRedirectResult { attempted: boolean; connected?: boolean; error?: string; clientId?: string }
let result: GoogleRedirectResult = { attempted: false };
let completion: Promise<GoogleRedirectResult> | undefined;
export const getGoogleRedirectResult = () => result;
export function defaultGoogleAuthBaseUrl() { return typeof __GOOGLE_AUTH_BASE_URL__ === 'string' ? __GOOGLE_AUTH_BASE_URL__ : ''; }
export function googleAuthEndpoint(baseUrl: string, route: string, location = window.location): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!base) {
    if (location.protocol === 'file:' || /(^|\.)github\.io$/i.test(location.hostname)) throw new Error('当前网页尚未连接 Google 登录服务，请在高级设置填写已部署的授权服务地址');
    return `${location.origin}/api/google-auth/${route}`;
  }
  const parsed = new URL(base);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if ((parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) || parsed.username || parsed.password || parsed.hash || parsed.search) throw new Error('Google 登录服务地址必须为 HTTPS，且不含账号、查询参数或锚点');
  return `${base}${base.endsWith('/api') ? '' : '/api'}/google-auth/${route}`;
}
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
export function googleLoginNonce() { return base64url(crypto.getRandomValues(new Uint8Array(32))); }
export async function googlePkceChallenge(verifier: string) { return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))); }
async function request(base: string, route: string, body?: any) {
  const response = await fetch(googleAuthEndpoint(base, route), { method: body ? 'POST' : 'GET', credentials: 'omit', cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : {}, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(25000) });
  if (!(response.headers.get('Content-Type') || '').includes('application/json')) throw new Error('Google 登录服务返回了网页，请检查高级设置中的服务地址是否已部署授权接口');
  let data;
  try { data = await response.json(); } catch { throw new Error('Google 登录服务返回了无效数据，请检查服务状态'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Google 登录服务返回的数据格式不正确');
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Google 登录服务请求失败，请重试');
  return data;
}
function savePublicConfig(clientId: string, baseUrl: string) {
  const saved = JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}');
  localStorage.setItem(CONFIG_KEY, JSON.stringify({ ...saved, provider: 'google_drive', googleDrive: { rootPath: 'toolbox1', ...(saved.googleDrive || {}), clientId, authBaseUrl: baseUrl } }));
}
/** Only PKCE verifier/nonce and public service settings survive the navigation. */
export async function beginGoogleDriveRedirect(baseUrl = defaultGoogleAuthBaseUrl(), beforeNavigate?: () => Promise<void>, navigate = (url: string) => window.location.assign(url)) {
  const data = await request(baseUrl, 'config');
  if (!data.configured || typeof data.clientId !== 'string') throw new Error('Google 登录服务尚未配置，请先在服务端设置 OAuth 客户端 ID、密钥及回调地址');
  const returnUrl = new URL(data.returnUrl);
  if (returnUrl.origin !== window.location.origin || returnUrl.username || returnUrl.password || returnUrl.hash || returnUrl.search) throw new Error('授权服务配置的返回网址与当前网页不一致，请检查服务端 GOOGLE_FRONTEND_URL');
  await beforeNavigate?.();
  const pending: PendingLogin = { nonce: googleLoginNonce(), verifier: googleLoginNonce(), clientId: data.clientId, baseUrl, returnUrl: returnUrl.href, createdAt: Date.now() };
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  try {
    savePublicConfig(pending.clientId, baseUrl);
    const start = await request(baseUrl, 'start', { nonce: pending.nonce, challenge: await googlePkceChallenge(pending.verifier) });
    const target = new URL(start.authorizationUrl);
    if (['response_type', 'client_id', 'code_challenge', 'code_challenge_method', 'scope'].some(key => target.searchParams.getAll(key).length !== 1) || target.origin !== 'https://accounts.google.com' || target.pathname !== '/o/oauth2/v2/auth' || target.searchParams.get('response_type') !== 'code' || target.searchParams.get('client_id') !== pending.clientId || target.searchParams.get('code_challenge') !== await googlePkceChallenge(pending.verifier) || target.searchParams.get('code_challenge_method') !== 'S256' || target.searchParams.get('scope') !== GOOGLE_DRIVE_SCOPE) throw new Error('授权服务返回了无效的 Google 登录地址');
    disconnectGoogleDrive(pending.clientId);
    navigate(target.href);
  } catch (error) { sessionStorage.removeItem(PENDING_KEY); throw error; }
}
/** Called before React mounts. Strip the handoff immediately, then redeem a one-use ticket with the browser's verifier. */
export function completeGoogleDriveRedirect(): Promise<GoogleRedirectResult> {
  if (completion) return completion;
  completion = (async () => {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    if (hash.get('google_drive_login') !== '1') return result;
    result = { attempted: true };
    try {
      const callbackUrl = new URL(window.location.href);
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
      const encoded = sessionStorage.getItem(PENDING_KEY); sessionStorage.removeItem(PENDING_KEY);
      if (!encoded) throw new Error('未找到本次登录记录，请重新点击 Google 登录');
      const pending = JSON.parse(encoded) as PendingLogin;
      if (!pending || typeof pending.nonce !== 'string' || typeof pending.verifier !== 'string' || typeof pending.clientId !== 'string' || typeof pending.baseUrl !== 'string' || typeof pending.returnUrl !== 'string' || !Number.isFinite(pending.createdAt)) throw new Error('本次登录记录无效，请重新登录');
      if (Date.now() - pending.createdAt > 10 * 60 * 1000 || pending.createdAt > Date.now() + 30000 || hash.getAll('state').length !== 1 || hash.get('state') !== pending.nonce || callbackUrl.origin + callbackUrl.pathname !== pending.returnUrl) throw new Error('Google 登录已失效或校验失败，请重新登录');
      if (hash.has('error')) throw new Error(hash.get('error') === 'access_denied' ? '已取消 Google 授权，可重新登录' : 'Google 授权未完成，请重新登录');
      const ticket = hash.get('ticket');
      if (!ticket || hash.getAll('ticket').length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(ticket)) throw new Error('Google 登录返回凭证无效，请重新登录');
      const data = await request(pending.baseUrl, 'exchange', { ticket, verifier: pending.verifier, nonce: pending.nonce });
      if (data.clientId !== pending.clientId || typeof data.scope !== 'string' || !data.scope.split(' ').includes(GOOGLE_DRIVE_SCOPE)) throw new Error('Google 授权范围或客户端校验失败，请重新登录');
      savePublicConfig(pending.clientId, pending.baseUrl);
      acceptGoogleDriveToken(data.clientId, data.accessToken, data.expiresIn, data.scope);
      result = { attempted: true, connected: true, clientId: data.clientId };
    } catch (error) { result = { attempted: true, error: error instanceof Error ? error.message : 'Google 登录失败，请重试' }; }
    return result;
  })();
  return completion;
}
