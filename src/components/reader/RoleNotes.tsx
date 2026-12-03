import React, { useEffect, useRef, useState } from 'react';
import { RoleAttachment, RoleNote } from '../../types';
import { portableRoleNotes, readRoleAttachment, storeRoleAttachments } from '../../utils/roleAttachments';
import { BaseButton } from '../ui/BaseButton';

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function NoteAttachment({ file, onRemove }: { file: RoleAttachment; onRemove?: () => void }) {
  const [preview, setPreview] = useState(false), [url, setUrl] = useState(''), [error, setError] = useState('');
  useEffect(() => {
    if (!preview) return;
    let cancelled = false, objectUrl = '';
    readRoleAttachment(file).then(blob => { if (!cancelled) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); } }).catch(error => { if (!cancelled) setError(error.message); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [preview, file.fileKey, file.dataUrl]);
  return <div className="space-y-2 rounded border border-zinc-200 dark:border-zinc-700 p-2">
    <div className="flex flex-wrap items-center gap-2 text-xs"><span className="break-all">{file.name} · {(file.size / 1024).toFixed(1)} KB</span>
      {/^image\/(png|jpeg|gif|webp|avif)$/.test(file.type) && <BaseButton size="xs" onClick={() => setPreview(!preview)}>{preview ? '收起图片' : '预览图片'}</BaseButton>}
      <BaseButton size="xs" onClick={async () => { try { download(await readRoleAttachment(file), file.name); } catch (error) { setError((error as Error).message); } }}>下载原文件</BaseButton>
      {onRemove && <BaseButton size="xs" onClick={onRemove}>移除附件</BaseButton>}
    </div>
    {error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
    {preview && url && <img src={url} alt={file.name} className="max-h-72 max-w-full object-contain" />}
  </div>;
}

export function RoleNotes({ notes = [], onUpdate, requestDelete, readOnly }: {
  notes?: RoleNote[];
  onUpdate: (apply: (previous: RoleNote[]) => RoleNote[]) => void;
  requestDelete: (message: string, count: number, onConfirm: () => void) => void;
  readOnly?: boolean;
}) {
  const [draft, setDraft] = useState(''), [editingId, setEditingId] = useState<string | null>(null);
  const [query, setQuery] = useState(''), [page, setPage] = useState(0), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const upload = useRef<HTMLInputElement>(null), controller = useRef<AbortController>();
  useEffect(() => () => controller.current?.abort(), []);
  const filtered = notes.filter(note => !query || `${note.text} ${(note.attachments || []).map(file => file.name).join(' ')}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())).slice().sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
  const pages = Math.max(1, Math.ceil(filtered.length / 20)), current = Math.min(page, pages - 1);
  const save = () => {
    if (!draft.trim()) return;
    const id = editingId || crypto.randomUUID(), text = draft.trim(), now = Date.now();
    onUpdate(previous => editingId ? previous.map(note => note.id === id ? { ...note, text, updatedAt: now } : note) : [{ id, text, createdAt: now, updatedAt: now }, ...previous]);
    setDraft(''); setEditingId(null);
  };
  const attach = async (files: File[]) => {
    if (!files.length || readOnly) return;
    controller.current = new AbortController(); setBusy(true); setError('');
    try {
      const attachments = await storeRoleAttachments(files, controller.current.signal), now = Date.now(), id = crypto.randomUUID(), target = editingId, text = draft.trim();
      onUpdate(previous => target && previous.some(note => note.id === target) ? previous.map(note => note.id === target ? { ...note, text: text || note.text, attachments: [...(note.attachments || []), ...attachments], updatedAt: now } : note) : [{ id, text, attachments, createdAt: now, updatedAt: now }, ...previous]);
      setDraft(''); setEditingId(null);
    } catch (error) { if (!controller.current.signal.aborted) setError((error as Error).message); }
    finally { if (!controller.current.signal.aborted) setBusy(false); }
  };
  return <section className="space-y-3" aria-label="角色备忘录">
    <h3 className="font-semibold">角色备忘录（{notes.length}）</h3>
    <input aria-label="搜索角色备忘录" placeholder="搜索文字或附件名" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} className="w-full border rounded bg-transparent p-2" />
    <BaseButton size="xs" disabled={!filtered.length || busy} onClick={async () => { try { download(new Blob([JSON.stringify(await portableRoleNotes(filtered), null, 2)], { type: 'application/json' }), '角色备忘录.json'); } catch (error) { setError((error as Error).message); } }}>导出备忘录（含附件）</BaseButton>
    {!readOnly && <div className="space-y-2"><textarea aria-label="角色备忘录内容" placeholder="记录阅读进度、设定补充或使用心得…" rows={4} value={draft} disabled={busy} onChange={event => setDraft(event.target.value)} className="w-full bg-transparent border rounded-lg p-3" /><div className="flex flex-wrap gap-2">
      <BaseButton size="xs" disabled={!draft.trim() || busy} onClick={save}>{editingId ? '保存备忘录' : '新增备忘录'}</BaseButton>
      <BaseButton size="xs" disabled={busy} onClick={() => upload.current?.click()}>{busy ? '正在保存附件…' : '添加图片 / 附件'}</BaseButton>
      {editingId && <BaseButton size="xs" disabled={busy} onClick={() => { setEditingId(null); setDraft(''); }}>取消编辑</BaseButton>}
      <input aria-label="选择备忘录附件" ref={upload} type="file" multiple className="hidden" onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; void attach(files); }} />
    </div></div>}
    {error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
    {filtered.slice(current * 20, (current + 1) * 20).map(note => <article key={note.id} className="border-b border-zinc-200 dark:border-zinc-800 pb-3 space-y-2">
      <p className="whitespace-pre-wrap break-words select-text">{note.pinned ? '置顶 · ' : ''}{note.text}</p>
      {(note.attachments || []).map(file => <NoteAttachment key={file.id} file={file} onRemove={readOnly || busy ? undefined : () => requestDelete(`移除「${file.name}」？仍被其他备忘录或历史版本引用的文件会保留。`, 1, () => onUpdate(previous => previous.map(entry => entry.id === note.id ? { ...entry, attachments: entry.attachments?.filter(item => item.id !== file.id), updatedAt: Date.now() } : entry)))} />)}
      <div className="flex flex-wrap gap-3 items-center text-xs text-zinc-500"><span>{new Date(note.updatedAt).toLocaleString()}</span>{!readOnly && <>
        <BaseButton size="xs" disabled={busy} onClick={() => onUpdate(previous => previous.map(entry => entry.id === note.id ? { ...entry, pinned: !entry.pinned, updatedAt: Date.now() } : entry))}>{note.pinned ? '取消置顶' : '置顶'}</BaseButton>
        <BaseButton size="xs" disabled={busy} onClick={() => { setEditingId(note.id); setDraft(note.text); }}>编辑</BaseButton>
        <BaseButton size="xs" disabled={busy} onClick={() => requestDelete('删除这条备忘录及其附件引用？其他记录和历史版本保留。', 1, () => { onUpdate(previous => previous.filter(entry => entry.id !== note.id)); if (editingId === note.id) { setEditingId(null); setDraft(''); } })}>删除</BaseButton>
      </>}</div>
    </article>)}
    {pages > 1 && <div className="flex justify-between items-center text-xs"><BaseButton size="xs" disabled={!current} onClick={() => setPage(current - 1)}>上一页</BaseButton><span>{current + 1} / {pages}</span><BaseButton size="xs" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>下一页</BaseButton></div>}
    <p className="text-xs text-zinc-500">备忘录和附件纳入完整工具箱备份，角色卡正文保持原样。</p>
  </section>;
}
