import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.document={querySelector(selector){return selector.includes('pcde-pages')?{content:'hardware'}:null;}};
const {appFetch}=await import('../web/api-fetch.js');
test('Pages reports unavailable APIs without transmitting account or health payloads',async()=>{
 const original=globalThis.fetch;let calls=0;globalThis.fetch=()=>{calls++;throw Error('No network expected');};
 try{
  const capabilities=await (await appFetch('/api/capabilities')).json();assert.equal(capabilities.configured,false);assert.equal(capabilities.staticHosting,true);
  const response=await appFetch('/api/chat',{method:'POST',body:'private measurement'});assert.equal(response.status,503);assert.equal((await response.json()).code,'static_hosting');assert.equal(calls,0);
 }finally{globalThis.fetch=original;}
});
