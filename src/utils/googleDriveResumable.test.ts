import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DRIVE_CHUNK_SIZE, DriveRequestError, DriveUploadStore, PendingDriveUpload, receivedOffset, uploadResumable} from './googleDriveResumable';
function service() {
  const saved = new Map<string,PendingDriveUpload>(); const store:DriveUploadStore={async load(key){return saved.get(key);},async save(key,value){saved.set(key,value);},async remove(key){saved.delete(key);}};
  let count=0,received=new Uint8Array(),complete=false,offline=false,dropOnce=false,expired=false;
  const ranges:string[]=[],probes:string[]=[];
  const request = async (_url:string, init:RequestInit) => {
    const range=new Headers(init.headers).get('Content-Range')!;
    if (offline) throw new TypeError('network down');
    if (expired) return new Response(null,{status:404});
    if (range.startsWith('bytes */')) {probes.push(range); return complete ? Response.json({id:'done'}) : new Response(null,{status:308,headers:received.length?{Range:`bytes=0-${received.length-1}`}:{}});}
    ranges.push(range); const match=/bytes (\d+)-(\d+)\/(\d+)/.exec(range)!;
    const start=Number(match[1]), total=Number(match[3]),part=new Uint8Array(await (init.body as Blob).arrayBuffer());
    assert.equal(start,received.length,'never resend acknowledged bytes');
    const all=new Uint8Array(start+part.length); all.set(received); all.set(part,start); received=all; complete=received.length===total;
    if(dropOnce){dropOnce=false;throw new TypeError('response lost after commit');}
    return complete?Response.json({id:'done'}):new Response(null,{status:308,headers:{Range:`bytes=0-${received.length-1}`}});
  };
  return {saved,store,ranges,probes,request,create:async()=>{count++;received=new Uint8Array();complete=false;expired=false;return 'https://www.googleapis.com/session/'+count;}, wait:async()=>{},get count(){return count;},get bytes(){return received;},offline:(value:boolean)=>{offline=value;},drop:()=>{dropOnce=true;},expire:()=>{expired=true;}};
}
test('chunked upload probes after a lost response and sends only remaining bytes',async()=>{
  const s=service(), bytes=new Uint8Array(DRIVE_CHUNK_SIZE*2+123).fill(37);s.drop();
  await uploadResumable({key:'one',blob:new Blob([bytes]),mimeType:'application/json',...s});
  assert.equal(s.ranges.length,3);assert.equal(s.probes.length,1);assert.deepEqual(s.bytes,bytes);assert.equal(s.saved.size,0);
});
test('failed uploads retain exact ciphertext, resume after reload and reject different encryption keys',async()=>{
  const s=service(),old=new Blob(['original-ciphertext']);s.offline(true);
  const resume={contentId:'same-plaintext',verificationTag:'old-password-probe',verifyTag:async(tag:string)=>tag==='old-password-probe'};
  await assert.rejects(uploadResumable({key:'two',blob:old,mimeType:'json',resume,...s}),/network down/);
  assert.equal(s.saved.size,1);s.offline(false);
  await uploadResumable({key:'two',blob:new Blob(['new-randomized-ciphertext']),mimeType:'json',resume,...s});
  assert.equal(new TextDecoder().decode(s.bytes),'original-ciphertext'); assert.equal(s.count,1);
  s.offline(true);await assert.rejects(uploadResumable({key:'three',blob:old,mimeType:'json',resume,...s}));s.offline(false);
  await uploadResumable({key:'three',blob:new Blob(['different-key-ciphertext']),mimeType:'json',resume:{...resume,verifyTag:async()=>false},...s});
  assert.equal(new TextDecoder().decode(s.bytes),'different-key-ciphertext');assert.equal(s.count,3);
});
test('expired session restarts safely; invalid ranges and permanent errors do not loop',async()=>{
  const s=service(),blob=new Blob(['body']);s.offline(true);await assert.rejects(uploadResumable({key:'four',blob,mimeType:'json',...s}));s.offline(false);s.expire();
  await uploadResumable({key:'four',blob,mimeType:'json',...s}); assert.equal(s.count,2);
  assert.throws(()=>receivedOffset(new Response(null,{status:308,headers:{Range:'bytes=0-999'}}),10),/位置无效/);
  let calls=0;await assert.rejects(uploadResumable({key:'permanent',blob,mimeType:'json',...s,request:async()=>{calls++;throw new DriveRequestError('denied',403);}}),/denied/);assert.equal(calls,1);
});

test('snapshot object names reuse identical content but separate changed content and encryption keys', async()=>{
  const {deriveCloudObjectNameKey,immutableCloudObjectPath}=await import('./cryptoEngine');
  const firstKey=await deriveCloudObjectNameKey('first-password'),secondKey=await deriveCloudObjectNameKey('second-password');
  const first=await immutableCloudObjectPath('cards/logical-id.card.enc','plain-content-hash',firstKey);
  assert.equal(await immutableCloudObjectPath('cards/logical-id.card.enc','plain-content-hash',firstKey),first);
  assert.notEqual(await immutableCloudObjectPath('cards/logical-id.card.enc','changed-content-hash',firstKey),first);
  assert.notEqual(await immutableCloudObjectPath('cards/logical-id.card.enc','plain-content-hash',secondKey),first);
  assert.ok(!first.includes('logical-id')&&!first.includes('plain-content-hash'));
});
