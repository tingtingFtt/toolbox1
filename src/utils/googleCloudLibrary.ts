import { GoogleDriveConfig } from '../types/cloudSync';
import { AppData } from '../types';
import { disconnectGoogleDrive, googleLibraryToken, resolveGoogleDriveClientId } from './googleDriveAuth';
import { DriveRequestError, sha256Bytes, uploadResumable, pruneDriveUploadCache } from './googleDriveResumable';
import { buildCloudPackage, CloudKind, decodeCloudPackage, encodeCloudPackage } from './googleCloudPackage';

const API = 'https://www.googleapis.com/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const fields = 'id,name,mimeType,parents,size,modifiedTime,appProperties,webViewLink';
export interface CloudFile { id: string; name: string; mimeType: string; parents?: string[]; size?: string; modifiedTime?: string; appProperties?: Record<string, string>; webViewLink?: string }
export interface LibraryReport { uploaded: number; moved: number; skipped: number; failed: number; errors: string[] }
const quote = (value: string) => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
function propertyText(key: string, value: string): string {
  const encoder = new TextEncoder(); let result = '';
  for (const character of value) { if (encoder.encode(key + result + character).length > 124) break; result += character; }
  return result;
}
const safeName = (name: string) => name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 90) || '未命名';
export function cloudFolderSegments(value = ''): string[] {
  const segments = value.split(/\s*\/\s*/).map(x => x.trim()).filter(Boolean);
  if (segments.length > 24 || segments.some(x => x === '.' || x === '..' || /[\\\x00-\x1f]/.test(x))) throw new Error('分类路径无效');
  return segments;
}
let busy = false;
export async function withCloudLibraryLock<T>(operation: () => Promise<T>): Promise<T> {
  if (busy) throw new Error('云端卡库正在执行其他任务，请稍后重试');
  busy = true;
  try {
    if (typeof navigator !== 'undefined' && navigator.locks) return await navigator.locks.request('toolbox1-visible-cloud-library', { ifAvailable: true }, lock => { if (!lock) throw new Error('其他页面正在同步云端卡库'); return operation(); });
    return await operation();
  } finally { busy = false; }
}
export class GoogleCloudLibrary {
  private token: string;
  private namespace?: string;
  private folders = new Map<string, Promise<CloudFile>>();
  private rootId?: string;
  private inventory?: CloudFile[];
  constructor(readonly config: GoogleDriveConfig = { clientId: '', rootPath: 'toolbox1' }, private signal?: AbortSignal) {
    this.config = { ...config, clientId: resolveGoogleDriveClientId(config.clientId), rootPath: config.rootPath.trim() || 'toolbox1' };
    this.token = googleLibraryToken(this.config.clientId);
  }
  assertSession() { this.signal?.throwIfAborted(); if (googleLibraryToken(this.config.clientId) !== this.token) throw new Error('Google 账号或授权已变化，任务已停止，请重新操作'); }
  private async ns() { return this.namespace ||= await sha256Bytes(new TextEncoder().encode(JSON.stringify([this.config.clientId, this.config.rootPath])).buffer); }
  async request(url: string, init: RequestInit = {}, accepted: number[] = []) {
    this.assertSession();
    const headers = new Headers(init.headers); headers.set('Authorization', `Bearer ${this.token}`);
    const timeout = AbortSignal.timeout(120000);
    const response = await fetch(url, { ...init, headers, signal: this.signal ? AbortSignal.any([this.signal, timeout]) : timeout });
    this.assertSession();
    if (accepted.includes(response.status)) return response;
    if (response.status === 401) { disconnectGoogleDrive(this.config.clientId); throw new DriveRequestError('Google 授权已过期，请重新登录', 401); }
    if (!response.ok) throw new DriveRequestError(response.status === 403 ? 'Drive 拒绝访问，请检查文件授权、Drive API 或存储配额' : `Google Drive 请求失败：HTTP ${response.status}`, response.status);
    return response;
  }
  async accountId(): Promise<string> {
    const result = await (await this.request('https://www.googleapis.com/drive/v3/about?fields=user(permissionId)')).json();
    if (!result.user?.permissionId) throw new Error('无法确认 Google Drive 账号');
    return result.user.permissionId;
  }
  private async query(q: string): Promise<CloudFile[]> {
    const result: CloudFile[] = [], seen = new Set<string>(); let pageToken = '';
    do {
      const search = new URLSearchParams({ spaces: 'drive', q: `trashed=false and (${q})`, fields: `nextPageToken,files(${fields})`, pageSize: '1000', ...(pageToken ? { pageToken } : {}) });
      const data = await (await this.request(`${API}?${search}`)).json();
      if (!Array.isArray(data.files)) throw new Error('Google Drive 文件列表无效');
      result.push(...data.files); pageToken = data.nextPageToken || '';
      if (pageToken && seen.has(pageToken)) throw new Error('Google Drive 分页异常，请重新加载');
      seen.add(pageToken);
    } while (pageToken);
    return result;
  }
  private async folder(name: string, parent?: string): Promise<CloudFile> {
    const key = JSON.stringify([parent || 'root', name]);
    let promise = this.folders.get(key);
    if (!promise) {
      promise = (async () => {
        const found = await this.query(`mimeType='${FOLDER}' and name='${quote(name)}' and '${quote(parent || 'root')}' in parents and appProperties has { key='toolboxVault' and value='${await this.ns()}' }`);
        if (found.length > 1) throw new Error(`云端有多个「${name}」文件夹，请在 Drive 中整理后重试`);
        if (found[0]) return found[0];
        const created = await (await this.request(`${API}?fields=${fields}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent || 'root'], appProperties: { toolboxVault: await this.ns() } }) })).json();
        this.inventory?.push(created); return created;
      })();
      this.folders.set(key, promise); promise.catch(() => this.folders.delete(key));
    }
    return promise;
  }
  async root(): Promise<string> { return this.rootId ||= (await this.folder(`${safeName(this.config.rootPath)}_Cloud_Cards`)).id; }
  async list(force = false): Promise<CloudFile[]> {
    if (this.inventory && !force) { this.assertSession(); return this.inventory; }
    const root = await this.root();
    const files = await this.query(`appProperties has { key='toolboxVault' and value='${await this.ns()}' }`);
    // Namespace alone is insufficient: ignore files moved outside the library tree.
    const descendants = new Set([root]); let changed = true;
    while (changed) { changed = false; for (const file of files) if (!descendants.has(file.id) && file.parents?.some(id => descendants.has(id))) { descendants.add(file.id); changed = true; } }
    const byId = new Map(files.map(file => [file.id, file]));
    const folderPath = (file: CloudFile): string => { const names = file.mimeType === FOLDER ? [file.name] : [], seen = new Set([file.id]); let parent = file.parents?.[0]; while (parent && parent !== root && !seen.has(parent)) { seen.add(parent); const p = byId.get(parent); if (!p) break; names.unshift(p.name); parent = p.parents?.[0]; } return names.join(' / '); };
    return files.filter(file => file.id !== root && descendants.has(file.id)).map(file => ({ ...file, appProperties: { ...file.appProperties, folderPath: folderPath(file) } }));
  }
  private async childPath(segments: string[]) { let parent = await this.root(); for (const segment of segments) parent = (await this.folder(segment, parent)).id; return parent; }
  async upload(data: AppData, kind: CloudKind, id = 'all', automatic = false): Promise<'uploaded' | 'moved' | 'skipped'> {
    const pkg = await buildCloudPackage(data, kind, id, this.signal); this.assertSession();
    const card = data.cards.find(x => x.id === id), persona = data.userPersonas?.find(x => x.id === id), chat = data.chatLogs?.find(x => x.id === id);
    const segments = kind === 'backup' ? ['ZIP备份'] : kind === 'chat' ? ['聊天记录', ...cloudFolderSegments(chat?.category)] : kind === 'persona' ? ['人设库', ...cloudFolderSegments(persona?.category)] : ['角色卡', ...cloudFolderSegments(card?.group), ...cloudFolderSegments(card?.category)];
    const parent = await this.childPath(segments);
    const sourceId = new TextEncoder().encode(id).length <= 116 ? id : 'sha256:' + await sha256Bytes(new TextEncoder().encode(id).buffer);
    const existing = kind === 'backup' ? [] : (await this.list()).filter(file => file.appProperties?.kind === kind && file.appProperties?.sourceId === sourceId && file.mimeType !== FOLDER);
    if (existing.length > 1) throw new Error(`「${pkg.name}」存在重复云端 ID，请先整理重复项`);
    const file = existing[0], blob = encodeCloudPackage(pkg), hash = await sha256Bytes(await blob.arrayBuffer());
    const name = kind === 'backup' ? `${automatic ? 'Auto' : 'Manual'}_toolbox1_Backup_${new Date().toISOString().replace(/[:.]/g, '-')}_${crypto.randomUUID().slice(0, 8)}.zip` : `${safeName(pkg.name)}_${id.slice(0, 24)}.zip`;
    const properties = { toolboxVault: await this.ns(), kind, sourceId: kind === 'backup' ? crypto.randomUUID() : sourceId, contentHash: hash, displayName: propertyText('displayName', pkg.name) };
    const moved = !!file && (!file.parents?.includes(parent) || file.name !== name);
    const moveQuery = new URLSearchParams({ fields, ...(moved ? { addParents: parent, removeParents: (file.parents || []).filter(x => x !== parent).join(',') } : {}) });
    if (file?.appProperties?.contentHash === hash && Number(file.size) === blob.size) {
      if (moved) { await this.request(`${API}/${encodeURIComponent(file.id)}?${moveQuery}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, appProperties: properties }) }); Object.assign(file, { name, parents: [parent], appProperties: properties }); }
      return moved ? 'moved' : 'skipped';
    }
    const account = await this.accountId(); await pruneDriveUploadCache();
    const key = 'toolbox_drive_upload:v1:' + await sha256Bytes(new TextEncoder().encode(JSON.stringify(['visible', this.config.clientId, account, await this.ns(), kind, id, kind === 'backup' ? hash : ''])).buffer);
    let uploadedId = file?.id;
    await uploadResumable({ key, blob, mimeType: blob.type,
      create: async () => {
        // Publish contentHash only after a complete, size-verified upload.
        const start = await this.request(`https://www.googleapis.com/upload/drive/v3/files${file ? `/${encodeURIComponent(file.id)}` : ''}?uploadType=resumable&fields=id`, { method: file ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': blob.type, 'X-Upload-Content-Length': String(blob.size) }, body: JSON.stringify(file ? { name, appProperties: { ...properties, contentHash: '' } } : { name, parents: [parent], appProperties: { ...properties, contentHash: '' } }) });
        return start.headers.get('Location') || '';
      },
      request: async (url, init, accepted) => { const response = await this.request(url, init, accepted); if (response.ok) { const result = await response.clone().json().catch(() => ({})); uploadedId = result.id || uploadedId; } return response; },
    });
    if (!uploadedId) { const matches = (await this.list(true)).filter(x => x.name === name && x.appProperties?.sourceId === properties.sourceId); if (matches.length !== 1) throw new Error('上传完成但无法确认云端文件，请刷新检查'); uploadedId = matches[0].id; }
    const verified = await (await this.request(`${API}/${encodeURIComponent(uploadedId)}?fields=id,size`)).json();
    if (Number(verified.size) !== blob.size) throw new Error('云端文件大小校验失败，未标记同步成功');
    const committed = await (await this.request(`${API}/${encodeURIComponent(uploadedId)}?${moveQuery}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, appProperties: properties }) })).json();
    if (this.inventory) { const i = this.inventory.findIndex(x => x.id === uploadedId); if (i < 0) this.inventory.push(committed); else this.inventory[i] = committed; }
    return moved ? 'moved' : 'uploaded';
  }
  async sync(data: AppData, progress?: (message: string) => void): Promise<LibraryReport> {
    const report: LibraryReport = { uploaded: 0, moved: 0, skipped: 0, failed: 0, errors: [] };
    const jobs = [...data.cards.map(x => ({ id: x.id, name: x.name, kind: 'card' as const })), ...(data.userPersonas || []).map(x => ({ id: x.id, name: x.name, kind: 'persona' as const })), ...(data.chatLogs || []).map(x => ({ id: x.id, name: x.title, kind: 'chat' as const }))];
    this.inventory = await this.list(true);
    // Sequential operations bound browser memory and make cancellation/account changes deterministic.
    for (let i = 0; i < jobs.length; i++) {
      this.assertSession(); const job = jobs[i]; progress?.(`正在同步 ${i + 1}/${jobs.length}：${job.name}`);
      try { report[await this.upload(data, job.kind, job.id)]++; }
      catch (error) { this.assertSession(); report.failed++; report.errors.push(`${job.name}：${(error as Error).message}`); }
    }
    // Empty local classifications also get visible directories, without deleting remote-only folders.
    for (const group of data.groups || []) await this.childPath(['角色卡', ...cloudFolderSegments(group)]);
    for (const category of data.cardCategories || []) await this.childPath(['角色卡', ...cloudFolderSegments(category)]);
    this.inventory = undefined;
    return report;
  }
  private async scopedFile(id: string) { const file = (await this.list()).find(x => x.id === id); if (!file) throw new Error('云端文件不存在或已移出当前卡库'); return file; }
  async download(id: string): Promise<Blob> {
    const file = await this.scopedFile(id); if (file.mimeType === FOLDER) throw new Error('请选择具体文件');
    if (Number(file.size || 0) > 129 * 1024 * 1024) throw new Error('文件超过 128 MB 限制');
    const blob = await (await this.request(`${API}/${encodeURIComponent(id)}?alt=media`)).blob();
    const hash = file.appProperties?.contentHash;
    if (!hash || await sha256Bytes(await blob.arrayBuffer()) !== hash) throw new Error('文件校验失败或上传未完成，请重新上传');
    this.assertSession(); return blob;
  }
  async read(id: string) { return decodeCloudPackage(await this.download(id), this.signal); }
  async delete(id: string) {
    await this.scopedFile(id); await this.request(`${API}/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
}
export const cloudLibraryReportText = (r: LibraryReport) => `上传/更新 ${r.uploaded}，移动 ${r.moved}，一致跳过 ${r.skipped}，失败 ${r.failed}${r.errors.length ? '；' + r.errors.slice(0, 5).join('；') : ''}`;
