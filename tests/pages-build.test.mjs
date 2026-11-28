import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildPages} from '../scripts/build-pages.mjs';
test('Pages builds only static source, keeps relative paths and excludes backend and private state',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pcde-pages-'));
 try{
  await mkdir(join(root,'web/server'),{recursive:true});await mkdir(join(root,'data'));
  await writeFile(join(root,'web/index.html'),'<html><head><title>Pawprint</title><script type="module" src="./app.js"></script></head><body></body></html>');
  await writeFile(join(root,'web/app.js'),'export const loaded=true;');await writeFile(join(root,'web/.env'),'private');await writeFile(join(root,'web/server/index.js'),'private worker');await writeFile(join(root,'data/secret.json'),'private measurement');
  const {output}=await buildPages(root),html=await readFile(join(output,'index.html'),'utf8');
  assert.match(html,/name="pcde-pages" content="hardware"/);assert.match(html,/src="\.\/app.js"/);assert.equal(await readFile(join(output,'.nojekyll'),'utf8'),'');
  assert.ok(!(await readdir(output)).includes('server'));assert.ok(!(await readdir(output)).includes('data'));assert.ok(!(await readdir(output)).includes('.env'));
  await writeFile(join(output,'stale.json'),'old');await buildPages(root);assert.ok(!(await readdir(output)).includes('stale.json'));
 }finally{await rm(root,{recursive:true,force:true});}
});
test('Pages deployment uses only the generated static artifact',async()=>{
 const workflow=await readFile(new URL('../.github/workflows/pages.yml',import.meta.url),'utf8');assert.match(workflow,/branches: \[main\]/);assert.match(workflow,/npm test/);assert.match(workflow,/path: dist\/pages/);assert.match(workflow,/deploy:\s+needs: build/);assert.match(workflow,/actions\/deploy-pages@v\d+/);
});
