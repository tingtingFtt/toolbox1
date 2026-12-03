export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
type Token = { access_token?: string; expires_in?: number; scope?: string; error?: string };
type GoogleOAuth = { initTokenClient(options: { client_id: string; scope: string; include_granted_scopes: boolean; callback: (response: Token) => void; error_callback: (error: { type?: string }) => void }): { requestAccessToken(options: { prompt: string }): void } };
const sessions = new Map<string, { token: string; expiresAt: number }>();
let loading: Promise<void> | undefined;
const oauth = () => (window as unknown as { google?: { accounts?: { oauth2?: GoogleOAuth } } }).google?.accounts?.oauth2;
export function loadGoogleIdentity(): Promise<void> {
  if (oauth()) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => { script.remove(); reject(new Error('Google 登录组件加载超时，请检查网络后重试')); }, 20000);
    script.src = 'https://accounts.google.com/gsi/client'; script.async = true;
    script.onload = () => { clearTimeout(timeout); oauth() ? resolve() : reject(new Error('Google 登录组件不可用')); };
    script.onerror = () => { clearTimeout(timeout); script.remove(); reject(new Error('无法加载 Google 登录组件，请检查网络')); };
    document.head.appendChild(script);
  }).catch(error => { loading = undefined; throw error; });
  return loading;
}
/** Call directly in a button event after the library has loaded, preserving popup activation. */
export function connectGoogleDrive(clientId: string): Promise<void> {
  if (!clientId.trim()) return Promise.reject(new Error('请先填写 Google OAuth 客户端 ID'));
  const api = oauth();
  if (!api) return Promise.reject(new Error('请先加载 Google 登录组件'));
  disconnectGoogleDrive(clientId);
  return new Promise((resolve, reject) => {
    const client = api.initTokenClient({ client_id: clientId.trim(), scope: GOOGLE_DRIVE_SCOPE, include_granted_scopes: false,
      callback: result => {
        if (result.error || !result.access_token || !result.scope?.split(' ').includes(GOOGLE_DRIVE_SCOPE)) { reject(new Error('Google 授权未完成或未授予应用数据权限')); return; }
        sessions.set(clientId.trim(), { token: result.access_token, expiresAt: Date.now() + Number(result.expires_in || 3600) * 1000 }); resolve();
      }, error_callback: error => reject(new Error(error.type === 'popup_closed' ? '已取消 Google 登录' : '无法打开 Google 登录窗口，请允许弹窗后重试')),
    });
    client.requestAccessToken({ prompt: 'select_account' });
  });
}
/** Tokens returned by the one-use code/PKCE exchange stay in memory only. */
export function acceptGoogleDriveToken(clientId: string, token: string, expiresIn: number, scope: string) {
  if (!clientId || typeof token !== 'string' || !token || token.length > 8192 || !Number.isFinite(expiresIn) || expiresIn < 60 || expiresIn > 86400 || !scope.split(' ').includes(GOOGLE_DRIVE_SCOPE)) throw new Error('Google 授权响应无效，请重新登录');
  sessions.set(clientId.trim(), { token, expiresAt: Date.now() + expiresIn * 1000 });
}
export function googleDriveToken(clientId: string): string {
  const session = sessions.get(clientId.trim());
  if (!session || session.expiresAt <= Date.now() + 30000) { sessions.delete(clientId.trim()); throw new Error('Google Drive 尚未连接或授权已过期，请重新连接'); }
  return session.token;
}
export function isGoogleDriveConnected(clientId: string): boolean { try { googleDriveToken(clientId); return true; } catch { return false; } }
export function disconnectGoogleDrive(clientId: string) { sessions.delete(clientId.trim()); }
