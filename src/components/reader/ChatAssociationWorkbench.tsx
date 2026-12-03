import React, { useMemo, useState } from 'react';
import { AppData } from '../../types';
import { applyChatLinks, ChatLinkChange, suggestChatLinks } from '../../utils/chatAssociations';
import { BaseButton } from '../ui/BaseButton';
import { DetailBody, DetailFooter, DetailHeader, DetailPanel } from '../ui/DetailChrome';

export function ChatAssociationWorkbench({ appData, onApply, onClose }: { appData: AppData; onApply: (apply: (prev: AppData) => AppData) => void; onClose: () => void }) {
  const [search, setSearch] = useState(''), [cardSearch, setCardSearch] = useState(''), [filter, setFilter] = useState('unbound'), [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Record<string, boolean>>({}), [targets, setTargets] = useState<Record<string, string>>({}), [message, setMessage] = useState(''), [undo, setUndo] = useState<ChatLinkChange[]>([]);
  const cardIndex = useMemo(() => new Map(appData.cards.map(card => [card.id, card])), [appData.cards]);
  const rows = useMemo(() => suggestChatLinks(appData).filter(({ log, candidates }) => {
    const valid = !!(log.sourceCardId && cardIndex.has(log.sourceCardId));
    return (filter !== 'unbound' || !valid) && (filter !== 'ambiguous' || candidates.length > 1) && (!search || `${log.title} ${log.characterName || ''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  }), [appData.cards, appData.chatLogs, filter, search]);
  const pages = Math.max(1, Math.ceil(rows.length / 30)), current = Math.min(page, pages - 1), visible = rows.slice(current * 30, (current + 1) * 30);
  const cards = appData.cards.filter(card => !cardSearch || `${card.name} ${card.author} ${card.group || ''}`.toLocaleLowerCase().includes(cardSearch.toLocaleLowerCase())).slice(0, 100);
  const apply = (unlink = false) => {
    const changes = rows.filter(({ log }) => selected[log.id]).flatMap(({ log }) => {
      const target = targets[log.id];
      return unlink || target ? [{ logId: log.id, cardId: unlink ? undefined : target, expectedCardId: log.sourceCardId, expectedUpdatedAt: log.updatedAt }] : [];
    });
    const result = applyChatLinks(appData, changes);
    onApply(prev => applyChatLinks(prev, changes, result.undo[0]?.expectedUpdatedAt).data);
    setUndo(result.undo); setSelected({}); setMessage(`已提交 ${result.changed} 项${result.skipped ? `，${result.skipped} 项已变化或无需处理` : ''}`);
  };
  return <div className="fixed inset-0 z-[2100] flex items-center justify-center bg-black/40 p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="聊天批量关联工作台"><DetailPanel>
    <DetailHeader designPrefix="chat-association" title="聊天批量关联工作台" tags={<span>手动确认目标后批量关联</span>} onClose={onClose} />
    <DetailBody className="space-y-3">
      <p className="text-xs text-zinc-500">候选只作参考。勾选聊天并明确选择目标后才会绑定；同名不同作者会分别列出。</p>
      <div className="flex flex-wrap gap-2 text-xs"><input aria-label="搜索待关联聊天" placeholder="搜索聊天" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} className="border rounded p-2 bg-transparent" /><select aria-label="关联范围" value={filter} onChange={event => { setFilter(event.target.value); setPage(0); }} className="border rounded p-2 bg-transparent"><option value="unbound">未关联 / 关联已失效</option><option value="ambiguous">多个候选</option><option value="all">全部聊天</option></select><input aria-label="搜索关联目标" placeholder="搜索目标角色名 / 作者 / 分组" value={cardSearch} onChange={event => setCardSearch(event.target.value)} className="border rounded p-2 bg-transparent" /></div>
      <div className="flex flex-wrap gap-2"><BaseButton size="xs" onClick={() => setSelected(prev => ({ ...prev, ...Object.fromEntries(visible.map(row => [row.log.id, true])) }))}>选择本页</BaseButton><BaseButton size="xs" onClick={() => setSelected({})}>清空选择</BaseButton><BaseButton size="xs" onClick={() => setTargets(prev => ({ ...prev, ...Object.fromEntries(rows.filter(row => selected[row.log.id] && row.candidates.length === 1).map(row => [row.log.id, row.candidates[0].cardId])) }))}>填入已选唯一候选</BaseButton></div>
      {visible.map(({ log, candidates }) => <div key={log.id} className="border-b border-zinc-200 dark:border-zinc-700 py-3 space-y-2 text-xs"><label className="flex items-center gap-2"><input aria-label={`选择聊天 ${log.title}`} type="checkbox" checked={!!selected[log.id]} onChange={event => setSelected(prev => ({ ...prev, [log.id]: event.target.checked }))} />{log.title} · {log.characterName || '角色未标注'}</label><p className="text-zinc-500">当前关联：{cardIndex.get(log.sourceCardId || '')?.name || (log.sourceCardId ? '已失效' : '无')} · {candidates.length ? candidates.map(item => item.reason).filter((value, i, list) => list.indexOf(value) === i).join(' / ') : '没有匹配候选，可手动选择'}</p>
        <select aria-label={`关联目标 ${log.title}`} value={targets[log.id] || ''} onChange={event => setTargets(prev => ({ ...prev, [log.id]: event.target.value }))} className="w-full bg-transparent border rounded p-2"><option value="">选择目标角色</option>{[...new Set([...candidates.map(item => item.cardId), ...cards.map(card => card.id), ...(targets[log.id] ? [targets[log.id]] : [])])].map(id => cardIndex.get(id)).filter(Boolean).map(card => <option key={card!.id} value={card!.id}>{card!.name} · {card!.author || '未知作者'} · {card!.group || '默认'} · {card!.id.slice(-6)}</option>)}</select>
      </div>)}
      {!rows.length && <p className="text-xs text-zinc-500">没有符合条件的聊天。</p>}
      <div className="flex justify-between text-xs"><BaseButton size="xs" disabled={!current} onClick={() => setPage(current - 1)}>上一页</BaseButton><span>{current + 1} / {pages} 页 · 已选 {rows.filter(row => selected[row.log.id]).length} 项</span><BaseButton size="xs" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>下一页</BaseButton></div>
      {message && <p role="status" className="text-xs">{message}</p>}
    </DetailBody>
    <DetailFooter className="flex-wrap"><BaseButton size="xs" disabled={!undo.length} onClick={() => { onApply(prev => applyChatLinks(prev, undo).data); setUndo([]); setMessage('已撤销本次可恢复的关联，之后另行修改的项目保留'); }}>撤销上次操作</BaseButton><BaseButton size="xs" disabled={!rows.some(row => selected[row.log.id] && row.log.sourceCardId)} onClick={() => apply(true)}>解除已选关联</BaseButton><BaseButton size="xs" disabled={!rows.some(row => selected[row.log.id] && targets[row.log.id])} onClick={() => apply()}>确认关联已选聊天</BaseButton><BaseButton size="xs" onClick={onClose}>关闭</BaseButton></DetailFooter>
  </DetailPanel></div>;
}
