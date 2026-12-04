import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createServer as createViteServer } from 'vite';
import puppeteer from 'puppeteer';
const config=JSON.parse(await readFile('firebase.config.json','utf8'));
const driveScope='https://www.googleapis.com/auth/drive.appdata';
let backendCalls=0, exchanges=0, driveCalls=0, firebaseError=false, denyScope=false, holdExchange=false, releaseExchange;
let selected='A';
let driveResponseSeen;const firstDriveResponse=new Promise(resolve=>{driveResponseSeen=resolve;});
async function waitForDriveResponse(){let timer;try{await Promise.race([firstDriveResponse,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Drive response was not received after login')),15000);})]);}finally{clearTimeout(timer);}}
const claims=uid=>Buffer.from(JSON.stringify({iss:`https://securetoken.google.com/${config.projectId}`,aud:config.projectId,sub:uid,user_id:uid,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+3600,auth_time:Math.floor(Date.now()/1000),firebase:{identities:{'google.com':[uid]},sign_in_provider:'google.com'}})).toString('base64url');
const idToken=uid=>'eyJhbGciOiJSUzI1NiJ9.'+claims(uid)+'.test-signature';
const user=letter=>({localId:'firebase-user-'+letter,email:`user-${letter.toLowerCase()}@example.com`,emailVerified:true,displayName:'User '+letter,providerUserInfo:[{providerId:'google.com',rawId:'google-'+letter,email:`user-${letter.toLowerCase()}@example.com`,displayName:'User '+letter}],createdAt:String(Date.now()),lastLoginAt:String(Date.now())});
const sdk=`window.__googleCalls=[];window.google={accounts:{oauth2:{initTokenClient(options){return{requestAccessToken(){window.__googleCalls.push({clientId:options.client_id,scope:options.scope,active:navigator.userActivation.isActive});const popup=window.open('/__mock-google-authorize','firebase-google-test','popup,width=440,height=500');if(!popup){options.error_callback({type:'popup_failed_to_open'});return;}const listener=event=>{if(event.source!==popup||event.origin!==location.origin||!event.data?.mockGoogle)return;window.removeEventListener('message',listener);options.callback({access_token:event.data.token,expires_in:3600,scope:event.data.scope});popup.close();};window.addEventListener('message',listener);}};}}}};`;
const vite=await createViteServer({server:{middlewareMode:true,hmr:false},appType:'spa'});
const server=http.createServer((req,res)=>{
 if(req.url.startsWith('/api/')){backendCalls++;res.writeHead(503).end();return;}
 if(req.url==='/__mock-google-authorize'){const response={mockGoogle:true,token:'google-drive-token-'+selected,scope:denyScope?'openid email profile':driveScope+' openid email profile'};res.setHeader('Content-Type','text/html');res.end('<!doctype html><button id="authorize">选择账号并授权</button><script>document.getElementById("authorize").onclick=()=>opener.postMessage('+JSON.stringify(response)+',location.origin);</script>');return;}
 vite.middlewares(req,res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
let browser, page, other;
const errors=[];
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Cache-Control':'no-store'};
async function instrument(page){page.on('pageerror',error=>errors.push(error.message));await page.setRequestInterception(true);page.on('request',async request=>{
 const url=new URL(request.url());
 if(url.origin==='https://accounts.google.com'&&url.pathname==='/gsi/client'){await request.respond({status:200,contentType:'application/javascript',body:sdk});return;}
 if(['https://identitytoolkit.googleapis.com','https://securetoken.googleapis.com','https://www.googleapis.com'].includes(url.origin)&&request.method()==='OPTIONS'){await request.respond({status:204,headers:cors,body:''});return;}
 if(url.origin==='https://identitytoolkit.googleapis.com'){
  assert.equal(url.searchParams.get('key'),config.apiKey);
  if(url.pathname.endsWith('accounts:signInWithIdp')){
   exchanges++;const body=JSON.parse(request.postData());const post=new URLSearchParams(body.postBody);assert.equal(post.get('providerId'),'google.com');const token=post.get('access_token');assert.match(token,/^google-drive-token-[AB]$/);const letter=token.slice(-1);
   if(holdExchange)await new Promise(resolve=>{releaseExchange=resolve;});
   if(firebaseError){await request.respond({status:400,contentType:'application/json',headers:cors,body:JSON.stringify({error:{code:400,message:'OPERATION_NOT_ALLOWED'}})});return;}
   await request.respond({status:200,contentType:'application/json',headers:cors,body:JSON.stringify({...user(letter),providerId:'google.com',idToken:idToken('firebase-user-'+letter),refreshToken:'firebase-refresh-'+letter,expiresIn:'3600',oauthAccessToken:token})});return;
  }
  if(url.pathname.endsWith('accounts:lookup')){const body=JSON.parse(request.postData());const payload=JSON.parse(Buffer.from(body.idToken.split('.')[1],'base64url'));const letter=payload.sub.slice(-1);await request.respond({status:200,contentType:'application/json',headers:cors,body:JSON.stringify({users:[user(letter)]})});return;}
  throw new Error('Unexpected Firebase request '+url.pathname);
 }
 if(url.origin==='https://www.googleapis.com'){driveCalls++;assert.match(request.headers().authorization,/^Bearer google-drive-token-[AB]$/);await request.respond({status:200,contentType:'application/json',headers:cors,body:'{"files":[]}'});driveResponseSeen();return;}
 if(url.protocol==='https:'){await request.abort();return;}await request.continue();
 });}
const click=async(page,text)=>{await page.bringToFront();const handle=await page.evaluateHandle(text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text),text);assert.ok(handle.asElement(),text);await handle.asElement().click();await handle.dispose().catch(()=>{});};
const waitText=(page,text)=>page.waitForFunction(text=>document.querySelector('[aria-label="Google Drive 连接"]')?.textContent.includes(text),{timeout:30000},text);
const openCloud=async page=>{await page.waitForSelector('[data-design-id="header-menu-btn"]',{timeout:60000});await page.click('[data-design-id="header-menu-btn"]');await page.waitForFunction(()=>document.querySelector('[data-design-id="app-sidebar"]').getBoundingClientRect().left>=0);await page.click('[data-design-id="sidebar-settings-btn"]');await page.waitForSelector('[data-design-id="settings-tab-cloud_sync"]',{visible:true});await page.click('[data-design-id="settings-tab-cloud_sync"]');await click(page,'Google Drive');await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>['Google 登录','连接 Google Drive','切换 Google 账号'].includes(b.textContent.trim())&&!b.disabled),{timeout:60000});};
async function authorize(page,label){const ready=new Promise(resolve=>page.once('popup',resolve));await click(page,label);const popup=await ready;await popup.waitForSelector('#authorize');await popup.click('#authorize');}
try{
 browser=await puppeteer.launch({executablePath:process.env.CHROME_BIN||await puppeteer.executablePath(),headless:true,protocolTimeout:45000,args:['--no-sandbox']});
 page=await browser.newPage();await page.setViewport({width:1280,height:900});await instrument(page);await page.goto(base,{waitUntil:'networkidle0'});await openCloud(page);
 await page.evaluate(()=>localStorage.setItem('firebase-local-data-sentinel','keep-local-library'));
 assert.equal(await page.$eval('[aria-label="Google OAuth 客户端 ID"]',e=>e.value),'');
 await authorize(page,'Google 登录');await waitText(page,'已连接（本次页面会话）');await waitText(page,'user-a@example.com');assert.equal(exchanges,1);await waitForDriveResponse();assert.ok(driveCalls>0);assert.equal(backendCalls,0);
 const call=await page.evaluate(()=>window.__googleCalls[0]);assert.equal(call.clientId,config.googleClientId);assert.equal(call.active,true);assert.ok(call.scope.includes(driveScope)&&call.scope.includes('openid')&&call.scope.includes('email')&&call.scope.includes('profile'));
 const storage=await page.evaluate(async()=>{const output={local:JSON.stringify(localStorage),session:JSON.stringify(sessionStorage),db:[]};for(const item of await indexedDB.databases()){const db=await new Promise((resolve,reject)=>{const request=indexedDB.open(item.name);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});for(const name of db.objectStoreNames){const values=await new Promise((resolve,reject)=>{const request=db.transaction(name).objectStore(name).getAll();request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});output.db.push(JSON.stringify(values));}db.close();}return JSON.stringify(output);});assert.ok(storage.includes('firebase-refresh-A'));assert.ok(!storage.includes('google-drive-token-A'),'Drive token must not persist anywhere');
 await page.reload({waitUntil:'networkidle0'});await openCloud(page);await waitText(page,'user-a@example.com');await waitText(page,'Drive 未连接或授权已过期');assert.equal(await page.evaluate(()=>window.__googleCalls.length),0);assert.equal(exchanges,1);
 firebaseError=true;await authorize(page,'连接 Google Drive');await waitText(page,'Firebase 尚未启用 Google 登录');assert.equal(exchanges,2);firebaseError=false;
 denyScope=true;await authorize(page,'连接 Google Drive');await waitText(page,'有效的 Drive 应用数据权限');assert.equal(exchanges,2);denyScope=false;
 selected='B';await authorize(page,'连接 Google Drive');await waitText(page,'user-b@example.com');await waitText(page,'已连接（本次页面会话）');
 other=await browser.newPage();await other.setViewport({width:1280,height:900});await instrument(other);await other.goto(base,{waitUntil:'networkidle0'});await openCloud(other);await waitText(other,'user-b@example.com');
 selected='A';await authorize(other,'连接 Google Drive');await waitText(other,'已连接（本次页面会话）');assert.equal(await page.evaluate(async()=>(await import('/src/utils/googleDriveAuth.ts')).isGoogleDriveConnected('')),false,'cross-tab epoch invalidates Drive before identity polling');await page.bringToFront();await page.reload({waitUntil:'networkidle0'});await openCloud(page);await waitText(page,'user-a@example.com');await waitText(page,'Drive 未连接或授权已过期');
 await click(other,'退出账号');await waitText(other,'已退出本站账号');await page.waitForFunction(()=>!document.querySelector('[aria-label="Firebase 账号"]').textContent.includes('本站账号已登录'));assert.equal(await page.evaluate(()=>localStorage.getItem('firebase-local-data-sentinel')),'keep-local-library');
 holdExchange=true;await authorize(page,'Google 登录');await new Promise((resolve,reject)=>{const started=Date.now();const check=()=>releaseExchange?resolve():Date.now()-started>30000?reject(new Error('Firebase exchange did not start')):setTimeout(check,50);check();});
 await page.evaluate(async()=>{const auth=await import('/src/utils/googleDriveAuth.ts');auth.disconnectGoogleDrive();});releaseExchange();holdExchange=false;await page.evaluate(async()=>{await (await import('/src/utils/firebaseAccount.ts')).waitForFirebaseAccountIdle();});
 await waitText(page,'Google 登录已取消');await page.waitForFunction(()=>!document.querySelector('[aria-label="Firebase 账号"]').textContent.includes('本站账号已登录'));await page.reload({waitUntil:'networkidle0'});await openCloud(page);assert.ok(!(await page.$eval('[aria-label="Firebase 账号"]',e=>e.textContent)).includes('本站账号已登录'));
 assert.equal(backendCalls,0);assert.deepEqual(errors,[]);
 console.log('PASS real Firebase SDK + static App: same Google credential for Firebase and Drive, persistent identity without persisted Drive token, reload, Firebase rejection, missing scope, cross-tab account switch/logout, late cancellation rollback and preserved local library. Google/Firebase REST responses are simulated.');
}catch(error){for(const item of [page,other])if(item&&!item.isClosed())console.error('Firebase test state',await item.evaluate(async()=>({visibility:document.visibilityState,text:document.querySelector('[aria-label="Google Drive 连接"]')?.textContent,account:(await import('/src/utils/firebaseAccount.ts')).getFirebaseAccountState()})).catch(()=>null));throw error;}finally{if(browser)await browser.close();await vite.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
