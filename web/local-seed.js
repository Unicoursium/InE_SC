import {localPreview,localBackend} from './runtime-mode.js';
import {appFetch} from './api-fetch.js';
import {isProfilePhoto} from './avatar.js';

// Local preview (npm run dev:local) and the deployed backend. The pet profile lives in this
// browser, so a prepared account would otherwise start blank in every new
// browser. The server can hand the signed-in account its prepared
// profile once per seed version; later edits in the app are kept.
// Only owner-entered profile fields are seeded, never readings or records.
// alwaysOnboard marks a showcase account that replays the tour on every login.
export async function localAccountSeed(account,{fetcher=(...args)=>appFetch(...args),storage=globalThis.localStorage,enabled=localBackend,path=localPreview?'/__local__/profile-seed':'/api/profile-seed'}={}){
 const none={profile:null,alwaysOnboard:false};
 if(!enabled||!account?.id)return none;
 try{
  const response=await fetcher(path,{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});
  if(!response.ok)return none;
  const {version,profile,alwaysOnboard}=await response.json(),key=`pcde.local-seed:${account.id}`,result={profile:null,alwaysOnboard:alwaysOnboard===true};
  if(!profile||typeof profile!=='object'||!version||storage.getItem(key)===String(version))return result;
  const patch={};
  for(const field of ['name','breed','sex'])if(typeof profile[field]==='string'&&profile[field].trim()&&profile[field].length<=80)patch[field]=profile[field].trim();
  if(typeof profile.birthday==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(profile.birthday))patch.birthday=profile.birthday;
  if(Number.isFinite(profile.weight)&&profile.weight>0&&profile.weight<200)patch.weight=profile.weight;
  if(isProfilePhoto(profile.photo))Object.assign(patch,{photo:profile.photo,photoRemoved:false,photoSource:'',photoCrop:null});
  storage.setItem(key,String(version));
  return {...result,profile:Object.keys(patch).length?patch:null};
 }catch{return none;}
}
