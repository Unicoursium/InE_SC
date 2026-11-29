import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,cp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {showcaseAccount} from '../web/runtime-mode.js';
import {buildWorker} from '../scripts/build-worker.mjs';

const meta=content=>name=>name==='pcde-showcase-account'?{content}:null;

test('showcase account is read only from a well-formed mark',()=>{
 assert.equal(showcaseAccount(()=>null),null);
 assert.equal(showcaseAccount(meta('not json')),null);
 assert.equal(showcaseAccount(meta('{"id":"short","username":"A","email":"a@b.c"}')),null);
 assert.deepEqual(showcaseAccount(meta('{"id":"0123456789abcdef0123456789abcdef","username":"Paopao","email":"p@example.test","password":"x"}')),{id:'0123456789abcdef0123456789abcdef',username:'Paopao',email:'p@example.test'});
});

test('cloud build marks the page as real hardware with a backend and lists the showcase account; the plain build does not',async()=>{
 const source=fileURLToPath(new URL('..',import.meta.url)),root=await mkdtemp(join(tmpdir(),'pcde-cloud-'));
 try{
  await mkdir(join(root,'web'));await mkdir(join(root,'scripts'));await cp(join(source,'worker'),join(root,'worker'),{recursive:true});
  await writeFile(join(root,'web/index.html'),'<!doctype html><html><head><title>Pawprint</title></head></html>');
  await writeFile(join(root,'scripts/cloud-showcase.json'),'{"id":"0123456789abcdef0123456789abcdef","username":"Pao\\"pao","email":"p@example.test"}');
  const page=async()=>Buffer.from((await readFile(join(root,'dist/server/index.js'),'utf8')).match(/"\/index\.html":\{"type":"[^"]+","base64":"([^"]+)"/)[1],'base64').toString();
  await buildWorker(root);assert.doesNotMatch(await page(),/pcde-/);
  await buildWorker(root,{hardware:true});const html=await page();
  assert.match(html,/<meta name="pcde-pages" content="hardware">/);assert.match(html,/<meta name="pcde-backend" content="1">/);
  assert.match(html,/name="pcde-showcase-account" content="\{&quot;id&quot;:&quot;0123456789abcdef0123456789abcdef&quot;,&quot;username&quot;:&quot;Pao\\&quot;pao&quot;/);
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
