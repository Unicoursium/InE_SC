import test from 'node:test';
import assert from 'node:assert/strict';
import {localAccountSeed} from '../web/local-seed.js';

const photo='data:image/jpeg;base64,AAAA';
const memory=()=>{const map=new Map();return {getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,value)};};
const serving=body=>async()=>Response.json(body);

test('local profile seed applies owner profile fields once per version',async()=>{
 const storage=memory(),account={id:'a1'};
 const seed={version:1,profile:{name:' Paopao ',breed:'Dachshund',birthday:'2025-05-28',weight:5,sex:'Female',photo,heart:80,records:[{}]}};
 const first=await localAccountSeed(account,{fetcher:serving({...seed,alwaysOnboard:true}),storage,enabled:true}),patch=first.profile;
 assert.equal(first.alwaysOnboard,true);
 assert.deepEqual(patch,{name:'Paopao',breed:'Dachshund',sex:'Female',birthday:'2025-05-28',weight:5,photo,photoRemoved:false,photoSource:'',photoCrop:null});
 assert.deepEqual(await localAccountSeed(account,{fetcher:serving({...seed,alwaysOnboard:true}),storage,enabled:true}),{profile:null,alwaysOnboard:true});
 assert.equal((await localAccountSeed(account,{fetcher:serving({...seed,version:2}),storage,enabled:true})).profile.name,'Paopao');
});

test('local profile seed is inert without the local backend, a seed, or valid values',async()=>{
 let calls=0;const fetcher=async()=>{calls++;return Response.json({version:1,profile:{name:'x'}});};
 assert.deepEqual(await localAccountSeed({id:'a1'},{fetcher,storage:memory(),enabled:false}),{profile:null,alwaysOnboard:false});assert.equal(calls,0);
 assert.deepEqual(await localAccountSeed({id:'a1'},{fetcher:serving({profile:null}),storage:memory(),enabled:true}),{profile:null,alwaysOnboard:false});
 assert.deepEqual(await localAccountSeed({id:'a1'},{fetcher:async()=>{throw Error('offline');},storage:memory(),enabled:true}),{profile:null,alwaysOnboard:false});
 assert.deepEqual(await localAccountSeed({id:'a1'},{fetcher:serving({version:1,profile:{weight:-1,birthday:'soon',photo:'javascript:alert(1)'}}),storage:memory(),enabled:true}),{profile:null,alwaysOnboard:false});
});

test('a showcase account replays onboarding on every login and never records completion',async()=>{
 const {createOnboardingState}=await import('../web/onboarding-state.js');
 const storage=memory();let remote=0;
 const state=createOnboardingState({storage,completeRemote:async()=>{remote++;}});
 const showcase={id:'a1',alwaysOnboard:true,onboardingCompleted:true},regular={id:'a2'};
 assert.equal(state.shouldShow(showcase),true);await state.finish(showcase);assert.equal(state.shouldShow(showcase),true);assert.equal(remote,0);
 assert.equal(state.shouldShow(regular),true);await state.finish(regular);assert.equal(state.shouldShow(regular),false);assert.equal(remote,1);
});
