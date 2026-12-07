import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer as createViteServer } from 'vite';
import puppeteer from 'puppeteer';
const vite = await createViteServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const server = http.createServer((req, res) => {
 if (req.url === '/audit') {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<script type="module">
import {loadAppDataAsync,saveAppData,createSafeJsonBlob,getAppDataSaveError} from '/src/utils.ts';
import {subscribeAppDataUpdates,commitAppDataFields,readAppDataRevision} from '/src/utils/appDataCoordination.ts';
import {get,keys} from '/node_modules/idb-keyval/dist/index.js';
window.api={load:loadAppDataAsync,save:saveAppData,export:createSafeJsonBlob,error:getAppDataSaveError,commit:commitAppDataFields,revision:readAppDataRevision,get,keys};
window.messages=0;subscribeAppDataUpdates(()=>window.messages++);window.base=await loadAppDataAsync();window.ready=true;
</script>`);
 } else vite.middlewares(req, res);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = 'http://127.0.0.1:' + server.address().port + '/audit'; let browser;
const errors = [];
const open = async (context, fallback = false, legacy = false) => {
 const page = await context.newPage();page.on('pageerror', e => errors.push(e.message));
 if (fallback) await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'locks', {value: undefined, configurable: true}));
 if (legacy) await page.evaluateOnNewDocument(() => localStorage.setItem('tavern_vault_data_v1', JSON.stringify({cards:[],groups:['旧分组'],customOverrides:{audit:{color:'red'}},userPersonaTags:['旧人设标签'],backgroundImageTags:['旧背景标签'],cardCoverTags:['旧封面标签']})));
 await page.goto(url);await page.waitForFunction(() => window.ready);return page;
};
try {
 browser = await puppeteer.launch({executablePath:process.env.CHROME_BIN || await puppeteer.executablePath(),headless:true,args:['--no-sandbox'],protocolTimeout:45000});
 const context = await browser.createBrowserContext(), a = await open(context, false, true);
 const restored = await a.evaluate(() => ({overrides:window.base.customOverrides,tags:window.base.userPersonaTags,groups:window.base.groups}));
 assert.deepEqual(restored,{overrides:{audit:{color:'red'}},tags:['旧人设标签'],groups:['旧分组']});
 assert.equal(await a.evaluate(() => window.api.save({...window.base,customOverrides:{audit:{color:'blue'}},userPersonaTags:['人设'],backgroundImageTags:['背景'],cardCoverTags:['封面']},true)),true);
 await a.reload();await a.waitForFunction(()=>window.ready);
 assert.deepEqual(await a.evaluate(()=>({styles:window.base.customOverrides,tags:[window.base.userPersonaTags,window.base.backgroundImageTags,window.base.cardCoverTags]})),{styles:{audit:{color:'blue'}},tags:[['人设'],['背景'],['封面']]});
 const b = await open(context);
 assert.equal(await a.evaluate(()=>window.api.save({...window.base,phoneLinks:[{id:'A',name:'A',url:'https://example.com/a',createdAt:1,updatedAt:1}]},true)),true);
 await b.waitForFunction(()=>window.messages>0);
 assert.equal(await b.evaluate(async()=>{window.attempt={...window.base,phoneLinks:[{id:'B',name:'B',url:'https://example.com/b',createdAt:2,updatedAt:2}]};return window.api.save(window.attempt,true);}),false);
 assert.match(await b.evaluate(()=>window.api.error()),/其他页面/);
 assert.ok((await b.evaluate(async()=>await(await window.api.export(window.attempt)).text())).includes('https://example.com/b'));
 assert.deepEqual(await a.evaluate(async()=>(await window.api.load()).phoneLinks.map(x=>x.id)),['A']);
 // An unrelated read must not accidentally make a dirty old snapshot eligible to overwrite newer data.
 await b.evaluate(()=>window.api.load());assert.equal(await b.evaluate(()=>window.api.save(window.attempt,true)),false);
 await b.evaluate(async()=>{window.base=await window.api.load();return window.api.save({...window.base,phoneLinks:[...window.base.phoneLinks,window.attempt.phoneLinks[0]]},true);});
 assert.deepEqual(await a.evaluate(async()=>(await window.api.load()).phoneLinks.map(x=>x.id)),['A','B']);
 // Multiple edits queued in one page are a valid continuation of its own successful commits.
 assert.deepEqual(await a.evaluate(async()=>{const base=await window.api.load();const first={...base,phoneLinks:[...base.phoneLinks,{id:'C',name:'C'}]};const second={...first,phoneLinks:[...first.phoneLinks,{id:'D',name:'D'}]};return Promise.all([window.api.save(first,true),window.api.save(second,true)]);}),[true,true]);
 assert.deepEqual(await b.evaluate(async()=>(await window.api.load()).phoneLinks.map(x=>x.id)),['A','B','C','D']);
 // A failed metadata publication cannot expose a partially updated collection or revision.
 const failed = await a.evaluate(async()=>{const base=await window.api.load(),revision=await window.api.revision();const original=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(value,key){if(key==='tavern_vault_data_v1::customOverrides')throw new DOMException('injected quota failure','QuotaExceededError');return original.call(this,value,key);};let saved;try{saved=await window.api.save({...base,phoneLinks:[{id:'failed'}],customOverrides:{audit:{color:'green'}}},true);}finally{IDBObjectStore.prototype.put=original;}const unchangedRevision=await window.api.revision();const loaded=await window.api.load();return{saved,revisionUnchanged:revision===unchangedRevision,ids:loaded.phoneLinks.map(x=>x.id),styles:loaded.customOverrides};});
 assert.deepEqual(failed,{saved:false,revisionUnchanged:true,ids:['A','B','C','D'],styles:{audit:{color:'blue'}}});
 // Compare-and-publish remains safe without Web Locks: exactly one competing writer can commit.
 const fallbackContext=await browser.createBrowserContext(), x=await open(fallbackContext,true),y=await open(fallbackContext,true);
 const results=await Promise.all([x,y].map((page,i)=>page.evaluate(i=>window.api.save({...window.base,phoneLinks:[{id:'winner-'+i}]},true),i)));
 assert.equal(results.filter(Boolean).length,1);assert.equal((await x.evaluate(async()=>(await window.api.load()).phoneLinks)).length,1);
 assert.deepEqual(errors,[]);console.log('PASS real Chromium/IndexedDB: legacy settings and tag round-trip, cross-tab notification, stale-save rejection, retained edits, dirty baseline isolation, queued saves, atomic failure rollback, and concurrent commits without Web Locks.');
} finally {await browser?.close();await vite.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
