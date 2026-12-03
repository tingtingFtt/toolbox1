import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AITaskQueue, completionEndpoint, runAIJob, validateAIResult } from './aiTaskQueue';
import { CardEntry } from '../types';
const card = { id: 'c', name: '角色', rawData: {} } as CardEntry;
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
test('queue serializes mixed tasks; cancellation discards even a late successful response', async () => {
  const queue = new AITaskQueue(); let running = 0, peak = 0; const resolved: (() => void)[] = [];
  const runner = async () => { running++; peak = Math.max(peak, running); await new Promise<void>(resolve => resolved.push(resolve)); running--; return { base: card, patch: { summary: 'ok' } }; };
  queue.add([card, card], 'summary', runner);
  assert.equal(queue.getSnapshot()[0].status, 'running'); assert.equal(queue.getSnapshot()[1].status, 'queued');
  const first = queue.getSnapshot()[0].id; queue.cancel(first); resolved.shift()!(); await tick();
  assert.equal(queue.getSnapshot()[0].status, 'cancelled'); assert.equal(queue.getSnapshot()[0].patch, undefined);
  resolved.shift()!(); await tick(); assert.equal(peak, 1); assert.equal(queue.getSnapshot()[1].status, 'done');
});
test('retry uses fresh runner, queued cancellation never runs, removal frees records', async () => {
  const queue = new AITaskQueue(); let attempts = 0;
  queue.add([card, card], 'tags', async () => { attempts++; throw new Error('offline'); });
  queue.cancel(queue.getSnapshot()[1].id); await tick(); assert.equal(attempts, 1);
  const id = queue.getSnapshot()[0].id; queue.retry(id, async () => ({ base: card, patch: { tags: ['new'] } })); await tick();
  assert.deepEqual(queue.getSnapshot()[0].patch, { tags: ['new'] }); queue.applied(id); queue.remove(id); assert.equal(queue.getSnapshot().length, 1);
});
test('AI schema is allowlisted, validates types, keeps empty values and refuses non-HTTP endpoints', () => {
  assert.deepEqual(validateAIResult('refine', { description: '', first_mes: 'unselected', id: 'evil' }, ['description']), { description: '' });
  assert.deepEqual(validateAIResult('tags', { tags: [] }, []), { tags: [] });
  assert.throws(() => validateAIResult('tags', { tags: [1] }, []), /字符串数组/);
  assert.throws(() => validateAIResult('summary', { summary: {} }, []), /文本/);
  assert.throws(() => validateAIResult('refine', { character_book: { entries: [null] } }, ['character_book']), /结构无效/);
  assert.equal(completionEndpoint('https://example.com/v1/'), 'https://example.com/v1/chat/completions');
  assert.equal(completionEndpoint('https://example.com/v1/chat/completions'), 'https://example.com/v1/chat/completions');
  assert.throws(() => completionEndpoint('data:text/plain,key')); assert.throws(() => completionEndpoint('https://a/?key=secret'));
});
test('failed API requests surface as failure and do not create a local substitute result', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('', { status: 503 });
  try { await assert.rejects(runAIJob({ id: 'a', cardId: 'c', name: 'c', kind: 'summary', status: 'running' }, card, { url: 'https://a/v1', key: 'secret', model: 'model' }, { fields: [], directives: '', roster: [] }, new AbortController().signal), /503/); }
  finally { globalThis.fetch = originalFetch; }
});

test('persisted results survive reload; interrupted requests require explicit resume, never store endpoint credentials', async () => {
  let saved: any[] = [];
  const persistence = { async load() {return structuredClone(saved);}, async save(jobs: any[]) {saved=structuredClone(jobs);} };
  const first = new AITaskQueue(persistence); await first.initialize();
  first.add([card], 'summary', async () => ({base: card, patch:{summary:'preserved'}}), ['summary'],'original directive');
  await tick(); await first.flush();
  const running = {...saved[0],id:'interrupted',status:'running',patch:undefined,base:undefined}; saved.push(running);
  const restored = new AITaskQueue(persistence); await restored.initialize(); await restored.flush();
  assert.equal(restored.getSnapshot()[0].patch?.summary,'preserved');
  assert.equal(restored.getSnapshot()[1].status,'interrupted');
  let resumed=0; await tick(); assert.equal(resumed,0);
  restored.retry('interrupted', async job => {resumed++; assert.equal(job.directives,'original directive'); return {base:card,patch:{summary:'resumed'}};});
  await tick(); await restored.flush(); assert.equal(resumed,1); assert.equal(restored.getSnapshot()[1].status,'done');
  restored.applied(restored.getSnapshot()[0].id); await restored.flush(); assert.equal(saved[0].base,undefined); assert.equal(saved[0].patch,undefined);
  const snapshot = JSON.stringify(saved); assert.ok(!snapshot.includes('Authorization') && !snapshot.includes('api_key'));
});
test('failed storage reads cannot overwrite existing history, and failed writes are surfaced', async () => {
  let writes=0;
  const queue = new AITaskQueue({async load(){throw new Error('unavailable');},async save(){writes++;}});
  await queue.initialize(); assert.equal(queue.getStorageSnapshot().ready,false); assert.throws(()=>queue.add([card],'summary',async()=>({})),/读取/); assert.equal(writes,0);
  const failedWrite = new AITaskQueue({async load(){return [];},async save(){throw new Error('quota');}});
  await failedWrite.initialize(); await failedWrite.flush(); assert.match(failedWrite.getStorageSnapshot().error,/保存任务失败/);
  let calls=0;failedWrite.add([card],'summary',async()=>{calls++;return {};});await tick();await failedWrite.flush();assert.equal(calls,0);assert.equal(failedWrite.getSnapshot()[0].status,'error');
});
