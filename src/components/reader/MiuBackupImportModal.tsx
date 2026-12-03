import React, { useEffect, useRef, useState } from 'react';
import { delMany } from 'idb-keyval';
import { AppData } from '../../types';
import { referencedImportKeys } from '../../utils/largeCardStore';
import { applyPreparedMiuImport, inspectMiuBackup, miuDuplicates, MiuBackupPlan, MiuImportChoice, prepareMiuImport, PreparedMiuImport } from '../../utils/miuBackup';
import { BaseButton } from '../ui/BaseButton';
import { DetailBody, DetailFooter, DetailHeader, DetailPanel } from '../ui/DetailChrome';

export function MiuBackupImportModal({ appData, onCommit, onClose }: { appData: AppData; onCommit: (apply: (previous: AppData) => AppData) => Promise<void>; onClose: () => void }) {
  const [plan, setPlan] = useState<MiuBackupPlan | null>(null), [choices, setChoices] = useState<Record<string, MiuImportChoice>>({});
  const [message, setMessage] = useState(''), [error, setError] = useState(''), [phase, setPhase] = useState<'idle' | 'scan' | 'prepare' | 'save'>('idle');
  const [query, setQuery] = useState(''), [page, setPage] = useState(0), [done, setDone] = useState(false), [issues, setIssues] = useState<string[]>([]);
  const controller = useRef<AbortController>(), fileInput = useRef<HTMLInputElement>(null), liveData = useRef(appData);
  const pending = useRef<PreparedMiuImport>();
  liveData.current = appData;
  useEffect(() => () => controller.current?.abort(), []);
  const busy = phase !== 'idle';
  const scan = async (file: File) => {
    controller.current?.abort(); controller.current = new AbortController(); setPhase('scan'); setError(''); setDone(false); setPlan(null);
    if (pending.current && !liveData.current.importRecords?.some(record => record.id === pending.current!.record.id)) {
      const live = referencedImportKeys(liveData.current);
      await delMany(pending.current.originalKeys.filter(key => !live.has(key)));
    }
    pending.current = undefined;
    try {
      const result = await inspectMiuBackup(file, controller.current.signal, setMessage);
      setPlan(result); setIssues(result.issues); setPage(0);
      setChoices(Object.fromEntries(result.rows.map(row => [row.key, { action: row.error || miuDuplicates(row, liveData.current).length ? 'skip' : 'copy' }])));
      setMessage('预览完成。确认后才会写入数据；重复项目默认跳过。');
    } catch (error) { setError((error as Error).message); } finally { setPhase('idle'); }
  };
  const apply = async () => {
    if (!plan || busy) return;
    controller.current = new AbortController(); setPhase('prepare'); setError('');
    try {
      const prepared = pending.current || await prepareMiuImport(plan, choices, liveData.current, controller.current.signal, setMessage);
      pending.current = prepared;
      applyPreparedMiuImport(liveData.current, prepared);
      setPhase('save'); setMessage('正在保存导入结果…');
      await onCommit(previous => applyPreparedMiuImport(previous, prepared));
      setIssues(prepared.issues); setDone(true); setMessage(`已保存 ${prepared.record.targets.length} 个资源。聊天关系可在聊天记录的批量关联工作台确认。`);
    } catch (error) {
      if (pending.current && !liveData.current.importRecords?.some(record => record.id === pending.current!.record.id)) {
        const live = referencedImportKeys(liveData.current);
        await delMany(pending.current.originalKeys.filter(key => !live.has(key))); pending.current = undefined;
      }
      setError(`${(error as Error).message}。原备份文件保持不变；若已进入保存阶段，请保留页面并确认存储空间后重试。`);
    }
    finally { setPhase('idle'); }
  };
  const visible = (plan?.rows || []).filter(row => !query || `${row.name} ${row.path}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const pages = Math.max(1, Math.ceil(visible.length / 30)), current = Math.min(page, pages - 1);
  const selected = plan?.rows.filter(row => !row.error && choices[row.key]?.action && choices[row.key].action !== 'skip') || [];
  return <div className="fixed inset-0 z-[2300] flex items-center justify-center bg-black/50 p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="MIU 备份导入预览"><DetailPanel>
    <DetailHeader designPrefix="miu-import" title="导入 MIU 完整备份" tags={<span>预览后选择导入策略</span>} onClose={() => { if (!busy) onClose(); }} />
    <DetailBody className="space-y-3 text-xs">
      <p>选择 MIU 导出的完整备份 ZIP，先预览角色、历史版本、聊天、人设和备忘录。可跳过重复项、另存新资源，或将角色合并为历史版本。</p>
      <BaseButton size="xs" disabled={busy} onClick={() => fileInput.current?.click()}>选择 MIU 备份 ZIP</BaseButton>
      <input ref={fileInput} aria-label="选择 MIU 备份文件" type="file" accept=".zip" className="hidden" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void scan(file); }} />
      {message && <p role="status">{message}</p>}{error && <p role="alert" className="text-rose-600 whitespace-pre-wrap">{error}</p>}
      {plan && <>
        <p>备份：{plan.file.name} · 角色 {plan.rows.filter(row => row.kind === 'card').length} · 其他资源 {plan.rows.filter(row => row.kind === 'resource').length} · 聊天 {plan.rows.filter(row => row.kind === 'chat').length} · 人设 {plan.rows.filter(row => row.kind === 'persona').length} · 备忘录 {plan.memos.length}</p>
        <details open={issues.length > 0}><summary>缺件与兼容提示（{issues.length}）</summary><ul className="max-h-40 overflow-auto space-y-1 mt-2">{issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></details>
        <div className="flex flex-wrap gap-2"><input aria-label="筛选 MIU 导入项目" placeholder="搜索名称 / 文件路径" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} className="border bg-transparent rounded p-2" /><BaseButton size="xs" disabled={busy || done} onClick={() => setChoices(previous => ({ ...previous, ...Object.fromEntries(visible.map(row => [row.key, { action: 'skip' }])) }))}>跳过筛选结果</BaseButton><BaseButton size="xs" disabled={busy || done} onClick={() => setChoices(previous => ({ ...previous, ...Object.fromEntries(visible.filter(row => !row.error && !miuDuplicates(row, appData).length).map(row => [row.key, { action: 'copy' }])) }))}>选择筛选中的新项目</BaseButton></div>
        {visible.slice(current * 30, (current + 1) * 30).map(row => {
          const duplicates = miuDuplicates(row, appData), choice = choices[row.key] || { action: 'skip' };
          return <div key={row.key} className="border-b border-zinc-200 dark:border-zinc-700 py-3 space-y-2"><p className="font-semibold break-all">{row.name} · {({ card: '角色卡', resource: '资源', chat: '聊天', persona: '人设' })[row.kind]}</p><p className="text-zinc-500 break-all">{row.path}</p>{row.error ? <p className="text-rose-600">{row.error}</p> : <><p>{duplicates.length ? `${duplicates.length} 个重复或同名候选${duplicates.some(item => item.exact) ? '，存在相同源备份记录' : ''}` : '新资源'}</p>
            <select aria-label={`导入策略 ${row.name}`} value={choice.action} disabled={busy || done} onChange={event => setChoices(previous => ({ ...previous, [row.key]: { action: event.target.value as MiuImportChoice['action'], targetId: duplicates.length === 1 ? duplicates[0].id : undefined } }))} className="border rounded p-2 bg-transparent"><option value="skip">跳过</option><option value="copy">另存为新资源</option>{row.kind === 'card' && duplicates.length > 0 && <option value="merge">合并为目标角色的历史版本</option>}</select>
            {choice.action === 'merge' && <label className="block">合并目标（保留目标当前正文）<select aria-label={`合并目标 ${row.name}`} value={choice.targetId || ''} disabled={busy || done} onChange={event => setChoices(previous => ({ ...previous, [row.key]: { ...choice, targetId: event.target.value } }))} className="block w-full border rounded p-2 bg-transparent"><option value="">请选择</option>{duplicates.map(item => <option key={item.id} value={item.id}>{item.name} · {item.id.slice(-6)}</option>)}</select></label>}
          </>}</div>;
        })}
        <div className="flex justify-between items-center"><BaseButton size="xs" disabled={!current || busy} onClick={() => setPage(current - 1)}>上一页</BaseButton><span>{current + 1} / {pages} 页 · 待导入 {selected.length} 项</span><BaseButton size="xs" disabled={current + 1 >= pages || busy} onClick={() => setPage(current + 1)}>下一页</BaseButton></div>
      </>}
    </DetailBody>
    <DetailFooter className="flex-wrap"><BaseButton size="xs" disabled={!plan || busy} onClick={() => {
      const blob = new Blob([JSON.stringify({ file: plan?.file.name, completed: done, issues, rows: plan?.rows.map(row => ({ name: row.name, path: row.path, kind: row.kind, error: row.error, choice: choices[row.key] })) }, null, 2)], { type: 'application/json' }), url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = 'MIU导入核对记录.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
    }}>导出核对记录</BaseButton>{busy && phase !== 'save' && <BaseButton size="xs" onClick={() => controller.current?.abort()}>取消处理</BaseButton>}<BaseButton size="xs" disabled={!plan || !selected.length || busy || done || selected.some(row => choices[row.key]?.action === 'merge' && !choices[row.key].targetId)} onClick={() => void apply()}>{busy ? '处理中…' : '确认导入所选项目'}</BaseButton><BaseButton size="xs" disabled={busy} onClick={onClose}>关闭</BaseButton></DetailFooter>
  </DetailPanel></div>;
}
