import { get, set } from 'idb-keyval';
import type { AIJob, AITaskPersistence } from './aiTaskQueue';
const STORAGE_KEY = 'toolbox_ai_tasks:v1';
let ownsLock = false;
/** The workspace survives closing/reopening a tab. Web Locks prevent two pages overwriting it. */
async function ownWorkspace() {
  if (ownsLock || typeof navigator === 'undefined' || !navigator.locks) return;
  await new Promise<void>((resolve, reject) => {
    void navigator.locks.request(STORAGE_KEY, { ifAvailable: true }, async lock => {
      if (!lock) { reject(new Error('AI 任务中心已在另一个页面打开，请关闭该页面后重新读取任务')); return; }
      ownsLock = true; resolve();
      // The browser releases the lock when this document is closed or reloaded.
      await new Promise<void>(() => {});
    }).catch(reject);
  });
}
export const aiTaskPersistence: AITaskPersistence = {
  async load() { await ownWorkspace(); const value = await get<{ version: number; jobs: AIJob[] }>(STORAGE_KEY); if (value && (value.version !== 1 || !Array.isArray(value.jobs))) throw new Error('任务存储格式不受支持'); return value?.jobs || []; },
  async save(jobs) { await set(STORAGE_KEY, { version: 1, jobs }); },
};
