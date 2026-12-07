import { createStore, get, setMany } from 'idb-keyval';
import type { AppData } from '../types';

export const APP_DATA_REVISION_KEY = 'tavern_vault_data_v1::__revision_v1';
const REVISION = Symbol('toolbox-app-data-revision');
const CHANNEL = 'tavern_vault_sync';
const source = crypto.randomUUID();
export class AppDataConflictError extends Error {
  constructor() { super('其他页面已更新资料，当前修改未保存。请先导出当前资料，再重新读取。'); }
}
export function appDataRevision(data: AppData): string | undefined { return (data as any)[REVISION]; }
export function stampAppData<T extends AppData>(data: T, revision: string): T {
  // Object spread preserves this lineage; JSON/backup output and IndexedDB fields do not contain it.
  Object.defineProperty(data, REVISION, { value: revision, enumerable: true, configurable: true }); return data;
}
export function inheritAppDataRevision<T extends AppData>(data: T, previous: AppData): T {
  const revision = appDataRevision(previous);
  return appDataRevision(data) === undefined && revision !== undefined ? stampAppData(data, revision) : data;
}
export async function readAppDataRevision() { return (await get<string>(APP_DATA_REVISION_KEY)) || ''; }
let store: ReturnType<typeof createStore> | undefined;
/** Compare version AND publish every changed field in the same IndexedDB transaction. */
export async function commitAppDataFields(entries: [IDBValidKey, any][], expected: string, revision: string): Promise<void> {
  if (typeof indexedDB === 'undefined') {
    // Node storage-contract fixtures execute sequentially. Real browsers always use the atomic path below.
    if (await readAppDataRevision() !== expected) throw new AppDataConflictError();
    await setMany([...entries, [APP_DATA_REVISION_KEY, revision]]); return;
  }
  store ||= createStore('keyval-store', 'keyval');
  await store('readwrite', objectStore => new Promise<void>((resolve, reject) => {
    const tx = objectStore.transaction; let error: unknown;
    tx.oncomplete = () => resolve(); tx.onabort = () => reject(error || tx.error || new Error('资料保存事务中断'));
    const request = objectStore.get(APP_DATA_REVISION_KEY);
    request.onsuccess = () => {
      if ((request.result || '') !== expected) { error = new AppDataConflictError(); tx.abort(); return; }
      try { for (const [key, value] of entries) objectStore.put(value, key); objectStore.put(revision, APP_DATA_REVISION_KEY); }
      catch (cause) { error = cause; tx.abort(); }
    };
  }));
}
export async function withAppDataLock<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) return navigator.locks.request('toolbox-app-data', operation);
  // Atomic version comparison still rejects stale commits when Web Locks are unavailable.
  return operation();
}
let channel: BroadcastChannel | undefined;
function getChannel() {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  return channel ||= new BroadcastChannel(CHANNEL);
}
export function notifyAppDataSaved(revision: string) {
  try { getChannel()?.postMessage({ type: 'appData_updated', revision, source }); } catch { /* Poll on focus remains available. */ }
  try { localStorage.setItem('toolbox_app_data_revision_notice', JSON.stringify({ revision, source })); } catch { /* IDB may still work with localStorage blocked. */ }
}
export function subscribeAppDataUpdates(listener: () => void) {
  const current = getChannel();
  const receive = (event: MessageEvent) => { if (event.data === 'appData_updated' || (event.data?.type === 'appData_updated' && event.data.source !== source)) listener(); };
  const storage = (event: StorageEvent) => { if (event.key === 'toolbox_app_data_revision_notice') listener(); };
  if (current) current.addEventListener('message', receive); else window.addEventListener('storage', storage);
  return () => { if (current) current.removeEventListener('message', receive); else window.removeEventListener('storage', storage); };
}
