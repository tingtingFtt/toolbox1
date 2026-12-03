import assert from 'node:assert/strict';
import http from 'node:http';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';
const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AITaskCenter } from './src/components/ai/AITaskCenter';
import { CardVersionCompare } from './src/components/reader/CardVersionCompare';
import { GoogleDriveConnection } from './src/components/settings/GoogleDriveConnection';
import { aiTaskQueue } from './src/utils/aiTaskQueue';
import { GOOGLE_DRIVE_SCOPE } from './src/utils/googleDriveAuth';
import { executeSequentialUpload, fetchRemoteSnapshotsList, executeSequentialRollback } from './src/utils/syncPipeline';
import { writeCollection, readCollection } from './src/utils/recordPersistence';
import { hydrateCard } from './src/utils/largeCardStore';
import { storeRoleAttachments } from './src/utils/roleAttachments';
import { get } from 'idb-keyval';
import { uploadResumable, driveUploadStore, DriveRequestError } from './src/utils/googleDriveResumable';
import { encryptPayload, decryptPayload, generateAuthVerificationTag, verifyPassword } from './src/utils/cryptoEngine';
window.google = { accounts: { oauth2: { initTokenClient: config => ({ requestAccessToken: () => config.callback({ access_token: 'test-google-token', expires_in: 3600, scope: GOOGLE_DRIVE_SCOPE }) }) } } };
localStorage.setItem('tavern_vault_default_api_url', 'https://ai.test/v1');
localStorage.setItem('tavern_vault_default_api_key', 'ai-secret');
localStorage.setItem('tavern_vault_default_api_model', 'model');
const remote = [], originalFetch = window.fetch; let counter = 0;
window.__aiCalls = 0;
window.__flushTasks = () => aiTaskQueue.flush();
window.__resumeUpload = async () => {
  const password = 'browser-encryption-password', container = await encryptPayload('resume-data'.repeat(700000), password, 'text/plain');
  const blob = new Blob([JSON.stringify(container)]);
  try {
    await uploadResumable({key:'browser-resume-key',blob,mimeType:'application/json',resume:{contentId:container.sha256,verificationTag:await generateAuthVerificationTag(password),verifyTag:tag=>verifyPassword(password,tag)},create:async()=>'https://www.googleapis.com/resume-session',request:async(_url,init,accepted)=>{const response=await originalFetch('/resume-session',init);if(!response.ok&&!accepted.includes(response.status))throw new DriveRequestError('upload HTTP '+response.status,response.status);return response;},wait:async()=>{}});
    return {complete:true,pending:!!await driveUploadStore.load('browser-resume-key')};
  } catch(error) { return {complete:false,pending:!!await driveUploadStore.load('browser-resume-key'),error:error.message}; }
};
window.__decodeResume = async container => new TextDecoder().decode((await decryptPayload(container,'browser-encryption-password')).buffer).length;

window.fetch = async (input, init = {}) => {
  const url = new URL(String(input), location.href);
  if (url.hostname === 'ai.test') {
    window.__aiCalls++; const body = JSON.parse(init.body);
    const task = body.messages[0].content;
    if (window.__aiFail) return new Response('', { status: 503 });
    if (window.__aiWait) await new Promise((resolve, reject) => { window.__releaseAI = resolve; init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }); });
    return Response.json({ choices: [{ message: { content: JSON.stringify(task.includes('当前任务：生成摘要') ? { summary: '测试摘要' } : task.includes('当前任务：提取标签') ? { tags: ['测试标签'] } : { description: 'AI 修改的描述', personality: '', scenario: '', first_mes: 'AI 修改的开场白', alternate_greetings: [], character_book: null, tags: ['AI 标签'] }) } }] });
  }
  if (url.hostname === 'www.googleapis.com') {
    if (url.pathname === '/drive/v3/about') return Response.json({ user: { permissionId: 'account-1' } });
    if (new Headers(init.headers).get('Authorization') !== 'Bearer test-google-token') throw new Error('missing bearer');
    if (url.searchParams.get('uploadType') === 'resumable') {
      const metadata = JSON.parse(init.body); let file;
      if (init.method === 'POST') { file = { id: 'g' + ++counter, ...metadata }; remote.push(file); }
      else file = remote.find(file => url.pathname.endsWith('/' + file.id));
      if (!file) return new Response('', {status:404});
      return new Response('', { headers: { Location: 'https://www.googleapis.com/session/' + file.id } });
    }
    if (url.pathname.startsWith('/session/')) { const file = remote.find(file => url.pathname.endsWith('/' + file.id)); file.bytes = await init.body.arrayBuffer(); return Response.json({id: file.id}); }
    if (url.pathname === '/drive/v3/files') {
      const query = url.searchParams.get('q'), root = /value='([^']+)'/.exec(query)[1], name = /and name = '([^']+)'/.exec(query)?.[1];
      return Response.json({ files: remote.filter(file => file.appProperties.vault === root && (!name || file.name === name)).map(file => ({ id: file.id, name: file.name, size: String(file.bytes?.byteLength || 0) })) });
    }
    const file = remote.find(file => url.pathname.endsWith('/' + file.id)); return file ? new Response(file.bytes) : new Response('', {status:404});
  }
  return originalFetch(input, init);
};
const card = { id: 'c', name: '角色', author: '作者', fileName: '角色.json', fileType: 'json', version: 'v2', authorManual: false, updatedAt: 1, rawData: { data: { description: '原始描述', personality: '', scenario: '', first_mes: '原始开场白', alternate_greetings: [] } }, coverImage: null, customTags: ['原始标签'], boundWorldBooks: ['wb'], resourceNotes: [] };
function App() {
 const [data, setData] = useState({ cards: [card], groups: [], stWorldBooks: [{ id:'wb', name:'绑定世界书', entries: [{content:'独立世界书'}], updatedAt: 1 }] });
 const [drive, setDrive] = useState({clientId: 'test-client', rootPath:'toolbox1'});
 window.__data = data; window.__jobs = aiTaskQueue.getSnapshot;
 window.__edit = () => setData(prev => ({...prev, cards: prev.cards.map(card => ({...card, updatedAt: (card.updatedAt || 0) + 1}))}));
 window.__roundTrip = async () => {
   const attachments = await storeRoleAttachments([new File(['original-doc-bytes'], '原始文件.doc', {type: 'application/msword'})]);
   const full = {...data.cards[0], resourceNotes: [{id:'note',text:'附件备忘录', createdAt:1,updatedAt:1,attachments}]};
   await writeCollection('third-batch', 'cards', [full]);
   const cards = await readCollection('cards', await get('third-batch'));
   const config = { provider:'google_drive', googleDrive: drive, webdav:{},s3:{},baidu:{},encryptionMode:'custom_password',encryptionPassword:'test-encryption-password' };
   const upload = await executeSequentialUpload(config, {...data,cards});
   const snapshots = await fetchRemoteSnapshotsList(config);
   if (!snapshots.length || !snapshots[0].manifest) throw new Error('snapshot missing');
   const restored = await executeSequentialRollback(config, snapshots[0].path);
   const changed = {...full,updatedAt:Date.now(),rawData:{data:{description:'second-snapshot-description',first_mes:'new greeting'}}};
   const secondUpload = await executeSequentialUpload(config,{...data,cards:[changed]});
   const secondSnapshots = await fetchRemoteSnapshotsList(config);
   if (secondSnapshots.length !== 2 || secondUpload.skippedFiles < 1) throw new Error('snapshot identity or incremental reuse failed');
   const originalAfterUpdate = await executeSequentialRollback(config,snapshots[0].path);
   if (originalAfterUpdate.cards[0].rawData.data.description !== '原始描述') throw new Error('old snapshot overwritten by new upload');
   const newest = await executeSequentialRollback(config,secondSnapshots[0].path);
   if (newest.cards[0].rawData.data.description !== 'second-snapshot-description') throw new Error('new snapshot missing');
   await writeCollection('third-restored', 'cards', restored.cards);
   const restoredCards = await readCollection('cards', await get('third-restored'));
   const reloaded = await hydrateCard(restoredCards[0]);
   const attachment = reloaded.resourceNotes[0].attachments[0];
   const binary = await get(attachment.fileKey);
   return { upload, restored, reloaded, bytes: await binary.text(), remote: remote.map(file=>({name:file.name,text: new TextDecoder().decode(file.bytes)})), storage: JSON.stringify(localStorage) };
 };
 return <><AITaskCenter appData={data} updateAppData={setData} selectedCardIds={['c']} /><CardVersionCompare card={data.cards[0]} appData={data} updateAppData={setData} /><GoogleDriveConnection config={drive} onChange={setDrive} onSessionChange={()=>{}} /></>;
}
createRoot(document.getElementById('root')).render(<App/>);
` }, bundle: true, write: false, format: 'iife', minify: true, define: { 'process.env.NODE_ENV': '"production"' } });
let resumeBytes = Buffer.alloc(0), resumeOffline = false, interruptUpload = true;
const resumeRanges = [];
const server = http.createServer(async (req, res) => {
 if (req.url === '/resume-session') {
   const chunks=[]; for await (const chunk of req) chunks.push(chunk); const body=Buffer.concat(chunks);
   if(resumeOffline){res.writeHead(503);res.end();return;}
   const range=req.headers['content-range'];
   if(range.startsWith('bytes */')){res.writeHead(308,resumeBytes.length?{Range:'bytes=0-'+(resumeBytes.length-1)}:{});res.end();return;}
   const match=/bytes (\d+)-(\d+)\/(\d+)/.exec(range),offset=Number(match[1]),total=Number(match[3]);
   if(offset!==resumeBytes.length){res.writeHead(409);res.end();return;}
   resumeRanges.push(range);resumeBytes=Buffer.concat([resumeBytes,body]);
   if(interruptUpload){interruptUpload=false;resumeOffline=true;res.writeHead(503);res.end();return;}
   res.writeHead(resumeBytes.length===total?200:308,{Range:'bytes=0-'+(resumeBytes.length-1)});res.end();return;
 }
 res.setHeader('Content-Type', req.url === '/app.js' ? 'application/javascript' : 'text/html'); res.end(req.url === '/app.js' ? bundle.outputFiles[0].text : '<!doctype html><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
 browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN || await puppeteer.executablePath(), headless: true, args: ['--no-sandbox'] });
 let page = await browser.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
 await page.goto(`http://127.0.0.1:${server.address().port}`, {waitUntil:'networkidle0'});
 const clickText = async text => { const handle = await page.evaluateHandle(text => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === text), text); assert.ok(handle.asElement(), text); await handle.asElement().click(); await handle.dispose(); };
 await clickText('加入队列（1）'); await page.waitForFunction(() => window.__jobs()[0]?.status === 'done');
 assert.equal(await page.evaluate(() => window.__data.cards[0].rawData.data.description), '原始描述');
 await clickText('预览结果'); await page.click('[aria-label="采用角色描述"]'); await page.click('[aria-label="采用标签"]');
 // Only the greeting remains selected. Empty unchanged fields are disabled.
 await clickText('保存所选字段并存档原版本');
 assert.equal(await page.evaluate(() => window.__data.cards[0].rawData.data.description), '原始描述');
 assert.equal(await page.evaluate(() => window.__data.cards[0].rawData.data.first_mes), 'AI 修改的开场白');
 assert.deepEqual(await page.evaluate(() => window.__data.cards[0].customTags), ['原始标签']);
 assert.equal(await page.evaluate(() => window.__data.cards[0].versions.length), 1);
 const versionId = await page.evaluate(() => window.__data.cards[0].versions[0].versionId);
 await page.select('[aria-label="选择对比历史版本"]', versionId); await clickText('对比当前版本'); await page.waitForSelector('[aria-label="采用开场白"]');
 await page.click('[aria-label="采用开场白"]'); await clickText('仅恢复所选字段并存档');
 assert.equal(await page.evaluate(() => window.__data.cards[0].rawData.data.first_mes), '原始开场白');
 assert.equal(await page.evaluate(() => window.__data.cards[0].versions.length), 2);
 assert.deepEqual(await page.evaluate(() => window.__data.cards[0].boundWorldBooks), ['wb']);
 await page.select('[aria-label="AI 任务类型"]', 'summary'); await clickText('加入队列（1）'); await page.waitForFunction(() => window.__jobs()[1]?.status === 'done');
 await clickText('预览结果'); await page.evaluate(() => window.__edit()); await clickText('保存所选字段并存档原版本');
 assert.equal(await page.evaluate(() => window.__data.cards[0].aiSummary), undefined);
 assert.ok(await page.$eval('[role="alert"]', node => node.textContent.includes('发生变化')));
 await page.evaluate(() => { window.__aiWait = true; }); await clickText('加入队列（1）'); await page.waitForFunction(() => window.__jobs()[2]?.status === 'running'); await clickText('取消任务'); await page.waitForFunction(() => window.__jobs()[2]?.status === 'cancelled');
 await page.evaluate(() => { window.__aiWait = false; window.__aiFail = true; }); await clickText('加入队列（1）'); await page.waitForFunction(() => window.__jobs()[3]?.status === 'error');
 await page.evaluate(() => { window.__aiFail = false; });
 // Retry the failed row rather than the cancelled row.
 await page.evaluate(() => [...document.querySelectorAll('[aria-label="AI 任务中心"] article')][3].querySelector('button').click());
 await page.waitForFunction(() => window.__jobs()[3]?.status === 'done');
 await page.click('[aria-label="Google Drive 连接"] summary'); await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent.trim() === '弹窗登录（备用）' && !button.disabled)); await clickText('弹窗登录（备用）'); await page.waitForFunction(() => document.querySelector('[aria-label="Google Drive 连接"]').textContent.includes('已连接（本次页面会话）'));
 const cloud = await page.evaluate(() => window.__roundTrip());
 assert.equal(cloud.bytes, 'original-doc-bytes'); assert.equal(cloud.reloaded.resourceNotes[0].attachments[0].name, '原始文件.doc');
 assert.equal(cloud.reloaded.versions.length, 2); assert.deepEqual(cloud.reloaded.boundWorldBooks, ['wb']);
 assert.equal(cloud.reloaded.rawData.data.description, '原始描述');
 assert.ok(cloud.remote.some(file => file.name.startsWith('metadata_manifests/')));
 for (const file of cloud.remote) assert.ok(!file.text.includes('原始描述') && !file.text.includes('original-doc-bytes'), 'cloud stores ciphertext');
 assert.ok(!cloud.storage.includes('test-google-token'), 'Google token never persisted');
 // A real page reload reads the same IndexedDB task workspace, without issuing another AI call.
 await page.evaluate(() => window.__flushTasks());
 await page.reload({waitUntil:'networkidle0'});
 await page.waitForFunction(() => window.__jobs().length === 4);
 assert.equal(await page.evaluate(()=>window.__jobs()[1].patch.summary),'测试摘要');
 assert.equal(await page.evaluate(()=>window.__aiCalls),0);
 await page.evaluate(()=>{window.__aiWait=true;});await clickText('加入队列（1）');
 await page.waitForFunction(()=>window.__jobs()[4]?.status==='running');await page.evaluate(()=>window.__flushTasks());
 await page.reload({waitUntil:'networkidle0'});
 await page.waitForFunction(()=>window.__jobs()[4]?.status==='interrupted');
 assert.equal(await page.evaluate(()=>window.__aiCalls),0);
 await clickText('继续任务');await page.waitForFunction(()=>window.__jobs()[4]?.status==='done');
 assert.equal(await page.evaluate(()=>window.__aiCalls),1);
 // A second tab cannot overwrite a running workspace; after closing the owner, a fresh tab restores it.
 const second = await browser.newPage();await second.goto(page.url(),{waitUntil:'networkidle0'});
 await second.waitForFunction(()=>document.body.textContent.includes('另一个页面打开'));
 assert.equal(await second.evaluate(()=>window.__aiCalls),0);await second.close();
 const reopenUrl=page.url();await page.evaluate(()=>window.__flushTasks());await page.close();
 page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(reopenUrl,{waitUntil:'networkidle0'});
 await page.waitForFunction(()=>window.__jobs().length===5);assert.equal(await page.evaluate(()=>window.__aiCalls),0);
 // Store exact ciphertext in real IndexedDB, restart the page, and continue at the server's acknowledged byte.
 const interrupted = await page.evaluate(()=>window.__resumeUpload());assert.equal(interrupted.complete,false);assert.equal(interrupted.pending,true);
 const confirmedBeforeReload=resumeBytes.length;assert.ok(confirmedBeforeReload>0);
 resumeOffline=false;await page.reload({waitUntil:'networkidle0'});
 const resumed=await page.evaluate(()=>window.__resumeUpload());assert.equal(resumed.complete,true);assert.equal(resumed.pending,false);
 assert.ok(resumeRanges[1].startsWith('bytes '+confirmedBeforeReload+'-'));
 assert.equal(await page.evaluate(container=>window.__decodeResume(container),JSON.parse(resumeBytes.toString())),7700000);
 assert.deepEqual(errors, []);
 console.log('Third batch browser checks passed: AI preview/selective save, revision restore, stale-result rejection, cancel/retry, Google login, encrypted snapshots, persisted task reload/explicit resume, and IndexedDB-backed ciphertext continuation across a real reload.');
} finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
