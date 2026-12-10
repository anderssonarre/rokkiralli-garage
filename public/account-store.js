/* Account values stay separate from the existing guest garage. Passwords are never stored here. */
(()=>{'use strict';document.documentElement.classList.add('accounts-boot');let owner=null,values=Object.create(null),runs=new Map();
const allowed=k=>/^rokkiralliGarageV[234]$/.test(k)||k.startsWith('rokkiralli-driver-v1:')||k==='rokkiralli-preferences-v1';
const changed=()=>window.dispatchEvent(new Event('garage:changed'));
const copy=v=>structuredClone(v);
window.GarageStore={get owner(){return owner;},getItem(k){return owner?(values[k]??null):localStorage.getItem(k);},setItem(k,v){v=String(v);if(!allowed(k))throw Error('Okänd datanyckel');if(this.getItem(k)===v)return;if(owner)values[k]=v;else localStorage.setItem(k,v);changed();},
 enter(user,bundle){this.validate(bundle);owner=user;values=Object.assign(Object.create(null),bundle.values);runs=new Map(bundle.runs.map(r=>[r.id,copy(r)]));},leave(){owner=null;values=Object.create(null);runs.clear();},
 validate(b){
  if(b?.format!=='rokkiralli-account-v1'||!b.values||typeof b.values!=='object'||Array.isArray(b.values)||!Array.isArray(b.runs)||b.runs.length>500)throw Error('Ogiltig kontobackup.');
  for(const [k,v]of Object.entries(b.values)){
   if(!allowed(k)||typeof v!=='string')throw Error('Ogiltig kontodata.');if(k==='rokkiralli-driver-v1:last')continue;
   const data=JSON.parse(v);if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Ogiltig sparad uppgift.');
   if(/^rokkiralliGarageV[234]$/.test(k)&&(!Array.isArray(data.projects)||data.projects.length>1000||!Array.isArray(data.setups)||!Array.isArray(data.parts)))throw Error('Ogiltigt bilgarage.');
   if(k.startsWith('rokkiralli-driver-v1:')&&(data.version!==1||typeof data.name!=='string'||!Array.isArray(data.entries)||data.entries.length>5000||!data.notes||!data.checked))throw Error('Ogiltig förarprofil.');
  }
  const ids=new Set();for(const r of b.runs){if(typeof r.id!=='string'||ids.has(r.id)||r.schema!=='rokkiralli-power-v1'||!Array.isArray(r.samples)||r.samples.length>50000||!r.config||!Array.isArray(r.manualRpm)||!Array.isArray(r.needle)||!Number.isFinite(Date.parse(r.created)))throw Error('Ogiltig effektmätning.');ids.add(r.id);if(window.PowerMath)PowerMath.validateConfig(r.config);if(r.blob&&(!(r.blob instanceof Blob)||!/^video\/(mp4|webm|quicktime)/.test(r.blob.type)))throw Error('Ogiltig video.');}
  return b;
 },
 bundle(){return {format:'rokkiralli-account-v1',values:{...values},runs:[...runs.values()].map(copy)};},
 async guest(){const v={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(allowed(k)&&!/^rokkiralliGarageV[23]$/.test(k))v[k]=localStorage.getItem(k);}return {format:'rokkiralli-account-v1',values:v,runs:await window.GaragePower.guestRuns()};},
 runStore:{getAll:()=>[...runs.values()].map(copy),get:id=>runs.has(id)?copy(runs.get(id)):undefined,put:r=>{runs.set(r.id,copy(r));changed();return r.id;},delete:id=>{runs.delete(id);changed();}}
};})();
