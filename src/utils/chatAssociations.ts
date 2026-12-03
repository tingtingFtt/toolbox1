import { AppData, ChatLogEntry } from '../types';

export interface ChatLinkChange { logId: string; cardId?: string; expectedCardId?: string; expectedUpdatedAt?: number }
const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase().replace(/\.(jsonl?|png|webp)$/i, '').replace(/[\s_\-\[\]【】()（）]/g, '');

export function suggestChatLinks(data: AppData, logs = data.chatLogs || []) {
  const names = new Map<string, Set<string>>();
  for (const card of data.cards) for (const name of [card.name, card.charName, card.rawData?.data?.name, card.rawData?.name]) {
    if (typeof name !== 'string' || !normalize(name)) continue;
    const key = normalize(name), ids = names.get(key) || new Set<string>(); ids.add(card.id); names.set(key, ids);
  }
  return logs.map(log => {
    const matches = new Map<string, string>();
    for (const [value, reason] of [[log.characterName, '聊天角色名一致'], [log.sourceCardName, '原关联角色名一致'], [log.fileName?.replace(/_\d{4}-\d\d-\d\d.*$/, ''), '文件名一致']] as const) {
      if (!value) continue;
      for (const id of names.get(normalize(value)) || []) { if (matches.size >= 100) break; if (!matches.has(id)) matches.set(id, reason); }
    }
    return { log, candidates: [...matches].map(([cardId, reason]) => ({ cardId, reason })) };
  });
}

/** Apply only rows explicitly selected by the user, and reject changed/deleted resources. */
export function applyChatLinks(data: AppData, changes: ChatLinkChange[], now = Date.now()) {
  const requested = new Map(changes.map(change => [change.logId, change])), cards = new Map(data.cards.map(card => [card.id, card]));
  const undo: ChatLinkChange[] = [];
  const chatLogs = (data.chatLogs || []).map(log => {
    const change = requested.get(log.id);
    if (!change || log.sourceCardId !== change.expectedCardId || log.updatedAt !== change.expectedUpdatedAt) return log;
    const card = change.cardId ? cards.get(change.cardId) : undefined;
    if (change.cardId && !card) return log;
    if (log.sourceCardId === card?.id) return log;
    undo.push({ logId: log.id, cardId: log.sourceCardId, expectedCardId: card?.id, expectedUpdatedAt: now });
    return { ...log, sourceCardId: card?.id, sourceCardName: card?.name, updatedAt: now };
  });
  return { data: { ...data, chatLogs }, undo, changed: undo.length, skipped: changes.length - undo.length };
}
