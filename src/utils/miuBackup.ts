import { inflateSync } from 'fflate';
import { delMany, set } from 'idb-keyval';
import { AppData, CardEntry, ImportRecord, RoleNote, UserPersonaEntry } from '../types';
import { buildTavernBundle, detectTavernFileKind } from './tavernFileTypes';
import { readZipMembers, ZipMember } from './tavernZip';
import { blobDataUrl, storeRoleAttachments } from './roleAttachments';
import { hydrateCard, storeCardAsset, storeCardBody } from './largeCardStore';
import { getCardCoreSignature } from './diffEngine';

export interface MiuBackupRow {
  key: string; sourceId: string; name: string; path: string; kind: 'card' | 'resource' | 'chat' | 'persona';
  metadata: any; signature: string; error?: string;
}
export interface MiuBackupPlan {
  file: File; members: Map<string, ZipMember>; rows: MiuBackupRow[]; folders: any[]; memos: any[]; issues: string[];
}
export interface MiuImportChoice { action: 'skip' | 'copy' | 'merge'; targetId?: string }
const abort = (signal?: AbortSignal) => { if (signal?.aborted) throw new DOMException('已取消 MIU 导入', 'AbortError'); };
const pause = () => new Promise(resolve => setTimeout(resolve, 0));
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter(item => typeof item === 'string') : [];
const date = (value: unknown, fallback = Date.now()) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
const source = (row: MiuBackupRow) => ({ sourceId: row.sourceId, sourcePath: row.path, signature: row.signature });
const crcTable = Array.from({ length: 256 }, (_, value) => { for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1; return value >>> 0; });
const mime = (name: string) => ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf', txt: 'text/plain', json: 'application/json', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }[name.split('.').pop()!.toLowerCase()] || 'application/octet-stream');
async function digest(value: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function readMiuMember(file: Blob, member: ZipMember, signal?: AbortSignal): Promise<Uint8Array> {
  abort(signal);
  if (member.size > 128 * 1024 * 1024 || member.compressedSize > 128 * 1024 * 1024) throw new Error(`「${member.name}」超过单成员 128 MB 限制`);
  const header = new DataView(await file.slice(member.offset, member.offset + 30).arrayBuffer());
  if (header.byteLength !== 30 || header.getUint32(0, true) !== 0x04034b50) throw new Error(`「${member.name}」ZIP 文件头无效`);
  const start = member.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  if (start + member.compressedSize > file.size) throw new Error('ZIP 成员越界');
  const compressed = new Uint8Array(await file.slice(start, start + member.compressedSize).arrayBuffer());
  abort(signal);
  const bytes = member.method === 0 ? compressed : member.method === 8 ? inflateSync(compressed, { out: new Uint8Array(member.size) }) : null;
  if (!bytes || bytes.length !== member.size) throw new Error(`「${member.name}」压缩格式或长度不受支持`);
  if (member.crc32 !== undefined) {
    let crc = 0xffffffff;
    for (let offset = 0; offset < bytes.length; offset += 1048576) {
      for (const byte of bytes.subarray(offset, offset + 1048576)) crc = crcTable[(crc ^ byte) & 255] ^ crc >>> 8;
      if (bytes.length > 1048576) { await pause(); abort(signal); }
    }
    if (((crc ^ 0xffffffff) >>> 0) !== member.crc32) throw new Error(`「${member.name}」校验失败，请重新导出备份`);
  }
  return bytes;
}

export function parseMiuChat(text: string, path: string) {
  const raw = /\.jsonl$/i.test(path) ? text.split(/\r?\n/).filter(line => line.trim()).map((line, index) => { try { return JSON.parse(line); } catch { throw new Error(`${path} 第 ${index + 1} 行不是有效 JSON`); } }) : JSON.parse(text);
  const messages = Array.isArray(raw) ? raw : raw?.messages;
  if (!Array.isArray(messages)) throw new Error(`聊天文件结构无法识别：${path}`);
  return { raw, messages: messages.filter(message => message && (typeof message.mes === 'string' || typeof message.content === 'string')) };
}

export async function inspectMiuBackup(file: File, signal?: AbortSignal, progress?: (message: string) => void): Promise<MiuBackupPlan> {
  const entries = await readZipMembers(file, signal), members = new Map<string, ZipMember>(), issues: string[] = [];
  if (entries.length > 100000 || entries.reduce((sum, member) => sum + member.size, 0) > 2 * 1024 ** 3) throw new Error('备份展开后超过 2 GB 或成员过多，请拆分后导入');
  for (const member of entries) {
    if (member.name.includes('\\') || member.name.startsWith('/') || member.name.split('/').some(part => part === '..' || part === '.')) throw new Error('备份包含无效路径');
    if (members.has(member.name)) throw new Error(`备份包含重名成员：${member.name}`);
    members.set(member.name, member);
  }
  const json = async (path: string, fallback?: any) => {
    const member = members.get(path);
    if (!member) return fallback;
    if (member.size > 16 * 1024 * 1024) throw new Error(`「${path}」元数据超过 16 MB`);
    return JSON.parse(new TextDecoder().decode(await readMiuMember(file, member, signal)).replace(/^\uFEFF/, ''));
  };
  const manifest = await json('_manifest.json');
  if (manifest && manifest.app !== 'MIU') throw new Error('这个文件不是 MIU 完整备份');
  if (!manifest && !(members.has('folders.json') && entries.some(member => /^Characters\/[^/]+\/character\.json$/.test(member.name)))) throw new Error('未识别为 MIU 完整备份 ZIP，请从 MIU 导出完整备份后重试');
  const folders = await json('folders.json', []), memos = await json('memos.json', []), personas = await json('user_personas.json', []);
  if (![folders, memos, personas].every(Array.isArray)) throw new Error('文件夹、人设或备忘录清单格式无效');
  if ([...folders, ...memos, ...personas].some(item => !item || typeof item !== 'object' || Array.isArray(item))) throw new Error('备份清单包含无效条目');
  const rows: MiuBackupRow[] = [];
  for (const member of entries) {
    abort(signal);
    if (/^Characters\/[^/]+\/character\.json$/.test(member.name)) {
      progress?.(`正在检查 ${member.name}`);
      try {
        const metadata = await json(member.name), kind = detectTavernFileKind(metadata.data);
        if (!metadata || typeof metadata.id !== 'string') throw new Error('角色元数据缺少 ID');
        rows.push({ key: member.name, sourceId: metadata.id, name: String(metadata.name || metadata.data?.data?.name || metadata.id), path: member.name, kind: kind === 'card' ? 'card' : 'resource', metadata, signature: await digest(JSON.stringify(metadata)), ...(kind === 'unknown' ? { error: '资源类型无法识别，保留原 ZIP 后单独处理' } : {}) });
      } catch (error) { issues.push(`${member.name}：${(error as Error).message}`); }
      await pause();
    } else if (/^Chats\/[^/]+\/[^/]+\.(jsonl|json)$/i.test(member.name)) {
      const row: MiuBackupRow = { key: member.name, sourceId: member.name, name: member.name.split('/').pop()!.replace(/\.jsonl?$/i, ''), path: member.name, kind: 'chat', metadata: { characterName: member.name.split('/')[1] }, signature: '' };
      try { const text = new TextDecoder().decode(await readMiuMember(file, member, signal)); row.metadata.messageCount = parseMiuChat(text, member.name).messages.length; row.signature = await digest(text); }
      catch (error) { abort(signal); row.error = (error as Error).message; }
      rows.push(row); await pause();
    }
  }
  const seen = new Set<string>();
  for (const row of rows) { const key = `${row.kind}:${row.sourceId}`; if (seen.has(key)) row.error = '备份中的源 ID 重复，请单独处理'; seen.add(key); }
  for (const persona of personas) {
    if (!persona || typeof persona.id !== 'string') { issues.push('有一份人设缺少 ID，已跳过'); continue; }
    const key = `persona:${persona.id}`;
    const avatar = members.get(`UserPersonas/${persona._avatarFilename}`);
    rows.push({ key, sourceId: persona.id, name: String(persona.name || '未命名人设'), path: 'user_personas.json', kind: 'persona', metadata: persona, signature: await digest(JSON.stringify(persona) + JSON.stringify(avatar ? [avatar.size, avatar.crc32] : null)), ...(seen.has(key) ? { error: '人设 ID 重复' } : {}) }); seen.add(key);
  }
  for (const row of rows) if (row.kind === 'card' || row.kind === 'resource') {
    const prefix = row.path.slice(0, -'character.json'.length);
    row.signature = await digest(row.signature + JSON.stringify(entries.filter(member => member.name.startsWith(prefix)).map(member => [member.name, member.size, member.crc32])) + JSON.stringify(memos.filter((memo: any) => memo.characterId === row.sourceId)) + JSON.stringify(memos.filter((memo: any) => memo.characterId === row.sourceId).map((memo: any) => { const member = members.get(`Memos/${memo._blobFilename}`); return member ? [member.size, member.crc32] : null; })));
    for (const version of Array.isArray(row.metadata.versionHistory) ? row.metadata.versionHistory : []) if (!members.has(`${prefix}Versions/${version.id}.png`)) issues.push(`${row.name}：历史版本 ${version.versionName || version.id} 无卡面，正文仍可导入`);
  }
  for (const memo of memos) if (memo?._blobFilename && !members.has(`Memos/${memo._blobFilename}`)) issues.push(`备忘录附件缺失：${memo.content || memo._blobFilename}`);
  const orphanMemos = memos.filter((memo: any) => !rows.some(row => row.kind === 'card' && row.sourceId === memo.characterId));
  if (orphanMemos.length) issues.push(`${orphanMemos.length} 条备忘录缺少可导入的所属角色，保留在原 ZIP 中待处理`);
  if (members.has('settings.json')) issues.push('API 密钥、登录凭据和原应用设置不导入');
  if (rows.some(row => row.kind === 'chat')) issues.push('MIU 聊天备份不含稳定角色 ID，导入后请在批量关联工作台确认关系');
  return { file, members, rows, folders, memos, issues };
}

export function miuDuplicates(row: MiuBackupRow, data: AppData): { id: string; name: string; exact: boolean }[] {
  const items: any[] = row.kind === 'persona' ? data.userPersonas || [] : row.kind === 'chat' ? data.chatLogs || [] : row.kind === 'card' ? data.cards : [...(data.presets || []), ...(data.stWorldBooks || []), ...(data.stRegexScripts || []), ...(data.scripts || []), ...(data.themes || [])];
  const sources = (item: any) => [item.miuImport, ...(item.miuSources || [])].filter(Boolean);
  return items.filter(item => sources(item).some(origin => origin.sourceId === row.sourceId) || String(item.name || item.title).normalize('NFKC') === row.name.normalize('NFKC')).map(item => ({ id: item.id, name: `${item.name || item.title}${item.author ? ` · ${item.author}` : ''}`, exact: sources(item).some(origin => origin.sourceId === row.sourceId && origin.signature === row.signature) }));
}

export function miuFolderPath(id: string | undefined, folders: any[]): string {
  const names: string[] = [], seen = new Set<string>(), byId = new Map(folders.map(folder => [folder.id, folder]));
  while (id && !seen.has(id) && names.length < 32) { seen.add(id); const folder = byId.get(id); if (!folder) break; names.unshift(String(folder.name || '未命名')); id = folder.parentId; }
  return ['MIU', ...names].join(' / ');
}

export interface PreparedMiuImport {
  entries: { field: keyof AppData; entry: any }[];
  merges: { target: CardEntry; incoming: CardEntry }[];
  originalKeys: string[];
  record: ImportRecord;
  issues: string[];
}

export async function prepareMiuImport(plan: MiuBackupPlan, choices: Record<string, MiuImportChoice>, data: AppData, signal?: AbortSignal, progress?: (message: string) => void): Promise<PreparedMiuImport> {
  const keys: string[] = [], entries: PreparedMiuImport['entries'] = [], merges: PreparedMiuImport['merges'] = [], issues = [...plan.issues], targets: ImportRecord['targets'] = [];
  const now = Date.now(), recordId = crypto.randomUUID(), fileKey = `miu_backup_file:${recordId}`;
  const info = { recordId, kind: 'unknown' as const, fileName: plan.file.name, relativePath: plan.file.name, source: 'local' as const, importedAt: now, hash: '' };
  const record: ImportRecord = { ...info, id: recordId, fileKey, status: 'imported', message: '', targets };
  const selected = plan.rows.filter(row => !row.error && choices[row.key]?.action && choices[row.key].action !== 'skip');
  const cardIds = new Map<string, string>(), personaIds = new Map<string, string>();
  const fileBytes = async (path: string) => { const member = plan.members.get(path); return member ? readMiuMember(plan.file, member, signal) : undefined; };
  const image = async (path: string) => { const bytes = await fileBytes(path); return bytes ? blobDataUrl(new Blob([bytes as BlobPart], { type: mime(path) })) : undefined; };
  const add = async (field: keyof AppData, entry: any) => {
    if (field === 'cards') entry = await storeCardBody(entry);
    else if (entry.sourceCardId && ['scripts', 'stRegexScripts', 'stWorldBooks'].includes(field)) entry = await storeCardAsset(entry);
    for (const key of [entry.payloadKey, entry.assetPayloadKey]) if (key) keys.push(key);
    entries.push({ field, entry }); targets.push({ field, id: entry.id });
  };
  try {
    for (const row of selected) {
      const choice = choices[row.key];
      if (choice.action === 'merge' && (row.kind !== 'card' || !data.cards.some(card => card.id === choice.targetId))) throw new Error(`「${row.name}」请选择有效的合并目标角色`);
      if (row.kind === 'card') cardIds.set(row.sourceId, choice.action === 'merge' ? choice.targetId! : `miu-card:${crypto.randomUUID()}`);
      if (row.kind === 'persona') personaIds.set(row.sourceId, `miu-persona:${crypto.randomUUID()}`);
    }
    // Avatars are portable files in the existing persona schema.
    for (const row of selected.filter(row => row.kind === 'persona')) {
      abort(signal); const p = row.metadata;
      const fileData = p._avatarFilename ? await image(`UserPersonas/${p._avatarFilename}`) : undefined;
      if (p._avatarFilename && !fileData) issues.push(`${row.name}：人设头像缺失`);
      const persona: UserPersonaEntry = { id: personaIds.get(row.sourceId)!, name: row.name, category: 'MIU', tags: [], size: String(p.content || '').length, format: 'text', content: String(p.content || ''), fileData, createdAt: date(p.createdAt, now), updatedAt: date(p.updatedAt, now), miuImport: source(row) };
      await add('userPersonas', persona);
    }
    for (const row of selected.filter(row => row.kind === 'card' || row.kind === 'resource')) {
      abort(signal); progress?.(`正在准备 ${row.name}`);
      const m = row.metadata, group = miuFolderPath(m.folderId, plan.folders), root = row.path.slice(0, -'character.json'.length);
      const bundle = buildTavernBundle(m.data, `${row.name}.json`, { ...info, relativePath: row.path, hash: row.signature });
      const primary = bundle.records.find(item => item.field === 'cards');
      const ids = new Map(bundle.records.map(item => [item.entry.id, item === primary ? cardIds.get(row.sourceId)! : `miu-resource:${crypto.randomUUID()}`]));
      for (const item of bundle.records) {
        const entry = item.entry;
        item.entry = { ...entry, id: ids.get(entry.id), sourceCardId: entry.sourceCardId ? ids.get(entry.sourceCardId) : undefined, group, category: group, miuImport: source(row) };
        for (const field of ['boundWorldBooks', 'boundRegexes', 'boundScripts']) if (entry[field]) item.entry[field] = entry[field].map((id: string) => ids.get(id));
      }
      if (primary) {
        let card: CardEntry = { ...primary.entry, name: row.name, createdAt: date(m.createdAt, now), updatedAt: date(m.updatedAt, now), customTags: [...new Set([...(primary.entry.customTags || []), ...strings(m.tags), 'MIU'])] };
        const currentImage = [...plan.members.keys()].find(path => path.startsWith(root) && !path.slice(root.length).includes('/') && /\.(png|jpe?g|webp|gif)$/i.test(path));
        if (currentImage) card.coverImage = await image(currentImage) || null;
        const avatars = [...plan.members.keys()].filter(path => path.startsWith(`${root}AvatarHistory/`) && /\.(png|jpe?g|webp|gif)$/i.test(path)).sort();
        card.extraCovers = [];
        for (const path of avatars) { abort(signal); const value = await image(path); if (value) card.extraCovers.push(value); }
        card.versions = [];
        for (const [index, version] of (Array.isArray(m.versionHistory) ? m.versionHistory : []).entries()) {
          const coverImage = await image(`${root}Versions/${version.id}.png`) || null;
          const { data: versionData, ...versionMetadata } = version;
          card.versions.push({ versionId: `miu-version:${row.sourceId}:${version.id || index}:${row.signature}`, versionNumber: index + 1, versionLabel: String(version.versionName || `MIU ${index + 1}`), updatedAt: date(version.createdAt, now), changeSummary: String(version.note || 'MIU 历史版本'), sourceCardName: version.cardName, data: { ...card, name: version.cardName || card.name, customTags: Array.isArray(version.tags) ? strings(version.tags) : card.customTags, versions: undefined, extraCovers: undefined, rawData: versionData || {}, miuVersionMetadata: versionMetadata, coverImage, payloadKey: undefined, coverFileKey: undefined } });
        }
        card.resourceNotes = [];
        for (const memo of plan.memos.filter((memo: any) => memo?.characterId === row.sourceId)) {
          const sourceId = `${memo.id}:${row.signature}`;
          if (choices[row.key].action === 'merge' && data.cards.find(card => card.id === choices[row.key].targetId)?.resourceNotes?.some(note => note.sourceId === sourceId)) continue;
          const note: RoleNote = { id: `miu-memo:${crypto.randomUUID()}`, sourceId, text: String(memo.content || ''), pinned: !!memo.isPinned, createdAt: date(memo.createdAt, now), updatedAt: date(memo.createdAt, now) };
          if (memo._blobFilename) {
            const bytes = await fileBytes(`Memos/${memo._blobFilename}`);
            if (bytes) { const name = memo.type === 'file' && memo.content ? String(memo.content) : memo._blobFilename; note.attachments = await storeRoleAttachments([new File([bytes as BlobPart], name, { type: mime(name) })], signal); keys.push(...note.attachments.map(file => file.fileKey!)); }
            else note.text += '\n[原备份附件缺失]';
          }
          card.resourceNotes.push(note);
        }
        const boundPersonas = selected.filter(p => p.kind === 'persona' && strings(p.metadata.boundCharacterIds).includes(row.sourceId));
        if (boundPersonas.length === 1) card.defaultUserPersonaId = personaIds.get(boundPersonas[0].sourceId);
        if (choices[row.key].action === 'merge') {
          const target = data.cards.find(item => item.id === choices[row.key].targetId)!;
          merges.push({ target, incoming: card }); targets.push({ field: 'cards', id: target.id });
        } else await add('cards', card);
      }
      for (const item of bundle.records) if (item !== primary) await add(item.field, item.entry);
      await pause();
    }
    for (const row of selected.filter(row => row.kind === 'chat')) {
      abort(signal); progress?.(`正在准备聊天 ${row.name}`);
      const bytes = await fileBytes(row.path);
      if (!bytes) throw new Error(`聊天文件缺失：${row.path}`);
      const text = new TextDecoder().decode(bytes).replace(/^\uFEFF/, '');
      const { raw, messages: actual } = parseMiuChat(text, row.path);
      await add('chatLogs', { id: `miu-chat:${crypto.randomUUID()}`, title: row.name, characterName: row.metadata.characterName, fileName: row.name + '.jsonl', userName: actual.find(message => message.is_user)?.name || 'User', messages: actual, messageCount: actual.length, jsonData: raw, createdAt: now, updatedAt: now, category: 'MIU', miuImport: source(row) });
      await pause();
    }
    // Load merge targets only after preparing files; keep their current body and append incoming history.
    const pendingMerges = merges.splice(0);
    for (const targetId of new Set(pendingMerges.map(merge => merge.target.id))) {
      const group = pendingMerges.filter(merge => merge.target.id === targetId), target = group[0].target;
      let full = await hydrateCard(target);
      for (const { incoming } of group) {
        const versions = full.versions || [];
        const known = new Set(versions.map(version => version.versionId));
        const imported = [{ versionId: `miu-current:${incoming.miuImport?.sourceId}:${incoming.miuImport?.signature}`, versionNumber: versions.length + 1, versionLabel: 'MIU 导入版本', updatedAt: now, changeSummary: '从 MIU 合并，当前正文保持不变', data: { ...incoming, versions: undefined, resourceNotes: undefined } }, ...(incoming.versions || [])].filter(version => !known.has(version.versionId));
        const sources = [...(full.miuSources || []), ...(incoming.miuImport ? [incoming.miuImport] : [])].filter((origin, index, list) => list.findIndex(other => other.sourceId === origin.sourceId && other.signature === origin.signature) === index);
        full = { ...full, miuSources: sources, versions: [...versions, ...imported], resourceNotes: [...(full.resourceNotes || []), ...(incoming.resourceNotes || []).filter(note => !full.resourceNotes?.some(old => old.sourceId && old.sourceId === note.sourceId))], updatedAt: now };
      }
      const incoming = await storeCardBody(full);
      merges.push({ target, incoming });
      if (incoming.payloadKey) keys.push(incoming.payloadKey);
    }
    abort(signal);
    await set(fileKey, plan.file); keys.push(fileKey);
    abort(signal);
    record.message = `MIU 备份：准备导入 ${selected.length} 项，提示 ${issues.length} 项`;
    return { entries, merges, originalKeys: keys, record, issues };
  } catch (error) { await delMany(keys); throw error; }
}

/** Validate again immediately before publishing. Reject stale targets instead of overwriting edits. */
export function applyPreparedMiuImport(data: AppData, prepared: PreparedMiuImport): AppData {
  if (data.importRecords?.some(record => record.id === prepared.record.id)) return data;
  for (const merge of prepared.merges) {
    const current = data.cards.find(card => card.id === merge.target.id);
    if (!current || current !== merge.target || current.updatedAt !== merge.target.updatedAt || current.payloadKey !== merge.target.payloadKey) throw new Error('合并目标在预览后发生变化，请重新预览再导入');
  }
  const next = { ...data };
  for (const field of new Set(prepared.entries.map(item => item.field))) {
    const current = ((data[field] || []) as any[]), added = prepared.entries.filter(item => item.field === field).map(item => item.entry);
    if (added.some(item => current.some(old => old.id === item.id))) throw new Error('导入目标 ID 冲突，请重新预览');
    (next as any)[field] = [...current, ...added];
  }
  if (prepared.merges.length) next.cards = next.cards.map(card => prepared.merges.find(merge => merge.target.id === card.id)?.incoming || card);
  next.groups = [...new Set([...(data.groups || []), ...prepared.entries.filter(item => item.field === 'cards').map(item => item.entry.group).filter(Boolean)])];
  next.importRecords = [...(data.importRecords || []), prepared.record];
  return next;
}
