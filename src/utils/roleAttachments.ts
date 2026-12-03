import { delMany, get, set } from 'idb-keyval';
import { RoleAttachment, RoleNote } from '../types';

export const ROLE_ATTACHMENT_LIMIT = 128 * 1024 * 1024;
export function attachmentReferenceKeys(notes?: RoleNote[]): string[] {
  return (notes || []).flatMap(note => (note.attachments || []).flatMap(file => file.fileKey ? [file.fileKey] : []));
}

export async function storeRoleAttachments(files: File[], signal?: AbortSignal): Promise<RoleAttachment[]> {
  const created: RoleAttachment[] = [];
  try {
    for (const file of files) {
      if (signal?.aborted) throw new DOMException('已取消附件保存', 'AbortError');
      if (file.size > ROLE_ATTACHMENT_LIMIT) throw new Error(`「${file.name}」超过单文件 128 MB 限制`);
      const id = crypto.randomUUID(), fileKey = `role_attachment:${id}`;
      await set(fileKey, file);
      created.push({ id, name: file.name, type: file.type || 'application/octet-stream', size: file.size, fileKey });
    }
    if (signal?.aborted) throw new DOMException('已取消附件保存', 'AbortError');
    return created;
  } catch (error) { await delMany(created.map(file => file.fileKey!)); throw error; }
}

export async function readRoleAttachment(file: RoleAttachment): Promise<Blob> {
  const blob = file.fileKey ? await get<Blob>(file.fileKey) : undefined;
  if (blob instanceof Blob) return blob;
  if (file.dataUrl?.startsWith('data:')) {
    const match = /^data:([^;,]*);base64,([\s\S]*)$/.exec(file.dataUrl);
    if (!match) throw new Error('附件数据格式无效');
    const bytes = Uint8Array.from(atob(match[2]), value => value.charCodeAt(0));
    return new Blob([bytes], { type: file.type || match[1] || 'application/octet-stream' });
  }
  throw new Error(`附件「${file.name}」未找到，请从完整备份恢复`);
}

export async function blobDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`;
}

/** Portable backups carry bytes rather than database keys from the source device. */
export async function portableRoleNotes(notes?: RoleNote[]): Promise<RoleNote[] | undefined> {
  if (!notes) return notes;
  const result: RoleNote[] = [];
  for (const note of notes) {
    const attachments: RoleAttachment[] = [];
    for (const file of note.attachments || []) {
      const { fileKey, ...metadata } = file;
      attachments.push({ ...metadata, dataUrl: await blobDataUrl(await readRoleAttachment(file)) });
    }
    result.push({ ...note, attachments });
  }
  return result;
}

/** Normalize portable backups on save, so restored binaries do not stay in list metadata. */
export async function offloadRoleNotes(notes?: RoleNote[]): Promise<RoleNote[] | undefined> {
  if (!notes?.some(note => note.attachments?.some(file => file.dataUrl))) return notes;
  const result: RoleNote[] = [];
  for (const note of notes) {
    const attachments: RoleAttachment[] = [];
    for (const file of note.attachments || []) {
      if (!file.dataUrl) { attachments.push(file); continue; }
      const blob = await readRoleAttachment(file);
      const [stored] = await storeRoleAttachments([new File([blob], file.name, { type: file.type || blob.type })]);
      attachments.push({ ...stored, id: file.id });
    }
    result.push({ ...note, attachments });
  }
  return result;
}
