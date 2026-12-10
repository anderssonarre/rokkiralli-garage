/* Shared, read-only parsers for public Rokkiralli results. No remote scripts are evaluated. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.RokkiralliResults=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const HOME='http://www.rokkiralli.info/';
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',auml:'ä',Auml:'Ä',ouml:'ö',Ouml:'Ö',aring:'å',Aring:'Å',ndash:'–',mdash:'—'};
function decode(s){return String(s||'').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(_,e)=>{if(e[0]==='#'){const n=e[1].toLowerCase()==='x'?parseInt(e.slice(2),16):parseInt(e.slice(1),10);return n>=0&&n<=0x10ffff?String.fromCodePoint(n):'';}return entities[e]??'&'+e+';';});}
function text(s){return decode(String(s||'').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<br\s*\/?>/gi,' ').replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim();}
function attrs(s){const out={};for(const m of s.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))out[m[1].toLowerCase()]=decode(m[2]??m[3]??m[4]);return out;}
function links(html,base=HOME){const out=[];for(const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)){const a=attrs(m[1]);if(!a.href)continue;let url;try{url=new URL(a.href,base);if(!['http:','https:'].includes(url.protocol))continue;}catch(e){continue;}
 const images=[...m[2].matchAll(/<img\b([^>]*)>/gi)].map(x=>{const a=attrs(x[1]);return a.alt||a.src?.split('/').pop()||'';}).join(' ');
 out.push({url:url.href,label:text(m[2])||images,context:text(html.slice(Math.max(0,m.index-400),Math.min(html.length,m.index+m[0].length+160))),offset:m.index});}return out;}
function title(html){return text((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)||[])[1]).replace(/ - Google Drive$/,'');}
function dateInfo(s,yearHint){let m=s.match(/(\d{1,2})\.?\s*[-–]\s*(\d{1,2})\.(\d{1,2})\.(\d{2,4})?/);let day,end,month,year;
 if(m){day=+m[1];end=+m[2];month=+m[3];year=m[4]?+m[4]:+yearHint;}
 else {m=s.match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})/);if(!m)return {start:null,end:null,year:yearHint||null};day=end=+m[1];month=+m[2];year=+m[3];}
 if(year<100)year+=2000;if(!year||month<1||month>12||day<1||day>31||end<day||end>31)return {start:null,end:null,year:yearHint||null};
 const iso=d=>`${year}-${String(month).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
 return {start:iso(day),end:iso(end),year};}
function boardRef(link){const m=/[?;]board=(\d+)\.(\d+)/.exec(link.url);return m?{...link,id:m[1],offset:+m[2]}:null;}
function parseIndex(home,results,forum,archive){const h=links(home),r=links(results),f=[...links(forum),...links(archive),...h];const boards=new Map();
 for(const l of f){const b=boardRef(l),year=/(?:kisainfot?|kisainfo)\s*(20\d{2})/i.exec(l.label);if(b&&year)boards.set(b.id,{id:b.id,year:+year[1],label:l.label,url:HOME+'forum/index.php?board='+b.id+'.0'});}
 const points=[],seasons=[];for(const l of r){if(!/\.pdf(?:[?#]|$)/i.test(l.url)&&!/tulokset\d{4}\.html/i.test(l.url))continue;
  const path=new URL(l.url).pathname,ys=[...path.matchAll(/(?:19|20)\d{2}/g)],short=/[ _/](\d{2})\.pdf$/i.exec(path),year=ys.length?+ys[0][0]:(short?2000+Number(short[1]):null);
  const klass=className(decodeURIComponent(path)+' '+l.label);
  if(klass&&/pors|pör|junior|kardaani|vetari|lady|super|senior/i.test(path)&&!/mestarit/i.test(path))points.push({...l,year,className:klass,season:/talvi|super_t\d|super_talvi/i.test(path)?'Vinter':'Sommar'});
  else if(/tulokset/i.test(path))seasons.push({...l,year});
 }
 // Keep each published season/class separately; never silently compare winter and summer.
 const latest=new Map();for(const p of points){const k=p.className+'|'+p.season;if(!latest.has(k)||(p.year||0)>(latest.get(k).year||0))latest.set(k,p);}
 const currentSheets=h.filter(l=>sheetUrl(l.url)).map(l=>({...l,day:/tultausu|sunnuntai/i.test(l.label)?'Söndag':/tultau2|lauantai/i.test(l.label)?'Lördag':'Dag ej angiven'}));
 return {boards:[...boards.values()].sort((a,b)=>b.year-a.year),points,latestPoints:[...latest.values()],seasons,currentSheets,homeTitle:title(home)};}
function parseBoard(html,id,year){const events=new Map(),pages=new Set();for(const l of links(html)){const t=/[?;]topic=(\d+)\.0(?:$|#)/.exec(l.url);
 if(t&&l.label&&!/^Vs:|^Re:|klo\s*:/i.test(l.label)&&!events.has(t[1])){const dates=dateInfo(l.label,year);if(dates.start||/\d{1,2}[.\-]/.test(l.label))events.set(t[1],{id:t[1],name:l.label,...dates,year:dates.year||year,source:HOME+'forum/index.php?topic='+t[1]+'.0'});}
 const b=boardRef(l);if(b&&b.id===String(id)&&!/[?;]sort=/.test(l.url))pages.add(b.offset);}
 return {events:[...events.values()].sort((a,b)=>(b.start||'').localeCompare(a.start||'')),pages:[...pages].sort((a,b)=>a-b)};}
function sheetUrl(s){try{const u=new URL(s);if(u.hostname!=='docs.google.com'||!/^\/spreadsheets\/d\/(?:e\/)?[\w-]+\/(?:pubhtml|pub)(?:\/sheet)?$/.test(u.pathname))return null;u.protocol='https:';u.hash='';return u.href;}catch(e){return null;}}
function dayOf(s){return /lauantai|\bla\b/i.test(s)?'Lördag':/sunnuntai|\bsu\b/i.test(s)?'Söndag':null;}
function parseEvent(html,id){const all=links(html),sheets=new Map();for(const l of all){const url=sheetUrl(l.url);if(url&&!sheets.has(url)){let before=text(html.slice(Math.max(0,l.offset-150),l.offset));sheets.set(url,{url,label:l.label,day:dayOf(before)||dayOf(l.label)||'Dag ej angiven'});}}
 const files=all.filter(l=>/\.(?:xlsx?|xlsm|pdf)(?:[?#]|$)/i.test(l.url));const pages=new Set();for(const l of all){const m=/[?;]topic=(\d+)\.(\d+)(?:$|#)/.exec(l.url);if(m&&m[1]===String(id))pages.add(+m[2]);}
 return {name:title(html).replace(/^Vs:\s*/i,''),sheets:[...sheets.values()],files,pages:[...pages].sort((a,b)=>a-b)};}
function jsString(s){return JSON.parse(s.replace(/\\x([\da-f]{2})/gi,(_,h)=>'\\u00'+h));}
function parseWorkbook(html,url){const sheets=[];for(const m of html.matchAll(/items\.push\(\{name:\s*("(?:\\.|[^"\\])*"),\s*pageUrl:\s*("(?:\\.|[^"\\])*"),\s*gid:\s*"(-?\d+)"/g)){
 try{const u=sheetUrl(jsString(m[2]));if(u)sheets.push({name:jsString(m[1]),url:u,gid:m[3]});}catch(e){}}
 if(!sheets.length&&/<table\b/i.test(html)){const u=new URL(url);sheets.push({name:title(html)||'Tulostaulu',url,gid:u.searchParams.get('gid')||'0'});}
 return {title:title(html),sheets};}
function className(s){s=String(s).toLowerCase().replace(/[._-]/g,' ');if(/super\s*senior|supersenior|\bs\s+s\b/.test(s))return 'Super Senior';if(/senior|sennu|\bsen\b/.test(s))return 'Senior';if(/junior|junnu|\bjun\b/.test(s))return 'Junior';if(/kardaani|\bkard\b/.test(s))return 'Kardaani';if(/vetari|\bvet\b/.test(s))return 'Vetari';if(/lady|leidi/.test(s))return 'Lady';if(/super|\bsup\b/.test(s))return 'Super';return null;}
function phase(s){s=String(s).toLowerCase();if(/alkuer|\bae\d+\b/.test(s))return 'Alkuerä';if(/keräily|keraily/.test(s))return 'Keräilyerä';if(/last\s*call|\blc\b/.test(s))return 'Last call';if(/semi/.test(s))return 'Semifinal';const m=/\b([a-z])\s*[-–]?\s*fin/.exec(s);return m?m[1].toUpperCase()+'-final':/finaali|final|\bfin\b/.test(s)?'Final':null;}
function parseTable(html){const tables=[];for(const tm of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)){const grid=[],origins=[];let ri=0;
 for(const row of tm[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){const cells=[...row[1].matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)];if(!cells.length)continue;if(ri>3000)throw Error('Tabellen har för många rader.');grid[ri]??=[];let col=0;
 for(const m of cells){while(grid[ri][col]!==undefined)col++;const a=attrs(m[1]),cs=Math.min(300,Math.max(1,+a.colspan||1)),rs=Math.min(300,Math.max(1,+a.rowspan||1));if(col+cs>500)throw Error('Tabellen har för många kolumner.');const cell={r:ri,c:col,cs,rs,text:text(m[2])};origins.push(cell);
 for(let r=ri;r<ri+rs;r++){grid[r]??=[];for(let c=col;c<col+cs;c++)grid[r][c]=cell;}col+=cs;}ri++;}
 if(origins.length)tables.push({grid,origins});}return tables;}
function competitor(s){const m=/^\s*(?:(J|K|V|L|S)\s*)?0*(\d{1,5})\s*$/i.exec(String(s));return m?{number:String(+m[2]),prefix:(m[1]||'').toUpperCase()}:null;}
function extractHeats(html,sheet={}){const heats=[],drivers=[],tables=parseTable(html);let candidateHeaders=0;
 for(const table of tables){const {grid,origins}=table;const get=(r,c)=>grid[r]?.[c]?.text||'';
 if(/kuljettaja|driver/i.test(sheet.name||'')){let klass=null;for(let r=0;r<grid.length;r++){const row=origins.filter(x=>x.r===r);const h=row.find(x=>className(x.text)&&x.cs>=2);if(h){klass=className(h.text);continue;}if(klass){const n=row.find(x=>competitor(x.text));if(n){const after=row.filter(x=>x.c>n.c).map(x=>x.text);if(after[0])drivers.push({className:klass,number:competitor(n.text).number,name:after[0],team:after[2]||'',car:after[3]||''});}}}continue;}
 const headers=origins.filter(x=>x.cs===2&&/^\d{1,3}(?:\s+[A-Z])?$/.test(x.text));candidateHeaders+=headers.length;
 for(const h of headers){let group=null;for(let r=h.r-1;r>=Math.max(0,h.r-4);r--){const g=grid[r]?.[h.c];if(g&&className(g.text)&&phase(g.text)){group=g;break;}}if(!group)continue;
 const data=[];for(let r=h.r+1;r<grid.length;r++){if(origins.some(x=>x.r===r&&(phase(x.text)&&className(x.text))))break;const start=get(r,h.c),result=get(r,h.c+1),code=get(r,h.c+2);if(!start&&!result&&!code){if(data.length)break;continue;}
 if(!competitor(start)&&!competitor(result)){if(data.length)break;continue;}data.push({start,result,code:code.length<20?code:'',row:r+1});}
 if(data.length)heats.push({id:(sheet.gid||'')+':'+h.r+':'+h.c,number:h.text,className:className(group.text),phase:phase(group.text),group:group.text,rows:data,row:h.r+1,col:h.c+1,gid:sheet.gid||'',sheetName:sheet.name||'',source:sheet.url||''});
 }
 }
 return {heats,drivers,candidateHeaders,unparsedHeaders:Math.max(0,candidateHeaders-heats.length)};}
function findHeats(heats,query,klass=''){const q=competitor(query);if(!q)return [];const prefix={J:'Junior',K:'Kardaani',V:'Vetari',L:'Lady',S:'Super'},wanted=prefix[q.prefix]||klass;
 return heats.filter(h=>(!wanted||h.className===wanted)&&h.rows.some(r=>[r.start,r.result].some(v=>competitor(v)?.number===q.number))).map(h=>{const starter=h.rows.findIndex(r=>competitor(r.start)?.number===q.number),result=h.rows.findIndex(r=>competitor(r.result)?.number===q.number);return {...h,startRow:starter>=0?starter+1:null,resultRow:result>=0?result+1:null,code:result>=0?h.rows[result].code:'',queryNumber:q.number};});}
return {HOME,decode,text,links,title,dateInfo,parseIndex,parseBoard,parseEvent,parseWorkbook,parseTable,extractHeats,findHeats,competitor,className,sheetUrl,dayOf};
});
