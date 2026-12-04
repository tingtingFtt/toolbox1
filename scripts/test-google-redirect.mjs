import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer as createViteServer } from 'vite';
import puppeteer from 'puppeteer';
import { createGoogleAuthHandler } from '../google-backend/handler.mjs';
const scope='https://www.googleapis.com/auth/drive.appdata';
const env={GOOGLE_CLIENT_ID:'browser-client.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'backend-only-secret'};
let exchangeCalls=0,driveCalls=0,deny=false,popups=0;
const handler=createGoogleAuthHandler({env,passthrough:true,fetchImpl:async(url,init)=>{
 assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(init.body.get('client_secret'),'backend-only-secret');assert.ok(init.body.get('code_verifier'));exchangeCalls++;
 return Response.json({access_token:'redirect-test-access-token',expires_in:3600,token_type:'Bearer',scope});
}});
const vite=await createViteServer({define:{__GOOGLE_CLIENT_ID__:JSON.stringify('redirect-fixture.apps.googleusercontent.com')},server:{middlewareMode:true,hmr:false},appType:'spa'});
const server=http.createServer((req,res)=>handler(req,res,()=>vite.middlewares(req,res)));
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;env.GOOGLE_FRONTEND_URL=base+'/';env.GOOGLE_REDIRECT_URI=base+'/api/google-auth/callback';
let browser, page;
try {
 browser=await puppeteer.launch({executablePath:process.env.CHROME_BIN||await puppeteer.executablePath(),headless:true,args:['--no-sandbox']});
 page=await browser.newPage();await page.setViewport({width:1280,height:900});
 const errors=[],authUrls=[];page.on('pageerror',error=>errors.push(error.message));page.on('popup',()=>popups++);
 await page.setRequestInterception(true);
 page.on('request',async request=>{
  const url=new URL(request.url());
  if(url.origin==='https://accounts.google.com'&&url.pathname==='/o/oauth2/v2/auth'){
   authUrls.push(url.href);assert.equal(request.isNavigationRequest(),true);assert.equal(request.frame(),page.mainFrame());assert.equal(url.searchParams.get('response_type'),'code');assert.equal(url.searchParams.get('code_challenge_method'),'S256');assert.equal(url.searchParams.get('scope'),scope);
   const callback=new URL(url.searchParams.get('redirect_uri'));callback.searchParams.set('state',url.searchParams.get('state'));callback.searchParams.set(deny?'error':'code',deny?'access_denied':'mock-google-code');
   await request.respond({status:303,headers:{Location:callback.href},body:''});return;
  }
  if(url.origin==='https://www.googleapis.com'){
   if(request.method()==='OPTIONS'){await request.respond({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, POST, PUT, PATCH, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type'},body:''});return;}
   driveCalls++;assert.equal(request.headers().authorization,'Bearer redirect-test-access-token');await request.respond({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify({files:[]})});return;
  }
  if(url.protocol==='https:'&&url.origin!==new URL(base).origin){await request.abort();return;}
  await request.continue();
 });
 const clickText=async text=>{const handle=await page.evaluateHandle(text=>[...document.querySelectorAll('button')].find(button=>button.textContent.trim()===text),text);assert.ok(handle.asElement(),text);await handle.asElement().click();await handle.dispose().catch(()=>{});};
 await page.goto(base,{waitUntil:'networkidle0'});
 await page.waitForSelector('[data-design-id="header-menu-btn"]',{timeout:60000});await page.click('[data-design-id="header-menu-btn"]');await page.waitForFunction(()=>document.querySelector('[data-design-id="app-sidebar"]').getBoundingClientRect().left>=0);await page.click('[data-design-id="sidebar-settings-btn"]');await page.waitForSelector('[data-design-id="settings-tab-cloud_sync"]',{visible:true});await page.click('[data-design-id="settings-tab-cloud_sync"]');await clickText('Google Drive');
 await page.waitForSelector('[aria-label="Google Drive 连接"]');
 assert.equal(await page.$eval('[aria-label="Google OAuth 客户端 ID"]',element=>element.value),'','client ID is not required in the normal login flow');assert.equal(await page.$eval('[aria-label="Google OAuth 客户端 ID"]',element=>element.closest('details').open),false);
 await page.click('[aria-label="Google Drive 连接"] > details > summary');await page.click('[aria-label="Google Drive 连接"] details details summary');await clickText('整页跳转登录（可选）');
 await page.waitForFunction(()=>document.querySelector('[aria-label="Google Drive 连接"]')?.textContent.includes('已连接（本次页面会话）'),{timeout:60000});
 assert.equal(page.url(),base+'/');assert.equal(authUrls.length,1);assert.equal(exchangeCalls,1);assert.equal(popups,0);
 await page.waitForFunction(()=>document.querySelector('[data-design-id="settings-tab-cloud_sync"]')?.getAttribute('data-active')==='true');
 const stored=await page.evaluate(()=>({local:JSON.stringify(localStorage),session:JSON.stringify(sessionStorage),config:JSON.parse(localStorage.getItem('tavern_vault_cloud_sync_config'))}));
 assert.equal(stored.config.googleDrive.clientId,'browser-client.apps.googleusercontent.com');assert.ok(!stored.local.includes('redirect-test-access-token')&&!stored.local.includes('backend-only-secret'));assert.ok(!stored.session.includes('toolbox_google_redirect'));assert.ok(driveCalls>0);
 deny=true;await page.click('[aria-label="Google Drive 连接"] > details > summary');await page.click('[aria-label="Google Drive 连接"] details details summary');await clickText('整页跳转登录（可选）');await page.waitForFunction(()=>document.querySelector('[aria-label="Google Drive 连接"]')?.textContent.includes('已取消 Google 授权'),{timeout:60000});assert.equal(exchangeCalls,1);assert.equal(popups,0);assert.equal(page.url(),base+'/');
 // A forged fragment must not call the exchange endpoint, and is cleared before rendering.
 await page.goto(base+'/#google_drive_login=1&state=wrong&ticket=wrong',{waitUntil:'networkidle0'});
 // Hash-only navigation uses the current document; reload to exercise the actual startup callback.
 await page.reload({waitUntil:'networkidle0'});await page.waitForFunction(()=>document.querySelector('[aria-label="Google Drive 连接"]')?.textContent.includes('未找到本次登录记录'),{timeout:60000});assert.equal(exchangeCalls,1);assert.equal(page.url(),base+'/');
 assert.deepEqual(errors,[]);
 console.log('PASS real App: one-click full-page Google redirect, PKCE callback, automatic cloud-tab return, memory-only token, Drive authorization header, denied consent and forged callback rejection; no popup.');
} catch (error) { console.error(error, await page?.evaluate(() => ({url:location.href,text:document.querySelector('[aria-label="Google Drive 连接"]')?.textContent}))); throw error; } finally {if(browser)await browser.close();await vite.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
