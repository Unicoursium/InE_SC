// Local-only preview: the static Pages build (browser Bluetooth, IndexedDB)
// plus the software team's Worker API for clinic search and AI on this Mac.
// Never deployed. GitHub Pages stays static and never receives the API key.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {readFileSync,existsSync} from 'node:fs';
import {resolve,extname,sep,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseEnv} from 'node:util';
import {buildPages} from './build-pages.mjs';
import {createWorker} from '../worker/index.js';

const base='/InE_SC/';
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg'};
const envKeys=['OPENAI_API_KEY','OPENAI_CHAT_MODEL','OPENAI_SCAN_MODEL','OPENAI_TRANSCRIPTION_MODEL','OPENAI_REALTIME_TRANSCRIPTION_MODEL'];
const maxBody=26*1024*1024;
// The Worker trusts these headers only behind a dispatcher that sets them.
// Here that dispatcher is this loopback server: anything a client sends under
// these names is discarded and replaced with one fixed local owner.
const stripped=new Set(['oai-authenticated-user-id','oai-authenticated-user-email','cookie','x-pawprint-test-mode','host','connection','content-length','transfer-encoding']);
const localIdentity={'oai-authenticated-user-id':'local-owner','oai-authenticated-user-email':'local-owner@localhost.invalid'};

export function loadLocalEnv(file){
 if(!existsSync(file))return {};
 const parsed=parseEnv(readFileSync(file,'utf8'));
 return Object.fromEntries(envKeys.filter(key=>parsed[key]?.trim()).map(key=>[key,parsed[key].trim()]));
}

export function createLocalHandler({output,env={},worker=createWorker(),port}){
 const hosts=new Set([`127.0.0.1:${port}`,`localhost:${port}`]);
 async function api(req,res){
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>maxBody){res.writeHead(413,{'Content-Type':'application/json'});res.end('{"code":"too_large"}');return;}chunks.push(chunk);}
  const headers=new Headers();
  for(const [name,value] of Object.entries(req.headers))if(!stripped.has(name)&&typeof value==='string')headers.set(name,value);
  for(const [name,value] of Object.entries(localIdentity))headers.set(name,value);
  const hasBody=!['GET','HEAD'].includes(req.method);
  const response=await worker.fetch(new Request(`http://${req.headers.host}${req.url}`,{method:req.method,headers,body:hasBody?Buffer.concat(chunks):undefined}),env);
  res.statusCode=response.status;
  for(const [name,value] of response.headers)if(name!=='set-cookie')res.setHeader(name,value);
  res.setHeader('Cache-Control','no-store');
  res.end(Buffer.from(await response.arrayBuffer()));
 }
 return async function handle(req,res){
  try{
   // Reject other Host names so a hostile page cannot reach the key by DNS rebinding.
   if(!hosts.has(req.headers.host)){res.writeHead(421,{'Content-Type':'text/plain'});res.end('Open this preview at 127.0.0.1.');return;}
   const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
   if(pathname.startsWith('/api/'))return await api(req,res);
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
 const port=Number(process.env.PORT||4174),env=loadLocalEnv(join(root,'.env'));
 http.createServer(createLocalHandler({output,env,port})).listen(port,'127.0.0.1',()=>{
  console.log(`Local app + API: http://127.0.0.1:${port}${base}`);
  console.log(`Clinic search: on. AI: ${env.OPENAI_API_KEY?'key loaded from .env':'off (set OPENAI_API_KEY in .env)'}.`);
 });
}
