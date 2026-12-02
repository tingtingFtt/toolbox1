import { AppData, CardEntry, ChatLogEntry, ChatMessage, STRegexRule } from '../types';

/** Names are suggestions only. A durable relationship always uses a resource ID. */
export function relatedChats(data: AppData, cardId: string): ChatLogEntry[] {
  return (data.chatLogs || []).filter(log => log.sourceCardId === cardId);
}

export function resolveReaderPersona(data: AppData, log: ChatLogEntry) {
  if (log.useOriginalPersona) return undefined;
  const card = data.cards.find(card => card.id === log.sourceCardId);
  const id = log.userPersonaId || card?.defaultUserPersonaId;
  return (data.userPersonas || []).find(persona => persona.id === id);
}

/** A cover-only revision never replaces the card body, tags, or bindings. */
export function reviseCardCover(card: CardEntry, cover: Pick<CardEntry, 'coverImage' | 'coverFileKey' | 'thumbnailKey' | 'extraCovers' | 'activeCoverIndex'>, reason: string, now = Date.now()): CardEntry {
  if (card.payloadStub) throw new Error('请等待完整角色卡读取后再修改卡面');
  const { versions, ...snapshot } = card;
  const versionNumber = card.activeVersionNumber || (versions?.length || 0) + 1;
  return {
    ...card, ...cover, payloadStub: false, updatedAt: now, edited: true,
    activeVersionId: crypto.randomUUID(), activeVersionNumber: versionNumber + 1,
    activeVersionLabel: `V${versionNumber + 1}`, currentVersionSummary: reason,
    versions: [{ versionId: crypto.randomUUID(), versionNumber, versionLabel: card.activeVersionLabel || `V${versionNumber}`, updatedAt: now, changeSummary: `卡面修改前存档：${reason}`, data: snapshot }, ...(versions || [])],
  };
}

export function historicalCover(card: CardEntry, data: Partial<CardEntry>): CardEntry {
  return {
    ...card, ...data, versions: undefined,
    // Missing historical image fields must never fall back to today's picture.
    coverImage: data.coverImage || null, coverFileKey: data.coverFileKey,
    thumbnailKey: data.thumbnailKey, payloadKey: data.payloadKey,
    extraCovers: data.extraCovers, payloadStub: !!data.payloadStub,
  };
}

/** Preserve concurrent metadata edits; never overwrite a newer stored body with a stale preview. */
export function reviseLoadedCardCover(current: CardEntry, loaded: CardEntry, cover: Parameters<typeof reviseCardCover>[1], reason: string): CardEntry {
  if (!current.payloadStub) return reviseCardCover(current, cover, reason);
  if (current.payloadKey !== loaded.payloadKey) return current;
  return reviseCardCover({ ...current, rawData: loaded.rawData, versions: loaded.versions, coverImage: loaded.coverImage, extraCovers: loaded.extraCovers, screenshots: loaded.screenshots, qrData: loaded.qrData, payloadStub: false }, cover, reason);
}

/** Self-contained so it can run in a disposable Worker, including in a single HTML build. */
export function transformReaderMessages(messages: ChatMessage[], rules: STRegexRule[]): { texts: string[]; skipped: number } {
  let skipped = 0;
  const texts = messages.map(message => {
    let text = String(message.mes ?? message.content ?? '');
    if (message.is_system) return text;
    for (const rule of rules.slice(0, 100)) {
      if (rule.disabled || (rule.promptOnly && !rule.markdownOnly) || !rule.findRegex) continue;
      const position = message.is_user ? 1 : 2;
      if (rule.placement?.length && !rule.placement.includes(position)) continue;
      // These context-sensitive rules require a full Tavern runtime; leave them untouched.
      if (rule.substituteRegex || (rule.minDepth != null && rule.minDepth >= 0) || (rule.maxDepth != null && rule.maxDepth >= 0)) { skipped++; continue; }
      if (text.length > 250000) { skipped++; continue; }
      const before = text;
      try {
        let source = rule.findRegex, flags = 'g';
        if (source.startsWith('/')) {
          const end = source.lastIndexOf('/');
          if (end > 0) { flags = source.slice(end + 1); source = source.slice(1, end); }
        }
        const replacement = String(rule.replaceString ?? '').replace(/\{\{match\}\}/gi, () => '$&');
        text = rule.isRegex === false ? text.split(source).join(replacement) : text.replace(new RegExp(source, flags), replacement);
        for (const trim of rule.trimStrings || []) if (trim) text = text.split(trim).join('');
        if (text.length > 500000) { text = before; skipped++; }
      } catch { text = before; skipped++; }
    }
    return text;
  });
  return { texts, skipped };
}

export function readerHtmlDocument(content: string, fontSize = 15): string {
  const size = Math.min(24, Math.max(12, fontSize));
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html{color-scheme:light dark}body{margin:12px;font: ${size}px/1.8 system-ui;overflow-wrap:anywhere}img{max-width:100%;height:auto}pre{white-space:pre-wrap}table{max-width:100%}</style></head><body>${content}</body></html>`;
}
