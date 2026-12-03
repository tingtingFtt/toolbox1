import React, { useState } from 'react';
import { AppData, CardEntry } from '../../types';
import { relatedChats } from '../../utils/roleWorkspace';
import { ChatReader } from './ResourceReader';
import { BaseButton } from '../ui/BaseButton';

interface Props {
  card: CardEntry;
  appData: AppData;
  updateAppData: (updater: (prev: AppData) => AppData) => void;
  requestDelete: (message: string, count: number, onConfirm: () => void) => void;
  readOnly?: boolean;
}

export function CardResourceCenter({ card, appData, updateAppData, requestDelete, readOnly }: Props) {
  const [chatId, setChatId] = useState('');
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const linked = relatedChats(appData, card.id);
  const active = linked.find(log => log.id === chatId);
  const candidates = (appData.chatLogs || []).filter(log => !log.sourceCardId && (!search || `${log.title} ${log.characterName || ''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())));
  const patchCard = (patch: Partial<CardEntry>) => updateAppData(prev => ({ ...prev, cards: prev.cards.map(item => item.id === card.id ? { ...item, ...patch, updatedAt: Date.now() } : item) }));
  const bindChat = (id: string, bind: boolean) => updateAppData(prev => ({ ...prev, chatLogs: (prev.chatLogs || []).map(log => log.id === id && (bind ? !log.sourceCardId : log.sourceCardId === card.id) ? { ...log, sourceCardId: bind ? card.id : undefined, sourceCardName: bind ? card.name : undefined, updatedAt: Date.now() } : log) }));
  const saveNote = () => {
    if (!note.trim()) return;
    const id = editingNoteId || crypto.randomUUID(), text = note.trim(), now = Date.now();
    updateAppData(prev => ({ ...prev, cards: prev.cards.map(item => {
      if (item.id !== card.id) return item;
      const notes = item.resourceNotes || [];
      if (editingNoteId && !notes.some(entry => entry.id === editingNoteId)) return item;
      return { ...item, updatedAt: now, resourceNotes: editingNoteId ? notes.map(entry => entry.id === id ? { ...entry, text, updatedAt: now } : entry) : [{ id, text, createdAt: now, updatedAt: now }, ...notes] };
    }) }));
    setNote(''); setEditingNoteId(null);
  };
  return <div className="space-y-6 text-sm" aria-label="角色资源中心">
    <section className="space-y-3">
      <h3 className="font-semibold">默认用户人设</h3>
      <label className="block">此角色的聊天和开场白预览使用的人设
        <select aria-label="角色默认人设" disabled={readOnly} value={card.defaultUserPersonaId || ''} onChange={event => patchCard({ defaultUserPersonaId: event.target.value || undefined })} className="block w-full bg-transparent rounded border p-2 mt-2">
          <option value="">使用聊天原始名字</option>
          {card.defaultUserPersonaId && !appData.userPersonas?.some(persona => persona.id === card.defaultUserPersonaId) && <option value={card.defaultUserPersonaId}>原绑定人设已删除</option>}
          {(appData.userPersonas || []).map(persona => <option key={persona.id} value={persona.id}>{persona.name}</option>)}
        </select>
      </label>
      <p className="text-xs text-zinc-500">人设在「用户人设」中统一管理，也可以在单份聊天中另行指定。</p>
    </section>
    <section className="space-y-3">
      <h3 className="font-semibold">关联聊天（{linked.length}）</h3>
      {linked.map(log => <div key={log.id} className="flex items-center gap-3 border-b border-zinc-200 dark:border-zinc-800 pb-2"><BaseButton size="xs" onClick={() => setChatId(log.id)}>{log.title} · {log.messages?.length || 0} 条</BaseButton><BaseButton size="xs" disabled={readOnly} onClick={() => bindChat(log.id, false)}>解除关联</BaseButton></div>)}
      {!linked.length && <p className="text-xs text-zinc-500">尚未关联聊天。同名聊天需要手动确认后关联。</p>}
      {!readOnly && <details><summary className="cursor-pointer">关联已有聊天</summary><input aria-label="筛选待关联聊天" placeholder="搜索未关联聊天" value={search} onChange={event => setSearch(event.target.value)} className="bg-transparent border rounded p-2 w-full my-2" />
        <div className="max-h-48 overflow-auto space-y-2">{candidates.slice(0, 50).map(log => <div key={log.id} className="flex justify-between gap-3"><span>{log.title} {log.characterName === card.name ? '（同名候选）' : ''}</span><BaseButton size="xs" onClick={() => bindChat(log.id, true)}>关联</BaseButton></div>)}{candidates.length > 50 && <p className="text-xs text-zinc-500">还有更多聊天，请输入名称缩小范围。</p>}{!candidates.length && <p className="text-xs text-zinc-500">没有符合条件的未关联聊天。</p>}</div>
      </details>}
      {active && <div className="space-y-3 border rounded-xl p-3"><BaseButton size="xs" onClick={() => setChatId('')}>收起聊天</BaseButton><h4>{active.title}</h4><ChatReader key={active.id} log={active} appData={appData} /></div>}
    </section>
    <section className="space-y-3">
      <h3 className="font-semibold">角色备忘录（{card.resourceNotes?.length || 0}）</h3>
      {!readOnly && <div className="space-y-2"><textarea aria-label="角色备忘录内容" placeholder="记录阅读进度、设定补充或使用心得…" rows={4} value={note} onChange={event => setNote(event.target.value)} className="w-full bg-transparent border rounded-lg p-3" /><div className="flex gap-2"><BaseButton size="xs" disabled={!note.trim()} onClick={saveNote}>{editingNoteId ? '保存备忘录' : '新增备忘录'}</BaseButton>{editingNoteId && <BaseButton size="xs" onClick={() => { setEditingNoteId(null); setNote(''); }}>取消编辑</BaseButton>}</div></div>}
      {(card.resourceNotes || []).map(entry => <article key={entry.id} className="border-b border-zinc-200 dark:border-zinc-800 pb-3 space-y-2"><p className="whitespace-pre-wrap break-words select-text">{entry.text}</p><div className="flex flex-wrap items-center gap-3 text-xs text-zinc-500"><span>{new Date(entry.updatedAt).toLocaleString()}</span>{!readOnly && <><BaseButton size="xs" onClick={() => { setEditingNoteId(entry.id); setNote(entry.text); }}>编辑</BaseButton><BaseButton size="xs" onClick={() => requestDelete('删除这条角色备忘录？', 1, () => {
        updateAppData(prev => ({ ...prev, cards: prev.cards.map(item => item.id === card.id ? { ...item, resourceNotes: (item.resourceNotes || []).filter(note => note.id !== entry.id), updatedAt: Date.now() } : item) }));
        if (editingNoteId === entry.id) { setEditingNoteId(null); setNote(''); }
      })}>删除</BaseButton></>}</div></article>)}
      <p className="text-xs text-zinc-500">备忘录随工具箱备份保存，不写入角色卡正文。</p>
    </section>
  </div>;
}
