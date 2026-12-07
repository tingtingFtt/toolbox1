import { get, set } from 'idb-keyval';
import { zipSync, strToU8 } from 'fflate';
import { AppData } from '../types';
import { portableCard, hydrateCardAsset } from './largeCardStore';
import { blobDataUrl } from './roleAttachments';
import { readZipMembers } from './tavernZip';
import { readMiuMember } from './miuBackup';

// Explicit allowlist: no API keys, endpoints, login sessions, or device settings in visible Drive files.
export const CLOUD_FIELDS = ['cards', 'userPersonas', 'stWorldBooks', 'stRegexScripts', 'scripts', 'chatLogs', 'presets', 'themes', 'normalCards', 'worldBooks', 'extraStories', 'stickers', 'stickerPacks', 'chatMemes', 'beautifications', 'mobilePresets', 'htmlStorages', 'backgroundImages', 'cardCovers', 'phoneLinks', 'plugins', 'fonts'] as const;
export type CloudField = typeof CLOUD_FIELDS[number];
export type CloudKind = 'card' | 'persona' | 'chat' | 'backup';
export interface CloudPackage { format: 'toolbox1-cloud'; version: 1; kind: CloudKind; sourceId: string; name: string; data: Record<string, any[]>; taxonomies: Record<string, string[]> }
const LOCAL_KEYS = new Set(['payloadKey', 'coverFileKey', 'thumbnailKey', 'assetPayloadKey', 'referencedBodyKeys', 'payloadStub', 'assetStub']);
const TAXONOMIES = /^(groups|[A-Za-z]+Categories|[A-Za-z]+Tags)$/;
const MAX_BYTES = 128 * 1024 * 1024;
const check = (signal?: AbortSignal) => signal?.throwIfAborted();

/** Materialize IndexedDB bodies, history and every binary reference before leaving this device. */
async function portable(value: any, signal?: AbortSignal, depth = 0): Promise<any> {
  check(signal);
  if (depth > 80) throw new Error('资料嵌套过深，无法备份');
  if (value instanceof Blob) return { __toolboxBinary: await blobDataUrl(value), type: value.type, name: (value as File).name };
  if (Array.isArray(value)) { const result = []; for (const item of value) result.push(await portable(item, signal, depth + 1)); return result; }
  if (!value || typeof value !== 'object') return value;
  if (value.payloadStub || value.payloadKey) value = await portableCard(value);
  if (value.assetStub) value = await hydrateCardAsset(value);
  const result: any = {};
  for (const [key, item] of Object.entries(value)) {
    if (LOCAL_KEYS.has(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) continue;
    if (key === 'fileKey') {
      if (value.dataUrl) continue;
      const blob = await get(String(item));
      if (!(blob instanceof Blob)) throw new Error(`原文件或附件缺失：${value.name || value.fileName || item}`);
      result.__toolboxFile = await portable(blob, signal, depth + 1); continue;
    }
    if (key === 'importInfo') {
      const original = (item as any)?.hash ? await get<Blob>(`tavern_import_file:${(item as any).hash}`) : undefined;
      if (original instanceof Blob) result.__toolboxOriginal = await portable(original, signal, depth + 1);
      continue; // Device-local import record IDs are not portable.
    }
    result[key] = await portable(item, signal, depth + 1);
  }
  return result;
}

export async function buildCloudPackage(data: AppData, kind: CloudKind, sourceId = 'all', signal?: AbortSignal): Promise<CloudPackage> {
  const selected: Record<string, any[]> = {};
  const take = (field: string, predicate: (item: any) => boolean) => { selected[field] = ((data as any)[field] || []).filter(predicate); };
  let name = 'toolbox1 完整资料备份';
  if (kind === 'backup') for (const field of CLOUD_FIELDS) take(field, () => true);
  else if (kind === 'chat') {
    const chat = data.chatLogs?.find(x => x.id === sourceId); if (!chat) throw new Error('本地聊天已删除');
    take('chatLogs', x => x.id === sourceId); take('userPersonas', x => x.id === chat.userPersonaId); name = chat.title;
  }
  else if (kind === 'persona') { take('userPersonas', x => x.id === sourceId); name = selected.userPersonas[0]?.name; }
  else {
    const card = data.cards.find(x => x.id === sourceId); if (!card) throw new Error('本地卡片已删除');
    const full = await portableCard(card); selected.cards = [full]; name = full.name;
    for (const [field, binding] of [['stWorldBooks', 'boundWorldBooks'], ['stRegexScripts', 'boundRegexes'], ['scripts', 'boundScripts']] as const) {
      const ids = new Set([...(full[binding] || []), ...(full.historyBindings?.[binding] || []), ...(full.versions || []).flatMap(v => v.data?.[binding] || [])]);
      take(field, x => ids.has(x.id) || x.sourceCardId === sourceId);
      if ([...ids].some(id => !selected[field].some(x => x.id === id))) throw new Error(`「${name}」关联的资源缺失，请先修复绑定`);
    }
    take('chatLogs', x => x.sourceCardId === sourceId);
    const personaIds = new Set([full.defaultUserPersonaId, ...(full.versions || []).map(v => v.data?.defaultUserPersonaId), ...selected.chatLogs.map(x => x.userPersonaId)].filter(Boolean));
    take('userPersonas', x => personaIds.has(x.id));
    if ([...personaIds].some(id => !selected.userPersonas.some(x => x.id === id))) throw new Error(`「${name}」关联的人设缺失`);
  }
  if (!name) throw new Error('本地资料已删除');
  const result: CloudPackage = { format: 'toolbox1-cloud', version: 1, kind, sourceId, name, data: {}, taxonomies: {} };
  for (const [field, entries] of Object.entries(selected)) { result.data[field] = await portable(entries, signal); await new Promise(resolve => setTimeout(resolve, 0)); }
  for (const [key, value] of Object.entries(data)) if (TAXONOMIES.test(key) && Array.isArray(value) && value.every(x => typeof x === 'string')) result.taxonomies[key] = value;
  return result;
}

export function encodeCloudPackage(pkg: CloudPackage): Blob {
  const bytes = strToU8(JSON.stringify(pkg));
  if (bytes.length > MAX_BYTES) throw new Error('单份资料超过 128 MB，请拆分备份');
  return new Blob([zipSync({ 'toolbox1-cloud.json': bytes }, { level: 0, mtime: new Date('1980-01-01T00:00:00Z') })], { type: 'application/zip' });
}
export async function decodeCloudPackage(blob: Blob, signal?: AbortSignal): Promise<CloudPackage> {
  if (blob.size > MAX_BYTES + 1024 * 1024) throw new Error('云端文件超过 128 MB 限制');
  const file = new File([blob], 'cloud.zip'), entries = await readZipMembers(file, signal);
  if (entries.length !== 1 || entries[0].name !== 'toolbox1-cloud.json') throw new Error('不是 toolbox1 云端资料包，请使用对应应用导入 MIU 原始文件');
  const pkg = JSON.parse(new TextDecoder().decode(await readMiuMember(file, entries[0], signal)));
  validateCloudPackage(pkg); return pkg;
}
export function validateCloudPackage(pkg: any): asserts pkg is CloudPackage {
  if (pkg?.format !== 'toolbox1-cloud' || pkg.version !== 1 || !['card', 'persona', 'chat', 'backup'].includes(pkg.kind) || typeof pkg.sourceId !== 'string' || !pkg.data || Array.isArray(pkg.data) || !pkg.taxonomies || Array.isArray(pkg.taxonomies)) throw new Error('云端资料格式无效');
  for (const [field, entries] of Object.entries(pkg.data)) {
    if (!(CLOUD_FIELDS as readonly string[]).includes(field) || !Array.isArray(entries)) throw new Error('云端资料包含不支持的字段');
    const ids = new Set<string>();
    for (const item of entries) {
      if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id)) throw new Error('云端资料 ID 无效或重复');
      ids.add(item.id);
    }
  }
  for (const [key, value] of Object.entries(pkg.taxonomies)) if (!TAXONOMIES.test(key) || !Array.isArray(value) || value.some(x => typeof x !== 'string')) throw new Error('云端分类数据无效');
}
function decodeBinary(value: any): Blob {
  const match = /^data:([^;,]*);base64,([A-Za-z0-9+/=\s]*)$/.exec(value.__toolboxBinary);
  if (!match) throw new Error('云端附件格式无效');
  const bytes = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0));
  return value.name ? new File([bytes], String(value.name), { type: match[1] }) : new Blob([bytes], { type: match[1] });
}
export async function materializeCloudPackage(pkg: CloudPackage, signal?: AbortSignal): Promise<CloudPackage> {
  validateCloudPackage(pkg);
  const unpack = async (value: any, depth = 0): Promise<any> => {
    check(signal); if (depth > 80) throw new Error('资料嵌套过深');
    if (Array.isArray(value)) return Promise.all(value.map(x => unpack(x, depth + 1)));
    if (!value || typeof value !== 'object') return value;
    if (typeof value.__toolboxBinary === 'string') return decodeBinary(value);
    const result: any = {};
    for (const [key, item] of Object.entries(value)) {
      if (LOCAL_KEYS.has(key) || ['fileKey', 'importInfo', '__proto__', 'constructor', 'prototype'].includes(key)) continue;
      if (key === '__toolboxFile' || key === '__toolboxOriginal') {
        const blob = await unpack(item, depth + 1); if (!(blob instanceof Blob)) throw new Error('云端原文件格式无效');
        const fileKey = `cloud_library_file:${crypto.randomUUID()}`; await set(fileKey, blob); result.fileKey = fileKey;
      } else result[key] = await unpack(item, depth + 1);
    }
    return result;
  };
  return { ...pkg, data: await unpack(pkg.data) };
}
function equalCloudValue(a: any, b: any, depth = 0): boolean {
  if (Object.is(a, b)) return true;
  if (depth > 80 || !a || !b || typeof a !== 'object' || typeof b !== 'object' || a instanceof Blob || b instanceof Blob) return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => equalCloudValue(x, b[i], depth + 1));
  const aKeys = Object.keys(a).filter(k => a[k] !== undefined), bKeys = Object.keys(b).filter(k => b[k] !== undefined);
  return aKeys.length === bKeys.length && aKeys.every(k => Object.prototype.hasOwnProperty.call(b, k) && equalCloudValue(a[k], b[k], depth + 1));
}
/** Validate all portable sources before allocating local binary keys or changing the library. */
export function combineCloudPackages(packages: CloudPackage[]): CloudPackage {
  if (!packages.length) throw new Error('请选择要恢复的云端资料');
  if (packages.filter(pkg => pkg.kind === 'backup').length > 1) throw new Error('整库备份请一次只恢复一份');
  const byField = new Map<string, Map<string, any>>(), taxonomies: Record<string, string[]> = {};
  for (const pkg of packages) {
    validateCloudPackage(pkg);
    for (const [field, entries] of Object.entries(pkg.data)) {
      let byId = byField.get(field); if (!byId) byField.set(field, byId = new Map());
      for (const item of entries) {
        const existing = byId.get(item.id);
        if (existing && !equalCloudValue(existing, item)) throw new Error(`云端资料冲突：「${String(item.name || item.title || item.id)}」在多份资料包中内容不同，请分别选择恢复或另存副本`);
        if (!existing) byId.set(item.id, item);
      }
    }
    for (const [key, values] of Object.entries(pkg.taxonomies)) taxonomies[key] = [...new Set([...(taxonomies[key] || []), ...values])];
  }
  return { ...packages[0], data: Object.fromEntries([...byField].map(([field, items]) => [field, [...items.values()]])), taxonomies };
}
const normalize = (x: any) => String(x.name || x.title || '').normalize('NFKC').trim();
/** One pure functional state update; no partially restored library and no lost concurrent local edits. */
export function mergeCloudPackages(current: AppData, packages: CloudPackage[], copy = false): AppData {
  if (packages.filter(pkg => pkg.kind === 'backup').length > 1) throw new Error('整库备份请一次只恢复一份');
  if (copy && packages.length > 1) return packages.reduce((data, pkg) => mergeCloudPackages(data, [pkg], true), current);
  const combined = combineCloudPackages(packages);
  const owners = new Map<string, string>(), remap = new Map<string, string>();
  const incoming = combined.data, taxonomies = combined.taxonomies;
  for (const [field, entries] of Object.entries(incoming)) for (const item of entries) {
    const local: any[] = (current as any)[field] || [];
    const sameId = local.find(x => x.id === item.id), sameName = local.filter(x => normalize(item) && normalize(x) === normalize(item));
    if (!copy && !sameId && sameName.length > 1) throw new Error(`「${normalize(item)}」有多个同名项目，请选择另存副本`);
    const target = copy ? crypto.randomUUID() : (sameId || sameName[0])?.id || item.id;
    const owner = owners.get(`${field}:${target}`);
    if (owner && owner !== item.id) throw new Error(`「${normalize(item)}」的多个云端项目匹配同一本地资料，请选择另存副本`);
    owners.set(`${field}:${target}`, item.id); remap.set(`${field}:${item.id}`, target);
  }
  const refs: Record<string, string> = { sourceCardId: 'cards', cardId: 'cards', noteOwnerId: 'cards', defaultUserPersonaId: 'userPersonas', userPersonaId: 'userPersonas', sourcePresetId: 'presets', worldBookId: 'stWorldBooks' };
  const arrays: Record<string, string> = { boundWorldBooks: 'stWorldBooks', boundRegexes: 'stRegexScripts', boundScripts: 'scripts' };
  const rewrite = (value: any): any => {
    if (Array.isArray(value)) return value.map(rewrite);
    if (!value || typeof value !== 'object' || value instanceof Blob) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => {
      if (refs[key] && typeof item === 'string') return [key, remap.get(`${refs[key]}:${item}`) || item];
      if (arrays[key] && Array.isArray(item)) return [key, item.map(id => remap.get(`${arrays[key]}:${id}`) || id)];
      if (key === 'boundAssetVersions' && item && typeof item === 'object') return [key, Object.fromEntries(Object.entries(item).map(([id, v]) => [remap.get(`stWorldBooks:${id}`) || remap.get(`stRegexScripts:${id}`) || remap.get(`scripts:${id}`) || id, v]))];
      return [key, rewrite(item)];
    }));
  };
  const next: any = { ...current };
  for (const [field, entries] of Object.entries(incoming)) {
    const items = [...((current as any)[field] || [])];
    for (const entry of entries) {
      const item = { ...rewrite(entry), id: remap.get(`${field}:${entry.id}`) }, index = items.findIndex(x => x.id === item.id);
      if (index < 0) items.push(item);
      else {
        // Preserve the replaced local card in version history, including its existing IDB references.
        const previous = items[index];
        items[index] = field === 'cards' ? { ...item, versions: [...(item.versions || []), { versionId: crypto.randomUUID(), versionNumber: (item.versions?.length || 0) + 1, versionLabel: '云端恢复前的本地版本', updatedAt: Date.now(), data: { ...previous, versions: undefined } }] } : item;
      }
    }
    next[field] = items;
  }
  for (const [key, values] of Object.entries(taxonomies)) next[key] = [...new Set([...(current as any)[key] || [], ...values])];
  for (const card of next.cards || []) {
    if (card.group) next.groups = [...new Set([...(next.groups || []), card.group])];
    if (card.category) next.cardCategories = [...new Set([...(next.cardCategories || []), card.category])];
  }
  return next;
}
