import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { AppData, CardEntry } from '../types';
import { inspectMiuBackup, miuFolderPath, parseMiuChat, miuDuplicates, applyPreparedMiuImport, PreparedMiuImport, readMiuMember } from './miuBackup';
import { readZipMembers } from './tavernZip';

test('MIU scan reads the exporter layout without needing IndexedDB or writing any resources', async () => {
  const bytes = zipSync({ '_manifest.json': strToU8('{"app":"MIU"}'), 'folders.json': strToU8('[]'), 'Characters/name_a/character.json': strToU8(JSON.stringify({ id: 'a', name: 'name', data: { name: 'name', description: 'content' } })), 'Chats/name/chat.jsonl': strToU8('{"user_name":"User"}\n{"mes":"original","is_user":false}') });
  const plan = await inspectMiuBackup(new File([bytes as BlobPart], 'backup.zip'));
  assert.equal(plan.rows.length, 2);
  assert.ok(plan.issues.some(message => message.includes('稳定角色 ID')));
  assert.equal(plan.rows.find(row => row.kind === 'chat')!.metadata.messageCount, 1);
});
test('invalid chats are shown as failed preview rows rather than partially imported', async () => {
  const bytes = zipSync({ '_manifest.json': strToU8('{"app":"MIU"}'), 'Chats/a/chat.jsonl': strToU8('{broken') });
  const plan = await inspectMiuBackup(new File([bytes as BlobPart], 'bad.zip'));
  assert.match(plan.rows[0].error!, /第 1 行/);
  assert.throws(() => parseMiuChat('[]\ninvalid', 'a.jsonl'));
});
test('non-MIU archives and unsafe paths are rejected before any writes', async () => {
  const other = new File([zipSync({ '_manifest.json': strToU8('{"app":"Other"}') }) as BlobPart], 'other.zip');
  await assert.rejects(inspectMiuBackup(other), /不是 MIU/);
  const unsafe = new File([zipSync({ '../folders.json': strToU8('[]') }) as BlobPart], 'unsafe.zip');
  await assert.rejects(inspectMiuBackup(unsafe), /无效路径/);
});
test('folder ancestry is preserved and cycles terminate', () => {
  assert.equal(miuFolderPath('b', [{ id: 'a', name: '父' }, { id: 'b', name: '子', parentId: 'a' }]), 'MIU / 父 / 子');
  assert.ok(miuFolderPath('a', [{ id: 'a', name: '循环', parentId: 'a' }]).length < 100);
});

test('member byte corruption is rejected by CRC rather than imported as an attachment', async () => {
  const bytes = zipSync({ 'file.txt': strToU8('original') }, { level: 0 });
  const file = new File([bytes as BlobPart], 'crc.zip');
  const [member] = await readZipMembers(file);
  const header = new DataView(bytes.buffer);
  const start = member.offset + 30 + header.getUint16(member.offset + 26, true) + header.getUint16(member.offset + 28, true);
  bytes[start] ^= 1;
  await assert.rejects(readMiuMember(new File([bytes as BlobPart], 'bad.zip'), member), /校验失败/);
});
test('merged source identities remain recognizable after the target is renamed', () => {
  const data: AppData = { cards: [{ id: 'target', name: '新名字', miuSources: [{ sourceId: 'source', sourcePath: 'path', signature: 'hash' }] } as CardEntry], groups: [] };
  assert.equal(miuDuplicates({ key: 'x', sourceId: 'source', path: 'path', name: '旧名字', signature: 'hash', metadata: {}, kind: 'card' }, data)[0].exact, true);
});
test('publishing is idempotent and refuses a changed merge target', () => {
  const target = { id: 'target', name: 'name', updatedAt: 1 } as CardEntry;
  const prepared = { entries: [], merges: [{ target, incoming: target }], originalKeys: [], issues: [], record: { id: 'record', targets: [] } } as unknown as PreparedMiuImport;
  const data: AppData = { cards: [target], groups: [] };
  const published = applyPreparedMiuImport(data, prepared);
  assert.equal(applyPreparedMiuImport(published, prepared), published);
  assert.throws(() => applyPreparedMiuImport({ ...data, cards: [{ ...target, updatedAt: 2 }] }, prepared), /发生变化/);
});
