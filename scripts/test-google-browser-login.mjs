import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer as createViteServer } from 'vite';
import puppeteer from 'puppeteer';
const siteId='site-preset.apps.googleusercontent.com',scope='https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/drive.file';
let backendCalls=0,driveCalls=0,scriptFailure=false;
let driveResponseSeen;const firstDriveResponse=new Promise(resolve=>{driveResponseSeen=resolve;});
async function waitForDriveResponse(){let timer;try{await Promise.race([firstDriveResponse,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Drive response was not received after login')),15000);})]);}finally{clearTimeout(timer);}}
const sdk=`window.__googleCalls=[];window.google={accounts:{oauth2:{initTokenClient(options){return{requestAccessToken(){
 window.__googleCalls.push({clientId:options.client_id,scope:options.scope,active:navigator.userActivation.isActive});
 if(window.__blockPopup){options.error_callback({type:'popup_failed_to_open'});return;}
 const popup=window.open('/__mock-google-authorize','google-mock','popup,width=440,height=600');
 if(!popup){options.error_callback({type:'popup_failed_to_open'});return;}
 const receive=event=>{if(event.source!==popup||event.origin!==location.origin||!event.data?.googleMock)return;window.removeEventListener('message',receive);if(event.data.deny)options.callback({error:'access_denied'});else options.callback({access_token:'browser-only-access-token',expires_in:3600,scope:'${scope}'});popup.close();};window.addEventListener('message',receive);
}};}}}};`;
const vite=await createViteServer({define:{__GOOGLE_CLIENT_ID__:JSON.stringify(siteId)},server:{middlewareMode:true,hmr:false},appType:'spa'});
const server=http.createServer((req,res)=>{
 if(req.url.startsWith('/api/')){backendCalls++;res.writeHead(503,{'Content-Type':'application/json'});res.end('{"error":"no backend exists"}');return;}
 if(req.url==='/__mock-google-authorize'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><button id="authorize" onclick="opener.postMessage({googleMock:true},location.origin)">选择账号并授权</button><button id="deny" onclick="opener.postMessage({googleMock:true,deny:true},location.origin)">取消</button>');return;}
 vite.middlewares(req,res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
let browser;
try{
 browser=await puppeteer.launch({executablePath:process.env.CHROME_BIN||await puppeteer.executablePath(),headless:true,args:['--no-sandbox']});
 const page=await browser.newPage();await page.setViewport({width:1280,height:900});const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.setRequestInterception(true);page.on('request',async request=>{
  const url=new URL(request.url());
  if(url.origin==='https://accounts.google.com'&&url.pathname==='/gsi/client'){await request.respond({status:scriptFailure?503:200,contentType:'application/javascript',headers:{'Cache-Control':'no-store'},body:scriptFailure?'':sdk});return;}
  if(url.origin==='https://www.googleapis.com'){
   if(request.method()==='OPTIONS'){await request.respond({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type'},body:''});return;}
   driveCalls++;assert.equal(request.headers().authorization,'Bearer browser-only-access-token');await request.respond({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:'{"files":[]}'});driveResponseSeen();return;
  }
  if(url.protocol==='https:'){await request.abort();return;}await request.continue();
 });
 const click=async text=>{const handle=await page.evaluateHandle(text=>[...document.querySelectorAll('button')].find(button=>button.textContent.trim()===text),text);assert.ok(handle.asElement(),text);await handle.asElement().click();await handle.dispose().catch(()=>{});};
 const openCloud=async()=>{await page.waitForSelector('[data-design-id="header-menu-btn"]');await page.click('[data-design-id="header-menu-btn"]');await page.waitForFunction(()=>document.querySelector('[data-design-id="app-sidebar"]').getBoundingClientRect().left>=0);await page.click('[data-design-id="sidebar-settings-btn"]');await page.waitForSelector('[data-design-id="settings-tab-cloud_sync"]',{visible:true});await page.click('[data-design-id="settings-tab-cloud_sync"]');await click('Google Drive');await page.waitForSelector('[aria-label="Google Drive 连接"]');};
 await page.goto(base,{waitUntil:'networkidle0'});await openCloud();
 await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Google 登录'&&!button.disabled));
 assert.equal(await page.$eval('[aria-label="Google OAuth 客户端 ID"]',element=>element.value),'','user has not entered any client ID');
 assert.equal(await page.$eval('[aria-label="Google OAuth 客户端 ID"]',element=>element.closest('details').open),false);
 const popupReady=new Promise(resolve=>page.once('popup',resolve));await click('Google 登录');const popup=await popupReady;await popup.waitForSelector('#authorize');await popup.click('#authorize');
 await page.waitForFunction(()=>document.querySelector('[aria-label="Google Drive 连接"]').textContent.includes('已连接（本次页面会话）'));
 await waitForDriveResponse();assert.equal(page.url(),base+'/');assert.equal(backendCalls,0);assert.ok(driveCalls>0);
 const call=await page.evaluate(()=>window.__googleCalls[0]);assert.deepEqual(call,{clientId:siteId,scope,active:true});
 const stored=await page.evaluate(()=>({local:JSON.stringify(localStorage),session:JSON.stringify(sessionStorage),id:JSON.parse(localStorage.getItem('tavern_vault_cloud_sync_config')).googleDrive.clientId}));assert.equal(stored.id,siteId);assert.ok(!stored.local.includes('browser-only-access-token')&&!stored.session.includes('browser-only-access-token'));
 const deniedPopup=new Promise(resolve=>page.once('popup',resolve));await click('切换 Google 账号');const denied=await deniedPopup;await denied.waitForSelector('#deny');await denied.click('#deny');await page.waitForFunction(()=>document.querySelector('[aria-label="Google Drive 连接"]').textContent.includes('已取消 Google 授权'));
 await page.evaluate(()=>{window.__blockPopup=true;});await click('Google 登录');await page.waitForFunction(()=>document.querySelector('[aria-label="Google Drive 连接"]').textContent.includes('请允许弹窗后重试'));assert.equal(backendCalls,0);
 scriptFailure=true;await page.reload({waitUntil:'networkidle0'});await openCloud();await page.waitForFunction(()=>document.querySelector('[aria-label="Google Drive 连接"]').textContent.includes('无法加载 Google 登录组件'));
 scriptFailure=false;await click('重新加载 Google 登录');await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Google 登录'&&!button.disabled));assert.equal(await page.evaluate(()=>window.__googleCalls.length),0);assert.equal(backendCalls,0);
 assert.deepEqual(errors,[]);
 console.log('PASS real static App with no backend: preset client ID, official popup invoked inside user activation, Drive connection, memory-only token, denied consent, blocked popup and SDK retry.');
}finally{if(browser)await browser.close();await vite.close();await new Promise(resolve=>server.close(resolve));}
