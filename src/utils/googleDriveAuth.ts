import { firebaseAccountEpoch, getFirebaseAccountState, prepareFirebaseAccount, signInFirebaseAccount, subscribeFirebaseAccount, usesFirebaseAccount } from './firebaseAccount';
declare const __GOOGLE_CLIENT_ID__: string | undefined;
export function defaultGoogleDriveClientId(): string { return typeof __GOOGLE_CLIENT_ID__ === 'string' ? __GOOGLE_CLIENT_ID__.trim() : ''; }
export function resolveGoogleDriveClientId(clientId = ''): string { return clientId.trim() || defaultGoogleDriveClientId(); }
export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
export const GOOGLE_LIBRARY_SCOPE = 'https://www.googleapis.com/auth/drive.file';
type Token = { access_token?: string; expires_in?: number; scope?: string; error?: string };
type GoogleOAuth = { initTokenClient(options: { client_id: string; scope: string; include_granted_scopes: boolean; callback: (response: Token) => void; error_callback: (error: { type?: string }) => void }): { requestAccessToken(options: { prompt: string }): void } };
const sessions = new Map<string, { token: string; expiresAt: number; firebaseUid?: string; firebaseEpoch?: string; scopes: string[] }>();
const pendingLogins = new Map<string, { id: symbol; reject: (error: Error) => void }>();
const sessionListeners = new Set<() => void>();
export function subscribeGoogleDriveSessions(listener: () => void) { sessionListeners.add(listener); return () => { sessionListeners.delete(listener); }; }
function notifySessions() { sessionListeners.forEach(listener => listener()); }
subscribeFirebaseAccount(() => {
  const uid = getFirebaseAccountState().user?.uid;
  for (const [clientId, session] of sessions) if (session.firebaseUid && (session.firebaseUid !== uid || session.firebaseEpoch !== firebaseAccountEpoch())) sessions.delete(clientId);
  notifySessions();
});
let loading: Promise<void> | undefined;
const oauth = () => (window as unknown as { google?: { accounts?: { oauth2?: GoogleOAuth } } }).google?.accounts?.oauth2;
export async function loadGoogleIdentity(clientId = ''): Promise<void> {
  if (usesFirebaseAccount(resolveGoogleDriveClientId(clientId))) await prepareFirebaseAccount();
  await loadGoogleScript();
}
function loadGoogleScript(): Promise<void> {
  if (oauth()) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => { script.remove(); reject(new Error('Google 登录组件加载超时，请检查网络后重试')); }, 20000);
    script.src = 'https://accounts.google.com/gsi/client'; script.async = true;
    script.onload = () => { clearTimeout(timeout); if (oauth()) resolve(); else { script.remove(); reject(new Error('Google 登录组件不可用')); } };
    script.onerror = () => { clearTimeout(timeout); script.remove(); reject(new Error('无法加载 Google 登录组件，请检查网络')); };
    document.head.appendChild(script);
  }).catch(error => { loading = undefined; throw error; });
  return loading;
}
/** Call directly in a button event after the library has loaded, preserving popup activation. */
export function connectGoogleDrive(clientId = ''): Promise<void> {
  clientId = resolveGoogleDriveClientId(clientId);
  if (!clientId) return Promise.reject(new Error('站点尚未配置 Google 登录，请由管理员设置 Web OAuth 客户端 ID'));
  const api = oauth();
  if (!api) return Promise.reject(new Error('请先加载 Google 登录组件'));
  disconnectGoogleDrive(clientId);
  return new Promise((resolve, reject) => {
    const id = Symbol('google-login');
    pendingLogins.set(clientId, { id, reject });
    const finish = (error?: Error) => {
      if (pendingLogins.get(clientId)?.id !== id) return;
      pendingLogins.delete(clientId);
      if (error) reject(error); else resolve();
    };
    try {
      const client = api.initTokenClient({ client_id: clientId, scope: usesFirebaseAccount(clientId) ? `${GOOGLE_DRIVE_SCOPE} ${GOOGLE_LIBRARY_SCOPE} openid email profile` : `${GOOGLE_DRIVE_SCOPE} ${GOOGLE_LIBRARY_SCOPE}`, include_granted_scopes: false,
        callback: async result => {
          if (pendingLogins.get(clientId)?.id !== id) return;
          if (result.error === 'access_denied') { finish(new Error('已取消 Google 授权，可重新登录')); return; }
          if (result.error) { finish(new Error('Google 授权失败，请检查站点 OAuth 配置后重试')); return; }
          const token = result.access_token || '', expiry = Number(result.expires_in ?? 3600), scope = result.scope || '';
          if (!validGoogleToken(clientId, token, expiry, scope)) { finish(new Error('Google 授权未完成或未授予有效的 Drive 应用数据权限，请重新授权')); return; }
          const receivedAt = Date.now();
          try {
            let uid: string | undefined;
            if (usesFirebaseAccount(clientId)) {
              const account = await signInFirebaseAccount(token, () => pendingLogins.get(clientId)?.id === id);
              if (!account || pendingLogins.get(clientId)?.id !== id) return;
              if (getFirebaseAccountState().user?.uid !== account) throw new Error('账号已变化，请重新登录');
              uid = account;
            }
            acceptGoogleDriveToken(clientId, token, expiry - (Date.now() - receivedAt) / 1000, scope, uid); finish();
          } catch (error) { finish(error instanceof Error ? error : new Error('Google 登录失败，请重试')); }
        }, error_callback: error => finish(new Error(error.type === 'popup_closed' ? '已取消 Google 登录' : '无法打开 Google 登录窗口，请允许弹窗后重试')),
      });
      client.requestAccessToken({ prompt: 'select_account' });
    } catch { finish(new Error('无法打开 Google 登录窗口，请重新加载登录组件后重试')); }
  });
}
/** Tokens returned by the one-use code/PKCE exchange stay in memory only. */
function validGoogleToken(clientId: string, token: string, expiresIn: number, scope: string) {
  return !!clientId.trim() && typeof token === 'string' && !!token && token.length <= 8192 && Number.isFinite(expiresIn) && expiresIn >= 60 && expiresIn <= 86400 && scope.split(' ').includes(GOOGLE_DRIVE_SCOPE);
}
export function acceptGoogleDriveToken(clientId: string, token: string, expiresIn: number, scope: string, firebaseUid?: string) {
  if (!validGoogleToken(clientId, token, expiresIn, scope)) throw new Error('Google 授权响应无效，请重新登录');
  sessions.set(clientId.trim(), { token, expiresAt: Date.now() + expiresIn * 1000, firebaseUid, scopes: scope.split(' '), ...(firebaseUid ? { firebaseEpoch: firebaseAccountEpoch() } : {}) });
  notifySessions();
}
export function googleDriveToken(clientId: string): string {
  clientId = resolveGoogleDriveClientId(clientId);
  const session = sessions.get(clientId.trim());
  if (!session || session.expiresAt <= Date.now() + 30000 || (session.firebaseUid && (session.firebaseUid !== getFirebaseAccountState().user?.uid || session.firebaseEpoch !== firebaseAccountEpoch()))) { sessions.delete(clientId.trim()); throw new Error('Google Drive 尚未连接或授权已过期，请重新连接'); }
  return session.token;
}
export function isGoogleDriveConnected(clientId: string): boolean { try { googleDriveToken(clientId); return true; } catch { return false; } }
export function disconnectGoogleDrive(clientId: string) {
  clientId = resolveGoogleDriveClientId(clientId); sessions.delete(clientId);
  const pending = pendingLogins.get(clientId); pendingLogins.delete(clientId);
  pending?.reject(new Error('Google 登录已取消，请重新登录'));
  notifySessions();
}

/** The visible library needs drive.file in addition to the existing private snapshots scope. */
export function googleLibraryToken(clientId = ''): string {
  const token = googleDriveToken(clientId);
  if (!sessions.get(resolveGoogleDriveClientId(clientId))?.scopes.includes(GOOGLE_LIBRARY_SCOPE)) throw new Error('云端卡库需要 Google Drive 文件权限，请重新点击 Google 登录并勾选文件授权');
  return token;
}
