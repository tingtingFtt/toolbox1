import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { AppData, CardEntry } from '../types';
import { historicalCover, readerHtmlDocument, relatedChats, resolveReaderPersona, reviseCardCover, reviseLoadedCardCover, transformReaderMessages } from './roleWorkspace';

const card = { id: 'c1', name: '同名角色', author: '作者', rawData: { data: { first_mes: '原始开场白' } }, fileName: 'card.png', fileType: 'png', version: 'v2', authorManual: false, coverImage: 'old-image', boundRegexes: ['r1'], defaultUserPersonaId: 'p1' } as CardEntry;
const data: AppData = { cards: [card, { ...card, id: 'c2' }], groups: [], userPersonas: [
  { id: 'p1', name: '角色人设', category: '默认', tags: [], size: 0, format: 'text', createdAt: 1, updatedAt: 1 },
  { id: 'p2', name: '聊天人设', category: '默认', tags: [], size: 0, format: 'text', createdAt: 1, updatedAt: 1 },
], chatLogs: [
  { id: 'l1', title: '聊天一', sourceCardId: 'c1', characterName: '同名角色', messages: [], messageCount: 0, createdAt: 1 },
  { id: 'l2', title: '聊天二', characterName: '同名角色', messages: [], messageCount: 0, createdAt: 1 },
] };

test('relationships use IDs; same-name logs are never silently bound', () => {
  assert.deepEqual(relatedChats(data, 'c1').map(log => log.id), ['l1']);
  assert.deepEqual(relatedChats(data, 'c2'), []);
  const log = data.chatLogs![0];
  assert.equal(resolveReaderPersona(data, log)?.id, 'p1');
  assert.equal(resolveReaderPersona(data, { ...log, userPersonaId: 'p2' })?.id, 'p2');
  assert.equal(resolveReaderPersona(data, { ...log, useOriginalPersona: true }), undefined);
  assert.equal(resolveReaderPersona(data, { ...log, userPersonaId: 'deleted' }), undefined);
});

test('cover-only revisions preserve content and bindings, archive the old cover, and remain reversible', () => {
  const changed = reviseCardCover(card, { coverImage: 'new-image', coverFileKey: undefined, thumbnailKey: undefined }, '替换', 100);
  assert.equal(changed.rawData, card.rawData);
  assert.deepEqual(changed.boundRegexes, ['r1']);
  assert.equal(changed.defaultUserPersonaId, 'p1');
  assert.equal(changed.versions![0].data.coverImage, 'old-image');
  assert.equal(changed.versions![0].data.versions, undefined);
  const restored = reviseCardCover(changed, { coverImage: changed.versions![0].data.coverImage }, '恢复', 200);
  assert.equal(restored.coverImage, 'old-image');
  assert.equal(restored.versions![0].data.coverImage, 'new-image');
  assert.equal(restored.versions!.length, 2);
  assert.equal(card.coverImage, 'old-image');
  assert.throws(() => reviseCardCover({ ...card, payloadStub: true }, { coverImage: 'x' }, 'x'));
});

test('historical cover without an image never borrows the current original or thumbnail', () => {
  const old = historicalCover({ ...card, coverFileKey: 'today-file', thumbnailKey: 'today-thumb', payloadKey: 'today-body' }, { name: 'old' });
  assert.equal(old.coverImage, null);
  assert.equal(old.coverFileKey, undefined);
  assert.equal(old.thumbnailKey, undefined);
  assert.equal(old.payloadKey, undefined);
});

test('cover update preserves newer edits and refuses a stale hydrated body', () => {
  const edited = { ...card, rawData: { first_mes: '刚刚编辑的新正文' }, defaultUserPersonaId: 'p2' };
  assert.equal(reviseLoadedCardCover(edited, card, { coverImage: 'new' }, '替换').rawData, edited.rawData);
  const newerStored = { ...card, payloadStub: true, payloadKey: 'newer-body' };
  assert.equal(reviseLoadedCardCover(newerStored, { ...card, payloadKey: 'old-body' }, { coverImage: 'new' }, '替换'), newerStored);
  const metadata = { ...card, payloadStub: true, payloadKey: 'same', defaultUserPersonaId: 'p2' };
  assert.equal(reviseLoadedCardCover(metadata, { ...card, payloadKey: 'same' }, { coverImage: 'new' }, '替换').defaultUserPersonaId, 'p2');
});

test('display regex respects speaker placement, flags, disabled and prompt-only rules without changing messages', () => {
  const messages = [{ mes: 'Hello HELLO', is_user: false }, { mes: 'Hello HELLO', is_user: true }, { mes: 'Hello', is_system: true }];
  const snapshot = structuredClone(messages);
  const result = transformReaderMessages(messages, [
    { findRegex: '/hello/gi', replaceString: '你好', placement: [2] },
    { findRegex: '你好', replaceString: 'incorrect', disabled: true },
    { findRegex: '你好', replaceString: 'incorrect', promptOnly: true },
    { findRegex: '[', replaceString: 'invalid' },
  ]);
  assert.deepEqual(result.texts, ['你好 你好', 'Hello HELLO', 'Hello']);
  assert.deepEqual(messages, snapshot);
  assert.equal(result.skipped, 2);
  assert.deepEqual(transformReaderMessages([{ mes: 'cat' }], [{ findRegex: '(cat)', replaceString: '{{match}}-$1' }]).texts, ['cat-cat']);
});

test('worker transformation is self-contained after serialization', () => {
  const fn = vm.runInNewContext(`(${transformReaderMessages.toString()})`);
  assert.equal(fn([{ mes: 'test' }], [{ findRegex: 'test', replaceString: 'ok' }]).texts[0], 'ok');
});

test('HTML preview denies scripts, remote loads, forms, and base URL changes', () => {
  const html = readerHtmlDocument('<script>parent.localStorage.clear()</script><b>text</b>', 999);
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<script>'));
  assert.match(html, /default-src 'none'/);
  assert.match(html, /base-uri 'none'; form-action 'none'/);
  assert.match(html, /24px/);
});
