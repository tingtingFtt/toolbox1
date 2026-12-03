import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CardEntry } from '../types';
import { applyCardPatch, applyLoadedCardPatch, readRevisionField, revisionDiff, revisionPatch } from './cardRevisions';
const card = (): CardEntry => ({ id: 'c', name: '角色', fileName: 'a.json', fileType: 'json', version: 'v2', author: 'A', authorManual: false, updatedAt: 1, coverImage: 'data:image/png;base64,AA', rawData: { data: { description: '当前描述', first_mes: '现在的开场白', extensions: { regex_scripts: [{ findRegex: 'a' }], scripts: [{ code: 'current' }], unrelated: { keep: true } } } }, boundWorldBooks: ['bound'], resourceNotes: [{ id: 'n', text: '备忘录', createdAt: 1, updatedAt: 1 }] });
test('selected field restoration preserves current unrelated data and records a lossless snapshot', () => {
  const current = card(), old = { ...current, rawData: { data: { description: '历史描述', first_mes: '历史开场白' } } };
  const next = applyCardPatch(current, revisionPatch(old, ['first_mes']), '恢复开场白');
  assert.equal(readRevisionField(next, 'first_mes'), '历史开场白');
  assert.equal(readRevisionField(next, 'description'), '当前描述');
  assert.deepEqual(next.boundWorldBooks, ['bound']); assert.equal(next.resourceNotes, current.resourceNotes);
  assert.deepEqual(next.versions?.[0].data.rawData, current.rawData); assert.equal(next.versions?.length, 1);
  assert.equal(readRevisionField(current, 'first_mes'), '现在的开场白');
});
test('embedded regex/script restore replaces only the selected resource, retaining extension siblings', () => {
  const current = card(), old = card(); old.rawData.data.extensions.regex_scripts = [];
  const next = applyCardPatch(current, revisionPatch(old, ['regex']), '恢复正则');
  assert.deepEqual(next.rawData.data.extensions.regex_scripts, []); assert.deepEqual(next.rawData.data.extensions.scripts, [{ code: 'current' }]);
  assert.deepEqual(next.rawData.data.extensions.unrelated, { keep: true }); assert.deepEqual(current.rawData.data.extensions.regex_scripts, [{ findRegex: 'a' }]);
});
test('empty text/arrays can be restored, display overrides are updated and no-op creates no version', () => {
  const current = { ...card(), editHistory: { first_mes: '旧覆盖值', alternate_greetings: ['a'] } };
  const next = applyCardPatch(current, { first_mes: '', alternate_greetings: [] }, '清空');
  assert.equal(readRevisionField(next, 'first_mes'), ''); assert.deepEqual(readRevisionField(next, 'alternate_greetings'), []);
  assert.equal(applyCardPatch(next, { first_mes: '' }, '相同'), next);
});
test('stale preview and missing full payload cannot overwrite newer bodies', () => {
  const current = card();
  assert.throws(() => applyLoadedCardPatch({ ...current, updatedAt: 2 }, current, { description: 'new' }, 'test'), /发生变化/);
  assert.throws(() => applyLoadedCardPatch({ ...current, payloadKey: 'new' }, current, { description: 'new' }, 'test'), /发生变化/);
  assert.throws(() => applyLoadedCardPatch({ ...current, rawData: { description: 'edited' } }, current, { description: 'new' }, 'test'), /已被修改/);
  assert.throws(() => applyCardPatch({ ...current, payloadStub: true }, { description: 'new' }, 'test'), /完整/);
});
test('compacted current card uses loaded body, cover-only update preserves text and bindings', () => {
  const full = { ...card(), payloadKey: 'body' }, compact = { ...full, rawData: {}, payloadStub: true, coverImage: null };
  const next = applyLoadedCardPatch(compact, full, { cover: { coverImage: null } }, '去掉图片');
  assert.equal(next.payloadKey, undefined); assert.equal(next.coverImage, null);
  assert.equal(readRevisionField(next, 'description'), '当前描述'); assert.deepEqual(next.boundWorldBooks, ['bound']);
  assert.ok(revisionDiff(full, next).some(change => change.field === 'cover'));
});

test('worldbook clearing removes legacy aliases without losing later tag changes', () => {
  const current = card(); current.rawData.character_book = {entries:[{content:'legacy'}]}; current.rawData.data.extensions.character_book = {entries:[{content:'nested'}]};
  const next = applyCardPatch(current, {character_book: null, tags: ['new']}, 'restore');
  assert.equal(readRevisionField(next, 'character_book'), null); assert.deepEqual(next.rawData.data.tags, ['new']);
  assert.deepEqual(next.rawData.data.extensions.unrelated, {keep:true});
});
