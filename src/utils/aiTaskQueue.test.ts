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
