import React, { useEffect, useMemo, useState } from 'react';
import { AppData, CardEntry, ChatLogEntry, ChatMessage, STRegexRule } from '../../types';
import { hydrateCardAsset } from '../../utils/largeCardStore';
import { readerHtmlDocument, resolveReaderPersona, transformReaderMessages } from '../../utils/roleWorkspace';
import { BaseButton } from '../ui/BaseButton';
import { CardCover } from '../ui/CardCover';

function useBoundRules(card: CardEntry | undefined, data: AppData) {
  const [state, setState] = useState<{ rules: STRegexRule[]; error: string; loading: boolean }>({ rules: [], error: '', loading: false });
  useEffect(() => {
    let cancelled = false;
    setState({ rules: [], error: '', loading: true });
    (async () => {
      const result: STRegexRule[] = [];
      for (const id of card?.boundRegexes || []) {
        const summary = data.stRegexScripts?.find(entry => entry.id === id);
        if (!summary) throw new Error('部分绑定正则已不存在，请在角色卡中重新绑定');
        const full = await hydrateCardAsset(summary);
        const versionId = card?.boundAssetVersions?.[id];
        const version = versionId && versionId !== 'latest' ? full.versions?.find(version => version.versionId === versionId) : undefined;
        if (versionId && versionId !== 'latest' && !version) throw new Error('绑定的正则历史版本不存在');
        const entry = version ? { ...full, ...version.data } : full;
        if (entry.disabled) continue;
        const raw = entry.rules?.length ? entry.rules : Array.isArray(entry.jsonData) ? entry.jsonData : entry.jsonData?.regex_scripts || [entry];
        result.push(...raw.filter((rule: STRegexRule) => typeof rule?.findRegex === 'string'));
      }
      if (!cancelled) setState({ rules: result, error: '', loading: false });
    })().catch(error => { if (!cancelled) setState({ rules: [], error: error.message, loading: false }); });
    return () => { cancelled = true; };
  }, [card?.id, card?.boundRegexes, card?.boundAssetVersions, data.stRegexScripts]);
  return state;
}

function useDisplayTexts(messages: ChatMessage[], rules: STRegexRule[], enabled: boolean) {
  const original = useMemo(() => messages.map(message => String(message.mes ?? message.content ?? '')), [messages]);
  const [result, setResult] = useState<{ key: unknown; rules: STRegexRule[]; texts: string[]; note: string }>({ key: null, rules: [], texts: [], note: '' });
  useEffect(() => {
    if (!enabled || !rules.length) return;
    let worker: Worker | undefined, url: string | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (texts: string[], note: string) => { setResult({ key: messages, rules, texts, note }); if (timer) clearTimeout(timer); worker?.terminate(); };
    try {
      url = URL.createObjectURL(new Blob([`const transform = ${transformReaderMessages.toString()}; onmessage = e => postMessage(transform(e.data.messages, e.data.rules));`], { type: 'text/javascript' }));
      worker = new Worker(url);
      timer = setTimeout(() => finish(original, '正则处理超时，已显示原文'), 1200);
      worker.onmessage = event => finish(event.data.texts, event.data.skipped ? '部分规则未应用，相关内容保留原文' : '');
      worker.onerror = () => finish(original, '正则处理不可用，已显示原文');
      worker.postMessage({ messages, rules });
    } catch { finish(original, '当前环境无法处理正则，已显示原文'); }
    return () => { if (timer) clearTimeout(timer); worker?.terminate(); if (url) URL.revokeObjectURL(url); };
  }, [messages, rules, enabled, original]);
  return enabled && rules.length && result.key === messages && result.rules === rules ? result : { texts: original, note: '' };
}

type Mode = 'text' | 'html';
export function ReaderText({ text, mode = 'text', fontSize = 15 }: { text: string; mode?: Mode; fontSize?: number }) {
  return mode === 'html'
    ? <iframe title="内容静态预览" sandbox="" referrerPolicy="no-referrer" srcDoc={readerHtmlDocument(text, fontSize)} className="w-full min-h-64 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900" />
    : <div className="whitespace-pre-wrap break-words select-text" style={{ fontSize, lineHeight: 1.9 }}>{text || '（空）'}</div>;
}

export function GreetingReader({ card, appData, greetings }: { card: CardEntry; appData: AppData; greetings: string[] }) {
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<Mode>('text');
  const [regex, setRegex] = useState(false);
  const { rules, error, loading } = useBoundRules(card, appData);
  const selected = Math.min(index, Math.max(0, greetings.length - 1));
  const messages = useMemo(() => [{ mes: greetings[selected] || '', is_user: false }], [greetings[selected]]);
  const display = useDisplayTexts(messages, rules, regex);
  return <section className="space-y-3 rounded-xl border border-zinc-200 dark:border-zinc-700 p-3" aria-label="开场白阅读器">
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <label>阅读篇目 <select aria-label="阅读篇目" value={selected} onChange={event => setIndex(Number(event.target.value))} className="bg-transparent border rounded p-1">{greetings.map((_, i) => <option key={i} value={i}>{i ? `备用开场白 ${i}` : '主开场白'}</option>)}</select></label>
      <label>显示 <select aria-label="开场白显示方式" value={mode} onChange={event => setMode(event.target.value as Mode)} className="bg-transparent border rounded p-1"><option value="text">原文</option><option value="html">HTML 静态预览</option></select></label>
      <label><input type="checkbox" checked={regex} disabled={loading || !!error} onChange={event => setRegex(event.target.checked)} /> 应用绑定正则（{rules.length}）</label>
    </div>
    <p className="text-xs text-zinc-500">只影响阅读显示，编辑和导出保留原始内容。</p>
    {(error || display.note) && <p role="status" className="text-xs text-amber-600">{error || display.note}</p>}
    <ReaderText text={display.texts[0] || ''} mode={mode} />
  </section>;
}

/** Render only one page of messages; reading never mutates the saved log. */
export function ChatReader({ log, appData }: { log: ChatLogEntry; appData: AppData }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [mode, setMode] = useState<Mode>('text');
  const [regex, setRegex] = useState(false);
  const [fontSize, setFontSize] = useState(15);
  const card = appData.cards.find(card => card.id === log.sourceCardId);
  const persona = resolveReaderPersona(appData, log);
  const { rules, error, loading } = useBoundRules(card, appData);
  const filtered = useMemo(() => (log.messages || []).map((message, index) => ({ message, index })).filter(({ message }) => !query || `${message.name || ''} ${message.mes ?? message.content ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())), [log.messages, query]);
  const pages = Math.max(1, Math.ceil(filtered.length / 40));
  const current = Math.min(page, pages - 1);
  const visible = useMemo(() => filtered.slice(current * 40, (current + 1) * 40), [filtered, current]);
  const messages = useMemo(() => visible.map(item => item.message), [visible]);
  const display = useDisplayTexts(messages, rules, regex);
  const pagination = <div className="flex justify-between items-center gap-3 text-xs"><BaseButton size="xs" disabled={!current} onClick={() => setPage(current - 1)}>上一页</BaseButton><span>{current + 1} / {pages} 页 · {filtered.length} 条</span><BaseButton size="xs" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>下一页</BaseButton></div>;
  return <section className="space-y-4" aria-label="聊天阅读器">
    <div className="flex flex-wrap gap-3 items-center text-xs">
      <input aria-label="搜索聊天内容" placeholder="搜索原文或发言者" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} className="rounded border bg-transparent p-2 min-w-0" />
      <label>显示 <select aria-label="聊天显示方式" value={mode} onChange={event => setMode(event.target.value as Mode)} className="bg-transparent border rounded p-1"><option value="text">原文气泡</option><option value="html">HTML 静态预览</option></select></label>
      <label>字号 <select aria-label="阅读字号" value={fontSize} onChange={event => setFontSize(Number(event.target.value))} className="bg-transparent border rounded p-1">{[13, 15, 18, 21].map(size => <option key={size} value={size}>{size}</option>)}</select></label>
      <label><input type="checkbox" checked={regex} disabled={loading || !!error} onChange={event => setRegex(event.target.checked)} /> 应用角色绑定正则（{rules.length}）</label>
    </div>
    <p className="text-xs text-zinc-500">每页 40 条；显示和人设设置不改写原始消息。{persona ? `当前人设：${persona.name}` : ''}</p>
    {(error || display.note) && <p role="status" className="text-xs text-amber-600">{error || display.note}</p>}
    {pagination}
    <div className="space-y-5">{visible.map(({ message, index }, i) => <article key={index} className={`flex gap-2 ${message.is_user ? 'flex-row-reverse' : ''}`}>
      {!message.is_system && <div className="w-9 h-12 shrink-0 overflow-hidden rounded bg-zinc-200 dark:bg-zinc-700 flex items-center justify-center text-xs" aria-hidden="true">{!message.is_user && card ? <CardCover card={card} fallback={<span>角色</span>} className="w-full h-full object-cover" /> : message.is_user && /^data:image\/(png|jpeg|gif|webp);base64,/.test(persona?.fileData || '') ? <img src={persona!.fileData} alt="" className="w-full h-full object-cover" /> : (message.is_user ? persona?.name || log.userName || '我' : message.name || '角色').slice(0, 1)}</div>}
      <div className={`min-w-0 flex-1 rounded-xl p-3 ${message.is_system ? 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500' : message.is_user ? 'bg-blue-50 dark:bg-blue-950/30' : 'bg-zinc-100 dark:bg-zinc-800'}`}>
        <div className="flex flex-wrap gap-2 text-xs text-zinc-500 mb-2"><span>#{index + 1} · {message.is_system ? '系统' : message.is_user ? persona?.name || message.name || log.userName || 'User' : message.name || log.characterName || '角色'}</span><span>{String(message.send_date || '')}</span></div>
        <ReaderText text={display.texts[i] || ''} mode={message.is_system ? 'text' : mode} fontSize={fontSize} />
      </div>
    </article>)}</div>
    {!visible.length && <p className="text-sm text-zinc-500">没有符合条件的消息。</p>}
    {pagination}
  </section>;
}
