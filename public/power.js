'use strict';
// Road-load estimate. Saved measurements can sync to the signed-in account.
(function(){
 const HP=735.49875, G=9.80665;
 const finite=x=>typeof x==='number'&&Number.isFinite(x);
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 const radians=x=>x*Math.PI/180;
 function haversine(a,b){const p=radians(b.lat-a.lat),q=radians(b.lon-a.lon);return 6371000*2*Math.asin(Math.sqrt(Math.sin(p/2)**2+Math.cos(radians(a.lat))*Math.cos(radians(b.lat))*Math.sin(q/2)**2));}
 function physics(v,a,c){const theta=Math.atan(c.grade/100),air=v+c.wind;
  const inertia=c.mass*(1+c.rot/100)*a, rolling=c.mass*G*c.crr*Math.cos(theta),slope=c.mass*G*Math.sin(theta),drag=.5*c.rho*c.cda*air*Math.abs(air);
  const watts=(inertia+rolling+slope+drag)*v;
  return {watts,wheel:watts/HP,engine:watts/(c.eta/100)/HP};
 }
 function validateConfig(c){const ranges={mass:[100,10000],gear:[.1,10],final:[.1,10],circ:[.5,5],crr:[0,.2],cda:[0,5],rho:[.5,2],wind:[-30,30],grade:[-30,30],rot:[0,30],eta:[30,100],window:[2,10],accuracy:[1,100]};
  for(const [k,[a,b]] of Object.entries(ranges))if(!finite(c[k])||c[k]<a||c[k]>b)throw Error('Kontrollera mätinställningen: '+k);
  if(!['manual','analog','gear'].includes(c.rpmMode))throw Error('Okänd varvtalskälla.');return c;
 }
 function interpolate(points,t,maxGap){if(!points.length)return null;const exact=points.find(x=>Math.abs(x.t-t)<.05);if(exact)return exact.rpm;
  for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i];if(t>=a.t&&t<=b.t&&b.t-a.t<=maxGap)return a.rpm+(b.rpm-a.rpm)*(t-a.t)/(b.t-a.t);}return null;
 }
 function rpmAt(run,t,v){const mode=run.config.rpmMode,vt=t+run.offset;
  // Explicitly annotated video values override optical detection, never silently become gear-derived.
  const manual=interpolate(run.manualRpm,vt,3);
  if(mode==='manual')return {value:manual,source:'Avläst video'};
  if(mode==='gear')return {value:finite(v)?v*60*run.config.gear*run.config.final/run.config.circ:null,source:'Beräknat från utväxling'};
  return {value:manual??interpolate(run.needle.filter(x=>x.confidence>=.3),vt,.7),source:manual!==null?'Avläst video':'Kamera • beta'};
 }
 function analyse(run){const c=validateConfig(run.config),raw=run.samples,from=run.from||0,to=run.to??Infinity;let dist=0;
  const clean=raw.map((x,i)=>{const prev=raw[i-1],dt=prev?x.t-prev.t:0;let speed=finite(x.speed)&&x.speed>=0?x.speed:null,source='GPS-fart';
   if(speed===null&&prev&&dt>.3&&dt<=2.5&&x.accuracy<=c.accuracy&&prev.accuracy<=c.accuracy){const d=haversine(prev,x);if(d>Math.max(3,(x.accuracy+prev.accuracy)*.7)){speed=d/dt;source='Positionsbaserad reserv';}}
   return {...x,speed,source,ok:finite(speed)&&speed<=100&&x.accuracy<=c.accuracy};
  });
  return clean.map((x,i)=>{const prev=clean[i-1];if(prev&&prev.ok&&x.ok&&x.t-prev.t<=2.5)dist+=(prev.speed+x.speed)*.5*(x.t-prev.t);
   let reason='',a=null,result=null;
   if(!x.ok)reason='GPS-fart saknas eller positionen är för osäker.';
   else if(x.t<from||x.t>to)reason='Utanför valt analysintervall.';
   else {const half=c.window/2,w=clean.filter(y=>y.t>=x.t-half-.001&&y.t<=x.t+half+.001);
    if(x.t-half<Math.max(from,clean[0].t)||x.t+half>Math.min(to,clean[clean.length-1].t))reason='Fönstret ligger vid intervallets kant.';
    else if(w.length<3||w[w.length-1].t-w[0].t<c.window*.6)reason='För få GPS-punkter i fönstret.';
    else if(w.some((y,j)=>!y.ok||(j&&y.t-w[j-1].t>2.5)))reason='Lucka eller osäker GPS i fönstret.';
    else {const mt=w.reduce((s,y)=>s+y.t,0)/w.length,mv=w.reduce((s,y)=>s+y.speed,0)/w.length,den=w.reduce((s,y)=>s+(y.t-mt)**2,0);
     a=w.reduce((s,y)=>s+(y.t-mt)*(y.speed-mv),0)/den;
     const err=Math.sqrt(w.reduce((s,y)=>s+(y.speed-(mv+a*(y.t-mt)))**2,0)/w.length);
     if(err>1.5)reason='Fartkurvan är ojämn: kontrollera GPS, spinn eller växling.';
     else if(a<=.05||x.speed<2)reason='Ingen tydlig acceleration vid denna punkt.';
     else if(a>15)reason='Orimlig acceleration: kontrollera GPS.';
     else {result=physics(mv+a*(x.t-mt),a,c);if(result.watts<=0){result=null;reason='Körmotståndsmodellen ger ingen positiv drivkraft.';}}
    }
   }
   const rpm=rpmAt(run,x.t,x.speed),torque=result&&finite(rpm.value)&&rpm.value>0?result.engine*HP*60/(2*Math.PI*rpm.value):null;
   return {...x,distance:dist,a,wheel:result?.wheel??null,engine:result?.engine??null,rpm:rpm.value,rpmSource:rpm.source,torque,reason};
  });
 }
 const mod=(x,m)=>(x%m+m)%m;
 function detectNeedle(data,width,height,cal){if(!cal||cal.points.length!==3)return null;
  const [hub,low,high]=cal.points.map(p=>({x:p.x*width,y:p.y*height}));
  const r=(Math.hypot(low.x-hub.x,low.y-hub.y)+Math.hypot(high.x-hub.x,high.y-hub.y))/2;
  if(r<12)return null;const start=Math.atan2(low.y-hub.y,low.x-hub.x),end=Math.atan2(high.y-hub.y,high.x-hub.x),span=mod((end-start)*cal.direction,Math.PI*2);
  if(span<.2)return null;
  const scores=[];for(let k=0;k<=180;k++){const angle=start+cal.direction*span*k/180;let s=0,n=0,hit=0;
   for(let f=.22;f<=.82;f+=.035){const px=Math.round(hub.x+Math.cos(angle)*r*f),py=Math.round(hub.y+Math.sin(angle)*r*f);if(px<0||px>=width||py<0||py>=height)continue;const idx=(py*width+px)*4,R=data[idx],B=data[idx+2],gr=data[idx+1];
    const val=cal.color==='red'?Math.max(0,R-Math.max(gr,B)-35)*(R>95?1:0):Math.max(0,(R+gr+B)/3-160);
    s+=val;n++;if(val>25)hit++;
   }scores.push({k,score:n?s/n:0,coverage:n?hit/n:0});
  }
  const best=scores.reduce((a,b)=>a.score>b.score?a:b),sorted=scores.map(x=>x.score).sort((a,b)=>a-b),median=sorted[Math.floor(sorted.length/2)];
  const other=Math.max(...scores.filter(x=>Math.abs(x.k-best.k)>8).map(x=>x.score));
  const confidence=clamp((best.score-median)/80,0,1)*best.coverage;
  if(best.score<25||best.coverage<.5||confidence<.3||other>best.score*.94)return null;
  return {rpm:cal.low+(cal.high-cal.low)*best.k/180,confidence};
 }
 window.PowerMath={physics,analyse,detectNeedle,rpmAt,validateConfig};
 const $=id=>document.getElementById(id);
 if(!$('power'))return;
 const ids={mass:'pwMass',gear:'pwGear',final:'pwFinal',circ:'pwCirc',crr:'pwCrr',cda:'pwCda',rho:'pwRho',wind:'pwWind',grade:'pwGrade',rot:'pwRot',eta:'pwEta',window:'pwWindow',accuracy:'pwAccuracy'};
 let stream=null,watch=null,recorder=null,chunks=[],lastGps=null,recording=false,preparing=false,starting=false,stopping=false,run=null,rows=[],cursor=0,url=null,clockTimer=null,needleTimer=null,wake=null,cal=null,calSteps=null,currentSaved=null;
 const video=$('pwVideo'),overlay=$('pwOverlay'),chart=$('pwChart'),offscreen=document.createElement('canvas');offscreen.width=480;offscreen.height=270;
 function status(s){$('pwStatus').textContent=s;}
 function readConfig(){const c={};for(const[k,id]of Object.entries(ids))c[k]=$(id).value.trim()===''?NaN:Number($(id).value);return validateConfig({...c,carId:$('pwCar').value,carName:$('pwCar').selectedOptions[0]?.textContent||'Bil',gearName:$('pwGearName').value,rpmMode:$('pwRpmMode').value,surface:$('pwSurface').value});}
 function writeConfig(c){for(const[k,id]of Object.entries(ids))$(id).value=c[k];$('pwGearName').value=c.gearName||'';$('pwRpmMode').value=c.rpmMode;$('pwSurface').value=c.surface||'.015';populateCars(c.carId);}
 function populateCars(id){try{const data=JSON.parse(GarageStore.getItem('rokkiralliGarageV4')||'{}');const cars=data.projects||[];const old=id||$('pwCar').value;
  $('pwCar').replaceChildren(...cars.map(c=>new Option((c.raceNumber?c.raceNumber+' · ':'')+c.name,c.id)));if(cars.some(c=>c.id===old))$('pwCar').value=old;
  }catch(e){console.warn(e);}}
 populateCars();$('pwCar').onchange=()=>{try{const c=JSON.parse(GarageStore.getItem('rokkiralliGarageV4')).projects.find(x=>x.id===$('pwCar').value);if(c?.weight>0)$('pwMass').value=c.weight;}catch(e){}};
 document.addEventListener('click',e=>{if(e.target.closest('[data-page="power"]')){populateCars();requestAnimationFrame(draw);}});
 function controls(){const busy=recording||starting||stopping;
  $('pwPrepare').disabled=!!stream||preparing||busy;$('pwStart').disabled=!stream||!lastGps||Date.now()-lastGps.timestamp>5000||lastGps.coords.accuracy>Number($('pwAccuracy').value)||!$('pwSafe').checked||busy;
  $('pwStop').disabled=!recording;$('pwRelease').disabled=(!stream&&watch===null)||busy;$('pwSettings').disabled=busy;
  for(const id of ['pwDemo','pwCalibrate','pwCalClear','pwRpmLow','pwRpmHigh','pwDirection','pwNeedle','pwOffset','pwFrom','pwTo','pwManualRpm','pwAddRpm','pwClearRpm','pwImport','pwVideoImport','pwRuns'])$(id).disabled=busy||preparing;
  $('pwSave').disabled=!run||busy||!!stream;$('pwExport').disabled=!run||busy||!!stream;$('pwVideoExport').disabled=!run?.blob||busy;$('pwDelete').disabled=!currentSaved||busy;
 }
 $('pwSafe').onchange=controls;
 async function release(){if(recording||starting||stopping)return; if(watch!==null)navigator.geolocation.clearWatch(watch);watch=null;lastGps=null;
  stream?.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;clearInterval(clockTimer);clockTimer=null;clearInterval(needleTimer);needleTimer=null;
  if(wake){try{await wake.release();}catch(e){}wake=null;}controls();}
 async function prepare(){try{if((location.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(location.hostname))||!window.isSecureContext||!navigator.mediaDevices?.getUserMedia||!navigator.geolocation||!window.MediaRecorder)throw Error('Kamera + GPS kräver HTTPS och stöd för videoinspelning. Öppna den publicerade appen i Safari eller Chrome.');
  if(!$('pwSafe').checked)throw Error('Bekräfta monterad telefon och avstängt område först.');readConfig();preparing=true;controls();
  await release();stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30,max:30}}});
  if(document.hidden)throw Error('Appen måste vara synlig när kameran aktiveras.');
  video.removeAttribute('src');if(url){URL.revokeObjectURL(url);url=null;}video.srcObject=stream;video.controls=false;await video.play();calSteps=null;
  status('Kameran är aktiv. Väntar på färsk GPS-position…');
  watch=navigator.geolocation.watchPosition(gps,e=>{lastGps=null;status('GPS: '+e.message+'. Kontrollera platsbehörighet och fri sikt mot himlen.');controls();},{enableHighAccuracy:true,maximumAge:0,timeout:10000});
  stream.getTracks().forEach(t=>t.addEventListener('ended',()=>{if(recording)stop('Kameran avbröts.');else{release();status('Kameran avbröts. Aktivera igen.');}}));
  clockTimer=setInterval(()=>{controls();if(recording){const elapsed=(Date.now()-run.startEpoch)/1000;$('pwLiveTime').textContent=elapsed.toFixed(1)+' s';if(elapsed>=120)stop('Mätningen stoppades vid 120 sekunder.');}},250);
  }catch(e){await release();status(e.message);}finally{preparing=false;controls();}}
 function gps(pos){lastGps=pos;const c=pos.coords;
  $('pwLiveSpeed').textContent=finite(c.speed)?(c.speed*3.6).toFixed(1)+' km/h':'Fart saknas';
  if(recording){const t=(pos.timestamp-run.startEpoch)/1000;if(t<0||Date.now()-pos.timestamp>5000||run.samples.length&&t<=run.samples[run.samples.length-1].t)return;
   run.samples.push({t,lat:c.latitude,lon:c.longitude,accuracy:c.accuracy,speed:finite(c.speed)?c.speed:null,altitude:finite(c.altitude)?c.altitude:null});
   rows=analyse(run);$('pwLiveDistance').textContent=(rows[rows.length-1]?.distance||0).toFixed(0)+' m';
   status('Spelar in • '+run.samples.length+' GPS-punkter • positionsfel ±'+c.accuracy.toFixed(0)+' m');
  }else if(stream)status('Kamera klar • GPS-position ±'+c.accuracy.toFixed(0)+' m'+(c.accuracy>Number($('pwAccuracy').value)?' • invänta bättre signal.':' • redo att starta.'));
  controls();
 }
 function freshRun(config){return {schema:'rokkiralli-power-v1',id:globalThis.crypto?.randomUUID?.()||String(Date.now()),created:new Date().toISOString(),config,samples:[],needle:[],manualRpm:[],offset:0,from:0,to:null,calibration:cal?structuredClone(cal):null,demo:false,blob:null};}
 async function start(){try{if(recording||starting||!stream)return;const c=readConfig();
  if(!$('pwSafe').checked||!lastGps||Date.now()-lastGps.timestamp>5000||lastGps.coords.accuracy>c.accuracy)throw Error('Invänta färsk och tillräckligt noggrann GPS.');
  if(calSteps)throw Error('Slutför kalibreringen eller rensa den först.');
  if(c.rpmMode==='analog'&&!cal)throw Error('Kalibrera varvtalsmätaren innan mätningen.');
  const types=['video/mp4;codecs=avc1.42E01E','video/mp4','video/webm;codecs=vp8','video/webm'];const type=types.find(t=>MediaRecorder.isTypeSupported(t));
  recorder=new MediaRecorder(stream,type?{mimeType:type,videoBitsPerSecond:1800000}:{videoBitsPerSecond:1800000});
  run=freshRun(c);currentSaved=null;chunks=[];rows=[];cursor=0;recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
  recorder.onstart=()=>{run.startEpoch=Date.now();starting=false;recording=true;controls();if(document.hidden){stop('Mätningen stoppades eftersom appen inte var synlig.');return;}status('Spelar in. Låt appen vara synlig och telefonen orörd.');needleTimer=setInterval(captureNeedle,200);};
  recorder.onerror=e=>{const message='Inspelningen misslyckades: '+(e.error?.message||'kamerafel');if(recording)stop(message);else{starting=false;release().then(()=>status(message));}};
  starting=true;controls();recorder.start(1000);video.play().catch(()=>status('Kamerabilden behöver återstartas.'));if(navigator.wakeLock){try{wake=await navigator.wakeLock.request('screen');}catch(e){}}
  }catch(e){starting=false;status(e.message);controls();}}
 function captureNeedle(){if(!recording||run.config.rpmMode!=='analog'||!run.calibration||!video.videoWidth)return;
  offscreen.width=480;offscreen.height=Math.round(480*video.videoHeight/video.videoWidth);const ctx=offscreen.getContext('2d',{willReadFrequently:true});ctx.drawImage(video,0,0,offscreen.width,offscreen.height);
  const n=detectNeedle(ctx.getImageData(0,0,offscreen.width,offscreen.height).data,offscreen.width,offscreen.height,run.calibration);
  if(n)run.needle.push({t:(Date.now()-run.startEpoch)/1000,rpm:n.rpm,confidence:n.confidence});
 }
 async function stop(message='Mätningen är klar. Dra markören för att analysera.'){if(!recording||stopping)return;recording=false;stopping=true;clearInterval(needleTimer);controls();
  try{await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Videoinspelningen svarade inte. GPS-data finns kvar för export.')),8000);recorder.onstop=()=>{clearTimeout(timeout);resolve();};recorder.stop();});
   run.blob=new Blob(chunks,{type:recorder.mimeType||chunks[0]?.type||'video/mp4'});
  }catch(e){message=e.message;run.blob=null;}
  finally{stopping=false;await release();setRun(run);status(message);}}
 $('pwPrepare').onclick=prepare;$('pwStart').onclick=start;$('pwStop').onclick=()=>stop();$('pwRelease').onclick=async()=>{await release();if(run)setVideo(run.blob);status('Kamera och GPS avstängda.');};
 document.addEventListener('visibilitychange',()=>{if(document.hidden){if(recording)stop('Mätningen stoppades eftersom appen lämnades eller skärmen låstes.');else if(stream)release();}});
 window.addEventListener('pagehide',()=>{if(recording)stop('Appen stängdes.');else release();});
 function setVideo(blob){video.pause();video.srcObject=null;video.controls=true;if(url)URL.revokeObjectURL(url);url=null;
  if(blob){url=URL.createObjectURL(blob);video.src=url;}else{video.removeAttribute('src');video.load();}drawOverlay();}
 function setRun(r){run=r;cal=r.calibration||null;calSteps=null;$('pwVideoWrap').classList.remove('calibrating');writeConfig(r.config);$('pwOffset').value=r.offset||0;$('pwFrom').value=r.from||0;$('pwTo').value=r.to??'';
  setVideo(r.blob);rows=analyse(r);cursor=rows[0]?.t||0;$('pwScrub').max=rows[rows.length-1]?.t||1;$('pwScrub').disabled=!rows.length;
  $('pwCalStatus').textContent=cal?'Kalibrering laddad. Kontrollera mot filmen.':'Ingen kalibrering.';render();controls();}
 function update(){if(!run||recording||starting||stopping)return false;try{const config=readConfig(),offset=Number($('pwOffset').value),from=Number($('pwFrom').value),to=$('pwTo').value===''?null:Number($('pwTo').value);
  if(!finite(offset)||!finite(from)||from<0||(to!==null&&(!finite(to)||to<=from)))throw Error('Kontrollera videooffset och analysintervall.');
  Object.assign(run,{config,offset,from,to});rows=analyse(run);render();return true;}catch(e){status(e.message);return false;}}
 for(const id of [...Object.values(ids),'pwRpmMode','pwGearName','pwOffset','pwFrom','pwTo'])$(id).addEventListener('change',update);
 $('pwSurface').onchange=()=>{$('pwCrr').value=$('pwSurface').value;update();};$('pwMetric').onchange=draw;
 function nearest(t){return rows.reduce((a,b)=>!a||Math.abs(b.t-t)<Math.abs(a.t-t)?b:a,null);}
 function select(t,seek=true){if(!rows.length)return;const x=nearest(t);cursor=x.t;render();if(seek&&run.blob&&!video.srcObject){video.pause();const vt=cursor+run.offset;if(vt>=0&&(!finite(video.duration)||vt<=video.duration))video.currentTime=vt;}}
 $('pwScrub').oninput=e=>select(Number(e.target.value));
 video.addEventListener('timeupdate',()=>{if(!recording&&!video.srcObject&&run&&rows.length){const t=video.currentTime-run.offset;cursor=nearest(t).t;render();}});
 const fmt=(x,u,d=1)=>finite(x)?x.toFixed(d)+' '+u:'–';
 function render(){const x=nearest(cursor);$('pwScrub').value=cursor;$('pwCursorLabel').textContent='GPS-tid '+cursor.toFixed(2)+' s · video '+(cursor+(run?.offset||0)).toFixed(2)+' s';
  $('pwWheel').textContent=fmt(x?.wheel,'hk');$('pwEngine').textContent=fmt(x?.engine,'hk');$('pwTorque').textContent=fmt(x?.torque,'Nm',0);$('pwSpeed').textContent=fmt(finite(x?.speed)?x.speed*3.6:null,'km/h');$('pwRpm').textContent=fmt(x?.rpm,'rpm',0);$('pwDistance').textContent=fmt(x?.distance,'m');
  if(!run)return;const valid=rows.filter(x=>finite(x.wheel)),peak=valid.length?Math.max(...valid.map(x=>x.wheel)):null;
  const dt=run.samples.slice(1).map((s,i)=>s.t-run.samples[i].t),hz=dt.length?dt.length/dt.reduce((a,b)=>a+b,0):0;
  const vt=cursor+run.offset,missingVideo=run.blob&&(vt<0||(finite(video.duration)&&vt>video.duration));
  $('pwNotes').textContent=(run.demo?'DEMO • syntetiska data, ingen verklig effektmätning.\n':'')+(x?.reason||'Effekten uppskattas från ett '+run.config.window+' s GPS-fönster.')+'\n'+(x?.rpmSource||'')+' • '+run.manualRpm.length+' manuella rpm-punkter • '+run.needle.length+' kameraavläsningar.\n'+run.samples.length+' GPS-punkter • '+hz.toFixed(1)+' Hz i snitt • högsta giltiga hjuleffekt '+fmt(peak,'hk')+'.'+(rows.some(x=>x.source==='Positionsbaserad reserv')?'\nPositionsbaserad fart förekommer; extra osäker.':'')+'\nSträckan omfattar giltiga segment; GPS-luckor saknar sträcka.'+(hz>0&&hz<2?'\nGles telefon-GPS: kurvan har begränsad tidsupplösning.':'')+(missingVideo?'\nVald GPS-punkt ligger utanför videon. Justera offset.':'')+(!run.blob?'\nIngen video kopplad.':'');draw();}
 function draw(){const rect=chart.getBoundingClientRect();if(rect.width<1)return;const dpr=Math.min(devicePixelRatio||1,2);chart.width=Math.round(rect.width*dpr);chart.height=Math.round(rect.height*dpr);const ctx=chart.getContext('2d');ctx.scale(dpr,dpr);const W=rect.width,H=rect.height,left=48,right=12,top=26,bottom=30;ctx.fillStyle='#182128';ctx.fillRect(0,0,W,H);
  const metric=$('pwMetric').value,unit={wheel:'hk',engine:'hk',speed:'km/h',rpm:'rpm'}[metric];const get=x=>metric==='speed'?(x.ok?x.speed*3.6:null):x[metric];const values=rows.map(get).filter(finite),max=Math.max(1,...values)*1.12,min=0,tMax=rows[rows.length-1]?.t||1;
  ctx.font='11px Arial';ctx.fillStyle='#b5c4cf';ctx.fillText((window.GarageI18n?.t(unit)||unit)+' • '+(run?.demo?'DEMO':(window.GarageI18n?.t('GPS-tid')||'GPS-tid')),left,16);
  for(let i=0;i<=4;i++){const y=top+(H-top-bottom)*i/4;ctx.strokeStyle='#33444e';ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(W-right,y);ctx.stroke();ctx.fillStyle='#b5c4cf';ctx.fillText((max*(1-i/4)).toFixed(0),4,y+4);}
  const px=t=>left+t/tMax*(W-left-right),py=v=>H-bottom-(v-min)/(max-min)*(H-top-bottom);ctx.strokeStyle='#ff9a4d';ctx.lineWidth=2.5;ctx.beginPath();let last=null;
  rows.forEach(x=>{const value=get(x);if(!finite(value)){last=null;return;}if(!last||x.t-last.t>2.5)ctx.moveTo(px(x.t),py(value));else ctx.lineTo(px(x.t),py(value));last=x;});ctx.stroke();
  ctx.fillStyle='#b5c4cf';for(let i=0;i<=4;i++){const t=tMax*i/4;ctx.fillText(t.toFixed(1)+'s',clamp(px(t)-12,0,W-30),H-8);}
  if(rows.length){ctx.strokeStyle='#fff';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(px(cursor),top);ctx.lineTo(px(cursor),H-bottom);ctx.stroke();const x=nearest(cursor),v=get(x);if(finite(v)){ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(px(cursor),py(v),5,0,Math.PI*2);ctx.fill();}}
  else{ctx.fillStyle='#b5c4cf';ctx.fillText(window.GarageI18n?.t('Starta en mätning eller prova demo.')||'Starta en mätning eller prova demo.',left,Math.round(H/2));}}
 let dragging=false;function drag(e){const r=chart.getBoundingClientRect(),max=rows[rows.length-1]?.t||0;select(clamp((e.clientX-r.left-48)/(r.width-60),0,1)*max);}
 chart.addEventListener('pointerdown',e=>{dragging=true;chart.setPointerCapture(e.pointerId);drag(e);});chart.addEventListener('pointermove',e=>{if(dragging)drag(e);});chart.addEventListener('pointerup',()=>dragging=false);chart.addEventListener('pointercancel',()=>dragging=false);
 window.addEventListener('resize',()=>{draw();drawOverlay();});new ResizeObserver(()=>{draw();drawOverlay();}).observe($('pwVideoWrap'));
 function calibrationSettings(){const low=Number($('pwRpmLow').value),high=Number($('pwRpmHigh').value);if(!finite(low)||!finite(high)||low<0||high<=low||high>30000)throw Error('Ange giltiga låga och höga skalvärden.');return {low,high,direction:Number($('pwDirection').value),color:$('pwNeedle').value};}
 $('pwCalibrate').onclick=()=>{try{if(!video.videoWidth)throw Error('Aktivera kameran eller ladda en video först.');if(recording)return;calibrationSettings();calSteps=[];$('pwVideoWrap').classList.add('calibrating');video.pause();$('pwCalStatus').textContent='Klick 1/3: nålens centrum.';drawOverlay();}catch(e){status(e.message);}};
 $('pwCalClear').onclick=()=>{cal=null;calSteps=null;if(run){run.calibration=null;run.needle=[];} $('pwVideoWrap').classList.remove('calibrating');$('pwCalStatus').textContent='Ingen kalibrering.';if(stream)video.play().catch(()=>status('Starta kamerabilden igen.'));drawOverlay();update();};
 function videoBox(){const rect=overlay.getBoundingClientRect(),ratio=video.videoWidth/(video.videoHeight||1),h=Math.min(rect.height,rect.width/ratio),w=h*ratio;return {x:(rect.width-w)/2,y:(rect.height-h)/2,w,h};}
 overlay.addEventListener('pointerdown',e=>{if(!calSteps)return;const r=overlay.getBoundingClientRect(),b=videoBox(),x=(e.clientX-r.left-b.x)/b.w,y=(e.clientY-r.top-b.y)/b.h;if(x<0||x>1||y<0||y>1)return;
  calSteps.push({x,y});if(calSteps.length===3){const test={...calibrationSettings(),points:calSteps},a=Math.hypot(test.points[1].x-test.points[0].x,test.points[1].y-test.points[0].y),b=Math.hypot(test.points[2].x-test.points[0].x,test.points[2].y-test.points[0].y);if(a<.03||b<.03){calSteps=[];$('pwCalStatus').textContent='Skalpunkterna måste ligga bortom centrum. Börja om med centrum.';return;}
   cal=test;calSteps=null;$('pwVideoWrap').classList.remove('calibrating');if(run){run.calibration=structuredClone(cal);run.needle=[];}
   $('pwCalStatus').textContent='Kalibrerad. Skalan måste vara linjär i vinkel. Kontrollera avlästa rpm mot videon.';
   if(stream)video.play().catch(e=>status('Tryck spela för kamerabilden.'));update();
  }else $('pwCalStatus').textContent=calSteps.length===1?'Klick 2/3: låga skalvärdet.':'Klick 3/3: höga skalvärdet.';drawOverlay();});
 function drawOverlay(){const r=overlay.getBoundingClientRect();if(!r.width)return;overlay.width=r.width;overlay.height=r.height;const ctx=overlay.getContext('2d'),b=videoBox();ctx.clearRect(0,0,r.width,r.height);const pts=calSteps||cal?.points||[];pts.forEach((p,i)=>{ctx.fillStyle='#ff9a4d';ctx.beginPath();ctx.arc(b.x+p.x*b.w,b.y+p.y*b.h,5,0,Math.PI*2);ctx.fill();ctx.fillStyle='white';ctx.font='14px Arial';ctx.fillText(String(i+1),b.x+p.x*b.w+7,b.y+p.y*b.h-7);});}
 video.addEventListener('loadedmetadata',drawOverlay);
 $('pwAddRpm').onclick=()=>{if(!run||!rows.length)return;const rpm=Number($('pwManualRpm').value),t=cursor+run.offset;if(!finite(rpm)||rpm<=0||rpm>30000||t<0){status('Ange ett varvtal mellan 1 och 30000 vid en giltig videotid.');return;}
  run.manualRpm=run.manualRpm.filter(x=>Math.abs(x.t-t)>.05);run.manualRpm.push({t,rpm});run.manualRpm.sort((a,b)=>a.t-b.t);rows=analyse(run);render();status('Rpm-punkt sparad vid video '+t.toFixed(2)+' s. Spara mätningen för att behålla den.');};
 $('pwClearRpm').onclick=()=>{if(run){run.manualRpm=[];rows=analyse(run);render();}};
 $('pwDemo').onclick=async()=>{try{await release();const c=readConfig(),r=freshRun({...c,rpmMode:'gear'});r.demo=true;r.config.carName='Demo – syntetisk acceleration';
  for(let t=0;t<=18;t+=.5){const speed=8+1.8*t;r.samples.push({t,lat:60+t*.0001,lon:24,accuracy:3,speed,altitude:0});}currentSaved=null;setRun(r);select(8,false);status('Demo laddad. Den visar funktionen med syntetiska data.');}catch(e){status(e.message);}};
 // Blob + GPS stored together, not in localStorage. Separate backup from garage data.
 let dbPromise=null;
 function db(){if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{if(!window.indexedDB){reject(Error('Lokal videolagring saknas i denna webbläsare. Exportera i stället.'));return;}const q=indexedDB.open('rokkiralli-power',1);q.onupgradeneeded=()=>q.result.createObjectStore('runs',{keyPath:'id'});q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);q.onblocked=()=>reject(Error('Stäng andra appflikar och försök igen.'));});return dbPromise;}
 async function guestStorage(mode,op){const d=await db();return new Promise((resolve,reject)=>{const t=d.transaction('runs',mode),q=op(t.objectStore('runs'));let result;q.onsuccess=()=>result=q.result;t.oncomplete=()=>resolve(result);t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||Error('Lagringen avbröts.'));});}
 async function storage(mode,op){return GarageStore.owner?op(GarageStore.runStore):guestStorage(mode,op);}
 async function listRuns(){try{const runs=await storage('readonly',s=>s.getAll());$('pwRuns').replaceChildren(new Option('Välj mätning',''),...runs.sort((a,b)=>b.created.localeCompare(a.created)).map(r=>new Option((r.demo?'DEMO · ':'')+r.config.carName+' · '+new Date(r.created).toLocaleString(window.GarageI18n?.locale||'sv-FI'),r.id)));if(currentSaved)$('pwRuns').value=currentSaved;}catch(e){status('Lokal lagring kunde inte öppnas. Exportera mätningen som backup.');}}
 $('pwSave').onclick=async()=>{try{if(!run||recording)return;if(!update())return;await storage('readwrite',s=>s.put(run));currentSaved=run.id;await listRuns();controls();status(GarageStore.owner?'Mätningen och videon är sparade och väntar på kontosynkronisering. Se status i Konto.':'Mätningen och videon sparades på denna enhet. Exportera också en backup.');}catch(e){status('Kunde inte spara: '+e.message+'. Exportera mätpaketet innan appen stängs.');}};
 $('pwRuns').onchange=async()=>{if(!$('pwRuns').value)return;try{await release();const r=await storage('readonly',s=>s.get($('pwRuns').value));if(!r)throw Error('Mätningen hittades inte.');currentSaved=r.id;setRun(r);status('Sparad mätning laddad.');}catch(e){status(e.message);}};
 $('pwDelete').onclick=async()=>{if(!currentSaved||!confirm('Radera denna sparade mätning och dess video?'))return;try{await storage('readwrite',s=>s.delete(currentSaved));currentSaved=null;await listRuns();controls();status('Sparad mätning raderad. Aktuell analys finns kvar tills du byter mätning.');}catch(e){status(e.message);}};
 function download(blob,name){const a=document.createElement('a'),u=URL.createObjectURL(blob);a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),60000);}
 const dataUrl=b=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(b);});
 $('pwExport').onclick=async()=>{try{if(!run)return;if(!update())return;status('Skapar mätpaket med GPS-data och video…');const out={...run,blob:undefined,videoData:run.blob?await dataUrl(run.blob):null};download(new Blob([JSON.stringify(out)],{type:'application/json'}),'Rokkiralli_Effekt_'+run.created.slice(0,10)+'.json');status('Mätpaketet är klart. Det innehåller GPS-koordinater och eventuell video.');}catch(e){status('Export misslyckades: '+e.message);}};
 $('pwVideoExport').onclick=()=>{if(run?.blob)download(run.blob,'Rokkiralli_Varvtal.'+(run.blob.type.includes('mp4')?'mp4':'webm'));};
 function validateImport(r){if(!r||r.schema!=='rokkiralli-power-v1'||!Array.isArray(r.samples)||r.samples.length>50000)throw Error('Ogiltigt mätpaket.');validateConfig(r.config);
  let prev=-1;for(const s of r.samples){if(!finite(s.t)||s.t<0||s.t<=prev||!finite(s.lat)||Math.abs(s.lat)>90||!finite(s.lon)||Math.abs(s.lon)>180||!finite(s.accuracy)||s.accuracy<0||(s.speed!==null&&(!finite(s.speed)||s.speed<0)))throw Error('GPS-data har ogiltiga värden.');prev=s.t;}
  for(const key of ['manualRpm','needle']){if(!Array.isArray(r[key])||r[key].length>100000)throw Error('Ogiltiga rpm-punkter.');for(const p of r[key])if(!finite(p.t)||p.t<0||!finite(p.rpm)||p.rpm<0||p.rpm>30000||(key==='needle'&&(!finite(p.confidence)||p.confidence<0||p.confidence>1)))throw Error('Ogiltig rpm-avläsning.');r[key].sort((a,b)=>a.t-b.t);}
  if(!finite(r.offset)||!finite(r.from)||r.from<0||(r.to!==null&&(!finite(r.to)||r.to<=r.from)))throw Error('Ogiltigt tidsintervall.');
  r.calibration=null; // Imported geometry must be calibrated again before new camera measurements.
  if(typeof r.id!=='string'||typeof r.created!=='string'||!finite(Date.parse(r.created)))throw Error('Ogiltig mätidentitet.');r.demo=!!r.demo;return r;
 }
 $('pwImport').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;if(f.size>120*1024*1024)throw Error('Mätpaketet är för stort för import (max 120 MB).');const r=validateImport(JSON.parse(await f.text()));
  if(r.videoData){if(typeof r.videoData!=='string'||!/^data:video\/(mp4|webm|quicktime)[^,]*;base64,/.test(r.videoData))throw Error('Ogiltigt videoformat i paketet.');r.blob=await (await fetch(r.videoData)).blob();}else r.blob=null;delete r.videoData;await release();currentSaved=null;setRun(r);status('Mätpaket importerat. Spara för att lägga det i ditt konto.');}catch(e){status('Import misslyckades: '+e.message);}finally{e.target.value='';}};
 $('pwVideoImport').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;if(!run)throw Error('Ladda en mätning innan du kopplar en video.');await release();run.blob=f;run.needle=[];run.manualRpm=[];run.calibration=null;cal=null;setVideo(f);rows=analyse(run);render();controls();status('Video kopplad. Kontrollera offset och läs av rpm på nytt.');}catch(e){status(e.message);}finally{e.target.value='';}};
 window.addEventListener('garage:language',()=>{render();draw();listRuns();});
 window.GaragePower={busy:()=>recording||preparing||starting||stopping,hasRun:()=>!!run,unsaved:()=>!!run&&!currentSaved,guestRuns:()=>guestStorage('readonly',s=>s.getAll()),suspend:release,reload:async()=>{await release();run=null;rows=[];cursor=0;currentSaved=null;cal=null;calSteps=null;setVideo(null);$('pwNotes').textContent='';populateCars();await listRuns();render();draw();controls();status('Redo för en ny mätning.');}};
 listRuns();controls();
})();
