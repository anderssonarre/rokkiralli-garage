/* Rokkiralli Garage – lokal kontotjänst (ingen server).
   Ersätter den tidigare Netlify-servern. Samma API (/api/account) besvaras här i webbläsaren
   och allt sparas i IndexedDB på den här enheten. Lösenord sparas aldrig i klartext:
   de hashas med PBKDF2-SHA256 (310 000 varv, unikt salt per konto). */
(()=>{'use strict';
const DB='rokkiralli-local-accounts',VER=1,ITER=310000,MiB=1048576,WEEK=7*86400000,SESSION='rokkiralli-local-session';
const enc=new TextEncoder(),dec=new TextDecoder();
const hex=b=>[...new Uint8Array(b)].map(n=>n.toString(16).padStart(2,'0')).join('');
const rand=n=>hex(crypto.getRandomValues(new Uint8Array(n)));
const sha=async v=>hex(await crypto.subtle.digest('SHA-256',typeof v==='string'?enc.encode(v):v));
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
function equal(a,b){if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}

let dbp;function db(){return dbp??=new Promise((res,rej)=>{const r=indexedDB.open(DB,VER);r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore('users',{keyPath:'username'});d.createObjectStore('sessions',{keyPath:'tokenHash'});d.createObjectStore('chunks');d.createObjectStore('snapshots',{keyPath:'userId'});};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});}
async function tx(stores,mode,fn){const d=await db();return new Promise((res,rej)=>{const t=d.transaction(stores,mode),s=Object.fromEntries([].concat(stores).map(n=>[n,t.objectStore(n)]));let out;const req=q=>new Promise((ok,no)=>{q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);});Promise.resolve(fn(s,req)).then(v=>out=v,e=>{try{t.abort();}catch{}rej(e);});t.oncomplete=()=>res(out);t.onerror=()=>rej(t.error);t.onabort=()=>rej(t.error||Error('Avbrutet'));});}
const get=(store,key)=>tx(store,'readonly',(s,r)=>r(s[store].get(key)));
const put=(store,val,key)=>tx(store,'readwrite',(s,r)=>r(key===undefined?s[store].put(val):s[store].put(val,key)));
const del=(store,key)=>tx(store,'readwrite',(s,r)=>r(s[store].delete(key)));
const all=store=>tx(store,'readonly',(s,r)=>r(s[store].getAll()));

function username(v){const s=String(v||'').normalize('NFKC').trim().toLowerCase();if(!/^[a-z0-9åäö][a-z0-9åäö._-]{2,31}$/.test(s))fail(400,'Använd 3–32 tecken: bokstäver, siffror, punkt, bindestreck eller understreck.');return s;}
function password(v){if(typeof v!=='string'||v.length<12||v.length>128)fail(400,'Lösenordet ska innehålla 12–128 tecken.');return v;}
async function derive(pass,salt){const k=await crypto.subtle.importKey('raw',enc.encode(pass),'PBKDF2',false,['deriveBits']);return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:Uint8Array.from(salt.match(/../g),x=>parseInt(x,16)),iterations:ITER},k,256));}
async function hashPassword(p){const salt=rand(16);return `pbkdf2$${ITER}$${salt}$${await derive(p,salt)}`;}
async function verify(p,encoded){const x=String(encoded||'').split('$');const ok=x.length===4&&x[0]==='pbkdf2'&&+x[1]===ITER;const h=await derive(p,ok?x[2]:'0'.repeat(32));return ok&&equal(h,x[3]);}
const recovery=()=>rand(24).match(/.{1,8}/g).join('-');
const recoveryHash=v=>sha(String(v||'').replace(/[\s-]/g,'').toLowerCase());
const clean=u=>({id:u.id,username:u.username});

/* Enkel spärr mot gissning av lösenord på samma enhet. */
const tries=new Map();function limit(key,max,sec){const now=Date.now(),t=tries.get(key);if(!t||t.until<now){tries.set(key,{n:1,until:now+sec*1000});return;}if(++t.n>max)fail(429,'För många försök. Vänta en stund och försök igen.');}

async function issue(u){const token=rand(32);await put('sessions',{tokenHash:await sha(token),userId:u.id,username:u.username,authVersion:u.authVersion,expires:Date.now()+WEEK});try{localStorage.setItem(SESSION,token);}catch{}}
async function current(){let token='';try{token=localStorage.getItem(SESSION)||'';}catch{}if(!/^[a-f0-9]{64}$/.test(token))fail(401,'Logga in för att öppna ditt konto.');const s=await get('sessions',await sha(token));if(!s||s.expires<Date.now())fail(401,'Din inloggning har gått ut. Logga in igen.');const u=await get('users',s.username);if(!u||u.id!==s.userId||u.authVersion!==s.authVersion)fail(401,'Din inloggning har gått ut. Logga in igen.');return {u,token};}
async function dropSessions(userId){const ss=await all('sessions');for(const s of ss)if(s.userId===userId||s.expires<Date.now())await del('sessions',s.tokenHash);}

function validHash(v){if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))fail(400,'Ogiltig filreferens.');return v;}
function manifest(m){if(!m||m.version!==1||!Array.isArray(m.document)||!m.document.length||m.document.length>32||!Array.isArray(m.files)||m.files.length>256)fail(400,'Ogiltigt datapaket.');let t=0;for(const d of [...m.document,...m.files]){validHash(d?.hash);if(!Number.isInteger(d.size)||d.size<1||d.size>MiB)fail(400,'Ogiltig filstorlek.');t+=d.size;}if(t>256*MiB)fail(413,'Kontots datapaket får vara högst 256 MB.');return {version:1,document:m.document.map(({hash,size})=>({hash,size})),files:m.files.map(({hash,size})=>({hash,size}))};}

async function handle(action,method,headers,body){
 const json=()=>{try{const b=JSON.parse(typeof body==='string'?body:dec.decode(body||new Uint8Array()));if(!b||typeof b!=='object'||Array.isArray(b))throw 0;return b;}catch{fail(400,'Ogiltiga uppgifter.');}};
 if(!crypto.subtle)fail(503,'Appen måste öppnas via sin säkra adress (https).');
 if(['register','login','recover'].includes(action)){
  if(method!=='POST')fail(405,'Använd formuläret i appen.');
  const b=json(),name=username(b.username);limit('auth:'+name,15,900);
  if(action==='register'){const pass=password(b.password);if(await get('users',name))fail(409,'Användarnamnet är upptaget på den här enheten. Välj ett annat.');const code=recovery(),u={id:crypto.randomUUID(),username:name,authVersion:1,passwordHash:await hashPassword(pass),recoveryHash:await recoveryHash(code),created:Date.now()};await put('users',u);await issue(u);return [201,{user:clean(u),recoveryCode:code}];}
  const u=await get('users',name);
  if(action==='login'){const pass=typeof b.password==='string'&&b.password.length<=128?b.password:'';if(!await verify(pass,u?.passwordHash)||!u)fail(401,'Fel användarnamn eller lösenord.');await issue(u);return [200,{user:clean(u)}];}
  if(!u||!equal(await recoveryHash(b.recoveryCode),u.recoveryHash))fail(401,'Användarnamnet eller återställningskoden stämmer inte.');
  const code=recovery();u.passwordHash=await hashPassword(password(b.password));u.recoveryHash=await recoveryHash(code);u.authVersion++;await put('users',u);await dropSessions(u.id);await issue(u);return [200,{user:clean(u),recoveryCode:code}];
 }
 const {u,token}=await current();
 if(headers['x-garage-user']&&headers['x-garage-user']!==u.id)fail(409,'Ett annat konto är inloggat i en annan flik. Ladda om sidan.');
 if(action==='session'&&method==='GET')return [200,{user:clean(u)}];
 if(action==='logout'&&method==='POST'){await del('sessions',await sha(token));try{localStorage.removeItem(SESSION);}catch{}return [200,{ok:true}];}
 if(action==='password'&&method==='POST'){limit('pw:'+u.id,8,900);const b=json();if(typeof b.currentPassword!=='string'||!await verify(b.currentPassword,u.passwordHash))fail(401,'Nuvarande lösenord stämmer inte.');u.passwordHash=await hashPassword(password(b.password));u.authVersion++;await put('users',u);await dropSessions(u.id);await issue(u);return [200,{ok:true}];}
 if(action==='data'&&method==='GET'){const s=await get('snapshots',u.id);return [200,s?{revision:s.revision,manifest:s.manifest,updatedAt:s.updatedAt}:{revision:0,manifest:null,updatedAt:null}];}
 if(action==='missing'&&method==='POST'){const b=json();if(!Array.isArray(b.hashes)||b.hashes.length>512)fail(400,'Ogiltig fillista.');const missing=[];for(const h of b.hashes){validHash(h);if(!await get('chunks',u.id+'/'+h))missing.push(h);}return [200,{missing}];}
 if(action==='chunk'){const h=validHash(headers.__hash),key=u.id+'/'+h;
  if(method==='GET'){const d=await get('chunks',key);if(!d)fail(404,'Filen finns inte på kontot.');return [200,d,true];}
  if(method!=='PUT')fail(405,'Ogiltig metod.');const bytes=body instanceof Uint8Array?body:new Uint8Array(body||[]);if(!bytes.length||bytes.length>MiB||await sha(bytes)!==h)fail(400,'Filkontrollen misslyckades.');await put('chunks',bytes,key);return [200,{ok:true}];}
 if(action==='data'&&method==='PUT'){const b=json(),m=manifest(b.manifest);if(!Number.isInteger(b.revision)||b.revision<0)fail(400,'Ogiltig version.');for(const d of [...m.document,...m.files]){const c=await get('chunks',u.id+'/'+d.hash);if(!c||c.length!==d.size)fail(400,'Alla filer har inte sparats. Försök igen.');}
  const s=await get('snapshots',u.id)||{userId:u.id,revision:0,manifest:null};if(s.revision!==b.revision)fail(409,'Kontot har ändrats i en annan flik. Välj vilken version du vill använda.');
  const old=s.manifest;s.manifest=m;s.revision++;s.updatedAt=new Date().toISOString();await put('snapshots',s);
  /* Rensa filbitar som varken nya eller förra versionen använder. */
  try{const keep=new Set([...m.document,...m.files,...(old?[...old.document,...old.files]:[])].map(d=>u.id+'/'+d.hash));await tx('chunks','readwrite',async(st,r)=>{const keys=await r(st.chunks.getAllKeys());for(const k of keys)if(k.startsWith(u.id+'/')&&!keep.has(k))st.chunks.delete(k);});}catch{}
  return [200,{revision:s.revision,updatedAt:s.updatedAt}];}
 fail(404,'Åtgärden finns inte.');
}

const realFetch=window.fetch.bind(window);
window.fetch=async function(input,init={}){
 const url=new URL(typeof input==='string'?input:input.url,location.href);
 if(/\/api\/results$/.test(url.pathname))return new Response(JSON.stringify({error:'Ingen resultatserver – sparade källor används.'}),{status:503,headers:{'Content-Type':'application/json'}});
 if(!/\/api\/account$/.test(url.pathname))return realFetch(input,init);
 const method=(init.method||'GET').toUpperCase(),headers={};for(const [k,v] of Object.entries(init.headers||{}))headers[k.toLowerCase()]=v;headers.__hash=url.searchParams.get('hash');
 let body=init.body;if(body instanceof ArrayBuffer)body=new Uint8Array(body);else if(body instanceof Blob)body=new Uint8Array(await body.arrayBuffer());
 try{const [status,data,raw]=await handle(url.searchParams.get('action')||'session',method,headers,body);return raw?new Response(data,{status,headers:{'Content-Type':'application/octet-stream'}}):new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});}
 catch(e){if(!e.status)console.error('Lokal kontotjänst:',e);return new Response(JSON.stringify({error:e.status?e.message:'Lagringen på enheten är inte tillgänglig. Kontrollera att privat surfning är avstängd.'}),{status:e.status||503,headers:{'Content-Type':'application/json'}});}
};
/* Be webbläsaren att inte rensa appens data automatiskt. */
try{navigator.storage?.persist?.();}catch{}
})();
