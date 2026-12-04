import { DriveRequestError, pruneDriveUploadCache, sha256Bytes, uploadResumable, UploadResumeOptions } from '../googleDriveResumable';
import { GoogleDriveConfig } from '../../types/cloudSync';
import { disconnectGoogleDrive, googleDriveToken, resolveGoogleDriveClientId } from '../googleDriveAuth';
import { IStorageAdapter, RemoteFileInfo } from './baseAdapter';
const API = 'https://www.googleapis.com/drive/v3/files';
type DriveFile = { id: string; name: string; size?: string; modifiedTime?: string };
export function drivePath(path: string): string {
  const parts = path.replace(/^\/+|\/+$/g, '').split('/');
  if (parts.some(part => part === '.' || part === '..' || !part || /[\x00-\x1f\\]/.test(part))) throw new Error('Google Drive 备份路径无效');
  return parts.join('/');
}
/** Flat, app-private files; names encode virtual paths used by the shared snapshot pipeline. */
export class GoogleDriveAdapter implements IStorageAdapter {
  constructor(private config: GoogleDriveConfig = { clientId: '', rootPath: 'toolbox1' }) { this.config = { ...config, clientId: resolveGoogleDriveClientId(config.clientId) }; }
  private async namespace() {
    const bytes = new TextEncoder().encode(this.config.rootPath.trim() || 'toolbox1');
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
  }
  private async request(url: string, init: RequestInit = {}, accepted: number[] = [], expectedToken?: string) {
    let token: string;
    try { token = googleDriveToken(this.config.clientId); } catch { throw new DriveRequestError('Google Drive 授权已过期，请重新连接后继续同步', 401); }
    if (expectedToken && token !== expectedToken) throw new DriveRequestError('Google Drive 账号或授权已切换，请重新同步', 401);
    const headers = new Headers(init.headers); headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(120000) });
    // A sign-out/account change in another tab can happen while a request is in flight.
    // Discard its response before returning data or invalidating a newer session on 401.
    let currentToken: string;
    try { currentToken = googleDriveToken(this.config.clientId); }
    catch { throw new DriveRequestError('Google Drive 连接已断开，请重新连接后继续同步', 401); }
    if (currentToken !== token) throw new DriveRequestError('Google Drive 账号或授权已切换，请重新同步', 401);
    if (res.status === 401) { disconnectGoogleDrive(this.config.clientId); throw new DriveRequestError('Google Drive 授权已过期，请重新连接后继续同步', 401); }
    if (accepted.includes(res.status)) return res;
    if (!res.ok) {
      if (res.status === 404) throw new DriveRequestError('Google Drive 备份文件不存在（404）', 404);
      if (res.status === 403) throw new DriveRequestError('Google Drive 拒绝访问，请检查 Drive API、授权范围或存储配额', 403);
      if (res.status === 429) throw new DriveRequestError('Google Drive 请求过于频繁，请稍后重试', 429);
      throw new DriveRequestError(`Google Drive 请求失败：HTTP ${res.status}`, res.status);
    }
    return res;
  }
  private async files(path?: string): Promise<DriveFile[]> {
    const root = await this.namespace();
    // Names are escaped inside the Drive query, never interpolated into a URL directly.
    const quote = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const q = `trashed = false and appProperties has { key='vault' and value='${root}' }${path ? ` and name = '${quote(path)}'` : ''}`;
    const all: DriveFile[] = []; let token = '';
    do {
      const query = new URLSearchParams({ spaces: 'appDataFolder', q, pageSize: '1000', fields: 'nextPageToken,files(id,name,size,modifiedTime)', ...(token ? { pageToken: token } : {}) });
      const data = await (await this.request(`${API}?${query}`)).json();
      all.push(...(data.files || [])); token = data.nextPageToken || '';
    } while (token);
    return all;
  }
  private async find(path: string) {
    const files = await this.files(path);
    if (files.length > 1) throw new Error('Google Drive 存在重复备份路径，请更换备份空间名称后重试');
    return files[0];
  }
  async testConnection() {
    const started = Date.now(); await this.files('__connection_probe__');
    return { success: true, latencyMs: Date.now() - started, message: 'Google Drive 应用数据空间连接成功' };
  }
  async ensureDirectory(_dirPath: string) { googleDriveToken(this.config.clientId); }
  private account?: { token: string; id: string };
  private async accountId(token: string) {
    if (this.account?.token === token) return this.account.id;
    await pruneDriveUploadCache();
    const data = await (await this.request('https://www.googleapis.com/drive/v3/about?fields=user(permissionId)', {}, [], token)).json();
    if (!data.user?.permissionId) throw new DriveRequestError('无法确认 Google Drive 账号，已停止续传', 400);
    this.account = { token, id: data.user.permissionId }; return this.account.id;
  }
  async uploadFile(remotePath: string, content: string | ArrayBuffer | Uint8Array, mimeType = 'application/octet-stream', resume?: UploadResumeOptions) {
    const name = drivePath(remotePath), token = googleDriveToken(this.config.clientId);
    const account = await this.accountId(token);
    const key = 'toolbox_drive_upload:v1:' + await sha256Bytes(new TextEncoder().encode(JSON.stringify([this.config.clientId, account, await this.namespace(), name])).buffer);
    const blob = new Blob([typeof content === 'string' ? content : content instanceof Uint8Array ? new Uint8Array(content).buffer : content], { type: mimeType });
    const upload = () => uploadResumable({ key, blob, mimeType, resume,
      create: async () => {
        const existing = await this.find(name);
        const metadata = existing ? { name } : { name, parents: ['appDataFolder'], appProperties: { vault: await this.namespace() } };
        const start = await this.request(`https://www.googleapis.com/upload/drive/v3/files${existing ? `/${encodeURIComponent(existing.id)}` : ''}?uploadType=resumable`, {
          method: existing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': mimeType, 'X-Upload-Content-Length': String(blob.size) }, body: JSON.stringify(metadata),
        }, [], token);
        return start.headers.get('Location') || '';
      },
      request: (url, init, accepted) => this.request(url, init, accepted, token),
    });
    if (typeof navigator !== 'undefined' && navigator.locks) await navigator.locks.request(key, upload);
    else await upload();
  }
  async downloadFile(remotePath: string): Promise<ArrayBuffer> {
    const file = await this.find(drivePath(remotePath));
    if (!file) throw new DriveRequestError('Google Drive 备份文件不存在（404）', 404);
    return (await this.request(`${API}/${encodeURIComponent(file.id)}?alt=media`)).arrayBuffer();
  }
  async deleteFile(remotePath: string) {
    const file = await this.find(drivePath(remotePath));
    if (file) await this.request(`${API}/${encodeURIComponent(file.id)}`, { method: 'DELETE' });
  }
  async listFiles(dirPath: string): Promise<RemoteFileInfo[]> {
    const prefix = dirPath.replace(/^\/+|\/+$/g, '');
    if (prefix) drivePath(prefix);
    return (await this.files()).filter(file => file.name.startsWith(prefix ? `${prefix}/` : '') && !file.name.slice(prefix ? prefix.length + 1 : 0).includes('/')).map(file => ({ name: file.name.split('/').pop()!, path: file.name, size: Number(file.size || 0), lastModified: file.modifiedTime }));
  }
}
