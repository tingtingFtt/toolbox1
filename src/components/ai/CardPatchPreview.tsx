import React from 'react';
import { CardPatch, readRevisionField, REVISION_FIELDS, RevisionField, sameRevisionValue } from '../../utils/cardRevisions';
import { CardCover } from '../ui/CardCover';
import { CardEntry } from '../../types';
export function revisionText(value: any): string { return typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? '（无）'; }
export function CardPatchPreview({ card, patch, selected, onSelect }: { card: CardEntry; patch: CardPatch; selected: RevisionField[]; onSelect: (fields: RevisionField[]) => void }) {
  return <div className="space-y-3" aria-label="逐字段修改预览">{(Object.keys(patch) as RevisionField[]).map(field => {
    const before = readRevisionField(card, field), after = patch[field], same = sameRevisionValue(before, after);
    return <section key={field} className="border rounded p-3 space-y-2">
      <label className="flex gap-2 items-center"><input type="checkbox" aria-label={`采用${REVISION_FIELDS[field]}`} checked={selected.includes(field)} disabled={same} onChange={event => onSelect(event.target.checked ? [...selected, field] : selected.filter(item => item !== field))} />{REVISION_FIELDS[field]}{same && '（无变化）'}</label>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"><div><p className="text-stone-500">当前内容</p>{field === 'cover' && <CardCover card={{ ...card, ...before, payloadKey: undefined }} fallback={<span>无卡面</span>} thumbnail={false} className="max-h-48 object-contain" />}<pre className="whitespace-pre-wrap break-words max-h-56 overflow-auto py-2">{revisionText(before).slice(0, 60000)}</pre>{revisionText(before).length > 60000 && <p>仅预览前 60,000 字，保存使用完整字段。</p>}</div><div><p className="text-stone-500">建议 / 历史内容</p>{field === 'cover' && <CardCover card={{ ...card, ...after, payloadKey: undefined }} fallback={<span>无卡面</span>} thumbnail={false} className="max-h-48 object-contain" />}<pre className="whitespace-pre-wrap break-words max-h-56 overflow-auto py-2">{revisionText(after).slice(0, 60000)}</pre>{revisionText(after).length > 60000 && <p>仅预览前 60,000 字，保存使用完整字段。</p>}</div></div>
    </section>;
  })}</div>;
}
