import {localBackend} from './runtime-mode.js';
import {isProfilePhoto} from './avatar.js';

// Local preview only (npm run dev:local). The pet profile lives in this
// browser, so a prepared account would otherwise start blank in every new
// browser. The local server can hand the signed-in account its prepared
// profile once per seed version; later edits in the app are kept.
// Only owner-entered profile fields are seeded, never readings or records.
export async function localProfileSeed(account,{fetcher=(...args)=>fetch(...args),storage=globalThis.localStorage,enabled=localBackend}={}){
 if(!enabled||!account?.id)return null;
 try{
  const response=await fetcher('/__local__/profile-seed',{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});
  if(!response.ok)return null;
  const {version,profile}=await response.json(),key=`pcde.local-seed:${account.id}`;
  if(!profile||typeof profile!=='object'||!version||storage.getItem(key)===String(version))return null;
  const patch={};
  for(const field of ['name','breed','sex'])if(typeof profile[field]==='string'&&profile[field].trim()&&profile[field].length<=80)patch[field]=profile[field].trim();
  if(typeof profile.birthday==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(profile.birthday))patch.birthday=profile.birthday;
  if(Number.isFinite(profile.weight)&&profile.weight>0&&profile.weight<200)patch.weight=profile.weight;
  if(isProfilePhoto(profile.photo))Object.assign(patch,{photo:profile.photo,photoRemoved:false,photoSource:'',photoCrop:null});
  storage.setItem(key,String(version));
  return Object.keys(patch).length?patch:null;
 }catch{return null;}
}
