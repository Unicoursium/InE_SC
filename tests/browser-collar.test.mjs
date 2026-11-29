import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PCDEAssembler,decodePCDE,crc32,PCDE_SERVICE,PCDE_DATA} from '../web/pcde-protocol.js';
import {BrowserCollar,MemoryCollarStore,PulseStability,assessPattern} from '../web/browser-collar.js';
const fixtures=JSON.parse(await readFile(new URL('./fixtures/pcde-v1-synthetic.json',import.meta.url),'utf8'));
const bytes=f=>Uint8Array.from(Buffer.from(f.hex,'hex'));
const fixture=decodePCDE(bytes(fixtures[0]));
function packet(changes={}){return {...fixture,heart_rate:80,seq:1,uptime_ms:1000,active_ms:0,inactive_ms:1000,walking_ms:0,steps:0,scratches:0,shakes:0,ppg_age_ms:0,temp_age_ms:0,active:false,...changes};}
function fragments(data){const view=new DataView(data.buffer,data.byteOffset,data.byteLength),seq=view.getUint32(8,true);return Array.from({length:8},(_,i)=>new Uint8Array([0x50,1,seq&255,(seq>>>8)&255,i,8,...data.slice(i*14,i*14+14)]));}
test('browser decoder matches Python golden fixtures, including zero, negative and missing values',()=>{
 for(const f of fixtures){const result=decodePCDE(bytes(f));for(const key of Object.keys(result))assert.deepEqual(result[key],f.decoded[key],`${f.name}: ${key}`);}
});
test('CRC failures and contradictory sensor states are rejected',()=>{
 const b=bytes(fixtures[0]);b[31]^=1;assert.throws(()=>decodePCDE(b),/CRC/);
 b[31]^=1;b[71]=4;new DataView(b.buffer).setUint32(96,crc32(b.slice(0,96)),true);assert.throws(()=>decodePCDE(b),/mismatch/);
});
test('fragment reassembly handles reordered frames, timeout and short frames',()=>{
 const a=new PCDEAssembler(),parts=fragments(bytes(fixtures[0]));
 for(const i of [7,2,4,0,1,3,6])assert.equal(a.feed(parts[i],0),null);
 assert.equal(a.feed(parts[5],0).seq,42);a.feed(parts[0],100);a.feed(parts[1],2500);assert.equal(a.errors,1);a.feed(new Uint8Array([1]),2600);assert.equal(a.errors,2);
});
test('browser ledger deduplicates packets and preserves daily totals across reload without claiming live data',async()=>{
 const store=new MemoryCollarStore();let now=1795770000;const c=new BrowserCollar({store,now:()=>now});c.status='connected';
 await c.ingest(packet(),now);now++;await c.ingest(packet({seq:2,uptime_ms:2000,inactive_ms:2000,steps:3}),now);
 await c.ingest(packet({seq:2,uptime_ms:2000,inactive_ms:2000,steps:3}),now);
 let s=c.state();assert.equal(s.snapshot.steps,3);assert.equal(s.link.received,2);assert.equal(s.snapshot.temp,25);assert.equal(s.snapshot.heart,80);assert.equal(s.snapshot.sleep,null);assert.equal(s.snapshot.score,null);assert.equal(s.snapshot.simulated,false);
 now+=4;s=c.state();assert.equal(s.snapshot.heart,null);assert.equal(s.snapshot.temp,null);assert.equal(s.snapshot.stale,true);
 const restored=new BrowserCollar({store,now:()=>now});await restored.ready;assert.equal(restored.state().snapshot.steps,3);assert.equal(restored.state().snapshot.connected,false);
 assert.match(await c.csv(),/received_utc/);
});
test('gaps and boot changes cannot manufacture observed steps or quiet time',async()=>{
 let now=1795770000;const c=new BrowserCollar({store:new MemoryCollarStore(),now:()=>now});
 await c.ingest(packet(),now);now+=10;await c.ingest(packet({seq:5,uptime_ms:11000,inactive_ms:11000,steps:100}),now);assert.equal(c.state().snapshot.steps,0);
 now++;await c.ingest(packet({boot:2,seq:1,steps:1}),now);assert.equal(c.state().snapshot.steps,0);assert.equal(c.state().link.gaps,3);
});
test('possible sleep requires wearing confirmation and uninterrupted observed inactivity',async()=>{
 let now=1795770000;const c=new BrowserCollar({store:new MemoryCollarStore(),now:()=>now});
 for(let i=1;i<=610;i++){await c.ingest(packet({seq:i,uptime_ms:i*1000,inactive_ms:i*1000}),now++);}
 assert.equal(c.state().snapshot.sleep,null);c.setWearing(true);
 for(let i=611;i<=1222;i++){await c.ingest(packet({seq:i,uptime_ms:i*1000,inactive_ms:i*1000}),now++);}
 assert.ok(c.state().snapshot.sleep>0);assert.equal(c.state().snapshot.score,null);
});
test('pulse stability needs independent reads, not five duplicate display refreshes',()=>{
 const s=new PulseStability();for(let i=0;i<10;i++)assert.equal(s.update(packet(),100),false);
 let stable;for(let i=1;i<=4;i++)stable=s.update(packet({uptime_ms:1000+i*4000}),100+i*4);assert.equal(stable,true);
 assert.equal(s.update(packet({active:true}),120),false);
});
test('baseline calculation keeps coverage gates and never derives a score from empty history',()=>{
 assert.equal(assessPattern([],'2026-11-27').score,null);
 const days=[24,25,26,27].map(d=>({date:`2026-11-${d}`,coverage_ms:21600000,heart_samples:8,temp_samples:60,heart:80,temp:30,active_fraction:.2,sleep_fraction:.4}));
 assert.equal(assessPattern(days,'2026-11-27').score,100);days.at(-1).coverage_ms=1000;assert.equal(assessPattern(days,'2026-11-27').score,null);
});
function bluetoothMock(){
 const device=new EventTarget(),characteristic=new EventTarget();device.id='synthetic-device';device.name='PCDE-01';
 characteristic.startNotifications=async()=>characteristic;
 const service={async getCharacteristic(uuid){assert.equal(uuid,PCDE_DATA);return characteristic;}};
 const server={async getPrimaryService(uuid){assert.equal(uuid,PCDE_SERVICE);return service;}};
 device.gatt={connected:false,async connect(){this.connected=true;return server;},disconnect(){this.connected=false;device.dispatchEvent(new Event('gattserverdisconnected'));}};
 let requests=[];return {device,characteristic,requests,bluetooth:{requestDevice(options){requests.push(options);return Promise.resolve(device);}}};
}
test('native connection requests permission within click, subscribes actual UUID and receives a complete packet',async()=>{
 const mock=bluetoothMock(),c=new BrowserCollar({bluetooth:mock.bluetooth,store:new MemoryCollarStore()});
 const pending=c.connect();assert.equal(mock.requests.length,1);await pending;
 assert.deepEqual(mock.requests[0].filters,[{name:'Pawprint_01'},{name:'PCDE-01'}]);assert.deepEqual(mock.requests[0].optionalServices,[PCDE_SERVICE]);
 for(const part of fragments(bytes(fixtures[0]))){mock.characteristic.value=new DataView(part.buffer);mock.characteristic.dispatchEvent(new Event('characteristicvaluechanged'));}
 await c.chain;assert.equal(c.state().link.received,1);assert.equal(c.state().snapshot.heart,320);assert.equal(c.state().snapshot.temp,25);c.disconnect();assert.equal(mock.device.gatt.connected,false);
});
test('manual disconnect cancels retry and cannot resurrect the connection',async()=>{
 const mock=bluetoothMock(),jobs=new Map();let id=0;
 const timers={setTimeout(fn){jobs.set(++id,fn);return id;},clearTimeout(key){jobs.delete(key);}};
 const c=new BrowserCollar({bluetooth:mock.bluetooth,store:new MemoryCollarStore(),timers});await c.connect();mock.device.gatt.disconnect();assert.equal(c.status,'reconnecting');c.disconnect();assert.equal(jobs.size,0);assert.equal(c.status,'disconnected');
});
test('unsupported browsers fail clearly without pretending to connect',async()=>{
 const c=new BrowserCollar({bluetooth:null,store:new MemoryCollarStore()});await assert.rejects(c.connect(),/Web Bluetooth/);assert.equal(c.state().snapshot.connected,false);assert.equal(c.state().link.supported,false);
});
