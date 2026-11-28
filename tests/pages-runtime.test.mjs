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

test('Device toggles its action on actual Bluetooth subscription and disconnect, before any sample arrives', async () => {
 const {getBrowserCollar} = await import('../web/browser-collar.js');
 const {createHardwareConnection} = await import('../web/hardware-client.js');
 const {deviceConnectionButton} = await import('../web/settings.js');
 const collar = getBrowserCollar();
 const previous = collar.bluetooth;
 const device = new EventTarget();
 const characteristic = new EventTarget();
 const notifications = Promise.withResolvers();
 characteristic.startNotifications = () => notifications.promise;
 device.gatt = {
  async connect() {
   this.connected = true;
   return {getPrimaryService:async () => ({getCharacteristic:async () => characteristic})};
  },
  disconnect() { this.connected = false; }
 };
 let choices = 0;
 collar.bluetooth = {requestDevice() { choices++; return Promise.resolve(device); }};
 const control = createHardwareConnection();
 const button = () => deviceConnectionButton(control.getState(), key => key);
 try {
  assert.match(button(), /data-pair/);
  const connecting = control.connect();
  assert.equal(choices, 1);
  assert.match(button(), /data-pair disabled/);
  await control.connect();
  assert.equal(choices, 1);
  notifications.resolve();
  await connecting;
  assert.match(button(), /data-disconnect/);
  assert.doesNotMatch(button(), /data-pair|disabled/);
  control.cancelPending(); // Closing Device after pairing must keep the subscription.
  assert.equal(device.gatt.connected, true);
  await control.disconnect();
  assert.equal(device.gatt.connected, false);
  assert.match(button(), /data-pair/);
  collar.bluetooth.requestDevice = async () => {throw new DOMException('Cancelled', 'NotFoundError');};
  await control.connect();
  assert.doesNotMatch(button(), /data-disconnect|disabled|failedBluetooth/);
 } finally {
  control.destroy();
  collar.disconnect();
  collar.bluetooth = previous;
 }
});
