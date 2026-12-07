import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer as createViteServer } from 'vite';
import puppeteer from 'puppeteer';
const entry = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {TavernSettingsPanel} from '/src/components/settings/TavernSettingsPanel.tsx';
import {testSillyTavernConnection} from '/src/utils/tavernConnection.ts';
import {pushCardToSillyTavern} from '/src/utils/tavernTransfer.ts';
import {storeCardBody,storeCardAsset,hydrateCard} from '/src/utils/largeCardStore.ts';
import '/src/index.css';
const native=window.fetch.bind(window);window.mode='ok';window.failBook=true;window.calls=[];
window.fetch=async(input,init={})=>{
 const url=new URL(input,location.href);if(url.hostname==='127.0.0.1')return native(input,init);
 window.calls.push({host:url.host,path:url.pathname,method:init.method||'GET',credentials:init.credentials,csrf:new Headers(init.headers).get('x-csrf-token'),fields:init.body instanceof FormData?[...init.body.keys()]:[],name:init.body instanceof FormData?init.body.get('avatar')?.name:null});
 const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
 if(window.mode==='opaque'){if(init.mode==='no-cors')return {type:'opaque',ok:false,status:0};throw new TypeError('Failed to fetch');}
 if(window.mode==='denied')return json({error:true},403);
 if(url.pathname==='/csrf-token')return json({token:'csrf-fixture'});
 if(url.pathname==='/api/characters/all'){if(window.mode==='html')return new Response('<html>login</html>');if(window.mode==='legacy')return json({},404);return json([{name:'远端角色',avatar:'remote.png'}]);}
 if(url.pathname==='/api/characters')return json([]);
 if(url.pathname==='/api/characters/import')return window.mode==='write-error'?json({error:true}):json({file_name:'copy.png'});
 if(url.pathname==='/api/worldinfo/import'){const name=init.body.get('avatar').name;return window.failBook&&name==='失败世界书.json'?json({error:true},500):json({name});}
 return json({},404);
};
const books=await Promise.all([{id:'w1',sourceCardId:'role',name:'成功世界书',entries:[{content:'one'}]},{id:'w2',sourceCardId:'role',name:'失败世界书',entries:[{content:'two'}]}].map(storeCardAsset));
const card=await storeCardBody({id:'role',name:'酒馆来源角色',source:'tavern',customTags:['酒馆'],rawData:{name:'酒馆来源角色',description:'原文'},coverImage:null,fileType:'json',boundWorldBooks:['w1','w2']});
const data={cards:[card],groups:['默认'],stWorldBooks:books};
localStorage.setItem('st_vault_tavern_url','https://tavern.test');
window.api={test:testSillyTavernConnection,push:pushCardToSillyTavern,hydrate:hydrateCard};window.data=data;window.card=card;
function App(){const [state,update]=React.useState(data);return React.createElement(TavernSettingsPanel,{appData:state,updateAppData:update,showToast:(text)=>window.toast=text},React.createElement('div',{id:'folder-archive-section'},'文件夹存档'));}
createRoot(document.getElementById('root')).render(React.createElement(App));window.ready=true;
`;
const vite = await createViteServer({ plugins: [{name:'tavern-fixture', resolveId(id){if(id==='/__tavern_fixture__.tsx')return id;}, load(id){if(id==='/__tavern_fixture__.tsx')return entry;}}], server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const server = http.createServer(async (req,res)=>{
 if(req.url!=='/audit')return vite.middlewares(req,res);
 res.setHeader('Content-Type','text/html');res.end(await vite.transformIndexHtml('/audit','<div id="root"></div><script type="module" src="/__tavern_fixture__.tsx"></script>'));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;const errors=[];
try {
 browser=await puppeteer.launch({executablePath:process.env.CHROME_BIN||await puppeteer.executablePath(),headless:true,args:['--no-sandbox'],protocolTimeout:60000});
 const page=await browser.newPage();page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE',e.message);});page.on('dialog',d=>d.accept());
 await page.goto('http://127.0.0.1:'+server.address().port+'/audit');await page.waitForFunction(()=>window.ready);
 const checks=await page.evaluate(async()=>{const results={};for(const mode of ['opaque','html','denied','legacy','ok']){window.mode=mode;results[mode]=await window.api.test('https://tavern.test');}return results;});
 assert.equal(checks.opaque.status,'reachable');assert.notEqual(checks.html.status,'connected');assert.equal(checks.denied.status,'error');assert.equal(checks.legacy.canRead,true);assert.equal(checks.ok.canRead,true);assert.equal(checks.ok.canWrite,false);
 assert.equal(await page.evaluate(()=>window.calls.some(x=>x.path.endsWith('/import'))),false);
 const first=await page.evaluate(()=>window.api.push('https://tavern.test',window.card,window.data));
 assert.equal(first.success,false);assert.equal(first.cardUploaded,true);assert.equal(first.resources.filter(x=>!x.success).length,1);
 const retry=await page.evaluate(async()=>{window.failBook=false;return window.api.push('https://tavern.test/',window.card,window.data);});
 assert.equal(retry.success,true);assert.equal(retry.resources.find(x=>x.id==='w1').skipped,true);
 const counts=await page.evaluate(()=>({cards:window.calls.filter(x=>x.path==='/api/characters/import').length,books:window.calls.filter(x=>x.path==='/api/worldinfo/import').map(x=>x.name)}));
 assert.equal(counts.cards,1);assert.deepEqual(counts.books,['成功世界书.json','失败世界书.json','失败世界书.json']);
 assert.equal((await page.evaluate(()=>window.api.push('https://tavern.test',window.card,window.data))).skipped,true);
 assert.equal((await page.evaluate(()=>window.api.push('https://other-tavern.test',window.card,window.data))).success,true);
 assert.equal((await page.evaluate(()=>window.api.push('https://tavern.test',window.card,window.data,'different-account'))).success,true);
 const changed=await page.evaluate(async()=>{const full=await window.api.hydrate(window.card);full.rawData.description='修改后的原文';return window.api.push('https://tavern.test',full,window.data);});assert.equal(changed.success,true);assert.notEqual(changed.skipped,true);
 assert.equal((await page.evaluate(()=>window.api.push('https://tavern.test',window.card,window.data,undefined,true))).skipped,false);
 const rejected=await page.evaluate(async()=>{window.mode='write-error';return window.api.push('https://bad-tavern.test',window.card,window.data);});assert.equal(rejected.cardUploaded,false);assert.equal(rejected.success,false);
 const writes=await page.evaluate(()=>window.calls.filter(x=>x.path.endsWith('/import')));assert.ok(writes.every(x=>x.credentials==='include'&&x.csrf==='csrf-fixture'&&x.fields.includes('avatar')));
 await page.evaluate(()=>window.mode='ok');
 const click=async text=>{const handle=await page.waitForFunction(text=>[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===text&&!x.disabled),{},text);await handle.asElement().click();};
 await click('测试连接');await page.waitForFunction(()=>document.querySelector('[aria-label="酒馆连接状态"]').textContent.includes('可读取'));
 await page.$eval('[aria-label="酒馆服务地址"]',input=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(input,'https://new-tavern.test');input.dispatchEvent(new Event('input',{bubbles:true}));});
 await page.waitForFunction(()=>document.querySelector('[aria-label="酒馆连接状态"]').textContent==='尚未检查');
 await click('选择发送');await page.waitForSelector('[data-design-id="push-tavern-card-item"]');
 assert.equal(await page.$eval('[data-design-id="push-tavern-card-item"]',e=>e.getAttribute('aria-disabled')),null);
 await page.setViewport({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.evaluate(()=>window.failBook=true);
 await page.click('[aria-label="忽略酒馆发送记录"]');await page.click('[data-design-id="push-tavern-card-item"]');
 await click('发送 / 重试未完成项');await page.waitForSelector('[aria-label="酒馆发送结果"]');
 assert.match(await page.$eval('[aria-label="酒馆发送结果"]',e=>e.textContent),/失败世界书/);
 assert.equal(await page.$eval('[aria-label="忽略酒馆发送记录"]',e=>e.checked),false);
 const uploadedBeforeRetry=await page.evaluate(()=>window.calls.filter(x=>x.host==='new-tavern.test'&&x.path==='/api/characters/import').length);
 await page.evaluate(()=>window.failBook=false);await click('发送 / 重试未完成项');
 await page.waitForFunction(()=>!document.querySelector('[data-design-id="push-tavern-modal-root"]'));
 assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.host==='new-tavern.test'&&x.path==='/api/characters/import').length),uploadedBeforeRetry);

 assert.deepEqual(errors,[]);console.log('PASS Tavern: actual readable probe, opaque/HTML/403 rejection, legacy fallback, CSRF/session credentials, partial companion retry, payload hydration, per-target/account receipts, edited source cards, force resend, JSON error rejection and settings/mobile UI.');
} finally {await browser?.close();await vite.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
