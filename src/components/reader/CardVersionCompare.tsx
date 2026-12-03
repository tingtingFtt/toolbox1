import React, { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AppData, CardEntry } from '../../types';
import { hydrateCard } from '../../utils/largeCardStore';
import { applyLoadedCardPatch, CardPatch, revisionDiff, revisionPatch, RevisionField } from '../../utils/cardRevisions';
import { CardPatchPreview } from '../ai/CardPatchPreview';
import { BaseButton } from '../ui/BaseButton';
export function CardVersionCompare({ card, appData, updateAppData, readOnly }: { card: CardEntry; appData: AppData; updateAppData: (updater: (previous: AppData) => AppData) => void; readOnly?: boolean }) {
  const latest = useRef(appData); latest.current = appData;
  const [versionId, setVersionId] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [preview, setPreview] = useState<{ base: CardEntry; patch: CardPatch; label: string }>(), [fields, setFields] = useState<RevisionField[]>([]);
  const compare = async () => {
    setBusy(true); setError(''); setPreview(undefined);
    try {
      const summary = latest.current.cards.find(item => item.id === card.id); if (!summary) throw new Error('角色卡已删除');
      const base = structuredClone(await hydrateCard(summary)), version = base.versions?.find(item => item.versionId === versionId);
      if (!version?.data) throw new Error('历史版本未找到，请重新选择');
      const historical = await hydrateCard({ id: base.id, name: base.name, fileName: base.fileName, fileType: base.fileType, author: base.author, authorManual: base.authorManual, version: base.version, rawData: {}, coverImage: null, ...version.data, versions: undefined } as CardEntry);
      const changes = revisionDiff(base, historical);
      setPreview({ base, patch: revisionPatch(historical, changes.map(item => item.field)), label: version.versionLabel || `V${version.versionNumber}` });
      // Restoration is an explicit field choice, never a preselected full rollback.
      setFields([]);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const restore = () => {
    if (!preview || !fields.length || readOnly) return;
    setError('');
    try {
      const target = latest.current.cards.find(item => item.id === card.id); if (!target) throw new Error('角色卡已删除');
      const patch = Object.fromEntries(fields.map(field => [field, preview.patch[field]]));
      const next = applyLoadedCardPatch(target, preview.base, patch, `从 ${preview.label} 恢复 ${fields.length} 个字段`);
      let saved = false;
      flushSync(() => updateAppData(previous => { if (previous.cards.find(item => item.id === target.id) !== target) return previous; saved = true; return { ...previous, cards: previous.cards.map(item => item.id === target.id ? next : item) }; }));
      if (!saved) throw new Error('角色卡已发生变化，请重新对比');
      setPreview(undefined); setVersionId(''); setFields([]);
    } catch (e) { setError((e as Error).message); }
  };
  return <section aria-label="版本对比与部分恢复" className="space-y-3 text-sm border rounded p-3">
    <h3 className="font-semibold">版本对比与部分恢复</h3>
    <p className="text-xs text-stone-500">对比角色正文、开场白、内嵌世界书、正则、脚本与卡面。世界书内嵌正则、脚本扩展变量可单独勾选。只恢复勾选字段，保留其他当前内容、聊天、备忘录和资源绑定，并存档修改前版本。独立管理的绑定资源请在其管理界面切换版本。</p>
    <div className="flex flex-wrap gap-2"><select aria-label="选择对比历史版本" disabled={busy} value={versionId} onChange={e => { setVersionId(e.target.value); setPreview(undefined); }} className="border rounded bg-transparent p-2 max-w-full"><option value="">选择历史版本</option>{(card.versions || []).map(version => <option key={version.versionId} value={version.versionId}>{version.versionLabel || `V${version.versionNumber}`} · {new Date(version.updatedAt).toLocaleString()}</option>)}</select><BaseButton disabled={!versionId || busy} onClick={compare}>{busy ? '读取中…' : '对比当前版本'}</BaseButton></div>
    {error && <p role="alert" className="text-rose-600">{error}</p>}
    {preview && (Object.keys(preview.patch).length ? <div className="space-y-3"><CardPatchPreview card={preview.base} patch={preview.patch} selected={fields} onSelect={setFields} /><BaseButton disabled={readOnly || !fields.length} onClick={restore}>仅恢复所选字段并存档</BaseButton></div> : <p role="status">所比较的字段没有差异。</p>)}
    {!!card.aiSummary && <details><summary>AI 摘要</summary><p className="whitespace-pre-wrap mt-2">{card.aiSummary}</p></details>}
    {!!card.aiRecommendations && <details><summary>AI 推荐说明</summary><p className="whitespace-pre-wrap mt-2">{card.aiRecommendations}</p></details>}
  </section>;
}
