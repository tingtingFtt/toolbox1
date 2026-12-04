import config from '../../firebase.config.json';
import type { Auth, User } from 'firebase/auth';

export interface FirebaseAccount { uid: string; email: string; displayName: string }
export interface FirebaseAccountState { ready: boolean; user: FirebaseAccount | null; error: string }
let state: FirebaseAccountState = { ready: false, user: null, error: '' };
const listeners = new Set<() => void>();
let auth: Auth | undefined;
let sdk: typeof import('firebase/auth') | undefined;
let preparation: Promise<void> | undefined;
let operations: Promise<unknown> = Promise.resolve();
const EPOCH_KEY = 'toolbox_firebase_account_epoch:v1';
let listeningForStorage = false;

export function firebaseAccountEpoch(): string {
  try { return localStorage.getItem(EPOCH_KEY) || ''; } catch { return ''; }
}
function invalidatePreviousConnections() {
  try { localStorage.setItem(EPOCH_KEY, crypto.randomUUID()); } catch { /* SDK handles storage availability. */ }
  listeners.forEach(listener => listener());
}

export const usesFirebaseAccount = (clientId: string) => clientId.trim() === config.googleClientId;
export const getFirebaseAccountState = () => state;
export const waitForFirebaseAccountIdle = () => operations;
export function subscribeFirebaseAccount(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
function publish(user: User | null, error = '') {
  state = { ready: true, user: user ? { uid: user.uid, email: user.email || '', displayName: user.displayName || '' } : null, error };
  listeners.forEach(listener => listener());
}
export function firebaseAccountError(error: unknown): string {
  const code = (error as { code?: string })?.code;
  switch (code) {
    case 'auth/operation-not-allowed': return 'Firebase 尚未启用 Google 登录，请联系站点管理员';
    case 'auth/unauthorized-domain': return '当前域名尚未获准登录，请联系站点管理员';
    case 'auth/invalid-api-key':
    case 'auth/app-not-authorized': return 'Firebase 项目配置或 API 密钥限制不正确，请联系站点管理员';
    case 'auth/network-request-failed': return '无法连接 Firebase 登录服务，请检查网络后重试';
    case 'auth/user-disabled': return '此账号已被停用，请联系站点管理员';
    case 'auth/account-exists-with-different-credential': return '此邮箱已使用其他方式注册，请使用原登录方式';
    case 'auth/too-many-requests': return '登录请求过于频繁，请稍后重试';
    case 'auth/web-storage-unsupported': return '浏览器无法保存登录状态，请允许本站存储后重试';
    default: return 'Firebase 登录失败，请重新登录；若持续失败，请联系站点管理员检查 Google 登录配置';
  }
}
/** Load bundled SDK before the click. Only Authentication is enabled, not Analytics/Firestore/Storage. */
export function prepareFirebaseAccount(): Promise<void> {
  if (preparation) return preparation;
  preparation = (async () => {
    if (!listeningForStorage) {
      window.addEventListener('storage', event => {
        if (event.key === EPOCH_KEY || event.key === null) {
          // A suspended tab may receive the epoch before Firebase's IndexedDB poll.
          // Hide the previous identity until the SDK confirms it or the page reloads.
          state = { ready: false, user: null, error: '账号已在其他页面切换或退出，请刷新页面确认登录状态，或重新登录' };
          listeners.forEach(listener => listener());
        }
      });
      listeningForStorage = true;
    }
    const [appSdk, authSdk] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
    sdk = authSdk;
    const app = appSdk.getApps().find(app => app.name === 'toolbox1-account') || appSdk.initializeApp(config, 'toolbox1-account');
    if (!auth) {
      auth = authSdk.initializeAuth(app, { persistence: [authSdk.indexedDBLocalPersistence, authSdk.browserLocalPersistence, authSdk.browserSessionPersistence] });
      auth.languageCode = 'zh-CN';
      authSdk.onAuthStateChanged(auth, user => publish(user), error => publish(null, firebaseAccountError(error)));
    }
    await auth.authStateReady();
    publish(auth.currentUser);
  })().catch(error => {
    preparation = undefined;
    publish(null, firebaseAccountError(error));
    throw new Error(state.error);
  });
  return preparation;
}
function serial<T>(operation: () => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    if (typeof navigator !== 'undefined' && navigator.locks) return await navigator.locks.request('toolbox-firebase-account', operation);
    return await operation();
  };
  const next = operations.then(run, run);
  operations = next.catch(() => {});
  return next;
}
/** The same Google access token identifies the Firebase account and authorizes Drive. */
export function signInFirebaseAccount(token: string, isCurrent: () => boolean): Promise<string | null> {
  return serial(async () => {
    await prepareFirebaseAccount();
    if (!isCurrent()) return null;
    try {
      const result = await sdk!.signInWithCredential(auth!, sdk!.GoogleAuthProvider.credential(null, token));
      if (!isCurrent()) { invalidatePreviousConnections(); await sdk!.signOut(auth!); return null; }
      if (auth!.currentUser?.uid !== result.user.uid) throw new Error('account changed');
      invalidatePreviousConnections();
      publish(result.user);
      return result.user.uid;
    } catch (error) { throw new Error(firebaseAccountError(error)); }
  });
}
export function signOutFirebaseAccount(): Promise<void> {
  return serial(async () => {
    await prepareFirebaseAccount();
    try { invalidatePreviousConnections(); await sdk!.signOut(auth!); }
    catch (error) { throw new Error(firebaseAccountError(error)); }
  });
}
