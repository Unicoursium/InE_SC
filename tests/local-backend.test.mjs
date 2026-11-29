import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createLocalHandler,createLocalDatabase,createLocalMailbox,loadLocalEnv} from '../scripts/dev-local.mjs';
import {createWorker} from '../worker/index.js';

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

test('local backend drops forged identity headers, forwards cookies and keeps the key server-side',async()=>{
 await withServer(async({base,seen})=>{
  const response=await fetch(`${base}/api/chat`,{method:'POST',headers:{'Content-Type':'application/json','oai-authenticated-user-id':'attacker','oai-authenticated-user-email':'a@b.c','Cookie':'__Host-pawprint_session=abc'},body:'{"a":1}'});
  assert.equal(response.status,200);assert.deepEqual(response.headers.getSetCookie(),['session=1']);
  const [call]=seen;
  assert.equal(call.headers['oai-authenticated-user-id'],undefined);assert.equal(call.headers['oai-authenticated-user-email'],undefined);
  assert.equal(call.headers.cookie,'__Host-pawprint_session=abc');
  assert.equal(call.body,'{"a":1}');assert.equal(call.env.OPENAI_API_KEY,'test-key');
  assert.ok(!JSON.stringify(await response.json()).includes('test-key'));
 });
});

test('local accounts: sign up with a local verification code, then use AI only while signed in',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pcde-accounts-'));
 const openAICalls=[];
 const mailbox=createLocalMailbox(async(url,init)=>{openAICalls.push({url,auth:init.headers.Authorization});return Response.json({status:'completed',output:[{content:[{type:'output_text',text:'Hello from the test model'}]}]});});
 const db=createLocalDatabase(join(root,'app.sqlite3'),fileURLToPath(new URL('../drizzle',import.meta.url)));
 const env={OPENAI_API_KEY:'test-key',AUTH_DB:db,AUTH_SECRET:'s'.repeat(40),RESEND_API_KEY:'local-mailbox',AUTH_EMAIL_FROM:'PawPrint <local@localhost.invalid>'};
 let handler;const server=http.createServer((req,res)=>handler(req,res));
 await new Promise(done=>server.listen(0,'127.0.0.1',done));
 const port=server.address().port,base=`http://127.0.0.1:${port}`;
 handler=createLocalHandler({output:root,env,worker:createWorker({fetchImpl:mailbox.fetch}),port,mailbox,seeds:()=>({local_owner:{version:3,profile:{breed:'Dachshund'}}})});
 const post=(path,body,cookie)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:base,...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)});
 try{
  const status=await (await fetch(`${base}/api/auth/status`)).json();
  assert.equal(status.configured,true);assert.equal(status.session,null);
  assert.equal((await post('/api/chat',{messages:[{role:'user',content:'hi'}],context:{}})).status,401);
  const password=randomBytes(12).toString('hex');
  const started=await post('/api/auth/signup/start',{username:'local_owner',email:'owner@example.test',petName:'Biscuit',petBirthday:'2022-05-01',petSex:'female',password});
  assert.equal(started.status,200,JSON.stringify(await started.clone().json()));
  const challenge=await started.json(),code=mailbox.messages[0].text.match(/\b(\d{6})\b/)[1];
  assert.equal(mailbox.messages[0].to,'owner@example.test');
  assert.match(await (await fetch(`${base}/__local__/mail`)).text(),new RegExp(code));
  const verified=await post('/api/auth/signup/verify',{challengeId:challenge.challengeId??challenge.challenge?.id??challenge.id,code,remember:true});
  assert.equal(verified.status,200,JSON.stringify(await verified.clone().json()));
  const account=(await verified.json()).account;assert.equal(account.petName,'Biscuit');assert.notEqual(account.isTest,true);
  const cookie=verified.headers.getSetCookie().map(line=>line.split(';')[0]).join('; ');
  assert.match(cookie,/pawprint_session=/);
  const capabilities=await (await fetch(`${base}/api/capabilities`,{headers:{Cookie:cookie}})).json();
  assert.equal(capabilities.chat,true);
  const chat=await post('/api/chat',{messages:[{role:'user',content:'hi'}],context:{}},cookie);
  assert.equal(chat.status,200,JSON.stringify(await chat.clone().json()));assert.equal((await chat.json()).reply,'Hello from the test model');
  assert.equal(openAICalls.length,1);assert.equal(openAICalls[0].auth,'Bearer test-key');
  const login=await post('/api/auth/login',{identifier:'local_owner',password,remember:false});
  assert.equal(login.status,200);
  assert.deepEqual(await (await fetch(`${base}/__local__/profile-seed`,{headers:{Cookie:cookie}})).json(),{version:3,profile:{breed:'Dachshund'},alwaysOnboard:false});
  assert.deepEqual(await (await fetch(`${base}/__local__/profile-seed`)).json(),{profile:null});
 }finally{server.closeAllConnections();await new Promise(done=>server.close(done));db.close();await rm(root,{recursive:true,force:true});}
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
