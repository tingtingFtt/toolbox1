import { CardEntry } from '../types';
import { getCardDescription, getCardPersonality, getCardGreeting, getCardAlternateGreetings, getCardWorldBook, getCardTags } from '../utils';
export const REVISION_FIELDS = { description: '角色描述', personality: '性格', scenario: '场景', first_mes: '开场白', alternate_greetings: '备选开场白', tags: '标签', character_book: '内嵌世界书', regex: '内嵌正则', worldbook_regex: '世界书内嵌正则', scripts: '内嵌脚本 / 快捷回复', script_variables: '脚本扩展变量', cover: '卡面', summary: 'AI 摘要', recommendations: 'AI 推荐说明' } as const;
export type RevisionField = keyof typeof REVISION_FIELDS;
export type CardPatch = Partial<Record<RevisionField, any>>;
const clone = <T,>(value: T): T => value === undefined ? value : structuredClone(value);
const roots = ['rawData', 'rawData.data', 'editHistory'];
const regexPaths = roots.flatMap(root => ['extensions.regex_scripts', 'extensions.regex', 'regex_scripts', 'regexes', 'user_regexes'].map(key => `${root}.${key}`));
const worldBookPaths = roots.flatMap(root => [`${root}.character_book`, `${root}.extensions.character_book`]);
const worldBookRegexPaths = worldBookPaths.map(path => `${path}.extensions.regex_scripts`);
const scriptPaths = [...roots.flatMap(root => ['extensions.scripts', 'extensions.tavern_helper'].map(key => `${root}.${key}`)), 'qrData'];
function getPath(object: any, path: string): any { return path.split('.').reduce((node, key) => node?.[key], object); }
function setPath(object: any, path: string, value: any) {
  const parts = path.split('.'); let node = object;
  for (const part of parts.slice(0, -1)) { if (value === undefined && !node[part]) return; node[part] = { ...(node[part] || {}) }; node = node[part]; }
  if (value === undefined) delete node[parts[parts.length - 1]]; else node[parts[parts.length - 1]] = clone(value);
}
/** Worldbook text and its embedded regex collection are independent revision choices. */
export function stripWorldBookRegex(book: any): any {
  if (!book || typeof book !== 'object') return book;
  const result = clone(book);
  if (result.extensions) { delete result.extensions.regex_scripts; if (!Object.keys(result.extensions).length) delete result.extensions; }
  if (!Object.keys(result).length || (Array.isArray(result.entries) && !result.entries.length && Object.keys(result).every(key => key === 'entries'))) return null;
  return result;
}
function containerVariables(container: any): any {
  if (Array.isArray(container)) return container.find(item => Array.isArray(item) && item[0] === 'variables')?.[1];
  return container && typeof container === 'object' ? container.variables : undefined;
}
function stripContainerVariables(container: any): any {
  if (Array.isArray(container)) { const result = clone(container.filter(item => !(Array.isArray(item) && item[0] === 'variables'))); return result.length ? result : undefined; }
  if (container && typeof container === 'object') { const result = clone(container); delete result.variables; return Object.keys(result).length ? result : undefined; }
  return container;
}
function withContainerVariables(container: any, variables: any, shape: any): any {
  let result = stripContainerVariables(container);
  if (variables === undefined) return result;
  if (result === undefined || result === null) result = Array.isArray(shape) ? [] : {};
  if (Array.isArray(result)) return [...result, ['variables', clone(variables)]];
  return { ...result, variables: clone(variables) };
}
const resourceMap = (card: CardEntry, paths: string[], transform: (value: any) => any = value => value) => Object.fromEntries(paths.map(path => [path, transform(getPath(card, path))]).filter(([, value]) => value !== undefined));
export function readRevisionField(card: CardEntry, field: RevisionField): any {
  const data = card.rawData?.data || card.rawData || {};
  switch (field) {
    case 'description': return getCardDescription(card);
    case 'personality': return getCardPersonality(card);
    case 'first_mes': return getCardGreeting(card);
    case 'alternate_greetings': return getCardAlternateGreetings(card);
    case 'character_book': return stripWorldBookRegex(getCardWorldBook(card));
    case 'tags': return card.customTags ?? getCardTags(card);
    case 'scenario': return card.editHistory?.scenario ?? data.scenario ?? '';
    case 'regex': return resourceMap(card, regexPaths);
    case 'worldbook_regex': return resourceMap(card, worldBookRegexPaths);
    case 'scripts': return { ...resourceMap(card, scriptPaths.filter(path => path !== 'qrData'), stripContainerVariables), ...(card.qrData === undefined ? {} : {qrData: card.qrData}) };
    case 'script_variables': return resourceMap(card, scriptPaths.filter(path => path !== 'qrData'), containerVariables);
    case 'cover': return Object.fromEntries(['coverImage', 'coverFileKey', 'thumbnailKey', 'extraCovers', 'activeCoverIndex'].map(key => [key, (card as any)[key]]));
    case 'summary': return card.aiSummary || '';
    case 'recommendations': return card.aiRecommendations || '';
  }
}
export function sameRevisionValue(a: any, b: any): boolean { return JSON.stringify(a) === JSON.stringify(b); }
export function revisionDiff(current: CardEntry, source: CardEntry): { field: RevisionField; before: any; after: any }[] {
  return (Object.keys(REVISION_FIELDS) as RevisionField[]).map(field => ({ field, before: readRevisionField(current, field), after: readRevisionField(source, field) })).filter(item => !sameRevisionValue(item.before, item.after));
}
export function revisionPatch(source: CardEntry, fields: RevisionField[]): CardPatch { return Object.fromEntries(fields.map(field => [field, clone(readRevisionField(source, field))])); }
export function applyCardPatch(card: CardEntry, patch: CardPatch, reason: string): CardEntry {
  if (card.payloadStub) throw new Error('请等待完整角色卡载入');
  const fields = (Object.keys(patch) as RevisionField[]).filter(field => !sameRevisionValue(readRevisionField(card, field), patch[field]));
  if (!fields.length) return card;
  const next = { ...card, rawData: clone(card.rawData || {}), editHistory: clone(card.editHistory || {}) };
  for (const field of fields) {
    const data = next.rawData.data || next.rawData;
    const value = patch[field];
    if (field === 'summary') next.aiSummary = value;
    else if (field === 'recommendations') next.aiRecommendations = value;
    else if (field === 'tags') { next.customTags = clone(value); data.tags = clone(value); next.editHistory!.tags = clone(value); }
    else if (field === 'cover') { for (const key of ['coverImage', 'coverFileKey', 'thumbnailKey', 'extraCovers', 'activeCoverIndex']) (next as any)[key] = clone(value?.[key]); }
    else if (field === 'regex' || field === 'worldbook_regex') {
      for (const path of field === 'regex' ? regexPaths : worldBookRegexPaths) setPath(next, path, value?.[path]);
    } else if (field === 'scripts') {
      for (const path of scriptPaths) {
        const current = getPath(next, path);
        setPath(next, path, path === 'qrData' ? value?.[path] : withContainerVariables(value?.[path], containerVariables(current), current));
      }
    } else if (field === 'script_variables') {
      for (const path of scriptPaths.filter(path => path !== 'qrData')) {
        const current = getPath(next, path);
        setPath(next, path, withContainerVariables(current, value?.[path], current));
      }
    } else if (field === 'character_book') {
      const book = stripWorldBookRegex(value);
      // Keep regex at its original raw/edit location, even when the text book is removed.
      const locations = new Set([...worldBookPaths.filter(path => getPath(next, path) !== undefined), next.rawData.data ? 'rawData.data.character_book' : 'rawData.character_book', 'editHistory.character_book']);
      for (const path of locations) {
        const regex = getPath(next, `${path}.extensions.regex_scripts`);
        const replacement = clone(book);
        setPath(next, path, regex === undefined ? replacement : { ...(replacement || { entries: [] }), extensions: { ...(replacement?.extensions || {}), regex_scripts: clone(regex) } });
      }
    } else { data[field] = clone(value); next.editHistory![field] = clone(value); if (field === 'first_mes') next.editHistory!.greeting = clone(value); }
  }
  const { versions, ...snapshot } = card;
  const highest = Math.max(card.activeVersionNumber || 1, ...(versions || []).map(version => version.versionNumber || 1));
  return { ...next, payloadKey: undefined, payloadStub: false, edited: true, updatedAt: Date.now(), activeVersionNumber: highest + 1, activeVersionId: crypto.randomUUID(), activeVersionLabel: `V${highest + 1}`, currentVersionSummary: reason,
    versions: [{ versionId: crypto.randomUUID(), versionNumber: card.activeVersionNumber || 1, versionLabel: card.activeVersionLabel || '修改前版本', updatedAt: card.updatedAt || Date.now(), changeSummary: `修改前存档：${reason}`, data: snapshot }, ...(versions || [])] };
}
/** Reject stale previews, including a replacement body stored under another key. */
export function applyLoadedCardPatch(current: CardEntry, loaded: CardEntry, patch: CardPatch, reason: string): CardEntry {
  if (current.id !== loaded.id || current.payloadKey !== loaded.payloadKey || current.updatedAt !== loaded.updatedAt) throw new Error('角色卡已发生变化，请重新生成预览后再保存');
  const full = current.payloadStub ? { ...loaded, ...current, rawData: loaded.rawData, editHistory: loaded.editHistory, versions: loaded.versions, coverImage: loaded.coverImage, extraCovers: loaded.extraCovers, screenshots: loaded.screenshots, qrData: loaded.qrData, payloadStub: false } : current;
  if ((Object.keys(patch) as RevisionField[]).some(field => !sameRevisionValue(readRevisionField(full, field), readRevisionField(loaded, field)))) throw new Error('选中的字段已被修改，请重新生成预览');
  return applyCardPatch(full, patch, reason);
}
