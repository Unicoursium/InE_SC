import test from 'node:test';
import assert from 'node:assert/strict';
import {createHardwareData,createHardwareConnection,localHardware} from '../dist/hardware-client.js';
test('hardware adapter imports without DOM; never enables local auth on hosted builds',()=>assert.equal(localHardware,false));
test('hardware readings come from gateway and backend loss clears live health values',async()=>{
 const original=globalThis.fetch,oldWindow=globalThis.window,oldCustom=globalThis.CustomEvent;
 globalThis.window={dispatchEvent(){}};globalThis.CustomEvent=class{constructor(type,init){Object.assign(this,init);}};
 let broken=false,last,errors=[];
 globalThis.fetch=async()=>{if(broken)throw Error('offline');return {ok:true,json:async()=>({snapshot:{source:'device',simulated:false,heart:82,temp:30,steps:4,sleep:null,score:null,status:'unknown',connected:true},link:{status:'connected'},cloud:{}})};};
 const adapter=createHardwareData({onSnapshot:s=>last=s,onError:e=>errors.push(e)});
 try{
  await adapter.start({id:'local'},{profile:{}});assert.equal(last.heart,82);assert.equal(last.simulated,false);
  broken=true;await adapter.refresh();assert.equal(last.heart,null);assert.equal(last.temp,null);assert.equal(last.connected,false);assert.equal(last.stale,true);assert.equal(last.steps,4);assert.equal(errors.length,1);
 }finally{adapter.stop();globalThis.fetch=original;globalThis.window=oldWindow;globalThis.CustomEvent=oldCustom;}
});

test('real-device pattern alerts remain distinct from owner and demo sources',async()=>{
 const {recordDeviceAlert}=await import('../dist/device-alerts.js');
 const {renderDeviceAlerts}=await import('../dist/device-alert-view.js');
 const rows=recordDeviceAlert([],{heart:100,temp:31,steps:20,sleep:0,baseline:{heart:80,temp:30},status:'watch',observationSource:'device'}, {source:'device',now:'2026-11-18T10:00:00Z',title:'Observed pattern changed'});
 assert.equal(rows.length,1);assert.equal(rows[0].source,'device');assert.match(renderDeviceAlerts(rows,{now:new Date('2026-11-18T10:01:00Z')}),/Device pattern · experimental/);
});


test('closing device settings does not cancel an established collar link',async()=>{
 const oldFetch=globalThis.fetch,oldWindow=globalThis.window,oldCustom=globalThis.CustomEvent;
 let calls=[];globalThis.window={dispatchEvent(){}};globalThis.CustomEvent=class{constructor(type,init){Object.assign(this,init);}};
 globalThis.fetch=async(path,options)=>{calls.push([path,options]);return {ok:true,json:async()=>({snapshot:{connected:true},link:{status:'connected',scanning:false},cloud:{}})};};
 const connection=createHardwareConnection(),data=createHardwareData();
 try{await data.start({id:'local'},{});assert.equal(connection.getState().status,'connected');connection.cancelPending();assert.equal(calls.filter(([p])=>p.endsWith('/disconnect')).length,0);}
 finally{data.stop();connection.destroy();globalThis.fetch=oldFetch;globalThis.window=oldWindow;globalThis.CustomEvent=oldCustom;}
});
