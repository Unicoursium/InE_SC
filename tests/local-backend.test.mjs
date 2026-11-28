import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalHandler,loadLocalEnv} from '../scripts/dev-local.mjs';

globalThis.document={querySelector(selector){return selector.includes('pcde-pages')?{content:'hardware'}:selector.includes('pcde-local-api')?{content:'1'}:null;}};
const {appFetch}=await import('../web/api-fetch.js');

test('local preview sends API calls to the local backend instead of the static stub',async()=>{
 const original=globalThis.fetch;const calls=[];globalThis.fetch=async input=>{calls.push(input);return Response.json({ok:true});};
 try{assert.deepEqual(await (await appFetch('/api/vets?q=x')).json(),{ok:true});assert.deepEqual(calls,['/api/vets?q=x']);}
 finally{globalThis.fetch=original;}
});

async function withServer(run){
 const root=await mkdtemp(join(tmpdir(),'pcde-local-'));let handler;
 const seen=[];
 const worker={async fetch(request,env){seen.push({url:request.url,headers:Object.fromEntries(request.headers),body:await request.text(),env});return Response.json({ok:true},{headers:{'Set-Cookie':'session=1'}});}};
 const server=http.createServer((req,res)=>handler(req,res));
 await new Promise(done=>server.listen(0,'127.0.0.1',done));
 const port=server.address().port;
 try{
  await writeFile(join(root,'index.html'),'<head>\n  <meta name="pcde-pages" content="hardware"></head>');
  await writeFile(join(root,'.env'),'secret');
  handler=createLocalHandler({output:root,env:{OPENAI_API_KEY:'test-key'},worker,port});
  await run({base:`http://127.0.0.1:${port}`,port,seen});
 }finally{server.closeAllConnections();await new Promise(done=>server.close(done));await rm(root,{recursive:true,force:true});}
}

test('local backend replaces client identity, drops cookies and keeps the key server-side',async()=>{
 await withServer(async({base,seen})=>{
  const response=await fetch(`${base}/api/chat`,{method:'POST',headers:{'Content-Type':'application/json','oai-authenticated-user-id':'attacker','Cookie':'__Host-pawprint_session=test.x','X-Pawprint-Test-Mode':'1'},body:'{"a":1}'});
  assert.equal(response.status,200);assert.equal(response.headers.get('set-cookie'),null);
  const [call]=seen;
  assert.equal(call.headers['oai-authenticated-user-id'],'local-owner');assert.ok(call.headers['oai-authenticated-user-email']);
  assert.equal(call.headers.cookie,undefined);assert.equal(call.headers['x-pawprint-test-mode'],undefined);
  assert.equal(call.body,'{"a":1}');assert.equal(call.env.OPENAI_API_KEY,'test-key');
  assert.ok(!JSON.stringify(await response.json()).includes('test-key'));
 });
});

test('local backend refuses foreign Host names and hidden files, and marks the page as local',async()=>{
 await withServer(async({base,port,seen})=>{
  const foreign=await new Promise((done,fail)=>http.get({host:'127.0.0.1',port,path:'/api/capabilities',headers:{Host:'evil.example'}},res=>{res.resume();done(res.statusCode);}).on('error',fail));
  assert.equal(foreign,421);assert.equal(seen.length,0);
  assert.equal((await fetch(`${base}/InE_SC/.env`)).status,404);
  const html=await (await fetch(`${base}/InE_SC/`)).text();
  assert.match(html,/name="pcde-pages" content="hardware"/);assert.match(html,/name="pcde-local-api" content="1"/);
 });
});

test('local env loader passes only the OpenAI settings',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pcde-env-'));
 try{
  await writeFile(join(root,'.env'),'OPENAI_API_KEY= abc \nOPENAI_CHAT_MODEL=\nSTRIPE_SECRET_KEY=nope\nAUTH_SECRET=nope\n');
  assert.deepEqual(loadLocalEnv(join(root,'.env')),{OPENAI_API_KEY:'abc'});
  assert.deepEqual(loadLocalEnv(join(root,'missing')),{});
 }finally{await rm(root,{recursive:true,force:true});}
});
