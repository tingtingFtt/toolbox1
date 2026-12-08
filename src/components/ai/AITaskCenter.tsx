import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { AppData, CardEntry } from '../../types';
import { aiTaskQueue, AIJobKind, AI_JOB_LABELS, configuredAIEndpoint, runAIJob } from '../../utils/aiTaskQueue';
import { applyLoadedCardPatch, CardPatch, readRevisionField, RevisionField, sameRevisionValue } from '../../utils/cardRevisions';
import { hydrateCard } from '../../utils/largeCardStore';
import { getStoredAIRefineSettings } from '../../utils/aiRefineSettings';
import { BaseButton } from '../ui/BaseButton';
import { CardPatchPreview } from './CardPatchPreview';
export interface AITaskCenterProps { appData: AppData; updateAppData: (data: AppData | ((previous: AppData) => AppData)) => void; selectedCardIds?: string[]; showToast?: (message: string, type?: 'success' | 'error' | 'info') => void }
export function AITaskCenter({ appData, updateAppData, selectedCardIds, showToast }: AITaskCenterProps) {
  const latest = useRef(appData); latest.current = appData;
  const jobs = useSyncExternalStore(aiTaskQueue.subscribe, aiTaskQueue.getSnapshot);
  const storage = useSyncExternalStore(aiTaskQueue.subscribe, aiTaskQueue.getStorageSnapshot);
  useEffect(() => { void aiTaskQueue.initialize(); }, []);
  const [kind, setKind] = useState<AIJobKind>('refine'), [search, setSearch] = useState(''), [ids, setIds] = useState<string[]>([]);
  const [previewId, setPreviewId] = useState(''), [fields, setFields] = useState<RevisionField[]>([]), [error, setError] = useState('');
  const [scope, setScope] = useState(() => { const settings = getStoredAIRefineSettings(appData); return { persona: settings.scope?.refinePersonaAndDesc ?? true, greetings: settings.scope?.refineGreetings ?? true, worldbook: settings.scope?.refineWorldBook ?? true, tags: settings.features.tags.enabled }; });
  const [page, setPage] = useState(0), [jobPage, setJobPage] = useState(0);
  const preview = jobs.find(job => job.id === previewId), cards = appData.cards.filter(card => `${card.name} ${card.author} ${card.group || ''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const picked = selectedCardIds ?? ids;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(cards.length / 30) - 1));
  const currentJobPage = Math.min(jobPage, Math.max(0, Math.ceil(jobs.length / 20) - 1));
  const add = () => {
    setError(''); const endpoint = configuredAIEndpoint();
    if (!endpoint.url || !endpoint.key) { setError('请在「设置 → API」配置并启用 API；任务不会退回本地规则冒充 AI。'); return; }
    const chosen = latest.current.cards.filter(card => picked.includes(card.id)); if (!chosen.length) return;
    const allowed: RevisionField[] = [...(scope.persona ? ['description', 'personality', 'scenario'] as RevisionField[] : []), ...(scope.greetings ? ['first_mes', 'alternate_greetings'] as RevisionField[] : []), ...(scope.worldbook ? ['character_book'] as RevisionField[] : []), ...(scope.tags ? ['tags'] as RevisionField[] : [])];
    if (kind === 'refine' && !allowed.length) { setError('请至少选择一个精修范围'); return; }
    const settings = getStoredAIRefineSettings(latest.current);
    const directives = Object.values(settings.features).filter(feature => feature.enabled).flatMap(feature => feature.presets.filter(preset => feature.activePresetIds.includes(preset.id)).map(preset => preset.prompt)).join('\n\n');
    aiTaskQueue.add(chosen, kind, makeRunner(allowed, directives), allowed, directives);
  };
  const makeRunner = (allowed: RevisionField[], directives: string) => async (job: import('../../utils/aiTaskQueue').AIJob, signal: AbortSignal) => {
    const summary = latest.current.cards.find(card => card.id === job.cardId);
    if (!summary) throw new Error('角色卡已删除');
    const base = structuredClone(await hydrateCard(summary)); if (signal.aborted) throw new Error('任务已取消');
    const roster = latest.current.cards.filter(card => card.id !== job.cardId).slice(0, 100).map(card => ({ id: card.id, name: card.name, tags: card.customTags }));
    return { base, patch: await runAIJob(job, base, configuredAIEndpoint(), { fields: allowed, directives, roster }, signal) };
  };
  const retry = (id: string) => {
    // A new runner uses this mounted center's latest data, endpoint and enabled prompts.
    const settings = getStoredAIRefineSettings(latest.current);
    const directives = Object.values(settings.features).filter(feature => feature.enabled).flatMap(feature => feature.presets.filter(preset => feature.activePresetIds.includes(preset.id)).map(preset => preset.prompt)).join('\n\n');
    const previous = jobs.find(job => job.id === id);
    const allowed: RevisionField[] = previous?.fields || ['description', 'personality', 'scenario', 'first_mes', 'alternate_greetings', 'tags'];
    aiTaskQueue.retry(id, makeRunner(allowed, previous?.directives ?? directives));
  };

  const accept = () => {
    if (!preview?.base || !preview.patch || preview.applied || !fields.length) return;
    setError('');
    try {
      const target = latest.current.cards.find(card => card.id === preview.cardId); if (!target) throw new Error('角色卡已删除');
      const patch: CardPatch = Object.fromEntries(fields.map(field => [field, preview.patch![field]]));
      const revised = applyLoadedCardPatch(target, preview.base, patch, `${AI_JOB_LABELS[preview.kind]}：采用 ${fields.length} 个字段`);
      let saved = false;
      flushSync(() => updateAppData(previous => {
        if (previous.cards.find(card => card.id === target.id) !== target) return previous;
        saved = true; return { ...previous, cards: previous.cards.map(card => card.id === target.id ? revised : card) };
      }));
      if (!saved) throw new Error('角色卡已发生变化，请重新预览');
      aiTaskQueue.applied(preview.id); showToast?.('已保存所选字段，修改前版本已归档', 'success');
    } catch (error) { setError((error as Error).message); }
  };
  const status = { queued: '排队中', running: '处理中', done: '待预览', error: '失败', cancelled: '已取消', interrupted: '待继续' };
  return <section aria-label="AI 任务中心" className="space-y-4 text-sm">
    <p role="status" className="text-xs text-stone-500">{!storage.ready ? '正在读取任务记录…' : storage.saving ? '正在保存任务…' : storage.error ? '任务记录尚未成功保存' : '任务记录已保存至本机'}</p>
    {storage.error && <p role="alert" className="text-rose-600">{storage.error}{!storage.ready && <BaseButton onClick={() => { void aiTaskQueue.initialize(); }}>重新读取任务</BaseButton>}</p>}
    <p className="text-xs text-stone-500">角色精修、标签、摘要和推荐共用已启用的 API，依次运行。结果先预览，勾选字段后保存；任务与预览结果保存在当前浏览器，刷新后可恢复；中断任务需点击继续，不会自动重复请求。推荐候选取当前库前 100 个其他角色。</p>
    {!selectedCardIds && <div className="space-y-2"><input aria-label="搜索 AI 任务角色" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} placeholder="搜索角色 / 作者 / 分组" className="w-full border rounded bg-transparent p-2" /><div className="max-h-48 overflow-auto space-y-2">{cards.slice(currentPage * 30, currentPage * 30 + 30).map(card => <label key={card.id} className="flex gap-2"><input type="checkbox" checked={ids.includes(card.id)} onChange={e => setIds(e.target.checked ? [...ids, card.id] : ids.filter(id => id !== card.id))} />{card.name} · {card.author}</label>)}</div>{cards.length > 30 && <div className="flex gap-2 items-center"><BaseButton size="xs" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>上一组角色</BaseButton><span>{currentPage + 1} / {Math.ceil(cards.length / 30)}</span><BaseButton size="xs" disabled={(currentPage + 1) * 30 >= cards.length} onClick={() => setPage(currentPage + 1)}>下一组角色</BaseButton></div>}</div>}
    <div className="flex flex-wrap gap-3 items-center"><label>任务类型 <select aria-label="AI 任务类型" value={kind} onChange={e => setKind(e.target.value as AIJobKind)} className="border rounded p-2 bg-transparent">{Object.entries(AI_JOB_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><BaseButton onClick={add} disabled={!storage.ready || !picked.length}>加入队列（{picked.length}）</BaseButton><BaseButton variant="ghost" disabled={!jobs.some(job => ['queued', 'running', 'interrupted'].includes(job.status))} onClick={() => jobs.forEach(job => aiTaskQueue.cancel(job.id))}>取消全部待办</BaseButton></div>
    {kind === 'refine' && <div className="flex flex-wrap gap-3 text-xs">{([['persona', '人设 / 描述 / 场景'], ['greetings', '开场白'], ['worldbook', '内嵌世界书'], ['tags', '标签']] as const).map(([key, label]) => <label key={key}><input type="checkbox" checked={scope[key]} onChange={e => setScope({ ...scope, [key]: e.target.checked })} /> {label}</label>)}<p className="w-full text-stone-500">精修使用「设置 → API」中启用的提示词预设。</p></div>}
    {error && <p role="alert" className="text-rose-600">{error}</p>}
    <p role="status">共 {jobs.length} 项 · 完成 {jobs.filter(job => job.status === 'done').length} · 运行 {jobs.filter(job => job.status === 'running').length} · 失败 {jobs.filter(job => job.status === 'error').length}</p>
    <div className="space-y-2">{jobs.slice(currentJobPage * 20, currentJobPage * 20 + 20).map(job => <article key={job.id} className="border-b py-2 space-y-2"><div className="flex flex-wrap gap-2 items-center"><span>{job.name} · {AI_JOB_LABELS[job.kind]} · {job.applied ? '已保存' : status[job.status]}</span>
      {['queued', 'running', 'interrupted'].includes(job.status) && <BaseButton variant="ghost" size="xs" onClick={() => aiTaskQueue.cancel(job.id)}>取消任务</BaseButton>}
      {['error', 'cancelled', 'interrupted'].includes(job.status) && <BaseButton size="xs" onClick={() => retry(job.id)}>{job.status === 'interrupted' ? '继续任务' : '重试'}</BaseButton>}
      {job.status === 'done' && !job.applied && <BaseButton size="xs" onClick={() => { setPreviewId(job.id); setError(''); setFields((Object.keys(job.patch || {}) as RevisionField[]).filter(field => !sameRevisionValue(readRevisionField(job.base!, field), job.patch![field]))); }}>预览结果</BaseButton>}
      {!['queued', 'running'].includes(job.status) && <BaseButton size="xs" onClick={() => aiTaskQueue.remove(job.id)}>移除记录</BaseButton>}
    </div>{job.error && <p className="text-xs text-rose-600">{job.error}</p>}</article>)}</div>
    {jobs.length > 20 && <div className="flex gap-2 items-center"><BaseButton size="xs" disabled={!currentJobPage} onClick={() => setJobPage(currentJobPage - 1)}>上一组任务</BaseButton><span>{currentJobPage + 1} / {Math.ceil(jobs.length / 20)}</span><BaseButton size="xs" disabled={(currentJobPage + 1) * 20 >= jobs.length} onClick={() => setJobPage(currentJobPage + 1)}>下一组任务</BaseButton></div>}
    {preview?.base && preview.patch && !preview.applied && <div className="border rounded p-3 space-y-3"><h4>{preview.name} · 修改预览</h4><CardPatchPreview card={preview.base} patch={preview.patch} selected={fields} onSelect={setFields} /><BaseButton disabled={!fields.length} onClick={accept}>保存所选字段并存档原版本</BaseButton><BaseButton onClick={() => setPreviewId('')}>收起预览</BaseButton></div>}
  </section>;
}
