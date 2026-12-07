/** Network transport shared by connection checks, pull and push. Never infer write access from a probe. */
export interface TavernConnectionStatus {
  status: 'disconnected' | 'connecting' | 'reachable' | 'connected' | 'error';
  canRead?: boolean;
  canWrite?: boolean;
  latencyMs?: number;
  serverVersion?: string;
  errorMessage?: string;
  lastChecked?: number;
  serverUrl?: string;
}
export function normalizeServerUrl(rawUrl: string): string {
  let value = rawUrl.trim() || 'http://127.0.0.1:8000';
  if (!/^https?:\/\//i.test(value)) value = 'http://' + value;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('请填写不含账号、查询参数和锚点的 HTTP/HTTPS 酒馆地址');
  return url.href.replace(/\/+$/, '');
}
export function createApiHeaders(apiKey?: string, contentType?: string): Headers {
  const headers = new Headers({ Accept: 'application/json' });
  if (contentType) headers.set('Content-Type', contentType);
  if (apiKey?.trim()) { headers.set('Authorization', `Bearer ${apiKey.trim()}`); headers.set('x-api-key', apiKey.trim()); }
  return headers;
}
export async function createTavernSession(base: string, apiKey?: string, signal?: AbortSignal) {
  const headers = createApiHeaders(apiKey);
  const response = await fetch(`${base}/csrf-token`, { headers, credentials: 'include', signal });
  if (response.status === 401 || response.status === 403) throw Error(`鉴权失败 (${response.status})，请检查酒馆会话、白名单或访问令牌`);
  if (response.ok) {
    const data = await response.json().catch(() => null);
    if (typeof data?.token === 'string') headers.set('X-CSRF-Token', data.token);
  } else if (![404, 405].includes(response.status)) throw Error(`读取酒馆会话失败 (${response.status})`);
  return async (path: string, init: RequestInit = {}) => {
    const merged = new Headers(headers); new Headers(init.headers).forEach((value, key) => merged.set(key, value));
    return fetch(`${base}${path}`, { ...init, headers: merged, credentials: 'include', signal: init.signal || signal });
  };
}
export async function fetchTavernCharacters(request: Awaited<ReturnType<typeof createTavernSession>>) {
  let response = await request('/api/characters/all', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  if ([404, 405].includes(response.status)) response = await request('/api/characters');
  if (!response.ok) throw Error(`读取角色列表失败 (${response.status})`);
  const data = await response.json();
  if (!Array.isArray(data) || !data.every(item => typeof item === 'string' || item && typeof item === 'object' && typeof (item.avatar || item.name) === 'string')) throw Error('角色列表格式不正确');
  return data;
}
export async function testSillyTavernConnection(rawUrl: string, apiKey?: string, externalSignal?: AbortSignal): Promise<TavernConnectionStatus> {
  let serverUrl: string;
  try { serverUrl = normalizeServerUrl(rawUrl); } catch (error) { return { status: 'error', errorMessage: (error as Error).message }; }
  const controller = new AbortController(), start = Date.now();
  const abort = () => controller.abort(); externalSignal?.addEventListener('abort', abort, { once: true });
  if (externalSignal?.aborted) controller.abort();
  const timer = setTimeout(abort, 6000);
  const base = () => ({ serverUrl, lastChecked: Date.now(), latencyMs: Math.max(1, Date.now() - start), canWrite: false });
  try {
    const request = await createTavernSession(serverUrl, apiKey, controller.signal);
    await fetchTavernCharacters(request);
    return { ...base(), status: 'connected', canRead: true, serverVersion: '角色列表可读取' };
  } catch (error) {
    const message = (error as Error).message;
    if (controller.signal.aborted) return { ...base(), status: 'error', errorMessage: externalSignal?.aborted ? '已取消连接检查' : '连接超时，请检查酒馆地址和服务状态' };
    // Opaque proves neither the identity of the server nor readable/writable API access.
    if (error instanceof TypeError) {
      try {
        const probe = await fetch(`${serverUrl}/`, { mode: 'no-cors', signal: controller.signal });
        if (probe.type === 'opaque' || probe.ok) return { ...base(), status: 'reachable', canRead: false, errorMessage: '地址有响应，角色接口未验证；请检查本地网络权限、跨域和酒馆登录状态' };
      } catch { /* Preserve the useful failure below. */ }
    }
    return { ...base(), status: 'error', errorMessage: error instanceof TypeError ? '无法读取酒馆，请检查服务、浏览器本地网络权限及跨域配置' : message };
  } finally { clearTimeout(timer); externalSignal?.removeEventListener('abort', abort); }
}
