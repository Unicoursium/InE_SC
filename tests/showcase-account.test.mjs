import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,cp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {showcaseAccount} from '../web/runtime-mode.js';
import {buildWorker} from '../scripts/build-worker.mjs';
import {buildPages} from '../scripts/build-pages.mjs';

const meta=content=>name=>name==='pcde-showcase-account'?{content}:null;

test('showcase account is read only from a well-formed mark',()=>{
 assert.equal(showcaseAccount(()=>null),null);
 assert.equal(showcaseAccount(meta('not json')),null);
 assert.equal(showcaseAccount(meta('{"id":"short","username":"A","email":"a@b.c"}')),null);
 assert.deepEqual(showcaseAccount(meta('{"id":"0123456789abcdef0123456789abcdef","username":"Paopao","email":"p@example.test","password":"x"}')),{id:'0123456789abcdef0123456789abcdef',username:'Paopao',email:'p@example.test'});
});

test('Pages build with a backend names its origin and the showcase account; without one it stays static; the Worker can be built API-only',async()=>{
 const source=fileURLToPath(new URL('..',import.meta.url)),root=await mkdtemp(join(tmpdir(),'pcde-cloud-'));
 try{
  await mkdir(join(root,'web'));await cp(join(source,'worker'),join(root,'worker'),{recursive:true});
  await writeFile(join(root,'web/index.html'),'<!doctype html><html><head><title>Pawprint</title></head></html>');
  const page=()=>readFile(join(root,'dist/pages/index.html'),'utf8');
  await buildPages(root);assert.doesNotMatch(await page(),/pcde-backend|pcde-showcase/);
  await buildPages(root,{backend:{apiBase:'https://api.example.test',showcase:{id:'0123456789abcdef0123456789abcdef',username:'Pao"pao',email:'p@example.test'}}});
  const html=await page();
  assert.match(html,/<meta name="pcde-pages" content="hardware">/);assert.match(html,/<meta name="pcde-backend" content="https:\/\/api\.example\.test">/);
  assert.match(html,/name="pcde-showcase-account" content="\{&quot;id&quot;:&quot;0123456789abcdef0123456789abcdef&quot;,&quot;username&quot;:&quot;Pao\\&quot;pao&quot;/);
  await assert.rejects(buildPages(root,{backend:{apiBase:'http://insecure.example.test'}}),/https origin/);
  assert.equal((await buildWorker(root,{apiOnly:true})).assets,0);assert.equal((await buildWorker(root)).assets,1);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('showcase entry opens only the one account the deployment names, and is off by default',async()=>{
 const {createLocalDatabase,createLocalMailbox}=await import('../scripts/dev-local.mjs'),{createWorker}=await import('../worker/index.js');
 const root=await mkdtemp(join(tmpdir(),'pcde-showcase-')),mailbox=createLocalMailbox(),base='https://app.example.test';
 const db=createLocalDatabase(join(root,'app.sqlite3'),fileURLToPath(new URL('../drizzle',import.meta.url)));
 const env={AUTH_DB:db,AUTH_SECRET:'s'.repeat(40),RESEND_API_KEY:'x',AUTH_EMAIL_FROM:'P <p@localhost.invalid>'},worker=createWorker({fetchImpl:mailbox.fetch});
 const post=(path,body,extra=env)=>worker.fetch(new Request(base+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(body)}),extra);
 try{
  const ids=[];
  for(const name of ['first_owner','second_owner']){
   const started=await (await post('/api/auth/signup/start',{username:name,email:`${name}@example.test`,petName:name,petBirthday:'2022-05-01',petSex:'female',password:'correct horse battery'})).json();
   const verified=await post('/api/auth/signup/verify',{challengeId:started.challengeId,code:mailbox.messages[0].text.match(/\b(\d{6})\b/)[1],remember:false});
   ids.push((await verified.json()).account.id);
  }
  assert.equal((await post('/api/auth/showcase',{accountId:ids[0]})).status,404);
  const open={...env,SHOWCASE_ACCOUNT_ID:ids[0]};
  assert.equal((await post('/api/auth/showcase',{accountId:ids[1]},open)).status,404);
  const entered=await post('/api/auth/showcase',{accountId:ids[0]},open);
  assert.equal(entered.status,200);assert.equal((await entered.json()).account.id,ids[0]);
  const cookie=entered.headers.getSetCookie().map(line=>line.split(';')[0]).join('; ');
  const status=await (await worker.fetch(new Request(base+'/api/auth/status',{headers:{Cookie:cookie}}),open)).json();
  assert.equal(status.session.id,ids[0]);
 }finally{db.close();await rm(root,{recursive:true,force:true});}
});

test('split deployment: only the named frontend origin is admitted, with credentials and site-scoped cookies',async()=>{
 const {createLocalDatabase,createLocalMailbox}=await import('../scripts/dev-local.mjs'),{createWorker}=await import('../worker/index.js');
 const root=await mkdtemp(join(tmpdir(),'pcde-split-')),mailbox=createLocalMailbox(),api='https://api.example.test',front='https://front.example.test';
 const db=createLocalDatabase(join(root,'app.sqlite3'),fileURLToPath(new URL('../drizzle',import.meta.url)));
 const env={AUTH_DB:db,AUTH_SECRET:'s'.repeat(40),RESEND_API_KEY:'x',AUTH_EMAIL_FROM:'P <p@localhost.invalid>',FRONTEND_ORIGIN:front,FRONTEND_URL:front+'/app/'},worker=createWorker({fetchImpl:mailbox.fetch});
 const send=(path,{method='POST',origin=front,body,cookie}={})=>worker.fetch(new Request(api+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(origin?{Origin:origin,'Sec-Fetch-Site':'cross-site'}:{}),...(cookie?{Cookie:cookie}:{})},body:body?JSON.stringify(body):undefined}),env);
 try{
  const home=await send('/',{method:'GET',origin:null});assert.equal(home.status,302);assert.equal(home.headers.get('location'),front+'/app/');
  const preflight=await worker.fetch(new Request(api+'/api/auth/login',{method:'OPTIONS',headers:{Origin:front,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}}),env);
  assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),front);assert.equal(preflight.headers.get('access-control-allow-credentials'),'true');
  const started=await send('/api/auth/signup/start',{body:{username:'split_owner',email:'split@example.test',petName:'Biscuit',petBirthday:'2022-05-01',petSex:'female',password:'correct horse battery'}});
  assert.equal(started.status,200);assert.equal(started.headers.get('access-control-allow-origin'),front);
  const verified=await send('/api/auth/signup/verify',{body:{challengeId:(await started.json()).challengeId,code:mailbox.messages[0].text.match(/\b(\d{6})\b/)[1],remember:true}});
  assert.equal(verified.status,200);
  const cookies=verified.headers.getSetCookie();assert.ok(cookies.length);
  for(const cookie of cookies){assert.match(cookie,/SameSite=None; Partitioned/);assert.match(cookie,/Secure/);assert.doesNotMatch(cookie,/SameSite=Lax/);}
  const cookie=cookies.map(line=>line.split(';')[0]).join('; ');
  const status=await send('/api/auth/status',{method:'GET',cookie});assert.equal((await status.json()).session.username,'split_owner');
  const foreign=await send('/api/auth/login',{origin:'https://evil.example.test',body:{identifier:'split_owner',password:'correct horse battery',remember:false}});
  assert.equal(foreign.status,403);assert.equal(foreign.headers.get('access-control-allow-origin'),null);
  const unset=await worker.fetch(new Request(api+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:front,'Sec-Fetch-Site':'cross-site'},body:JSON.stringify({identifier:'split_owner',password:'correct horse battery',remember:false})}),{...env,FRONTEND_ORIGIN:undefined});
  assert.equal(unset.status,403);
 }finally{db.close();await rm(root,{recursive:true,force:true});}
});

test('prepared profile is served only to its own signed-in account, and the build embeds it without leaking into Pages',async()=>{
 const {createLocalDatabase,createLocalMailbox}=await import('../scripts/dev-local.mjs'),{createWorker}=await import('../worker/index.js');
 const root=await mkdtemp(join(tmpdir(),'pcde-seed-')),mailbox=createLocalMailbox(),base='https://app.example.test';
 const db=createLocalDatabase(join(root,'app.sqlite3'),fileURLToPath(new URL('../drizzle',import.meta.url)));
 const env={AUTH_DB:db,AUTH_SECRET:'s'.repeat(40),RESEND_API_KEY:'x',AUTH_EMAIL_FROM:'P <p@localhost.invalid>'};
 const worker=createWorker({fetchImpl:mailbox.fetch,seeds:{seed_owner:{version:2,alwaysOnboard:true,profile:{breed:'Dachshund',weight:5}}}});
 const post=(path,body)=>worker.fetch(new Request(base+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(body)}),env);
 const seed=cookie=>worker.fetch(new Request(base+'/api/profile-seed',{headers:cookie?{Cookie:cookie}:{}}),env).then(r=>r.json());
 try{
  const cookies={};
  for(const name of ['seed_owner','other_owner']){
   const started=await (await post('/api/auth/signup/start',{username:name,email:`${name}@example.test`,petName:name,petBirthday:'2022-05-01',petSex:'female',password:'correct horse battery'})).json();
   const verified=await post('/api/auth/signup/verify',{challengeId:started.challengeId,code:mailbox.messages[0].text.match(/\b(\d{6})\b/)[1],remember:false});
   cookies[name]=verified.headers.getSetCookie().map(line=>line.split(';')[0]).join('; ');
  }
  assert.deepEqual(await seed(cookies.seed_owner),{version:2,profile:{breed:'Dachshund',weight:5},alwaysOnboard:true});
  assert.deepEqual(await seed(cookies.other_owner),{profile:null});assert.deepEqual(await seed(),{profile:null});
  const source=fileURLToPath(new URL('..',import.meta.url));
  await mkdir(join(root,'web'));await cp(join(source,'worker'),join(root,'worker'),{recursive:true});await writeFile(join(root,'web/index.html'),'<html><head></head></html>');
  await buildWorker(root,{apiOnly:true,seeds:{Seed_Owner:{version:2,profile:{breed:'UNIQUE-BREED-MARK'},secret:'drop-me'}}});
  const bundle=await readFile(join(root,'dist/server/index.js'),'utf8');
  assert.match(bundle,/"seed_owner":\{"version":2,"profile":\{"breed":"UNIQUE-BREED-MARK"\},"alwaysOnboard":false\}/);assert.doesNotMatch(bundle,/drop-me/);
  await buildPages(root,{backend:{apiBase:'https://api.example.test'}});
  assert.doesNotMatch(await readFile(join(root,'dist/pages/index.html'),'utf8'),/UNIQUE-BREED-MARK/);
 }finally{db.close();await rm(root,{recursive:true,force:true});}
});
