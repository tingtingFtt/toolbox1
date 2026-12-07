import { get, set } from 'idb-keyval';
import type { AppData, CardEntry } from '../types';
import { generateCardPngBlob } from '../utils';
import { hydrateCardAsset } from './largeCardStore';
import { normalizeServerUrl, createTavernSession } from './tavernConnection';

export interface TavernResourceResult { id: string; name: string; success: boolean; skipped?: boolean; message?: string }
export interface TavernPushResult {
  success: boolean;
  cardUploaded: boolean;
  skipped?: boolean;
  resources: TavernResourceResult[];
  message: string;
}
interface Receipt { fingerprint: string; resources: Record<string, string>; uploadedAt: number }
const safeName = (name: string) => name.replace(/[\\/:*?"<>|]/g, '_') || '未命名';
const hash = async (blob: Blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(x => x.toString(16).padStart(2, '0')).join('');
async function checkedResponse(response: Response, resource = false) {
  if (!response.ok) throw Error(`请求失败 (${response.status})`);
  const data = await response.json().catch(() => null);
  if (!data || data.error || data.success === false || !(resource ? typeof data.name === 'string' : typeof data.file_name === 'string' || typeof data.name === 'string' || data.success === true)) throw Error('酒馆未确认导入成功');
}
/** Receipts describe acknowledged transfers to this target; source tags are never proof of remote content. */
export async function pushCardToSillyTavern(rawUrl: string, card: CardEntry, appData: AppData, apiKey?: string, force = false): Promise<TavernPushResult> {
  let cardUploaded = false;
  const resources: TavernResourceResult[] = [];
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 120000);
  try {
    const base = normalizeServerUrl(rawUrl), credentialScope = await hash(new Blob([apiKey?.trim() || 'session']));
    const key = `tavern_push_receipt_v1:${encodeURIComponent(base)}:${credentialScope}:${card.id}`;
    const blob = await generateCardPngBlob(card, appData), fingerprint = await hash(blob);
    const previous = force ? undefined : await get<Receipt>(key);
    const receipt: Receipt = { fingerprint, resources: { ...previous?.resources }, uploadedAt: Date.now() };
    const cardSkipped = previous?.fingerprint === fingerprint;
    const request = await createTavernSession(base, apiKey, controller.signal);
    if (!cardSkipped) {
      const form = new FormData(); form.append('avatar', blob, `${safeName(card.name || '角色卡')}.png`); form.append('file_type', 'png');
      let response = await request('/api/characters/import', { method: 'POST', body: form });
      // Only an absent route permits compatibility fallback; never repeat an ambiguous failed write.
      if ([404, 405].includes(response.status)) response = await request('/api/characters/upload', { method: 'POST', body: form });
      await checkedResponse(response);
    }
    cardUploaded = true;
    // Persist the acknowledgement before sending companions, so retries do not create duplicate cards.
    await set(key, receipt);
    for (const id of [...new Set(card.boundWorldBooks || [])]) {
      const stub = (appData.stWorldBooks || []).find(book => book.id === id);
      const result: TavernResourceResult = { id, name: stub?.name || id, success: false }; resources.push(result);
      try {
        if (!stub) throw Error('本地关联世界书缺失');
        const book = await hydrateCardAsset(stub);
        const body = new Blob([JSON.stringify(book.jsonData || { name: book.name, entries: book.entries || [] })], { type: 'application/json' });
        const bodyHash = await hash(body);
        if (receipt.resources[id] === bodyHash) { result.success = true; result.skipped = true; continue; }
        const form = new FormData(); form.append('avatar', body, `${safeName(book.name || id)}.json`);
        await checkedResponse(await request('/api/worldinfo/import', { method: 'POST', body: form }), true);
        receipt.resources[id] = bodyHash;
        await set(key, receipt); result.success = true;
      } catch (error) { result.message = controller.signal.aborted ? '请求超时，请核对酒馆实际结果后重试' : error instanceof Error ? error.message : '发送失败，请检查网络和图片'; }
    }
    const failed = resources.filter(item => !item.success);
    return { success: failed.length === 0, cardUploaded, skipped: cardSkipped && resources.every(item => item.skipped), resources,
      message: failed.length ? `角色卡已发送，${failed.length} 份世界书未完成：${failed.map(item => `${item.name}（${item.message}）`).join('；')}` : cardSkipped ? '已核对发送记录，一致内容已跳过；关联资源已处理' : `角色卡「${card.name}」及关联世界书已发送` };
  } catch (error) {
    return { success: false, cardUploaded, resources, message: controller.signal.aborted ? '请求超时，结果未确认；请先核对酒馆实际结果' : error instanceof Error ? error.message : '发送失败，请检查网络和图片' };
  } finally { clearTimeout(timer); }
}
