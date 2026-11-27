import {mkdir,readdir,readFile,rm,writeFile,copyFile} from 'node:fs/promises';
import {join,resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
const extensions=new Set(['.html','.js','.css','.json','.svg','.png','.webp','.jpg','.jpeg','.gif','.ico','.woff','.woff2','.webmanifest','.mp4']);
export async function buildPages(projectRoot){
 const root=resolve(projectRoot),source=join(root,'web'),output=join(root,'dist/pages');
 await rm(output,{recursive:true,force:true});await mkdir(output,{recursive:true});let count=0;
 async function copy(directory,target){
  for(const entry of await readdir(directory,{withFileTypes:true})){
   if(entry.name.startsWith('.')||entry.name==='server')continue;
   if(entry.isSymbolicLink())throw Error('Pages source may not contain symlinks.');
   const from=join(directory,entry.name),to=join(target,entry.name);
   if(entry.isDirectory()){await mkdir(to,{recursive:true});await copy(from,to);}
   else if(entry.isFile()&&extensions.has(extname(entry.name).toLowerCase())){await copyFile(from,to);count++;}
  }
 }
 await copy(source,output);
 const entry=join(output,'index.html');let html=await readFile(entry,'utf8');
 if(!/<head(?:\s[^>]*)?>/i.test(html))throw Error('web/index.html must contain a head element.');
 html=html.replace(/<head(?:\s[^>]*)?>/i,match=>match+'\n  <meta name="pcde-pages" content="hardware">').replace('<title>Pawprint</title>','<title>PawPrint · PCDE-01</title>');
 await writeFile(entry,html);await writeFile(join(output,'.nojekyll'),'');
 await writeFile(join(output,'404.html'),'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>PCDE · 页面不存在</title><p>页面不存在。<a href="./">返回 App</a></p></html>\n');
 return {output,count};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=await buildPages(fileURLToPath(new URL('..',import.meta.url)));console.log(`GitHub Pages: ${result.count} static assets → ${result.output}`);
}
