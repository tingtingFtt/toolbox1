import assert from 'node:assert/strict';
import http from 'node:http';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';
import { miuBackupFixture } from './miu-backup-fixture.mjs';

const zip = [...miuBackupFixture()];
const bundled = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
  import React, { useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { keys, get, delMany } from 'idb-keyval';
  import { MiuBackupImportModal } from './src/components/reader/MiuBackupImportModal';
  import { ChatAssociationWorkbench } from './src/components/reader/ChatAssociationWorkbench';
  import { RoleNotes } from './src/components/reader/RoleNotes';
  import { inspectMiuBackup, prepareMiuImport, applyPreparedMiuImport, miuDuplicates } from './src/utils/miuBackup';
  import { portableCard, hydrateCard, referencedImportKeys, storeCardBody } from './src/utils/largeCardStore';
  import { writeCollection, readCollection } from './src/utils/recordPersistence';
  import { storeRoleAttachments, readRoleAttachment } from './src/utils/roleAttachments';
  const zip = new Uint8Array(${JSON.stringify(zip)});
  const fields = ['cards', 'chatLogs', 'userPersonas', 'stWorldBooks', 'stRegexScripts', 'scripts'];
  const empty = { cards: [], chatLogs: [], userPersonas: [], groups: [], stWorldBooks: [], stRegexScripts: [], scripts: [] };
  window.__keys = keys;
  window.__file = () => new File([zip], 'MIU-original.zip', {type:'application/zip'});
  async function load() { const data = {...empty}; for (const field of fields) data[field] = await readCollection(field, await get('test-miu:' + field)) || []; return data; }
  function App({initial}) {
    const [data, setData] = useState(initial), [view, setView] = useState('import');
    window.__data = data;
    window.__persist = async () => { for (const field of fields) await writeCollection('test-miu:' + field, field, data[field] || []); };
    window.__portable = () => portableCard(data.cards.find(card => card.miuImport?.sourceId === 'a'));
    window.__crossDevice = async () => {
      const portable = await window.__portable();
      const restored = await storeCardBody({...portable,id:'different-device-copy'});
      const exported = await portableCard(restored);
      const result = {offloaded:restored.resourceNotes.every(note=>(note.attachments || []).every(file=>file.fileKey && !file.dataUrl)), bytes:exported.resourceNotes.find(note=>note.text==='新附件备忘').attachments[0].dataUrl};
      const refs = [...referencedImportKeys({cards:[restored],groups:[]})].filter(key=>key.startsWith('role_attachment:') || key===restored.payloadKey);
      await delMany(refs); return result;
    };
    window.__mergeCheck = async () => {
      const plan = await inspectMiuBackup(window.__file());
      const full = await hydrateCard(data.cards.find(card => card.miuImport?.sourceId === 'a'));
      const target = {...full, name:'目标已改名', rawData:{name:'目标已改名', description:'保留的当前正文'}, updatedAt:999};
      const base = {...data, cards:[target]};
      const choices = Object.fromEntries(plan.rows.map(row => [row.key, row.kind === 'card' ? {action:'merge',targetId:target.id} : {action:'skip'}]));
      const prepared = await prepareMiuImport(plan,choices,base);
      const merged = applyPreparedMiuImport(base,prepared), body = await hydrateCard(merged.cards[0]);
      const result = {merges:prepared.merges.length, description:body.rawData.description, versions:body.versions.length, binding:body.boundRegexes[0] === full.boundRegexes[0], duplicate:miuDuplicates(plan.rows.find(row=>row.sourceId==='b'),merged)[0]?.exact, retry:applyPreparedMiuImport(merged,prepared)===merged};
      await delMany(prepared.originalKeys); return result;
    };
    window.__cancelCheck = async () => {
      const before = await keys(), plan = await inspectMiuBackup(window.__file()), controller = new AbortController();
      const choices = Object.fromEntries(plan.rows.map(row => [row.key,{action:'copy'}]));
      try { await prepareMiuImport(plan,choices,data,controller.signal,()=>controller.abort()); } catch(error) { if(error.name!=='AbortError') throw error; }
      return (await keys()).length === before.length;
    };
    const card = data.cards.find(card=>card.miuImport?.sourceId==='a');
    return <><button onClick={()=>setView('import')}>打开 MIU 导入</button><button onClick={()=>setView('links')}>打开批量关联</button><button onClick={()=>setView('notes')}>打开角色备忘录</button>
      {view==='import' && <MiuBackupImportModal appData={data} onClose={()=>setView('notes')} onCommit={async apply=>{setData(previous=>apply(previous));}} />}
      {view==='links' && <ChatAssociationWorkbench appData={data} onApply={setData} onClose={()=>setView('notes')} />}
      {view==='notes' && card && <RoleNotes notes={card.resourceNotes} requestDelete={(_,n,apply)=>apply()} onUpdate={apply=>setData(previous=>({...previous,cards:previous.cards.map(item=>item.id===card.id?{...item,resourceNotes:apply(item.resourceNotes || [])}:item)}))} />}
    </>;
  }
  load().then(initial=>createRoot(document.getElementById('root')).render(<App initial={initial}/>));
` }, bundle: true, write: false, minify: true, format: 'iife', define: { 'process.env.NODE_ENV': '"production"' } });
const server = http.createServer((req, res) => { res.setHeader('Content-Type', req.url === '/app.js' ? 'application/javascript' : 'text/html'); res.end(req.url === '/app.js' ? bundled.outputFiles[0].text : '<!doctype html><div id="root"></div><script src="/app.js"></script>'); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN || await puppeteer.executablePath(), headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'networkidle0' });
  const click = async label => {
    const handle = await page.evaluateHandle(label => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === label), label);
    assert.ok(handle.asElement(), `button ${label} exists`); await handle.asElement().click(); await handle.dispose();
  };
  const chooseZip = async () => { await page.$eval('[aria-label="选择 MIU 备份文件"]', input => { const transfer = new DataTransfer(); transfer.items.add(window.__file()); input.files = transfer.files; input.dispatchEvent(new Event('change', {bubbles:true})); }); await page.waitForFunction(()=>document.body.textContent.includes('预览完成')); };
  await chooseZip();
  assert.equal(await page.evaluate(()=>window.__data.cards.length), 0);
  assert.equal(await page.evaluate(()=>window.__keys().then(keys=>keys.length)), 0);
  await click('确认导入所选项目');
  await page.waitForFunction(()=>window.__data.cards.length===2);
  const summary = await page.evaluate(()=>({cards:window.__data.cards.map(card=>({id:card.id,source:card.miuImport.sourceId,group:card.group,notes:card.resourceNotes.length,persona:card.defaultUserPersonaId})),chat:window.__data.chatLogs[0],personas:window.__data.userPersonas.length,regex:window.__data.stRegexScripts.length}));
  const cardA = summary.cards.find(card=>card.source==='a'), cardB = summary.cards.find(card=>card.source==='b');
  assert.equal(cardA.group, 'MIU / 收藏 / 古风'); assert.equal(cardA.notes, 2); assert.ok(cardA.persona);
  assert.equal(summary.personas, 1); assert.equal(summary.regex, 2);
  assert.equal(summary.chat.sourceCardId, undefined); assert.equal(summary.chat.messages.length, 2); assert.deepEqual(summary.chat.messages[0].extra, {preserved:true});
  console.log('PASS MIU exporter-layout preview writes nothing, then imports nested folders, versions, companion resources, personas and original chat fields without guessing relationships');
  await click('关闭'); await click('打开 MIU 导入'); await chooseZip();
  const duplicateChoices = await page.$$eval('[aria-label^="导入策略"]', nodes=>nodes.map(node=>node.value));
  assert.ok(duplicateChoices.length===4 && duplicateChoices.every(value=>value==='skip'));
  await click('关闭'); await click('打开批量关联');
  await page.waitForSelector('[aria-label="聊天批量关联工作台"]');
  const targetSelector = '[aria-label^="关联目标"]';
  assert.equal(await page.$eval(targetSelector, node=>node.value), '');
  await page.click('[aria-label^="选择聊天"]'); await page.select(targetSelector, cardB.id); await click('确认关联已选聊天');
  await page.waitForFunction(id=>window.__data.chatLogs[0].sourceCardId===id, {}, cardB.id);
  await click('撤销上次操作'); await page.waitForFunction(()=>!window.__data.chatLogs[0].sourceCardId);
  await click('关闭');
  console.log('PASS repeated backups default to skip; ambiguous same-name cards require an explicit selection and batch association can be undone');
  await page.type('[aria-label="角色备忘录内容"]', '新附件备忘');
  await page.$eval('[aria-label="选择备忘录附件"]', input=>{const transfer=new DataTransfer();transfer.items.add(new File(['原始附件内容'], '我的原始文件.txt',{type:'text/plain'})); input.files=transfer.files; input.dispatchEvent(new Event('change',{bubbles:true}));});
  await page.waitForFunction(()=>window.__data.cards.find(card=>card.miuImport.sourceId==='a').resourceNotes.some(note=>note.text==='新附件备忘'));
  const exported = await page.evaluate(()=>window.__portable());
  const attachment = exported.resourceNotes.find(note=>note.text==='新附件备忘').attachments[0];
  assert.equal(attachment.name, '我的原始文件.txt'); assert.equal(Buffer.from(attachment.dataUrl.split(',')[1],'base64').toString(), '原始附件内容'); assert.equal(attachment.fileKey, undefined);
  const document = exported.resourceNotes.find(note=>note.text==='原版附件.doc').attachments[0];
  assert.equal(document.name, '原版附件.doc'); assert.ok(Buffer.from(document.dataUrl.split(',')[1], 'base64').toString().includes('原版文档字节'));
  const crossDevice = await page.evaluate(()=>window.__crossDevice());
  assert.equal(crossDevice.offloaded, true);
  assert.equal(Buffer.from(crossDevice.bytes.split(',')[1],'base64').toString(), '原始附件内容');
  assert.equal(exported.versions[0].data.rawData.data.description, '历史设定甲');
  assert.deepEqual(await page.evaluate(()=>window.__mergeCheck()), {merges:1,description:'保留的当前正文',versions:3,binding:true,duplicate:true,retry:true});
  assert.equal(await page.evaluate(()=>window.__cancelCheck()), true);
  await page.evaluate(()=>window.__persist()); await page.reload({waitUntil:'networkidle0'});
  await click('关闭');
  await page.waitForFunction(()=>window.__data.cards.length===2);
  const restored = await page.evaluate(()=>window.__portable());
  assert.ok(restored.resourceNotes.some(note=>note.text==='新附件备忘' && note.attachments[0].dataUrl));
  assert.deepEqual(errors, []);
  console.log('PASS original attachment names/bytes survive portable export and IndexedDB reload; multi-card merge preserves current body/bindings, save retry is idempotent, and cancellation cleans prepared files');
} finally { await browser?.close(); await new Promise(resolve=>server.close(resolve)); }
