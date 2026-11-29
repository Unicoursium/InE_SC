// Local-only preview: the static Pages build (browser Bluetooth, IndexedDB)
// plus the software team's Worker API for clinic search and AI on this Mac.
// Never deployed. GitHub Pages stays static and never receives the API key.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {readFileSync,writeFileSync,existsSync,readdirSync,mkdirSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {resolve,extname,sep,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseEnv} from 'node:util';
import {buildPages} from './build-pages.mjs';
import {createWorker} from '../worker/index.js';

const base='/InE_SC/';
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg'};
const envKeys=['OPENAI_API_KEY','OPENAI_CHAT_MODEL','OPENAI_SCAN_MODEL','OPENAI_TRANSCRIPTION_MODEL','OPENAI_REALTIME_TRANSCRIPTION_MODEL'];
const maxBody=26*1024*1024;
// Identity headers are trusted by the Worker only behind a hosting dispatcher.
// There is none here, so anything a client sends under these names is dropped
// and sign-in goes through the app's own accounts and session cookie.
const stripped=new Set(['oai-authenticated-user-id','oai-authenticated-user-email','cf-connecting-ip','host','connection','content-length','transfer-encoding']);

// Cloudflare D1's small query surface on top of Node's built-in SQLite.
export function createLocalDatabase(file,migrations){
 const db=new DatabaseSync(file);db.exec('PRAGMA journal_mode=WAL;PRAGMA foreign_keys=ON;');
 const clean=value=>value===undefined?null:typeof value==='boolean'?Number(value):value;
 const execute=(sql,values)=>{
  const statement=db.prepare(sql);
  if(statement.columns().length){
   const results=statement.all(...values).map(row=>({...row}));
   return {results,success:true,meta:{changes:/^\s*(select|with|pragma)\b/i.test(sql)?0:Number(db.prepare('SELECT changes() AS n').get().n)}};
  }
  const done=statement.run(...values);
  return {results:[],success:true,meta:{changes:Number(done.changes),last_row_id:Number(done.lastInsertRowid)}};
 };
 const prepare=(sql,values=[])=>({
  sql,values,
  bind:(...next)=>prepare(sql,next.map(clean)),
  async first(column){const row=execute(sql,values).results[0];return row===undefined?null:column?row[column]??null:row;},
  async all(){return execute(sql,values);},
  async run(){return execute(sql,values);},
 });
 const api={
  prepare:sql=>prepare(sql),
  async batch(statements){
   db.exec('BEGIN IMMEDIATE');
   try{const results=statements.map(item=>execute(item.sql,item.values));db.exec('COMMIT');return results;}
   catch(error){db.exec('ROLLBACK');throw error;}
  },
  close:()=>db.close(),
 };
 if(migrations){
  db.exec('CREATE TABLE IF NOT EXISTS _local_migrations (name TEXT PRIMARY KEY)');
  for(const name of readdirSync(migrations).filter(name=>name.endsWith('.sql')).sort()){
   if(db.prepare('SELECT 1 FROM _local_migrations WHERE name=?').get(name))continue;
   db.exec('BEGIN');
   try{for(const part of readFileSync(join(migrations,name),'utf8').split('--> statement-breakpoint'))if(part.trim())db.exec(part);db.prepare('INSERT INTO _local_migrations VALUES (?)').run(name);db.exec('COMMIT');}
   catch(error){db.exec('ROLLBACK');throw error;}
  }
 }
 return api;
}

// No email leaves this Mac. Verification mail is kept in memory and shown at
// /__local__/mail so sign-up and password reset work without an email service.
export function createLocalMailbox(fetchImpl=(...args)=>fetch(...args)){
 const messages=[];
 return {
  messages,
  async fetch(input,init){
   const url=typeof input==='string'?input:input.url;
   if(!url.startsWith('https://api.resend.com/'))return fetchImpl(input,init);
   const mail=JSON.parse(init.body);
   messages.unshift({to:mail.to?.[0],subject:mail.subject,text:mail.text,at:new Date().toISOString()});messages.length=Math.min(messages.length,20);
   console.log(`[local mail] ${mail.to?.[0]} · ${mail.subject} · ${mail.text.split('\n')[0]}`);
   return Response.json({id:`local-${Date.now()}`});
  },
 };
}

function localSecret(file){
 if(existsSync(file)){const saved=readFileSync(file,'utf8').trim();if(saved.length>=32)return saved;}
 const secret=randomBytes(32).toString('hex');writeFileSync(file,secret,{mode:0o600});return secret;
}
const escapeHTML=text=>String(text??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const mailPage=messages=>`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>本机邮箱 · PCDE</title><body style="font:16px/1.6 system-ui;max-width:640px;margin:40px auto;padding:0 16px"><h1>本机邮箱</h1><p>本机预览不发送真实邮件。注册和重置密码的验证码显示在这里，页面每 3 秒刷新。</p>${messages.length?messages.map(m=>`<article style="border:1px solid #ccd;border-radius:12px;padding:12px 16px;margin:12px 0"><strong>${escapeHTML(m.subject)}</strong><br><small>${escapeHTML(m.to)} · ${escapeHTML(m.at)}</small><pre style="white-space:pre-wrap;font:inherit">${escapeHTML(m.text)}</pre></article>`).join(''):'<p><em>还没有邮件。</em></p>'}</body></html>`;

export function loadLocalEnv(file){
 if(!existsSync(file))return {};
 const parsed=parseEnv(readFileSync(file,'utf8'));
 return Object.fromEntries(envKeys.filter(key=>parsed[key]?.trim()).map(key=>[key,parsed[key].trim()]));
}

export function createLocalHandler({output,env={},worker=createWorker(),port,mailbox,seeds}){
 const hosts=new Set([`127.0.0.1:${port}`,`localhost:${port}`]);
 async function api(req,res){
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>maxBody){res.writeHead(413,{'Content-Type':'application/json'});res.end('{"code":"too_large"}');return;}chunks.push(chunk);}
  const headers=new Headers();
  for(const [name,value] of Object.entries(req.headers))if(!stripped.has(name)&&typeof value==='string')headers.set(name,value);
  headers.set('cf-connecting-ip','127.0.0.1');
  const hasBody=!['GET','HEAD'].includes(req.method);
  const response=await worker.fetch(new Request(`http://${req.headers.host}${req.url}`,{method:req.method,headers,body:hasBody?Buffer.concat(chunks):undefined}),env);
  res.statusCode=response.status;
  for(const [name,value] of response.headers)if(name!=='set-cookie')res.setHeader(name,value);
  const cookies=response.headers.getSetCookie();if(cookies.length)res.setHeader('Set-Cookie',cookies);
  res.setHeader('Cache-Control','no-store');
  res.end(Buffer.from(await response.arrayBuffer()));
 }
 return async function handle(req,res){
  try{
   // Reject other Host names so a hostile page cannot reach the key by DNS rebinding.
   if(!hosts.has(req.headers.host)){res.writeHead(421,{'Content-Type':'text/plain'});res.end('Open this preview at 127.0.0.1.');return;}
   const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
   if(pathname.startsWith('/api/'))return await api(req,res);
   if(pathname==='/__local__/profile-seed'){
    // Prepared profile for the signed-in account only, matched by username.
    const status=await worker.fetch(new Request(`http://${req.headers.host}/api/auth/status`,{headers:{cookie:req.headers.cookie||''}}),env);
    const username=(await status.json().catch(()=>null))?.session?.username;
    const seed=typeof username==='string'?seeds?.()?.[username.toLowerCase()]:null;
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(seed?{version:seed.version,profile:seed.profile??null,alwaysOnboard:seed.alwaysOnboard===true}:{profile:null}));return;
   }
   if(pathname==='/__local__/mail'&&mailbox){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(mailPage(mailbox.messages));return;}
   if(pathname==='/'||pathname==='/InE_SC'){res.writeHead(302,{Location:base});res.end();return;}
   if(!pathname.startsWith(base))throw Error('Not found');
   const suffix=pathname.slice(base.length)||'index.html',target=resolve(output,suffix);
   if(!target.startsWith(output+sep)||suffix.split('/').some(part=>part.startsWith('.')))throw Error('Not found');
   let data=await readFile(target);
   if(suffix==='index.html')data=Buffer.from(data.toString('utf8').replace('<meta name="pcde-pages" content="hardware">','<meta name="pcde-pages" content="hardware">\n  <meta name="pcde-local-api" content="1">'));
   res.writeHead(200,{'Content-Type':mime[extname(target)]||'application/octet-stream','Cache-Control':'no-store'});res.end(data);
  }catch{if(!res.headersSent)res.writeHead(404,{'Content-Type':'text/plain'});res.end('Not found');}
 };
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const root=fileURLToPath(new URL('..',import.meta.url)),{output}=await buildPages(root);
 const port=Number(process.env.PORT||4174),data=join(root,'data');mkdirSync(data,{recursive:true});
 const mailbox=createLocalMailbox();
 const env={...loadLocalEnv(join(root,'.env')),
  AUTH_DB:createLocalDatabase(join(data,'local-app.sqlite3'),join(root,'drizzle')),
  AUTH_SECRET:localSecret(join(data,'local-auth-secret')),
  RESEND_API_KEY:'local-mailbox',AUTH_EMAIL_FROM:'PawPrint <local@localhost.invalid>'};
 const worker=createWorker({fetchImpl:mailbox.fetch});
 // Optional, ignored by git: {"username":{"version":1,"alwaysOnboard":true,"profile":{name,breed,birthday,weight,sex,photo}}}
 const seedFile=join(data,'local-profile-seeds.json');
 const seeds=()=>{try{return JSON.parse(readFileSync(seedFile,'utf8'));}catch{return {};}};
 http.createServer(createLocalHandler({output,env,worker,port,mailbox,seeds})).listen(port,'127.0.0.1',()=>{
  console.log(`Local app + API: http://127.0.0.1:${port}${base}`);
  console.log(`Verification codes: http://127.0.0.1:${port}/__local__/mail`);
  console.log(`Clinic search: on. Accounts: local SQLite. AI: ${env.OPENAI_API_KEY?'key loaded from .env':'off (set OPENAI_API_KEY in .env)'}.`);
 });
}
