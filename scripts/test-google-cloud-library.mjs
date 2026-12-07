import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';
// A stateful Drive transport fixture; the application still runs its real ZIP, IDB and merge code.
const testSource = await readFile('src/utils/googleCloudLibrary.test.ts', 'utf8');
const fixture = testSource.slice(testSource.indexOf('function fakeDrive()'), testSource.indexOf("\ntest('visible"));
const result = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
import React, {useState} from 'react'; import {createRoot} from 'react-dom/client';
import {GoogleCloudLibraryPanel} from './src/components/settings/GoogleCloudLibraryPanel';
import {GoogleCloudLibrary} from './src/utils/googleCloudLibrary';
import {acceptGoogleDriveToken,GOOGLE_DRIVE_SCOPE,GOOGLE_LIBRARY_SCOPE} from './src/utils/googleDriveAuth';
import {storeCardBody,hydrateCard} from './src/utils/largeCardStore';
import {storeRoleAttachments} from './src/utils/roleAttachments';
import {writeCollection,readCollection} from './src/utils/recordPersistence';
import {get,set} from 'idb-keyval';
const assert={ok:(value,message)=>{if(!value)throw Error(message);},equal:(a,b)=>{if(a!==b)throw Error('fixture '+a+' != '+b);}};
${fixture}
const drive=fakeDrive();window.fetch=drive.fetch;window.__drive=drive;
acceptGoogleDriveToken('browser-client','token-A',3600,GOOGLE_DRIVE_SCOPE+' '+GOOGLE_LIBRARY_SCOPE);
const config={clientId:'browser-client',rootPath:'toolbox1'};
window.__config=config;
const attachments=await storeRoleAttachments([new File(['original-document-bytes'],'原文档.doc',{type:'application/msword'})]);
await set('tavern_import_file:original',new File(['original-png-bytes'],'原始卡面.png',{type:'image/png'}));
const card=await storeCardBody({id:'card-A',name:'跨设备角色',fileName:'原卡.json',fileType:'json',version:'v2',author:'作者',authorManual:false,group:'一级 / 二级',rawData:{data:{description:'完整正文'}},coverImage:'data:image/png;base64,YQ==',boundWorldBooks:['wb'],defaultUserPersonaId:'persona',resourceNotes:[{id:'note',text:'备忘录',createdAt:1,updatedAt:1,attachments}],versions:[{versionId:'v1',versionNumber:1,updatedAt:1,data:{rawData:{data:{description:'历史正文'}},coverImage:'data:image/png;base64,Yg=='}}],importInfo:{hash:'original',recordId:'record'}});
const initial={cards:[card],groups:['一级 / 二级','空分类'],stWorldBooks:[{id:'wb',name:'世界书',entries:[{content:'关联资源正文'}]}],userPersonas:[{id:'persona',name:'测试人设',category:'测试',fileData:'data:image/png;base64,Yw=='}],chatLogs:[{id:'chat',title:'聊天',sourceCardId:'card-A',userPersonaId:'persona',messages:[{mes:'完整聊天记录'}]}]};
function App(){const [data,update]=useState(initial);window.__data=data;window.__clear=()=>update({cards:[],groups:[]});window.__set=update;
window.__persist=async()=>{await writeCollection('cloud-browser-cards','cards',data.cards);const stored=await readCollection('cards',await get('cloud-browser-cards'));const full=await hydrateCard(stored[0]);return{full,attachment:await(await get(full.resourceNotes[0].attachments[0].fileKey)).text(),original:await(await get(full.fileKey)).text()};};
return <GoogleCloudLibraryPanel appData={data} updateAppData={update} config={config}/>;}
createRoot(document.getElementById('root')).render(<App/>);
` }, bundle: true, write: false, format: 'esm', minify: true, define: { 'process.env.NODE_ENV': '"production"' } });
const server = http.createServer((req,res)=>{res.setHeader('Content-Type', req.url==='/app.js'?'application/javascript':'text/html');res.end(req.url==='/app.js'?result.outputFiles[0].text:'<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/app.js"></script></html>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser, page;const errors=[];
try {
 browser=await puppeteer.launch({executablePath:process.env.CHROME_BIN||await puppeteer.executablePath(),headless:true,args:['--no-sandbox'],protocolTimeout:45000});
 page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',dialog=>dialog.accept());
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('section[aria-label="Google 云端卡库"]');
 async function click(text){await page.bringToFront();const button=await page.waitForFunction(text=>Array.from(document.querySelectorAll('button')).find(x=>x.textContent===text&&!x.disabled),{},text);await button.asElement().click();}
 await click('同步全部');await page.waitForFunction(()=>document.querySelector('[role="status"]')?.textContent.includes('失败 0'));
 const writes=await page.evaluate(()=>window.__drive.writes());assert.equal(writes,3);
 await click('同步全部');await page.waitForFunction(()=>document.querySelector('[role="status"]')?.textContent.includes('一致跳过 3'));assert.equal(await page.evaluate(()=>window.__drive.writes()),writes);
 await click('刷新列表');await page.waitForSelector('input[aria-label="选择云端 跨设备角色"]');
 await page.evaluate(()=>window.__clear());await page.click('input[aria-label="选择云端 跨设备角色"]');await click('下载合并');await page.waitForFunction(()=>window.__data.cards.length===1);
 const restored=await page.evaluate(()=>window.__persist());assert.equal(restored.full.rawData.data.description,'完整正文');assert.equal(restored.full.versions[0].data.rawData.data.description,'历史正文');assert.equal(restored.attachment,'original-document-bytes');assert.equal(restored.original,'original-png-bytes');
 assert.equal(await page.evaluate(()=>window.__data.stWorldBooks[0].entries[0].content),'关联资源正文');assert.equal(await page.evaluate(()=>window.__data.chatLogs[0].messages[0].mes),'完整聊天记录');
 await page.waitForFunction(()=>!document.querySelector('input[aria-label="开启 Google 每30分钟自动同步"]').matches(':disabled'));await page.click('input[aria-label="开启 Google 每30分钟自动同步"]');await page.waitForFunction(()=>JSON.parse(localStorage.getItem('toolbox1_google_cloud_auto:v1'))?.enabled);
 assert.ok(!(await page.evaluate(()=>JSON.stringify(localStorage))).includes('token-A'));
 await click('备份 ZIP');await page.waitForFunction(()=>document.querySelector('[role="status"]')?.textContent==='ZIP 资料备份完成');
 await click('刷新列表');await page.waitForFunction(()=>document.querySelector('[role="status"]')?.textContent.includes('已加载'));
 await click('备份 ZIP');await page.waitForFunction(()=>document.querySelector('[role="status"]')?.textContent==='ZIP 资料备份完成');
 await click('刷新列表');await page.waitForFunction(()=>document.querySelector('[role="status"]')?.textContent.includes('已加载'));
 await click('ZIP 备份');
 const backupBoxes=await page.$$('input[aria-label^="选择云端 "]');assert.equal(backupBoxes.length,2);
 await backupBoxes[0].click();await backupBoxes[1].click();
 const beforeBlockedRestore=await page.evaluate(()=>JSON.stringify(window.__data));
 await click('下载合并');await page.waitForFunction(()=>document.querySelector('[role="status"]')?.textContent==='整库备份请一次只恢复一份');
 assert.equal(await page.evaluate(()=>JSON.stringify(window.__data)),beforeBlockedRestore);
 await page.setViewport({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.deepEqual(errors,[]);console.log('Google cloud browser: IDB originals/attachments/history round trip, bindings, incremental skips, ZIP and auto-sync controls passed');
} catch(error) {console.error(await page?.evaluate(()=>document.body.innerText));console.error(errors);throw error;} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
