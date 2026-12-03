import { del, get, keys, set } from 'idb-keyval';
export const DRIVE_CHUNK_SIZE = 4 * 1024 * 1024;
export class DriveRequestError extends Error { constructor(message: string, public status: number) { super(message); } }
export interface PendingDriveUpload { location: string; blob: Blob; digest: string; contentId: string; verificationTag?: string; createdAt: number; mimeType: string }
export interface DriveUploadStore { load(key: string): Promise<PendingDriveUpload | undefined>; save(key: string, pending: PendingDriveUpload): Promise<void>; remove(key: string): Promise<void> }
const memory = new Map<string, PendingDriveUpload>();
export const driveUploadStore: DriveUploadStore = {
  async load(key) { return typeof indexedDB === 'undefined' ? memory.get(key) : get(key); },
  async save(key, pending) { if (typeof indexedDB === 'undefined') memory.set(key, pending); else await set(key, pending); },
  async remove(key) { if (typeof indexedDB === 'undefined') memory.delete(key); else await del(key); },
};
/** Retain only recent interrupted uploads; completed entries are removed immediately. */
export async function pruneDriveUploadCache() {
  if (typeof indexedDB === 'undefined') return;
  for (const key of await keys()) {
    if (typeof key !== 'string' || !key.startsWith('toolbox_drive_upload:v1:')) continue;
    const pending = await get<PendingDriveUpload>(key);
    if (!pending || !pending.createdAt || Date.now() - pending.createdAt >= 6 * 24 * 60 * 60 * 1000) await del(key);
  }
}
export async function sha256Bytes(bytes: ArrayBuffer) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join(''); }
export function receivedOffset(response: Response, total: number): number {
  const range = response.headers.get('Range');
  if (!range) return 0;
  const match = /^bytes=0-(\d+)$/.exec(range);
  const offset = match ? Number(match[1]) + 1 : NaN;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > total) throw new DriveRequestError('Google Drive 返回的续传位置无效', 400);
  return offset;
}
export interface UploadResumeOptions {
  contentId: string;
  verificationTag: string;
  verifyTag: (tag: string) => Promise<boolean>;
}
function validSession(location: string) { try { const url = new URL(location); return url.origin === 'https://www.googleapis.com' && !url.username && !url.password && !url.hash; } catch { return false; } }
const transient = (error: unknown) => !(error instanceof DriveRequestError) || error.status === 429 || error.status >= 500;
/** Persist the exact ciphertext and session; never combine newly randomized ciphertext with an old offset. */
export async function uploadResumable(options: {
  key: string; blob: Blob; mimeType: string; resume?: UploadResumeOptions;
  create: () => Promise<string>;
  request: (url: string, init: RequestInit, accepted: number[]) => Promise<Response>;
  store?: DriveUploadStore;
  wait?: (attempt: number) => Promise<void>;
}) {
  const store = options.store || driveUploadStore;
  const wait = options.wait || (attempt => new Promise(resolve => setTimeout(resolve, Math.min(8000, 500 * 2 ** attempt))));
  const digest = await sha256Bytes(await options.blob.arrayBuffer());
  const contentId = options.resume?.contentId || digest;
  let cached = await store.load(options.key);
  if (cached) {
    const matches = cached.contentId === contentId && cached.mimeType === options.mimeType && Date.now() - cached.createdAt < 6 * 24 * 60 * 60 * 1000 && validSession(cached.location) && cached.blob instanceof Blob;
    const authorized = matches && (cached.digest === digest || !!(options.resume && cached.verificationTag && await options.resume.verifyTag(cached.verificationTag)));
    if (!authorized || await sha256Bytes(await cached.blob.arrayBuffer()) !== cached.digest) { await store.remove(options.key); cached = undefined; }
  }
  const retryRequest = async (pending: PendingDriveUpload, init: RequestInit) => {
    for (let attempt = 0; ; attempt++) {
      try { return await options.request(pending.location, init, [308, 404, 410]); }
      catch (error) { if (!transient(error) || attempt >= 3) throw error; await wait(attempt); }
    }
  };
  for (let restart = 0; restart < 2; restart++) {
    const reused = !!cached;
    if (!cached) {
      const location = await options.create();
      if (!validSession(location)) throw new DriveRequestError('Google Drive 未返回有效的上传地址', 400);
      cached = { location, blob: options.blob, digest, contentId, verificationTag: options.resume?.verificationTag, createdAt: Date.now(), mimeType: options.mimeType };
      await store.save(options.key, cached);
    }
    let offset = 0, failures = 0, expired = false;
    const pending = cached;
    const probe = () => retryRequest(pending, { method: 'PUT', headers: { 'Content-Range': `bytes */${pending.blob.size}` } });
    let response: Response | undefined = reused ? await probe() : undefined;
    while (true) {
      if (response) {
        if (response.ok) { await store.remove(options.key); return; }
        if (response.status === 404 || response.status === 410) { expired = true; break; }
        const confirmed = receivedOffset(response, pending.blob.size);
        if (confirmed <= offset) failures++; else failures = 0;
        offset = confirmed;
        if (failures > 4 || offset >= pending.blob.size) throw new DriveRequestError('Google Drive 未确认完整上传，请稍后重试同步', 409);
      }
      const end = Math.min(offset + DRIVE_CHUNK_SIZE, pending.blob.size);
      try {
        response = await options.request(pending.location, {
          method: 'PUT', headers: { 'Content-Type': pending.mimeType, 'Content-Range': pending.blob.size ? `bytes ${offset}-${end - 1}/${pending.blob.size}` : 'bytes */0' },
          body: pending.blob.slice(offset, end),
        }, [308, 404, 410]);
      } catch (error) {
        if (!transient(error) || failures++ >= 3) throw error;
        await wait(failures - 1);
        // The failed request may already have committed bytes. Ask before sending anything again.
        response = await probe();
      }
    }
    if (expired) { await store.remove(options.key); cached = undefined; }
  }
  throw new DriveRequestError('Google Drive 上传会话已失效，请重新同步', 409);
}
