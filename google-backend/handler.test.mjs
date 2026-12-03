import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { createGoogleAuthHandler } from './handler.mjs';
const SCOPE='https://www.googleapis.com/auth/drive.appdata';
async function fixture(options={}) {
 const env={GOOGLE_CLIENT_ID:'test-client.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'server-only-secret',GOOGLE_FRONTEND_URL:'https://toolbox.example/toolbox1/',...options.env};
 let clock=Date.now(),calls=0;
 const handler=createGoogleAuthHandler({env,now:()=>clock,fetchImpl:async(url,init)=>{calls++;assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(init.body.get('client_secret'),'server-only-secret');assert.equal(init.body.get('grant_type'),'authorization_code');assert.ok(init.body.get('code_verifier'));return options.response?options.response():Response.json({access_token:'access-token-for-test',token_type:'Bearer',expires_in:3600,scope:SCOPE,refresh_token:'never-expose-this'});}});
 const server=createServer(handler);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;env.GOOGLE_REDIRECT_URI=base+'/api/google-auth/callback';
 const post=(route,body,origin='https://toolbox.example')=>fetch(base+'/api/google-auth/'+route,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const start=async()=>{const nonce=randomBytes(32).toString('base64url'),verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');const res=await post('start',{nonce,challenge});assert.equal(res.status,200);const auth=new URL((await res.json()).authorizationUrl);return {nonce,verifier,auth};};
 const callback=async(auth,extra='code=google-authorization-code')=>fetch(base+'/api/google-auth/callback?state='+auth.searchParams.get('state')+'&'+extra,{redirect:'manual'});
 return{env,base,post,start,callback,get calls(){return calls;},advance:ms=>{clock+=ms;},close:()=>new Promise(resolve=>server.close(resolve))};
}
test('authorization-code redirect binds PKCE, scopes, state and fixed return URL; exchanges once without exposing secrets',async()=>{
 const f=await fixture();try{
 const config=await(await fetch(f.base+'/api/google-auth/config')).json();assert.equal(config.clientId,f.env.GOOGLE_CLIENT_ID);assert.ok(!JSON.stringify(config).includes('secret'));
 const {nonce,verifier,auth}=await f.start();assert.equal(auth.origin,'https://accounts.google.com');assert.equal(auth.searchParams.get('response_type'),'code');assert.equal(auth.searchParams.get('scope'),SCOPE);assert.equal(auth.searchParams.get('code_challenge_method'),'S256');assert.equal(auth.searchParams.get('redirect_uri'),f.env.GOOGLE_REDIRECT_URI);
 const callback=await f.callback(auth);assert.equal(callback.status,303);assert.equal(callback.headers.get('Referrer-Policy'),'no-referrer');
 const returned=new URL(callback.headers.get('Location')),fragment=new URLSearchParams(returned.hash.slice(1));assert.equal(returned.origin,'https://toolbox.example');assert.equal(returned.pathname,'/toolbox1/');assert.equal(fragment.get('state'),nonce);assert.ok(!returned.href.includes('google-authorization-code')&&!returned.href.includes('access_token'));
 const body={ticket:fragment.get('ticket'),nonce,verifier};const exchange=await f.post('exchange',body);assert.equal(exchange.status,200);assert.equal(exchange.headers.get('Cache-Control'),'no-store');assert.equal(exchange.headers.get('Access-Control-Allow-Origin'),'https://toolbox.example');const token=await exchange.json();assert.equal(token.accessToken,'access-token-for-test');assert.ok(!JSON.stringify(token).includes('server-only-secret')&&!JSON.stringify(token).includes('never-expose-this'));
 assert.equal((await f.post('exchange',body)).status,400);assert.equal(f.calls,1);
 }finally{await f.close();}
});
test('wrong verifier, wrong nonce and hostile origins cannot redeem or consume a valid ticket',async()=>{
 const f=await fixture();try{const {nonce,verifier,auth}=await f.start();const callback=await f.callback(auth),fragment=new URLSearchParams(new URL(callback.headers.get('Location')).hash.slice(1));const body={ticket:fragment.get('ticket'),nonce,verifier};
 assert.equal((await f.post('exchange',{...body,verifier:'B'.repeat(43)})).status,400);assert.equal((await f.post('exchange',{...body,nonce:'C'.repeat(43)})).status,400);assert.equal((await f.post('exchange',body,'https://evil.example')).status,403);assert.equal((await f.post('exchange',body)).status,200);assert.equal(f.calls,1);
 }finally{await f.close();}
});
test('cancelled, expired, repeated and unknown callbacks never expose a token or call Google exchange',async()=>{
 const f=await fixture();try{let {nonce,auth}=await f.start();const denied=await f.callback(auth,'error=access_denied'),data=new URLSearchParams(new URL(denied.headers.get('Location')).hash.slice(1));assert.equal(data.get('error'),'access_denied');assert.equal(data.get('state'),nonce);
 const replay=await f.callback(auth);assert.equal(new URLSearchParams(new URL(replay.headers.get('Location')).hash.slice(1)).get('error'),'invalid_state');
 ({auth}=await f.start());f.advance(11*60*1000);const expired=await f.callback(auth);assert.ok(expired.headers.get('Location').includes('invalid_state'));assert.equal(f.calls,0);
 }finally{await f.close();}
});
test('expired exchange tickets and provider failures are reported without returning raw provider data',async()=>{
 const f=await fixture({response:()=>Response.json({error:'invalid_grant',debug:'server-only-secret'},{status:400})});try{
 let attempt=await f.start(),callback=await f.callback(attempt.auth),fragment=new URLSearchParams(new URL(callback.headers.get('Location')).hash.slice(1));f.advance(91000);assert.equal((await f.post('exchange',{ticket:fragment.get('ticket'),nonce:attempt.nonce,verifier:attempt.verifier})).status,400);assert.equal(f.calls,0);
 attempt=await f.start();callback=await f.callback(attempt.auth);fragment=new URLSearchParams(new URL(callback.headers.get('Location')).hash.slice(1));const denied=await f.post('exchange',{ticket:fragment.get('ticket'),nonce:attempt.nonce,verifier:attempt.verifier});assert.equal(denied.status,502);assert.ok(!(await denied.text()).includes('server-only-secret'));assert.equal(f.calls,1);
 }finally{await f.close();}
});
test('missing Drive scope is rejected and never creates a connected frontend session',async()=>{
 const f=await fixture({response:()=>Response.json({access_token:'token',token_type:'Bearer',expires_in:3600,scope:'openid'})});try{const {nonce,verifier,auth}=await f.start(),callback=await f.callback(auth),fragment=new URLSearchParams(new URL(callback.headers.get('Location')).hash.slice(1));assert.equal((await f.post('exchange',{ticket:fragment.get('ticket'),nonce,verifier})).status,403);}finally{await f.close();}
});
test('unconfigured services expose readiness only; malformed input and oversized bodies fail safely',async()=>{
 const f=await fixture({env:{GOOGLE_CLIENT_SECRET:''}});try{const config=await(await fetch(f.base+'/api/google-auth/config')).json();assert.deepEqual(config,{configured:false});assert.equal((await f.post('start',{})).status,503);}finally{await f.close();}
 const g=await fixture();try{assert.equal((await g.post('start',{nonce:['A'.repeat(43)],challenge:'B'.repeat(43)})).status,400);assert.equal((await g.post('start',{value:'x'.repeat(9000)})).status,413);const response=await g.post('start',{},'https://evil.example');assert.equal(response.status,403);assert.equal(response.headers.get('Access-Control-Allow-Origin'),null);}finally{await g.close();}
});
