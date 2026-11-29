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
