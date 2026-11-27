import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildPages} from './build-pages.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),{output}=await buildPages(root);
const base='/InE_SC/',port=Number(process.env.PORT||4173),mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg'};
const server=http.createServer(async(req,res)=>{
 try{
  const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  if(pathname==='/'||pathname==='/InE_SC'){res.writeHead(302,{Location:base});res.end();return;}
  if(!pathname.startsWith(base))throw Error('Not found');
  const suffix=pathname.slice(base.length)||'index.html',target=resolve(output,suffix);
  if(!target.startsWith(output+sep)||suffix.split('/').some(part=>part.startsWith('.')))throw Error('Not found');
  const data=await readFile(target);res.writeHead(200,{'Content-Type':mime[extname(target)]||'application/octet-stream','Cache-Control':'no-store'});res.end(data);
 }catch{res.writeHead(404,{'Content-Type':'text/plain'});res.end('Not found');}
});
server.listen(port,'127.0.0.1',()=>console.log(`Pages preview: http://127.0.0.1:${port}${base}`));
