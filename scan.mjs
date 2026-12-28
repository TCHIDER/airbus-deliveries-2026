import fs from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

import {allocation,onSite} from './zones.mjs';
import {collect as collectPublic,attach as attachPublic} from './public.mjs';
const types=new Set('A19N A20N A21N A338 A339 A359 A35K BCS1 BCS3'.split(' '));
// Centres des aérodromes et altitude en pieds (OurAirports).
const sites={TLS:[43.6291,1.36382,499],XFW:[53.53528,9.83556,23],
 YMX:[45.6795,-74.0387,270],BFM:[30.6268,-88.0681,26],TSN:[39.1244,117.346,10]};
const reg=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const miles=(site,a)=>Math.hypot((a.lat-sites[site][0])*60,(a.lon-sites[site][1])*60*Math.cos(sites[site][0]*Math.PI/180));
const testing=s=>/^(AIB|AIRBUS|TST|TEST|BGA)/.test(reg(s));
const excluded=t=>!types.has(t);
const hour=3600000;
export const radiusNm=100;
function known(value){
  const id=reg(value);
  return /^(UNKNOWN|NONE|NA|NULL|UNKN|UNK|ZZZZ|0+)$/.test(id)?'':id;
}
const candidate='livraison probable';
const blockedStatus='exclu · vol antérieur';
// Le premier signal en vol est conservé même si le vol n'est pas candidat.
// Un second relevé du même départ ne constitue pas un vol antérieur.
const memory=Symbol('firstFlights');
const callsign=s=>{
  const id=reg(s);
  return /^(UNKNOWN|NONE|NA|NULL|0+)$/.test(id)||id.length>8?'':id;
};
// Mêmes règles pour les départs ADS-B et les résumés de vols FR24.
export {known,testing,callsign,types};
function remember(db,hex,flight,time){
  const h=db[memory]??={icao:{},calls:{}};
  const call=callsign(flight);
  if(!Object.hasOwn(h.icao,hex)||h.icao[hex]>time)h.icao[hex]=time;
  if(call && (!Object.hasOwn(h.calls,call)||h.calls[call].time>time))
    h.calls[call]={hex,time};
}
// Un numéro de convoyage peut être réutilisé avec une autre cellule.
function usedCall(db,hex,call){
  const old=db[memory]?.calls[call];
  return old?.hex?.toLowerCase()===hex?old:undefined;
}
function prior(db,p){
  const h=db[memory], first=p.departed??p.firstFlight;
  if(p.priorFlightDay||priorDay(db,p.hex,first))return true;
  const call=usedCall(db,p.hex,callsign(p.callsign));
  return !!(h && ((h.icao[p.hex]!==undefined && h.icao[p.hex]<first) ||
    (call && call.time<first)));
}
export function migrate(db,history={icao:{},calls:{}}){
  db[memory]=history;
  for(const p of Object.values(db)){
    const first=p.departed??p.firstFlight;
    if(p.hex&&first)remember(db,p.hex.toLowerCase(),p.callsign,first);
    if(p.status==='premier décollage observé · livraison à vérifier')p.status='archive · historique incomplet';
  }
  for(const [key,p] of Object.entries(db)){
    if(p.adsbOnly)continue;
    if(p.flightId||key==='_departures'||p.identitySource){delete db[key];continue;}
    delete p.publicRecord;
    if(p.departed||p.firstFlight){
      p.status='archive · vol déjà observé';
      p.archived=true;
    }
    p.adsbOnly=true;
  }
}
function seen(db,id,self){
  const previous=db[memory]?.registrations?.[id];
  if(id && previous && previous.hex!==self?.hex && previous.time<=(self?.departed??Infinity))return true;
  return !!id && Object.values(db).some(p=>p!==self && reg(p.registration)===id && (p.firstFlight||p.departed));
}

// Les relectures sont datées en secondes UTC, les observations en millisecondes.
export function importReplay(db,rows,options={}){
  const h=db[memory];
  h.registrations??={};
  const recoverAfter=options.recoverAfter??Infinity;
  for(const row of rows){
    const hex=String(row.icao24??'').toLowerCase();
    if(!/^[a-f0-9]{6}$/.test(hex)||!Number.isFinite(row.timestamp))continue;
    const time=Math.round(row.timestamp*1000),p=db[hex];
    const id=known(row.registration),call=callsign(row.callsign);
    // La trace près de la piste peut précéder le premier relevé (jusqu'à 6 h en suivi sol → vol).
    const groundTs=p?.takeoff?.lastGroundUTC?Date.parse(p.takeoff.lastGroundUTC):NaN;
    const minTime=Number.isFinite(groundTs)?groundTs-5*60000
      :p?.takeoff?.estimated?p.departed-6*hour
      :p?.departed-30*60000;
    const nearby=p?.takeoff && p.site===row.site && time>=minTime && time<=p.departed+30*60000;
    const same=nearby && (!call||!p.callsign||call===p.callsign) && !row.earlierFlight;
    const cleanRow=!row.earlierFlight && !row.landingSite && !testing(call) && !testing(id) &&
      (!known(row.type)||types.has(known(row.type)));
    if(!p && time>=recoverAfter && cleanRow && !priorDay(db,hex,time) &&
       !(h.icao[hex]!==undefined && h.icao[hex]<time-3*60000) &&
       !usedCall(db,hex,call) && !seen(db,id,null)){
      const recovered=db[hex]={
        site:row.site,hex,first:time,firstFlight:time,departed:time,time,adsbOnly:true,
        registration:id?String(row.registration).trim().toUpperCase():undefined,
        type:known(row.type)||undefined,callsign:call||undefined,
        takeoff:{estimated:false,source:'relecture ADSB.lol',distanceNm:0}
      };
      classify(db,recovered,call);
    }
    remember(db,hex,call,same?p.departed:time);
    if(id&&(!h.registrations[id]||time<h.registrations[id].time))
      h.registrations[id]={hex,time};
    if(same){
      if(!p.callsign&&call)p.callsign=call;
      if(!p.registration&&id)p.registration=String(row.registration).trim().toUpperCase();
      if(!p.type&&known(row.type)&&types.has(known(row.type)))p.type=known(row.type);
      if(row.landingSite)p.arrival={site:row.landingSite,time:null};
      else if(p.takeoff.estimated&&!p.changedCall){
        p.takeoff.replayConfirmedUTC=new Date(time).toISOString();
        p.takeoff.estimated=false;
      }
    }
    if(nearby){
      if(row.earlierFlight)p.status=blockedStatus;
      if(row.landingSite){
        p.returned=time;
        p.status=row.landingSite===row.site?'retour sur site':'transfert intersites';
      }
      if(testing(call)){
        p.test=true;
        p.status='exclu · essai ou type hors périmètre';
      }
    }
  }
  for(const p of Object.values(db)){
    if(!p.takeoff||p.test||p.returned)continue;
    if(prior(db,p)||seen(db,known(p.registration),p))p.status=blockedStatus;
    else if((p.status===blockedStatus&&!p.priorFlightDay)||(p.takeoff.replayConfirmedUTC&&p.status==='origine à vérifier'))
      classify(db,p,p.callsign);
  }
}
async function loadReplays(db,now=Date.now()){
  const h=db[memory];
  h.replays??={};
  const files=await fs.readdir('replays').catch(e=>{if(e.code==='ENOENT')return [];throw e;});
  for(const name of files.sort()){
    if(!/^\d{4}-\d{2}-\d{2}\.json$/.test(name)||Object.hasOwn(h.replays,name))continue;
    const {flights}=JSON.parse(await fs.readFile('replays/'+name,'utf8'));
    importReplay(db,flights,{recoverAfter:now-48*hour});
    h.replays[name]=flights.length;
  }
}
const world=Symbol('globalHistory');
// Vols antérieurs documentés hors de la fenêtre glissante ADS-B.
const documented=new Map([
  // https://www.tunisair.com/fr/histoire/tunisair-eleve-son-jeu-avec-5-avions-a320-neo
  ['02a180','2022-12-03'],
  // https://www.planespotters.net/airframe/airbus-a321neo-c-gojq-air-transat/e2k488
  ['c06a9b','2023-07-28']
]);
export function priorDay(db,key,before=Infinity){
  const day=documented.get(key);
  if(day&&Date.parse(day)+24*hour<=before)return day;
  const n=parseInt(key,16);
  return db[world]?.find(({day,bits})=>Date.parse(day+'T00:00:00Z')+24*hour<=before&&
    (bits[n>>3]&(1<<(n&7))))?.day;
}
export async function loadWorld(db,now,folder='replays',maxDays=30){
  const days=db[world]=[];
  for(let i=1;i<=maxDays;i++){
    const day=new Date(now-i*24*hour).toISOString().slice(0,10);
    try{
      const bits=gunzipSync(await fs.readFile(folder+'/'+day+'-airborne.bin.gz'),{maxOutputLength:1<<21});
      if(bits.length!==1<<21)throw Error('index incomplet');
      days.push({day,bits});
    }catch(e){if(e.code!=='ENOENT')console.warn('Index indisponible',day);}
  }
  return days.map(x=>x.day);
}

const localZones={TLS:'Europe/Paris',XFW:'Europe/Berlin',BFM:'America/Chicago',YMX:'America/Toronto',TSN:'Asia/Shanghai'};
const airlineCode={UZB:'HY',ETD:'EY',UAL:'UA',KNE:'XY',FAD:'F3',SVA:'SV',UAE:'EK',AFR:'AF',ACA:'AC',KAC:'KU',TKJ:'VF',CSC:'3U',DAL:'DL',JBU:'B6',AAL:'AA',DLH:'LH',SWR:'LX',BAW:'BA'};
function localTime(site,time){
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:localZones[site],year:'numeric',month:'2-digit',
    day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(time);
  return Date.parse(parts.reduce((s,p)=>s.replace(p.type,p.value),'year-month-dayThour:minuteZ'));
}
export function localNight(site,time){
  const h=new Date(localTime(site,time)).getUTCHours();
  return h>=23||h<6;
}
export function timetable(rows,p,now){
  const call=callsign(p.callsign),iata=airlineCode[call.slice(0,3)];
  const local=localTime(p.site,now);
  const hits=[];
  for(const row of rows){
    if(row.dep_iata!==p.site||!/^([A-Z]{3})$/.test(row.arr_iata)||Object.hasOwn(sites,row.arr_iata)||
       row.dep_actual||/cancel|landed|active|divert/i.test(row.status||''))continue;
    if(row.flight_icao?row.flight_icao!==call:!iata||row.flight_iata!==iata+call.slice(3))continue;
    if(row.hex&&row.hex.toLowerCase()!==p.icao24)continue;
    if(row.reg_number&&known(p.registration)&&known(row.reg_number)!==known(p.registration))continue;
    const time=String(row.dep_estimated||row.dep_time||'').replace('T',' ').slice(0,16);
    if(!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(time))continue;
    const delta=Date.parse(time.replace(' ','T')+'Z')-local;
    if(!(delta>=-hour&&delta<24*hour))continue;
    const assigned=!!(row.hex||known(row.reg_number)&&known(p.registration));
    hits.push({time,destination:row.arr_iata,assigned,delta});
  }
  return hits.sort((a,b)=>a.delta-b.delta)[0]??null;
}
function airlabsBudget(previous,key,now){
  const day=new Date(now).toISOString().slice(0,10);
  const old=previous?.timetable;
  const state={day,enabled:!!key,used:old?.day===day?old.used:0,retryAt:old?.retryAt||0};
  state.month=day.slice(0,7);
  state.monthUsed=old?.month===state.month?old.monthUsed:state.used;
  state.monthLimit=450;
  state.identityUsed=old?.day===day?old.identityUsed||0:0;
  state.boards={...old?.boards};
  state.retry={...old?.retry};
  for(const [hex,until] of Object.entries(state.retry))if(until<=now)delete state.retry[hex];
  return state;
}
export async function checkSchedules(report,previous,key,request=fetch){
  const now=Date.parse(report.checkedAt);
  const state=report.timetable??=airlabsBudget(previous,key,now);
  let requests=0;
  for(const p of report.groundWatch){
    const call=callsign(p.callsign);
    const plan=report.planned.find(q=>q.icao24===p.icao24&&q.site===p.site&&q.scheduledUTC&&q.callsign===call);
    delete p.schedule;
    if(plan){
      p.schedule={label:'Prévision saisie · '+(plan.estimatedUTC||plan.scheduledUTC).slice(11,16)+' UTC → '+plan.destination};
      continue;
    }
    if(!/^[A-Z]{3}\d{1,4}$/.test(call)||testing(call)||call===known(p.registration)){
      p.schedule={label:'Indicatif de vol manquant'};continue;
    }
    if(!key){p.schedule={label:'Clé AirLabs absente'};continue;}
    const cached=previous?.groundWatch?.find(q=>p.icao24===q.icao24&&p.site===q.site&&
      call===callsign(q.callsign)&&known(p.registration)===known(q.registration))?.schedule;
    if(cached?.until>now){p.schedule=cached;continue;}
    if(!Number.isSafeInteger(state.monthUsed)||state.monthUsed>=state.monthLimit){
      p.schedule={label:'Budget mensuel AirLabs épuisé'};continue;
    }
    if(requests>=2||state.used>=15||state.retryAt>now){p.schedule={label:'Vérification différée'};continue;}
    const url=new URL('https://airlabs.co/api/v9/schedules');
    url.search=new URLSearchParams({api_key:key,dep_iata:p.site,flight_icao:call});
    state.used++;state.monthUsed++;requests++;
    try{
      const res=await request(url,{redirect:'error',signal:AbortSignal.timeout(6000)});
      if(!res.ok)throw Error();
      const data=await res.json();
      if(!Array.isArray(data.response)||data.error)throw Error();
      const match=timetable(data.response,p,now);
      p.schedule={source:'AirLabs',checkedAt:report.checkedAt,until:now+3600000,
        label:match?(match.assigned?'Avion associé':'Vol possible')+' · '+match.time+' locale → '+match.destination:'Aucune correspondance'};
    }catch{
      state.retryAt=now+hour;
      p.schedule={label:'Service indisponible'};
    }
  }
}

// Ne lire que le JSON intégré au site, sans exécuter son JavaScript.
export function readPublished(html){
  const start=html.indexOf('show({"updatedAt"'),end=html.indexOf(', "Dernière mise à jour");',start);
  if(start<0||end<=start)throw Error('Format du site inconnu');
  const data=JSON.parse(html.slice(start+5,end)).decemberDeliveriesByMsn;
  return Object.values(data).filter(x=>x.dateSource==='manual'&&known(x.registrations)&&
     Object.hasOwn(sites,x.site)&&Number.isFinite(Date.parse(x.deliveredAt)))
    .map(x=>({day:x.deliveredAt.slice(0,10),site:x.site,registration:x.registrations,
      hex:x.icao24?.toLowerCase(),call:callsign(x.callsign)}));
}
async function publishedIndex(history,now,request=fetch){
  const old=history.publications;
  if(now-old?.checkedAt<240000)return old.rows;
  try{
    const response=await request('https://tchider.github.io/airbus-deliveries-2026/',{
      signal:AbortSignal.timeout(6000),headers:old?.etag?{'If-None-Match':old.etag}:{}});
    if(response.status===304&&old){old.checkedAt=now;return old.rows;}
    if(!response.ok)throw Error();
    const rows=readPublished(await response.text());
    history.publications={rows,checkedAt:now,etag:response.headers.get('etag')};
    return rows;
  }catch{
    console.warn('::warning::Site des livraisons indisponible, reprise du dernier index');
    return old?.rows??[];
  }
}
export function reconcile(db,rows=[]){
  for(const p of Object.values(db)){
    if(!p.takeoff||!p.departed||p.test||p.returned||p.archived)continue;
    const day=priorDay(db,p.hex,p.departed);
    if(day)p.priorFlightDay=day;
    if(prior(db,p)||seen(db,known(p.registration),p)){
      p.status=blockedStatus;
      continue;
    }
    if(p.changedCall||p.status?.startsWith('exclu')||p.status==='transfert intersites')continue;
    const date=new Date(p.departed).toISOString().slice(0,10);
    const matches=rows.filter(x=>x.day===date&&x.site===p.site&&(!x.hex||x.hex===p.hex)&&
      (!x.call||!p.callsign||x.call===p.callsign)&&
      (known(p.registration)?known(x.registration)===known(p.registration):
        x.hex===p.hex||!!(x.call&&x.call===p.callsign)));
    if(matches.length===1){
      p.publishedRegistration=matches[0].registration;
      p.status='déjà publiée';
    }else if(p.publishedRegistration){
      delete p.publishedRegistration;
      classify(db,p,p.callsign);
    }
  }
}

export function cached(db,key){
  const p=db[key];
  if(!p?.takeoff)return !!priorDay(db,key)||Object.hasOwn(db[memory]?.icao??{},key);
  return Boolean(p.publishedRegistration||p.archived||p.returned||p.arrival||p.test||p.changedCall||p.status?.startsWith('exclu')||prior(db,p));
}

export function departure(site,a){
  if(!Object.hasOwn(sites,site))return null;
  const [lat,lon,elevation]=sites[site],rad=Math.PI/180;
  const climb=a.baro_rate??a.geom_rate;
  if(![a.alt_baro,a.gs,a.track,climb,a.lat,a.lon].every(Number.isFinite)||
     a.track<0||a.track>=360||a.gs<100||a.gs>580||climb<300)return null;
  const x=(a.lon-lon)*60*Math.cos(lat*rad), y=(a.lat-lat)*60;
  const d=Math.hypot(x,y), angle=a.track*rad;
  const along=x*Math.sin(angle)+y*Math.cos(angle);
  const miss=Math.abs(x*Math.cos(angle)-y*Math.sin(angle));
  const height=a.alt_baro-elevation;
  // Après un virage, la droite du cap courant peut passer à côté de la piste.
  // Une telle extrapolation n'est jamais suffisante pour déclarer une livraison.
  if(d>radiusNm||along<0.5||along<0.70*d||miss>Math.min(18,2+0.45*d)||
     height<150||height>Math.min(41000,2200+1100*d)||height<90*d)return null;
  const estimated=d>25||miss>1.8||along<0.85*d||height>14000;
  return {estimated,lat:a.lat,lon:a.lon,track:a.track,climb,altitudeFt:a.alt_baro,
    distanceNm:+d.toFixed(2),crossTrackNm:+miss.toFixed(2)};
}
// Un horaire ne doit jamais alimenter first-flights.json.
function canQuery(state,now){
  return state.enabled&&state.used<15&&Number.isSafeInteger(state.monthUsed)&&
    state.monthUsed<state.monthLimit&&state.retryAt<=now;
}

// Un tableau par site et par jour local, en priorité le matin local.
export async function upcoming(state,key,now,request=fetch){
  const boards=state.boards??={};
  const site=Object.keys(sites).find(s=>boards[s]?.day!==new Date(localTime(s,now)).toISOString().slice(0,10)&&
    new Date(localTime(s,now)).getUTCHours()>=6);
  if(site&&canQuery(state,now)){
    state.used++;state.monthUsed++;
    const board=boards[site]={day:new Date(localTime(site,now)).toISOString().slice(0,10),rows:[],status:'indisponible'};
    try{
      const url=new URL('https://airlabs.co/api/v9/schedules');
      url.search=new URLSearchParams({api_key:key,dep_iata:site});
      const res=await request(url.href,{redirect:'error',signal:AbortSignal.timeout(4500)});
      if(!res.ok)throw Error();
      const body=await res.json();
      if(body.error||!Array.isArray(body.response))throw Error();
      board.status='consulté';
      for(const row of body.response){
        const hex=String(row.hex||'').toLowerCase(),registration=String(row.reg_number||'').toUpperCase();
        const start=Number(row.dep_time_ts)*1000,end=Number(row.dep_estimated_ts)*1000;
        if(row.dep_iata!==site||!row.arr_iata||Object.hasOwn(sites,row.arr_iata)||
           row.dep_actual||row.cs_flight_iata||row.status!=='scheduled'||start<now||!(start<=now+24*hour)||
           !/^[a-f0-9]{6}$/.test(hex)||['000000','ffffff'].includes(hex)||
           !known(registration)||!/^[A-Z0-9-]{3,10}$/.test(registration)||
           !types.has(row.aircraft_icao)||!/^[A-Z]{3}[0-9]{1,4}$/.test(row.flight_icao))continue;
        board.rows.push({site,icao24:hex,registration,type:row.aircraft_icao,destination:row.arr_iata,
          callsign:row.flight_icao,scheduledUTC:new Date(start).toISOString(),
          estimatedUTC:end>now&&end<start+24*hour?new Date(end).toISOString():undefined,source:'AirLabs'});
      }
    }catch{state.retryAt=now+hour;}
  }
  return Object.values(boards).flatMap(b=>b.rows);
}

const planStart=p=>Math.min(Date.parse(p.scheduledUTC),Date.parse(p.estimatedUTC||p.scheduledUTC));

const plans=Symbol('plannedFlights');
export function watchPlans(db,rows,previous,now){
  const active=db[plans]=new Map();
  for(const item of rows){
    const hex=String(item.icao24).toLowerCase(),call=callsign(item.callsign);
    // Suivi manuel sans horaire. Ne sert jamais de preuve de départ.
    if(item.watchDateUTC){
      if(item.watchDateUTC!==new Date(now).toISOString().slice(0,10)||
         !/^[a-f0-9]{6}$/.test(hex)||!Object.hasOwn(sites,item.site)||
         !known(item.registration)||testing(item.callsign)||
         excluded(item.type)||item.cancelled||item.priorFlight||
         cached(db,hex)||seen(db,known(item.registration),db[hex]))continue;
      active.set(hex,{...item,hex,icao24:hex,nextQuery:now});
      continue;
    }
    const start=Date.parse(item.scheduledUTC),end=Date.parse(item.estimatedUTC??item.scheduledUTC);
    const current=db[hex],same=current?.takeoff && current.site===item.site &&
      current.departed>=start-hour && (!current.callsign||current.callsign===call);
    if(!/^[a-f0-9]{6}$/.test(hex)||!Object.hasOwn(sites,item.site)||
       Object.hasOwn(sites,item.destination)||!/^[A-Z]{3}$/.test(item.destination)||item.destination===item.site||
       !call||testing(call)||excluded(item.type)||
       !Number.isFinite(start+end)||start-now>24*hour||now-Math.max(start,end)>6*hour||
       cached(db,hex)||(current?.takeoff&&!same)||(usedCall(db,hex,call)&&!same)||
       seen(db,known(item.registration),current)||item.cancelled||item.priorFlight===true)continue;
    const prev=previous?.planned?.find(x=>x.icao24===hex&&x.scheduledUTC===item.scheduledUTC);
    active.set(hex,{...item,icao24:hex,callsign:call,hex,lastQuery:prev?.lastQuery??0,
      misses:prev?.misses??0,nextQuery:prev?.nextQuery??planStart(item)-hour});
  }
}
function matchPlan(db,site,a,now){
  const plan=db[plans]?.get(a.hex.toLowerCase());
  const call=callsign(a.flight);
  const flightCall=plan?.flight?callsign(plan.flight):'';
  if(!plan||plan.watchDateUTC||plan.site!==site||now<planStart(plan)-hour||
     (call!==plan.callsign&&(!flightCall||call!==flightCall))||
     (known(a.r)&&known(a.r)!==known(plan.registration))||
     (known(a.t)&&known(a.t)!==plan.type))return null;
  return plan;
}
// Les signaux au sol sont conservés dans le rapport, hors historique de vol.
const groundWatch=Symbol('groundWatch');
const watchTTL=6*hour;
function restoreWatch(db,previous,now){
  const watch=db[groundWatch]=new Map();
  const prior=previous?.groundWatch??previous?.predepartures?.sites?.flatMap(s=>s.signals??[])??[];
  for(const item of prior){
    const hex=item.icao24?.toLowerCase(),age=now-Date.parse(item.lastSeenUTC);
    if(!/^[a-f0-9]{6}$/.test(hex)||!Object.hasOwn(sites,item.site)||!(age>=0&&age<watchTTL)||
       db[hex]?.takeoff||cached(db,hex)||testing(item.callsign)||
       seen(db,known(item.registration),db[hex])||usedCall(db,hex,callsign(item.callsign)))continue;
    watch.set(hex,{...item,hex});
  }
  return watch;
}
function retainGround(db,site,row,now,signals){
  const watch=db[groundWatch],hex=row.hex.toLowerCase();
  const signal=predeparture(db,site,row,now);
  if(signal){
    const old=watch.get(hex);
    // Une trame incomplète ne doit pas faire disparaître une fiche déjà identifiée.
    if(old?.site===site&&compatible(old,signal)&&now-Date.parse(old.lastSeenUTC)<watchTTL){
      if(!signal.registration&&old.registration)signal.registration=old.registration;
      if(!signal.type&&old.type)signal.type=old.type;
      if(old.model)signal.model=old.model;
      if(old.identitySource)signal.identitySource=old.identitySource;
      signal.flightradar24=links(site,signal.registration);
    }
    signals.push(signal);
    watch.set(hex,{...signal,hex});
  }else if(watch.get(hex)?.site===site&&Number.isFinite(row.seen_pos)&&row.seen_pos<=60&&
      (testing(row.flight)||
       (known(row.t)&&!types.has(known(row.t)))||miles(site,row)>4)){
    watch.delete(hex);
  }
}
export function observe(db,site,a,now){
  if(!/^[a-f0-9]{6}$/i.test(a.hex)||!Number.isFinite(a.seen_pos)||a.seen_pos<0||a.seen_pos>60||
     !Number.isFinite(a.lat+a.lon)||!Object.hasOwn(sites,site))return false;
  const key=a.hex.toLowerCase();
  if(cached(db,key))return false;
  let p=db[key];
  if(!p?.takeoff){
    const plan=matchPlan(db,site,a,now);
    const ground=db[groundWatch]?.get(key);
    if(ground&&ground.site!==site)return false;
    let fix=departure(site,a);
    if(ground){
      const last=Date.parse(ground.lastSeenUTC);
      if(now<=last||now-last>=watchTTL)return false;
      if(!fix&&Number.isFinite(a.alt_baro)&&a.alt_baro>sites[site][2]+300&&
         Number.isFinite(a.gs)&&a.gs>=100){
        fix={estimated:true,source:'sol puis vol · ICAO24',distanceNm:+miles(site,a).toFixed(2),
          lat:a.lat,lon:a.lon,altitudeFt:a.alt_baro};
      }
      if(fix)fix.lastGroundUTC=ground.lastSeenUTC;
    }
    // Vol prévu déjà hors zone ou en palier : rapprocher sans certifier l'origine.
    if(!fix&&plan&&Number.isFinite(a.alt_baro)&&a.alt_baro>sites[site][2]+500&&
       Number.isFinite(a.gs)&&a.gs>=100){
      fix={estimated:true,source:'plan + ADS-B',lat:a.lat,lon:a.lon,altitudeFt:a.alt_baro,
        distanceNm:+miles(site,a).toFixed(2)};
    }
    if(!fix||p?.firstFlight||p?.departed||
       (known(a.t)&&!types.has(known(a.t))))return false;
    p=db[key]={site,hex:key,first:now,firstFlight:now,departed:now,adsbOnly:true,takeoff:fix};
    if(ground){
      p.registration=ground.registration||undefined;
      p.type=ground.type||undefined;
      if(ground.identitySource){
        p.identitySource=ground.identitySource;
        p.model=ground.model;
      }
      db[groundWatch].delete(key);
    }
  }
  if(p.site!==site||now<=p.time||now-p.departed>20*hour||p.arrival||p.returned)return false;
  if(a.alt_baro==='ground'){
    // Uniquement pour invalider un départ déjà suivi.
    const dest=Object.keys(sites).find(s=>miles(s,a)<=2);
    p.arrival={time:now,lat:a.lat,lon:a.lon};
    if(dest===site){p.returned=now;p.status='retour sur site';}
    else if(dest)p.status='transfert intersites';
    return true;
  }
  if(!Number.isFinite(a.alt_baro))return false;
  const call=callsign(a.flight);
  const regClean=known(a.r)||known(p.registration);
  const sameCallOrReg=!p.callsign||call===p.callsign||
    call.startsWith(p.callsign)||p.callsign.startsWith(call)||
    (regClean&&(call===regClean||p.callsign===regClean));
  if(call&&p.callsign&&!sameCallOrReg)p.changedCall=true;
  if(p.identitySource&&!compatible(p,{registration:known(a.r),type:known(a.t)})){
    delete p.identitySource;
    delete p.model;
    p.changedCall=true;
  }
  if(known(a.r)&&p.registration&&reg(a.r)!==reg(p.registration))p.changedCall=true;
  if(!p.callsign||(p.callsign===regClean&&call&&call!==regClean)||
     (call&&p.callsign&&call.startsWith(p.callsign)))p.callsign=call;
  if(known(a.r))p.registration=a.r.trim().toUpperCase();
  p.type=known(a.t)||p.type;
  const plan=matchPlan(db,site,a,now);
  if(plan&&(!p.registration||known(p.registration)===known(plan.registration))&&(!p.type||p.type===plan.type)){
    p.registration ||= plan.registration;
    p.type ||= plan.type;
    p.plan={icao24:key,registration:plan.registration,callsign:plan.callsign,check:p.plan?.check,source:plan.source,scheduledUTC:plan.scheduledUTC,destination:plan.destination,
      msn:plan.msn,airline:plan.airline,model:plan.model};
  }
  p.time=now;
  p.misses=0;
  delete p.nextQuery;
  remember(db,key,call,now);
  classify(db,p,call);
  return true;
}
function classify(db,p,call){
  if(testing(call)||testing(p.callsign)||
     (p.type&&!types.has(p.type)))p.test=true;
  if(p.test)p.status='exclu · essai ou type hors périmètre';
  else if(prior(db,p)||seen(db,reg(p.registration),p))p.status=blockedStatus;
  else if(p.changedCall)p.status='identité modifiée · à vérifier';
  else if(!p.type)p.status='identité à vérifier';
  else p.status=candidate;
}
// Vérifier les deux index attendus par le tableau de bord au jour du départ.
// Les autres jours disponibles sont également consultés par priorDay.
function ready(db,p){
  if(!Object.hasOwn(sites,p.site)||!callsign(p.callsign)||testing(p.callsign)||
     !/^[0-9a-f]{6}$/.test(p.hex)||['000000','ffffff'].includes(p.hex)||
     p.changedCall||p.takeoff.estimated||!Number.isFinite(p.takeoff.distanceNm))return false;
  return [1,2].every(n=>db[world]?.some(x=>
    x.day===new Date(p.departed-n*24*hour).toISOString().slice(0,10)));
}
export function candidates(db){
  return Object.values(db).filter(p=>p.takeoff&&p.status===candidate&&!p.test&&!p.returned&&
    !prior(db,p)&&!excluded(p.type)&&!testing(p.callsign));
}
function links(site,registration){
  const regPath=registration?'aircraft/'+encodeURIComponent(registration.toLowerCase()):'';
  return {aircraft:'https://www.flightradar24.com/data/'+regPath,
    departures:'https://www.flightradar24.com/data/airports/'+site.toLowerCase()+'/departures'};
}
export function applyConfirmations(report,rows){
  report.confirmed=[];
  for(const group of ['review','observed']){
    report[group]=report[group].filter(p=>{
      if(!rows.some(q=>q.confirmedFlight&&q.confirmedFlight===p.callsign&&
        q.icao24===p.icao24&&q.site===p.site&&q.registration===p.registration&&
        q.watchDateUTC===p.firstAirborneUTC.slice(0,10)))return true;
      report.confirmed.push({...p,status:'Livraison confirmée manuellement'});
      return false;
    });
  }
}
export function screening(db,now){
  const entry=p=>({site:p.site,icao24:p.hex,country:allocation(p.hex),callsign:p.callsign||null,
    registration:p.registration||null,type:p.type||null,model:p.model??p.plan?.model,identitySource:p.identitySource,takeoff:p.takeoff,plan:p.plan,flightradar24:links(p.site,p.registration),
    firstAirborneUTC:new Date(p.departed).toISOString(),status:p.status,
    lastAirborneUTC:p.time?new Date(p.time).toISOString():undefined,
    arrivalUTC:p.arrival?.time?new Date(p.arrival.time).toISOString():undefined});
  const recent=p=>p.takeoff&&now-p.departed<=(p.takeoff.source==='relecture ADSB.lol'?48:24)*hour;
  const eligible=candidates(db).filter(recent);
  const pending=eligible.filter(p=>!ready(db,p)&&db[world])
    .map(p=>({...entry(p),status:'historique ou départ à vérifier'}));
  const entryWithCheck=p=>({...entry(p),notify:ready(db,p)});
  return {checkedAt:new Date(now).toISOString(),
    planned:[...(db[plans]?.values()??[])].filter(p=>!db[p.hex]?.takeoff&&!cached(db,p.hex))
      .map(({hex,...p})=>({...p,status:'vol prévu · décollage non confirmé'})),
    observed:eligible.filter(p=>!db[world]||ready(db,p)).map(entryWithCheck),
    excludedPrior:Object.values(db).filter(p=>recent(p)&&p.priorFlightDay)
      .map(p=>({icao24:p.hex,registration:p.registration,day:p.priorFlightDay})),
    published:Object.values(db).filter(p=>recent(p)&&p.publishedRegistration&&!prior(db,p))
      .map(p=>({icao24:p.hex,registration:p.publishedRegistration,site:p.site,firstAirborneUTC:new Date(p.departed).toISOString()})),
    review:Object.values(db).filter(p=>recent(p)&&!testing(p.callsign)&&p.status.endsWith('à vérifier')&&
      !prior(db,p)&&!seen(db,known(p.registration),p)).map(entry).concat(pending)};
}
const adsbFeeds=['https://api.adsb.lol/v2/','https://opendata.adsb.fi/api/v2/'];
async function query(path,request=fetch){
  let lastError=null;
  for(const base of adsbFeeds){
    await wait(1100);
    try{
      const response=await request(base+path,{signal:AbortSignal.timeout(12000)});
      if(response.status===429){
        const retry=response.headers?.get('retry-after');
        const until=Number(retry)>0?Date.now()+Number(retry)*1000:Date.parse(retry);
        lastError=Object.assign(Error('HTTP 429'),{retryAt:Math.max(Date.now()+300000,until||0)});
        continue;
      }
      if(!response.ok){lastError=Error('HTTP '+response.status);continue;}
      const data=await response.json();
      if(!Array.isArray(data.ac)){lastError=Error('Réponse invalide');continue;}
      return data.ac;
    }catch(e){
      lastError=e;
    }
  }
  throw lastError??Error('Fournisseur ADS-B indisponible');
}
export function pendingHex(db,observed,now){
  return Object.values(db).filter(p=>p.takeoff&&p.hex&&db[p.hex]===p&&!p.archived&&!observed.has(p.hex)&&
    !cached(db,p.hex)&&now-p.departed<20*hour&&
    (p.nextQuery??0)<=now)
    .sort((a,b)=>(a.lastQuery??0)-(b.lastQuery??0)||b.time-a.time).slice(0,20);
}
export async function follow(db,observed,request=query,now=Date.now(),signals=[]){
  const due=[...(db[plans]?.values()??[])].filter(p=>p.nextQuery<=now&&
    !db[p.hex]?.takeoff&&!observed.has(p.hex)&&!cached(db,p.hex));
  const waiting=[...(db[groundWatch]?.values()??[])].filter(p=>
    !observed.has(p.hex)&&!db[p.hex]?.takeoff&&!cached(db,p.hex));
  const pending=[...due,...pendingHex(db,observed,now)].slice(0,20);
  const byHex=new Map([...pending,...waiting].map(p=>[p.hex,p]));
  if(!byHex.size)return false;
  const found=new Set(),keys=[...byHex.keys()];
  for(let i=0;i<keys.length;i+=20){
    const batch=keys.slice(i,i+20);
    const rows=await request('hex/'+batch.join(','));
    for(const row of rows){
      const key=row.hex?.toLowerCase();
      if(!batch.includes(key))continue;
      const p=byHex.get(key);
      if(row.alt_baro==='ground'&&db[groundWatch]?.has(key)){
        retainGround(db,p.site,row,now,signals);
      }else if(observe(db,p.site,row,now))found.add(key);
    }
  }
  for(const p of pending){
    p.lastQuery=now;
    p.misses=found.has(p.hex)?0:Math.min(4,(p.misses??0)+1);
    // Échecs successifs : patienter 10, 20, 40, puis 60 minutes.
    const minutes=p.scheduledUTC?5:p.misses?Math.min(60,5*2**p.misses):!p.takeoff?.lastGroundUTC&&p.type&&p.registration&&p.callsign?15:5;
    p.nextQuery=now+minutes*60000;
  }
  return true;
}
export function cadence(previous,now){
  const last=Date.parse(previous?.checkedAt);
  const gap=Number.isFinite(last)?Math.round((now-last)/1000):null;
  return {targetSeconds:300,intervalSeconds:gap,delayed:gap!==null&&gap>360};
}
// Rapport distinct du détecteur de départs. Aucun changement de l'historique.
export function predeparture(db,site,a,now){
  if(!Object.hasOwn(sites,site)||a.alt_baro!=='ground'||
    !/^[0-9a-f]{6}$/i.test(a.hex)||!Number.isFinite(a.seen_pos)||
    a.seen_pos<0||a.seen_pos>60||!Number.isFinite(a.lat+a.lon)||!onSite(site,a))return null;
  const hex=a.hex.toLowerCase(),id=known(a.r),type=known(a.t),call=callsign(a.flight);
  if(db[hex]?.takeoff||cached(db,hex)||testing(call)||
    (type&&!types.has(type))||seen(db,id,db[hex])||usedCall(db,hex,call)||
    /^(B|C|D)/.test(a.category||''))return null;
  const plan=db[plans]?.get(hex);
  const agrees=plan?.site===site&&(!id||id===known(plan.registration))&&
    (!call||call===plan.callsign)&&(!type||type===plan.type);
  const registration=id?a.r.trim().toUpperCase():agrees?plan.registration:null;
  return {site,icao24:hex,country:allocation(hex),registration,type:type||null,
    callsign:call||null,lastSeenUTC:new Date(now-a.seen_pos*1000).toISOString(),
    status:agrees?'prévision associée · au sol':'au sol · horaire inconnu',
    flightradar24:links(site,registration)};
}
export function predepartureReport(report,signals){
  return {checkedAt:report.checkedAt,sites:Object.keys(sites).map(site=>{
    const zone=report.coverage[site];
    const planned=report.planned.filter(p=>p.site===site).map(p=>({
      icao24:p.icao24,registration:p.registration,callsign:p.callsign,scheduledUTC:p.scheduledUTC,
      estimatedUTC:p.estimatedUTC,destination:p.destination,source:p.source,status:p.status
    }));
    return {site,departures:links(site).departures,checkedAt:zone?.checkedAt??null,
      coverage:zone?.night?'nuit locale':!zone||zone.unavailable?'indisponible':zone.reused?'cache':'relevé effectué',
      planned,signals:!zone||zone.unavailable||zone.night?null:signals.filter(p=>p.site===site)};
  })};
}
export async function collect(db,previous,request=query,clock=Date.now,signals=[]){
  const start=clock();
  if(previous?.api?.retryAt>start)return null;
  const watch=restoreWatch(db,previous,start);
  const observed=new Set(),coverage={};
  const api={zoneRequests:0,hexRequests:0,cacheHits:0};
  const past=new Map();
  let ok=0;
  for(const [site,[lat,lon]] of Object.entries(sites)){
    if(localNight(site,start)){
      coverage[site]={night:true};
      continue;
    }
    const old=previous?.coverage?.[site];
    const age=start-Date.parse(old?.checkedAt);
    if(!old?.unavailable && !old?.night && age>=0 && age<240000){
      coverage[site]={...old,reused:true};
      continue;
    }
    if(api.retryAt){coverage[site]={unavailable:true};continue;}
    try{
      api.zoneRequests++;
      const rows=await request('lat/'+lat+'/lon/'+lon+'/dist/'+radiusNm);
      let hits=0,tracked=0;
      for(const row of rows){
        const key=row.hex?.toLowerCase();
        if(cached(db,key)){
          api.cacheHits++;
          if(row.alt_baro==='ground'&&onSite(site,row)&&priorDay(db,key))past.set(key,{site,icao24:key,day:priorDay(db,key)});
          continue;
        }
        if(db[plans]?.get(key)?.site===site)observed.add(key);
        if(row.alt_baro==='ground'&&!db[key]?.takeoff){
          retainGround(db,site,row,clock(),signals);
          if(watch.get(key)?.site===site&&row.seen_pos<=60)observed.add(key);
          continue;
        }
        const active=!!db[key]?.takeoff;
        if(observe(db,site,row,clock())){
          observed.add(key);
          if(active)tracked++;else hits++;
        }
      }
      coverage[site]={departuresTracked:hits,existingTracks:tracked,checkedAt:new Date(clock()).toISOString()};
      ok++;
    }catch(e){
      if(e.retryAt)api.retryAt=e.retryAt;
      coverage[site]={unavailable:true};console.warn(site,e.message);
    }
  }
  if(!api.zoneRequests)return null;
  if(!api.retryAt){
    try{
      await follow(db,observed,path=>{api.hexRequests++;return request(path);},clock(),signals);
    }catch(e){
      if(e.retryAt)api.retryAt=e.retryAt;
      console.warn('Suivi ICAO24',e.message);
    }
  }
  if(!ok&&!api.retryAt&&!api.hexRequests)throw Error('Aucun signal accessible');
  const groundWatch=[...watch.values()].filter(p=>!db[p.hex]?.takeoff&&!cached(db,p.hex))
    .map(({hex,...signal})=>signal);
  return {api,coverage,groundWatch,priorGround:[...past.values()]};
}
const providers=[
  ['adsbdb','https://api.adsbdb.com/v0/aircraft/'],
  ['HexDB','https://hexdb.io/api/v1/aircraft/']
];
function compatible(p,id){
  return (!known(p.registration)||!id.registration||known(p.registration)===known(id.registration))&&
    (!known(p.type)||!id.type||known(p.type)===id.type);
}
async function resolveHex(hex,now,h,request){
  let found={},failed=false;
  for(const [source,url] of providers){
    if(h.identityPause?.[source]>now){failed=true;continue;}
    try{
      const res=await request(url+hex.toUpperCase(),{signal:AbortSignal.timeout(3500)});
      if(res.status===404)continue;
      if(!res.ok){
        const seconds=Number(res.headers?.get('retry-after'));
        (h.identityPause??={})[source]=now+Math.max(900000,seconds*1000||0);
        failed=true;
        continue;
      }
      const body=await res.json();
      const row=source==='adsbdb'?body.response?.aircraft:body;
      if(String(row?.mode_s??row?.ModeS).toLowerCase()!==hex)continue;
      const r=String(row.registration??row.Registration??'').trim().toUpperCase();
      const t=known(row.icao_type??row.ICAOTypeCode);
      const id={};
      if(known(r)&&/^[A-Z0-9][A-Z0-9-]{1,10}$/.test(r))id.registration=r;
      if(/^[A-Z0-9]{2,4}$/.test(t))id.type=t;
      if(!Object.keys(id).length||!compatible(found,id))continue;
      const model=row.type??row.Type;
      if(typeof model==='string'&&known(model))id.model=model.trim().slice(0,100);
      Object.assign(found,id,{identitySource:[found.identitySource,source].filter(Boolean).join(' + ')});
      if(found.registration&&found.type)break;
    }catch{
      (h.identityPause??={})[source]=now+900000;
      failed=true;
    }
  }
  return {...found,until:now+(found.registration&&found.type?168:failed?0.25:1)*hour};
}

async function airlabsIdentity(hex,p,priorId,now,state,request,token){
  const key=hex.toUpperCase();
  state.used++;
  state.monthUsed++;state.identityUsed++;
  state.retry[hex]=now+hour;
  try{
    const url=new URL('https://airlabs.co/api/v9/flights');
    url.search=new URLSearchParams({hex:key,api_key:token});
    const res=await request(url.href,{redirect:'error',signal:AbortSignal.timeout(4000)});
    if(!res.ok){
      const seconds=Number(res.headers?.get?.('retry-after'))||0;
      state.retryAt=now+Math.max(seconds*1000,[401,403,402].includes(res.status)?24*hour:hour);
      return;
    }
    const body=await res.json();
    if(body.error||!Array.isArray(body.response))throw Error();
    const matches=body.response.filter(row=>String(row?.hex).toUpperCase()===key);
    if(matches.length!==1)return;
    const row=matches[0];
    if(p.plan&&((row.dep_iata&&row.dep_iata!==p.site)||(row.arr_iata&&row.arr_iata!==p.plan.destination)||
       (row.flight_icao&&callsign(row.flight_icao)!==p.callsign)))return;
    const registration=String(row.reg_number??'').trim().toUpperCase();
    const type=known(row.aircraft_icao);
    if(!/^[A-Z0-9][A-Z0-9-]{1,10}$/.test(registration)||!known(registration)||
       !types.has(type||known(p.type)||priorId.type))return;
    const id={registration,type:type||priorId.type||known(p.type)};
    if(!compatible(p,id)||!compatible(priorId,id))return;
    return {...priorId,...id,identitySource:'AirLabs',until:now+24*hour};
  }catch{state.retryAt=now+hour;}
}

export async function enrich(db,result,signals,now,request=fetch,token='',previous=null){
  const h=db[memory]??={icao:{},calls:{}};
  const cache=h.identities??={};
  for(const [hex,v] of Object.entries(cache))if(v.until<=now)delete cache[hex];
  let budget=4,identityBudget=2;
  const state=result.timetable??=airlabsBudget(previous,token,now);
  const flights=Object.values(db).filter(p=>p.takeoff&&now-p.departed<=24*hour&&
    !p.returned&&!p.test&&!p.changedCall&&!p.archived&&!prior(db,p)&&
    (p.status===candidate||p.status?.endsWith('à vérifier')));
  for(const p of flights){
    if(!p.plan||p.plan.check||p.publishedRegistration||now-p.departed>2*hour||!canQuery(state,now))continue;
    const id=await airlabsIdentity(p.hex,p,{},now,state,request,token);
    p.plan.check=id?'Identité recoupée avec AirLabs':'Identité non recoupée';
    identityBudget=0;
    break;
  }
  for(const p of [...flights,...result.groundWatch,...signals]){
    const hex=p.hex??p.icao24;
    if(!/^[a-f0-9]{6}$/.test(hex)||testing(p.callsign)||
       (known(p.registration)&&known(p.type)))continue;
    let id=cache[hex];
    const watch=db[plans]?.get(hex);
    if(watch?.watchDateUTC&&watch.site===p.site&&compatible(p,watch)){
      id={...watch,identitySource:watch.source};
    }
    // Association manuelle limitée au départ signalé, jamais au seul indicatif.
    if(hex==='7824df'&&p.site==='XFW'&&p.callsign==='CSC316'&&
       new Date(p.departed??p.lastSeenUTC).toISOString().startsWith('2026-12-22')){
      id={registration:'B-32TP',type:'A21N',model:'A321-271NX',identitySource:'correspondance locale · XFW 22/12/2026'};
    }
    if(!id&&budget>0){
      budget--;
      id=cache[hex]=await resolveHex(hex,now,h,request);
    }
    if(token&&id&&!known(p.registration)&&!known(id.registration)&&!p.publishedRegistration&&
       !testing(p.callsign)&&(!known(p.type)||types.has(known(p.type)))&&
       identityBudget>0&&state.used<15&&Number.isSafeInteger(state.monthUsed)&&
       state.monthUsed<state.monthLimit&&!state.retry[hex]&&state.retryAt<=now){
      identityBudget--;
      const extra=await airlabsIdentity(hex,p,id,now,state,request,token);
      if(extra)id=cache[hex]=extra;
    }
    if(!id?.identitySource||!compatible(p,id))continue;
    const missingReg=!known(p.registration)&&id.registration;
    const missingType=!known(p.type)&&id.type;
    if(!missingReg&&!missingType)continue;
    if(missingReg)p.registration=id.registration;
    if(missingType)p.type=id.type;
    if(id.model)p.model=id.model;
    p.identitySource=id.identitySource;
    if(p.takeoff)classify(db,p,p.callsign);
    else p.flightradar24=links(p.site,p.registration);
  }
  const eligible=p=>!testing(p.callsign)&&
    (!p.type||types.has(p.type))&&!seen(db,known(p.registration),db[p.icao24]);
  result.groundWatch=result.groundWatch.filter(eligible);
  signals.splice(0,signals.length,...signals.filter(eligible));
}

// Ce tableau est généré depuis les seuls relevés ADS-B, sans ouvrir de page FR24.
export function webBoard(report){
  const at=Date.parse(report.checkedAt);
  const recent=(s,age)=>at-Date.parse(s)>=0&&at-Date.parse(s)<age;
  const stamp=s=>new Date(s).toISOString().slice(5,16).replace('T',' ');
  const eligible=p=>Object.hasOwn(sites,p.site)&&/^[a-f0-9]{6}$/i.test(p.icao24)&&
    !testing(p.callsign)&&
    (!known(p.type)||types.has(known(p.type)));
  const air=[...report.observed,...report.review].filter(p=>eligible(p)&&
    recent(p.firstAirborneUTC,24*hour)&&Date.parse(p.takeoff?.lastGroundUTC)<Date.parse(p.firstAirborneUTC)&&
    Date.parse(p.firstAirborneUTC)-Date.parse(p.takeoff.lastGroundUTC)<watchTTL&&
    p.status!=='identité modifiée · à vérifier')
    .sort((a,b)=>Date.parse(b.firstAirborneUTC)-Date.parse(a.firstAirborneUTC));
  const ground=[...(report.groundWatch??[])].filter(p=>eligible(p)&&recent(p.lastSeenUTC,watchTTL))
    .sort((a,b)=>Date.parse(b.lastSeenUTC)-Date.parse(a.lastSeenUTC));
  const unique=new Set();
  const data='https://www.flightradar24.com/data';
  const lines=['# Airbus · suivi des départs',
    '', '**Relevé ADS-B du '+new Date(at).toISOString().slice(0,16).replace('T',' ')+' UTC**',
    '', 'Départs sur Flightradar24 · '+Object.keys(sites).map(site=>{
      const c=report.coverage?.[site];
      return '['+site+']('+links(site).departures+')'+(!c||c.unavailable?' (ADS-B indisponible)':c.reused?' (cache)':'');
    }).join(' · '),
    '', 'Les liens ouvrent Flightradar24 dans ton navigateur. Sans immatriculation, copie le code ICAO24 dans **Search for aircraft** sur [Data]('+data+').'];
  for(const [title,rows,departed] of [['Du sol au vol · dernières 24 h',air,true],['Dernier signal au sol · moins de 6 h',ground,false]]){
    lines.push('','## '+title,'');
    const items=[];
    for(const p of rows){
      const hex=p.icao24.toUpperCase();
      if(unique.has(hex))continue;
      unique.add(hex);
      const registration=known(p.registration)&&/^[A-Z0-9-]{2,12}$/i.test(p.registration)?p.registration.toUpperCase():null;
      const call=callsign(p.callsign);
      const link=links(p.site,registration);
      const live=departed&&/^[A-Z]{3}[A-Z0-9]{1,5}$/.test(call)&&!p.arrivalUTC&&recent(p.lastAirborneUTC,20*60000);
      const cells=['['+p.site+']('+link.departures+')','`'+hex+'`',
        registration?'['+registration+']('+link.aircraft+')':'[Recherche]('+data+')',
        known(p.type)||'—',live?'['+call+'](https://fr24.com/'+call+')':call||'—',
        stamp(departed?p.takeoff.lastGroundUTC:p.lastSeenUTC)];
      if(departed)cells.push(stamp(p.firstAirborneUTC),p.arrivalUTC?'Arrivée observée':
        p.takeoff.estimated?'Origine à vérifier':p.status==='identité à vérifier'?'Identité à vérifier':'Départ observé');
      else cells.push(report.historyDays?.length?'Aucun signal trouvé':'Non disponible',p.schedule?.label||'Non vérifié');
      items.push('| '+cells.join(' | ')+' |');
    }
    if(!items.length){lines.push('Aucun candidat sur cette période.');continue;}
    lines.push('| Site | ICAO24 | Avion | Type | Indicatif | Sol UTC |'+(departed?' Premier signal en vol UTC | État |':' Historique ICAO24 | Départ prévu |'),
      '|---|---|---|---|---|---|'+'---|---|',...items);
  }
  lines.push('','Archives mondiales [ADSB.lol](https://www.adsb.lol/docs/open-data/historical) · ODbL 1.0 · '+
    (report.historyDays?.join(', ')||'aucune journée disponible')+'. Une absence de trace ne prouve pas un premier vol.',
    '', 'Horaires AirLabs · '+(report.timetable?.enabled?'recherche par indicatif et aéroport':'clé gratuite non configurée')+'. Un vol possible ne confirme pas l’affectation de cet avion.');
  if(report.priorGround?.length)lines.push('', 'Écartés au sol pour vol antérieur · '+report.priorGround.map(p=>p.site+' '+p.icao24.toUpperCase()+' ('+p.day+')').join(', '));
  lines.push('','Le premier signal en vol peut être postérieur au décollage. Un silence radio ne confirme aucun départ. Un indicatif cliquable ouvre la carte si le vol y est encore actif. Vérifie la date, le trajet et l’historique avant de compter une livraison.','');
  return lines.join('\n');
}

async function writeBoard(report){
  const markdown=webBoard(report);
  await fs.writeFile('suivi.md',markdown);
  if(process.env.GITHUB_STEP_SUMMARY)await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,markdown+'\n');
}

async function run(){
  const db=JSON.parse(await fs.readFile('aircraft.json','utf8'));
  const history=await fs.readFile('first-flights.json','utf8').then(JSON.parse).catch(e=>{
    if(e.code!=='ENOENT')throw e;
    return {icao:{},calls:{}};
  });
  migrate(db,history);
  const previous=await fs.readFile('screening.json','utf8').then(JSON.parse).catch(e=>{
    if(e.code==='ENOENT')return null;
    throw e;
  });
  await loadReplays(db,Date.now());
  const historyDays=await loadWorld(db,Date.now());
  if(!history.publicFeed||Date.now()-history.publicFeed.checkedAt>=1800000){
    try{
      const reports=await collectPublic((type,registration)=>types.has(type)&&!testing(registration));
      history.publicFeed={checkedAt:Date.now(),reports};
    }catch(e){console.warn('::warning::Flux public XFW indisponible',e.message);}
  }
  if(history.publicFeed?.reports)attachPublic(db,history.publicFeed.reports);
  const scheduled=await fs.readFile('planned-flights.json','utf8').then(JSON.parse).catch(e=>{
    if(e.code==='ENOENT')return [];
    throw e;
  });
  const publications=await publishedIndex(history,Date.now());
  reconcile(db,publications);
  const now=Date.now(),key=process.env.AIRLABS_FREE_KEY;
  const budget=airlabsBudget(previous,key,now);
  const automatic=await upcoming(budget,key,now);
  const manual=new Set(scheduled.map(p=>p.icao24.toLowerCase()));
  watchPlans(db,[...scheduled,...automatic.filter(p=>!manual.has(p.icao24))],previous,now);
  const signals=[];
  const result=await collect(db,previous,query,Date.now,signals);
  if(!result){
    console.log('Relevé récent ou pause demandée par le fournisseur');
    if(previous?.checkedAt){
      const {observed,review,published,excludedPrior,planned}=screening(db,Date.parse(previous.checkedAt));
      Object.assign(previous,{observed,review,published,excludedPrior,historyDays,planned,timetable:budget});
      delete previous.boardStatus;
      applyConfirmations(previous,scheduled);
      await writeBoard(previous);
      await save(previous,history,db);
    }
    return;
  }
  if(Object.values(result.coverage).some(zone=>zone.reused)){
    const priorReport=previous?.predepartures;
    for(const entry of priorReport?.sites??[]){
      if(result.coverage[entry.site]?.reused)signals.push(...(entry.signals??[]));
    }
  }
  result.timetable=budget;
  await enrich(db,result,signals,Date.now(),fetch,key,previous);
  if(history.publicFeed?.reports)attachPublic(db,history.publicFeed.reports);
  reconcile(db,publications);
  const report=screening(db,Date.now());
  Object.assign(report,result,{historyDays});
  applyConfirmations(report,scheduled);
  await checkSchedules(report,previous,process.env.AIRLABS_FREE_KEY);
  report.radiusNm=radiusNm;
  report.cadence=cadence(previous,Date.parse(report.checkedAt));
  if(report.cadence.delayed)console.warn('::warning::Intervalle entre relevés (s) '+report.cadence.intervalSeconds);
  console.log('Départs observés',report.observed.length,'À vérifier',report.review.length);
  report.predepartures=predepartureReport(report,signals);
  await writeBoard(report);
  await save(report,history,db);
}
async function save(report,history,db){
  await fs.writeFile('screening.json',JSON.stringify(report,null,2)+'\n');
  await fs.writeFile('first-flights.json',JSON.stringify(history,null,2)+'\n');
  await fs.writeFile('aircraft.json',JSON.stringify(db,null,2)+'\n');
  await fs.writeFile('departures.json',JSON.stringify(candidates(db).filter(p=>ready(db,p)),null,2)+'\n');
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)await run();
