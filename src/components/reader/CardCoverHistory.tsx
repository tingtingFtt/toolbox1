import React, { useState } from 'react';
import { CardEntry } from '../../types';
import { historicalCover } from '../../utils/roleWorkspace';
import { getCardCover, hydrateCard } from '../../utils/largeCardStore';
import { CardCover } from '../ui/CardCover';
import { BaseButton } from '../ui/BaseButton';

export function CardCoverHistory({ card, onRestore, readOnly }: { card: CardEntry; onRestore: (cover: string) => void; readOnly?: boolean }) {
  const [page, setPage] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const historical = (card.versions || []).filter(version => version.data?.coverImage || version.data?.coverFileKey || version.data?.payloadKey);
  const alternate = (card.extraCovers || []).map((cover, index) => ({ id: `alt-${index}`, label: `备用卡面 ${index + 1}`, card: { ...card, coverImage: cover, coverFileKey: undefined, thumbnailKey: undefined, payloadKey: undefined } }));
  const entries = [...alternate, ...historical.map(version => ({ id: version.versionId, label: `${version.versionLabel || `V${version.versionNumber}`} · ${new Date(version.updatedAt).toLocaleDateString()}`, card: historicalCover(card, version.data) }))];
  const current = Math.min(page, Math.max(0, Math.ceil(entries.length / 8) - 1));
  const restore = async (entry: CardEntry) => {
    setPending(true); setError('');
    try {
      const image = await getCardCover(await hydrateCard(entry));
      if (!image) throw new Error('该历史卡面的原图未找到');
      const value = typeof image === 'string' ? image : await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('卡面读取失败')); reader.readAsDataURL(image); });
      onRestore(value);
    } catch (error) { setError((error as Error).message); } finally { setPending(false); }
  };
  return <section className="space-y-3 rounded-xl border border-zinc-200 dark:border-zinc-700 p-3" aria-label="卡面历史">
    <h3 className="font-semibold text-sm">卡面历史与备用卡面</h3>
    <p className="text-xs text-zinc-500">单独恢复卡面会保留当前正文和资源绑定，并新增一条版本记录。</p>
    {error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">{entries.slice(current * 8, (current + 1) * 8).map(entry => <div key={entry.id} className="space-y-2 min-w-0"><div className="h-32 rounded bg-zinc-100 dark:bg-zinc-800 flex justify-center items-center overflow-hidden"><CardCover card={entry.card} fallback={<span className="text-xs text-zinc-500">无卡面</span>} className="w-full h-full object-contain" /></div><p className="text-xs break-words">{entry.label}</p><BaseButton size="xs" disabled={readOnly || pending} onClick={() => restore(entry.card)}>仅恢复卡面</BaseButton></div>)}</div>
    {!entries.length && <p className="text-xs text-zinc-500">暂无历史卡面。替换当前封面后会自动保留修改前的版本。</p>}
    {entries.length > 8 && <div className="flex items-center justify-between text-xs"><BaseButton size="xs" disabled={!current} onClick={() => setPage(current - 1)}>上一组</BaseButton><span>{current + 1} / {Math.ceil(entries.length / 8)}</span><BaseButton size="xs" disabled={(current + 1) * 8 >= entries.length} onClick={() => setPage(current + 1)}>下一组</BaseButton></div>}
  </section>;
}
