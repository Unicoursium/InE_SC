import test from 'node:test';
import assert from 'node:assert/strict';
import {localProfileSeed} from '../web/local-seed.js';

const photo='data:image/jpeg;base64,AAAA';
const memory=()=>{const map=new Map();return {getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,value)};};
const serving=body=>async()=>Response.json(body);

test('local profile seed applies owner profile fields once per version',async()=>{
 const storage=memory(),account={id:'a1'};
 const seed={version:1,profile:{name:' Paopao ',breed:'Dachshund',birthday:'2025-05-28',weight:5,sex:'Female',photo,heart:80,records:[{}]}};
 const patch=await localProfileSeed(account,{fetcher:serving(seed),storage,enabled:true});
 assert.deepEqual(patch,{name:'Paopao',breed:'Dachshund',sex:'Female',birthday:'2025-05-28',weight:5,photo,photoRemoved:false,photoSource:'',photoCrop:null});
 assert.equal(await localProfileSeed(account,{fetcher:serving(seed),storage,enabled:true}),null);
 assert.equal((await localProfileSeed(account,{fetcher:serving({...seed,version:2}),storage,enabled:true})).name,'Paopao');
});

test('local profile seed is inert without the local backend, a seed, or valid values',async()=>{
 let calls=0;const fetcher=async()=>{calls++;return Response.json({version:1,profile:{name:'x'}});};
 assert.equal(await localProfileSeed({id:'a1'},{fetcher,storage:memory(),enabled:false}),null);assert.equal(calls,0);
 assert.equal(await localProfileSeed({id:'a1'},{fetcher:serving({profile:null}),storage:memory(),enabled:true}),null);
 assert.equal(await localProfileSeed({id:'a1'},{fetcher:async()=>{throw Error('offline');},storage:memory(),enabled:true}),null);
 assert.equal(await localProfileSeed({id:'a1'},{fetcher:serving({version:1,profile:{weight:-1,birthday:'soon',photo:'javascript:alert(1)'}}),storage:memory(),enabled:true}),null);
});
