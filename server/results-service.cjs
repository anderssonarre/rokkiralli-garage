'use strict';
const P=require('./results-core.cjs');
const cache=new Map(),inflight=new Map();
const TTL={index:300,board:300,event:120,workbook:60,sheet:30,document:60};
const ROOT=P.HOME;
function checkedURL(value,kind){const u=new URL(value);if(u.username||u.password||u.port)throw Error('Otillåten källadress.');
 if(kind==='google'){if(!P.sheetUrl(u.href))throw Error('Endast publicerade Google-kalkylblad kan hämtas.');return u.href;}
 if(!['rokkiralli.info','www.rokkiralli.info'].includes(u.hostname)||!['http:','https:'].includes(u.protocol))throw Error('Endast rokkiralli.info kan hämtas.');
 if(kind==='document'&&!/^\/(?:[\w% .-]+\/)*[\w% .-]+\.(?:pdf|xlsx?|xlsm|html?)$/i.test(u.pathname))throw Error('Ogiltig dokumentadress.');
 return u.href;}
async function download(url,kind='source',redirects=0){checkedURL(url,kind);if(redirects>4)throw Error('För många omdirigeringar från källan.');
 const response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(18000),headers:{'User-Agent':'RokkiralliGarage/1.0 (public results reader)','Accept':'text/html,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,*/*;q=0.5'}});
 if([301,302,303,307,308].includes(response.status)){const next=new URL(response.headers.get('location'),url).href;return download(next,kind,redirects+1);}
 if(!response.ok)throw Error('Källan svarade HTTP '+response.status+'.');
 const max=kind==='document'?15*1024*1024:5*1024*1024;if(Number(response.headers.get('content-length'))>max)throw Error('Källfilen är för stor.');
 const reader=response.body.getReader();let bytes=0,parts=[];for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.length;if(bytes>max){await reader.cancel();throw Error('Källfilen är för stor.');}parts.push(Buffer.from(value));}
 return {body:Buffer.concat(parts),contentType:response.headers.get('content-type')||'application/octet-stream',lastModified:response.headers.get('last-modified'),fetchedAt:new Date().toISOString(),source:url};}
async function cached(key,seconds,loader){const prior=cache.get(key),now=Date.now();if(prior&&now-prior.time<seconds*1000)return prior.value;if(inflight.has(key))return inflight.get(key);
 const work=loader().then(value=>{if(cache.size>200)cache.delete(cache.keys().next().value);cache.set(key,{time:Date.now(),value});return value;}).finally(()=>inflight.delete(key));inflight.set(key,work);return work;}
const html=async u=>(await download(u)).body.toString('utf8');
function numeric(s,label){if(!/^\d{1,7}$/.test(String(s)))throw Error('Ogiltigt '+label+'.');return String(s);}
async function getIndex(){const urls=[ROOT,ROOT+'tulokset.htm',ROOT+'forum/index.php',ROOT+'forum/index.php?board=46.0'];const got=await Promise.allSettled(urls.map(html));
 if(got[0].status==='rejected'&&got[1].status==='rejected')throw Error('Rokkiralli.info kunde inte nås. Prova igen senare.');
 const sources=got.map((v,i)=>({url:urls[i],ok:v.status==='fulfilled',error:v.status==='rejected'?v.reason.message:null}));
 const data=P.parseIndex(...got.map(v=>v.status==='fulfilled'?v.value:''));return {...data,sources,complete:sources.every(s=>s.ok),fetchedAt:new Date().toISOString()};}
async function route(params){const op=params.get('op')||'index',id=params.get('id'),offset=params.get('offset')||'0';
 if(op==='index')return cached('index',TTL.index,getIndex);
 if(op==='board'){numeric(id,'arkiv');numeric(offset,'sidnummer');const year=Number(params.get('year'))||null;if(year&&(year<2000||year>2100))throw Error('Ogiltigt år.');const url=ROOT+`forum/index.php?board=${id}.${offset}`;return cached(url,TTL.board,async()=>({...P.parseBoard(await html(url),id,year),source:url,year,fetchedAt:new Date().toISOString()}));}
 if(op==='event'){numeric(id,'tävling');numeric(offset,'sidnummer');const url=ROOT+`forum/index.php?topic=${id}.${offset}`;return cached(url,TTL.event,async()=>({...P.parseEvent(await html(url),id),source:url,fetchedAt:new Date().toISOString()}));}
 if(op==='workbook'){const workbookURL=new URL(checkedURL(params.get('url'),'google'));workbookURL.pathname=workbookURL.pathname.replace(/\/sheet$/,'');for(const param of ['gid','single','widget','headers'])workbookURL.searchParams.delete(param);const url=workbookURL.href;return cached(url,TTL.workbook,async()=>{const r=await download(url,'google'),data=P.parseWorkbook(r.body.toString('utf8'),url);if(!data.sheets.length)throw Error('Kalkylbladet är inte längre publicerat eller formatet känns inte igen.');return {...data,source:url,fetchedAt:r.fetchedAt};});}
 if(op==='sheet'){const url=checkedURL(params.get('url'),'google');return cached(url,TTL.sheet,async()=>{const r=await download(url,'google'),text=r.body.toString('utf8');if(!/<table\b/i.test(text))throw Error('Ingen läsbar tabell hittades i bladet.');return {html:text,source:url,fetchedAt:r.fetchedAt};});}
 if(op==='document'){const url=checkedURL(params.get('url'),'document');return cached('document:'+url,TTL.document,async()=>{const r=await download(url,'document');if(!r.body.subarray(0,5).equals(Buffer.from('%PDF-'))&&!/\.xlsx?(?:[?#]|$)/i.test(url))throw Error('Dokumentet är ingen läsbar PDF/Excel-fil. Öppna originalet i stället.');return {...r,binary:true};});}
 throw Error('Okänd resultatfunktion.');}
async function handle(query){try{const result=await route(query);if(result.binary)return {status:200,headers:{'Content-Type':result.contentType,'X-Source-Fetched-At':result.fetchedAt,'Access-Control-Expose-Headers':'X-Source-Fetched-At','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'self'",'Content-Disposition':'inline'},body:result.body};return {status:200,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'},body:JSON.stringify(result)};
 }catch(e){return {status:502,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':'*'},body:JSON.stringify({error:e.message,fetchedAt:null})};}}
module.exports={handle,route,checkedURL,TTL};
