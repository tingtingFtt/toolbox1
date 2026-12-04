import { GoogleDriveConfig } from '../types/cloudSync';
import { AppData } from '../types';
import { GoogleCloudLibrary, cloudLibraryReportText, withCloudLibraryLock } from './googleCloudLibrary';

export const GOOGLE_AUTO_INTERVAL = 30 * 60 * 1000;
const KEY = 'toolbox1_google_cloud_auto:v1';
export interface GoogleAutoSyncConfig { enabled: boolean; mode: 'cloud_library' | 'zip'; clientId: string; rootPath: string; accountId: string; nextAt: number }
const listeners = new Set<() => void>();
let status = '自动同步未开启', active = false;
export const subscribeGoogleCloudStatus = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const googleCloudStatus = () => status;
const publish = (message: string) => { status = message; listeners.forEach(fn => fn()); };
export function readGoogleAutoSync(): GoogleAutoSyncConfig | null {
  try { const value = JSON.parse(localStorage.getItem(KEY) || 'null'); return value && ['cloud_library', 'zip'].includes(value.mode) && typeof value.accountId === 'string' && Number.isFinite(value.nextAt) ? value : null; } catch { return null; }
}
export function saveGoogleAutoSync(value: GoogleAutoSyncConfig) {
  localStorage.setItem(KEY, JSON.stringify(value)); publish(value.enabled ? '已开启：网页运行期间每 30 分钟同步一次' : '自动同步已关闭');
}
export async function configureGoogleAutoSync(config: GoogleDriveConfig, enabled: boolean, mode: GoogleAutoSyncConfig['mode']) {
  if (!enabled) { const previous = readGoogleAutoSync(); if (previous) saveGoogleAutoSync({ ...previous, enabled: false }); return; }
  const service = new GoogleCloudLibrary(config), accountId = await service.accountId(); service.assertSession();
  saveGoogleAutoSync({ ...service.config, enabled, mode, accountId, nextAt: Date.now() + GOOGLE_AUTO_INTERVAL });
}
/** Called from the application root, independent of whether the settings screen is mounted. */
export async function runGoogleAutoSync(getData: () => AppData | null, now = Date.now()) {
  const config = readGoogleAutoSync();
  if (!config?.enabled || config.nextAt > now || active) return;
  const data = getData(); if (!data) return;
  active = true;
  try {
    await withCloudLibraryLock(async () => {
      // Another tab may have completed a scheduled run while this tab was waiting.
      const latest = readGoogleAutoSync(); if (!latest?.enabled || latest.nextAt > now || JSON.stringify(latest) !== JSON.stringify(config)) return;
      const service = new GoogleCloudLibrary(config);
      if (await service.accountId() !== config.accountId) throw new Error('Google 账号已切换，请为当前账号重新开启自动同步');
      service.assertSession(); publish('正在自动同步…');
      if (config.mode === 'zip') { await service.upload(data, 'backup', 'all', true); publish('自动 ZIP 备份完成'); }
      else { const report = await service.sync(data, publish); publish((report.failed ? '自动同步部分失败：' : '自动同步完成：') + cloudLibraryReportText(report)); }
    });
  } catch (error) { publish(`自动同步已暂停：${(error as Error).message}`); }
  finally {
    const latest = readGoogleAutoSync();
    // Never re-enable a setting the user disabled during an upload.
    if (latest && JSON.stringify(latest) === JSON.stringify(config)) localStorage.setItem(KEY, JSON.stringify({ ...config, nextAt: now + GOOGLE_AUTO_INTERVAL }));
    active = false;
  }
}
