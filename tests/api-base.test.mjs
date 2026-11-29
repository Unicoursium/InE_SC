import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document={querySelector(selector){return selector.includes('pcde-pages')?{content:'hardware'}:selector.includes('pcde-backend')?{content:'https://api.example.test'}:null;}};
const {appFetch}=await import('../web/api-fetch.js');
const {apiBase,localBackend,localPreview,accountless}=await import('../web/runtime-mode.js');

test('Pages build with a backend sends /api to that origin with credentials, and nothing else',async()=>{
 assert.equal(apiBase,'https://api.example.test');assert.equal(localBackend,true);assert.equal(localPreview,false);assert.equal(accountless,false);
 const original=globalThis.fetch,calls=[];globalThis.fetch=async(input,init)=>{calls.push([input,init]);return Response.json({ok:true});};
 try{
  await appFetch('/api/vets?q=x',{credentials:'same-origin',cache:'no-store'});await appFetch('./icons.svg');
  assert.deepEqual(calls,[['https://api.example.test/api/vets?q=x',{credentials:'include',cache:'no-store'}],['./icons.svg',undefined]]);
 }finally{globalThis.fetch=original;}
});
