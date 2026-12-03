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

test('worldbook restore never changes embedded regex unless its separate checkbox is chosen', () => {
  const current = card(), old = card();
  current.rawData.data.character_book = { name: 'current', entries: [{content:'now'}], extensions: { regex_scripts: [{findRegex:'current-regex'}], vendor: 1 } };
  old.rawData.data.character_book = { name: 'old', entries: [{content:'then'}], extensions: { regex_scripts: [{findRegex:'old-regex'}], vendor: 2 } };
  const originalRegex = readRevisionField(current, 'worldbook_regex');
  const textOnly = applyCardPatch(current, revisionPatch(old, ['character_book']), 'book');
  assert.equal(readRevisionField(textOnly, 'character_book').name, 'old');
  assert.deepEqual(readRevisionField(textOnly, 'worldbook_regex'), originalRegex);
  assert.equal(current.rawData.data.character_book.name, 'current');
  const rulesOnly = applyCardPatch(current, revisionPatch(old, ['worldbook_regex']), 'rules');
  assert.equal(readRevisionField(rulesOnly, 'character_book').name, 'current');
  assert.equal(rulesOnly.rawData.data.character_book.extensions.regex_scripts[0].findRegex, 'old-regex');
  const removed = applyCardPatch(current, {character_book: null}, 'remove book');
  assert.equal(readRevisionField(removed, 'character_book'), null); assert.deepEqual(readRevisionField(removed, 'worldbook_regex'), originalRegex);
  const together = applyCardPatch(current, revisionPatch(old, ['character_book','worldbook_regex']), 'both');
  assert.equal(together.rawData.data.character_book.extensions.regex_scripts[0].findRegex, 'old-regex');
});
test('script wrapper variables restore independently across object and tuple-list formats', () => {
  for (const pairs of [false, true]) {
    const current = card(), old = card();
    const helper = (code: string, value: number) => pairs ? [['scripts',[{type:'script',name:'S',content:code}]],['variables',{value}]] : {scripts:[{type:'script',name:'S',content:code}],variables:{value}};
    current.rawData.data.extensions.tavern_helper = helper('current-code',1);
    old.rawData.data.extensions.tavern_helper = helper('old-code',2);
    const vars = readRevisionField(current,'script_variables'), scripts = readRevisionField(current,'scripts');
    const scriptsOnly = applyCardPatch(current,revisionPatch(old,['scripts']),'scripts');
    assert.deepEqual(readRevisionField(scriptsOnly,'script_variables'),vars);
    assert.deepEqual(readRevisionField(scriptsOnly,'scripts'),readRevisionField(old,'scripts'));
    const varsOnly = applyCardPatch(current,revisionPatch(old,['script_variables']),'vars');
    assert.deepEqual(readRevisionField(varsOnly,'scripts'),scripts);
    assert.deepEqual(readRevisionField(varsOnly,'script_variables'),readRevisionField(old,'script_variables'));
    const cleared = applyCardPatch(current, {scripts:{}},'clear scripts');
    assert.deepEqual(readRevisionField(cleared,'script_variables'),vars);
    assert.deepEqual(current.rawData.data.extensions.tavern_helper,helper('current-code',1));
  }
});
