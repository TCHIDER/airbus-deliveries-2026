import test from 'node:test';
import assert from 'node:assert/strict';
import {observe,candidates,migrate,screening,pendingHex,follow,cadence} from './scan.mjs';
const a={hex:'896703',seen_pos:1,t:'A359',flight:'UAE123',lat:43.73,lon:1.364,
 alt_baro:4000,track:0,gs:210,baro_rate:1700};
function replay(...rows){
 const db={};rows.forEach((row,i)=>observe(db,'TLS',{...a,...row},(i+1)*1000));return db;
}
for(const [site,lat,lon] of [['TLS',43.73,1.364],['XFW',53.635,9.835],['YMX',45.78,-74.039],
 ['BFM',30.727,-88.068],['TSN',39.224,117.346]]){
 test(site+' montée sans immatriculation ni signal au sol',()=>{
  const db={};observe(db,site,{...a,lat,lon},1000);
  assert.equal(screening(db,1001).observed[0].site,site);
 });
}
for(const row of [{alt_baro:'ground'},{alt_baro:30000},{baro_rate:-600},{baro_rate:0},
 {track:180},{track:90},{lat:45.32},{seen_pos:100},{hex:'?'},{t:'B738'},{gs:50},{track:null}]){
 test('aucune fiche '+JSON.stringify(row),()=>assert.deepEqual(Object.keys(replay(row)),[]));
}
for(const row of [{flight:'AIB12'},{flight:''},{t:'A35F'},{t:'A337'},{t:'A3ST'}]){
 test('exclusion '+JSON.stringify(row),()=>assert.equal(candidates(replay(row)).length,0));
}
test('retours et transferts',()=>{
 for(const [lat,lon] of [[43.63,1.364],[53.535,9.835]])
  assert.equal(candidates(replay({},{alt_baro:'ground',lat,lon})).length,0);
});
test('historique ICAO et indicatifs conservé',()=>{
 const db={};migrate(db,{icao:{'896703':1},calls:{UAE123:{hex:'abc123',time:1}}});
 observe(db,'TLS',a,1000);assert.equal(db[a.hex],undefined);
 observe(db,'TLS',{...a,hex:'222222'},2000);assert.equal(candidates(db).length,1);
});
test('identification tardive et suivi ciblé',async()=>{
 const db=replay({t:null,flight:''});
 assert.equal(screening(db,1100).review.length,1);
 await follow(db,new Set(),async path=>{assert.equal(path,'hex/896703');return [{...a,alt_baro:33000}]},2000);
 assert.equal(candidates(db).length,1);
 observe(db,'TLS',{...a,flight:'AIB012'},3000);assert.equal(candidates(db).length,0);
});
test('anciennes observations sol ignorées',()=>{
 const db={abc123:{siteFix:{},hex:'abc123',lastGround:10}};
 assert.deepEqual(pendingHex(db,new Set(),100),[]);
 assert.deepEqual(screening(db,100).observed,[]);
});
test('immatriculation déjà connue',()=>{
 const db=replay({r:'A6-XXX'},{alt_baro:'ground',r:'A6-XXX',lat:43.63},{hex:'123456',flight:'UAE999',r:'A6-XXX'});
 assert.equal(candidates(db).length,0);
});

// Relevé du 22 décembre, le flux ne fournissait ni modèle ni immatriculation.
const ku={hex:'70607a',flight:'KAC8809 ',alt_baro:26425,gs:433.4,track:110.11,
 baro_rate:2176,lat:53.255015,lon:10.917340,seen_pos:0.509};
test('KAC8809 à 42 NM, conservé sans modèle ni immatriculation',async()=>{
 const db={};migrate(db);
 assert.ok(observe(db,'XFW',ku,1000));
 const [entry]=screening(db,1001).review;
 assert.equal(entry.icao24,'70607a');
 assert.equal(entry.registration,null);
 assert.equal(entry.type,null);
 assert.ok(entry.takeoff.distanceNm>42);
 assert.equal(entry.callsign,'KAC8809');
 assert.equal(candidates(db).length,0);
 await follow(db,new Set(),async path=>{
   assert.equal(path,'hex/70607a');
   return [{...ku,t:'A21N',r:'9K-AQD',lon:14,alt_baro:37000,baro_rate:0}];
 },301000);
 assert.equal(screening(db,301001).review[0].registration,'9K-AQD');
 assert.equal(db['70607a'].status,'origine à vérifier');
});
test('ICAO24 seul à 95 NM, puis AIB',()=>{
 const db=replay({lat:45.21,t:null,r:null,flight:'',gs:470,alt_baro:35800});
 assert.equal(screening(db,1100).review[0].icao24,a.hex);
 assert.equal(pendingHex(db,new Set(),1100).length,1);
 observe(db,'TLS',{...a,flight:'AIB456'},5000);
 assert.equal(screening(db,5100).review.length,0);
 assert.equal(candidates(db).length,0);
});
test('valeurs inconnues, virage, altitude et vitesse de montée',()=>{
 const db={};
 observe(db,'XFW',{...ku,lat:53.335327,lon:10.546012,alt_baro:22075,track:109.46,
   gs:408.3,t:'UNKNOWN',r:'N/A'},1000);
 assert.equal(screening(db,1100).review.length,1);
});
test('exclure les survols et autres modèles dans la zone élargie',()=>{
 for(const delta of [{baro_rate:0},{baro_rate:-1200},{track:290},{t:'B738'},{alt_baro:44000},{lon:13}]){
   const db={};assert.equal(observe(db,'XFW',{...ku,...delta},1000),false);
 }
});
test('alarme en cas de retard effectif',()=>{
 const last={checkedAt:new Date(1000000).toISOString()};
 assert.equal(cadence(last,1300000).delayed,false);
 assert.equal(cadence(last,4600000).delayed,true);
 assert.equal(cadence(null,4600000).intervalSeconds,null);
});

import {importReplay,collect,cached} from './scan.mjs';
const priorRow={site:'TLS',icao24:'39de47',registration:'F-HXSH',callsign:'TVF53BP',timestamp:1797856942.99};
test('un indicatif réutilisé ne bloque que l’ICAO24 ayant déjà volé',async()=>{
 const db={},history={icao:{},calls:{}};
 migrate(db,history);
 const now=1797943847376;
 observe(db,'TLS',{...a,hex:'39de51',flight:'TVF53BP',r:'F-HXSR'},now);
 assert.equal(candidates(db).length,1);
 importReplay(db,[priorRow]);
 assert.equal(candidates(db).length,1);
 assert.equal(screening(db,now).review.length,0);
 const next=JSON.parse(JSON.stringify(db));
 migrate(next,JSON.parse(JSON.stringify(history)));
 assert.equal(await follow(next,new Set(),path=>{assert.equal(path,'hex/39de51');return [];},now+300000),true);
 assert.equal(cached(next,'39de47'),true);
 assert.equal(observe(next,'TLS',{...a,hex:'39de47',r:null},now+300000),false);
 assert.equal(cached(next,'39de51'),false);
});
test('même départ en direct et en archive, y compris sans immatriculation',()=>{
 const db={};migrate(db);
 observe(db,'TLS',{...a,hex:'39de47',flight:'TVF53BP',r:null},priorRow.timestamp*1000+600000);
 importReplay(db,[priorRow]);
 assert.equal(candidates(db).length,1);
 assert.equal(cached(db,'39de47'),false);
});
test('les avions en cache sont ignorés, le nouveau transpondeur reste suivi',async()=>{
 const db={};migrate(db);
 importReplay(db,[priorRow]);
 let n=0;
 const now=1797943847376;
 const first=await collect(db,null,async()=>{
  if(++n!==1)return [];
  return [{...a,hex:'39de47'}, {...a,r:null,t:null,flight:null}];
 },()=>now);
 assert.equal(n,5);
 assert.equal(first.api.cacheHits,1);
 assert.equal(first.api.hexRequests,0);
 assert.equal(screening(db,now).review[0].icao24,a.hex);
 assert.equal(await collect(db,first,()=>assert.fail('relevé en double'),()=>now+90000),null);
 assert.equal((await collect(db,first,async()=>[],()=>now+300000)).api.zoneRequests,5);
});
test('une adresse silencieuse est interrogée de moins en moins souvent',async()=>{
 const db=replay({t:null,r:null,flight:null});
 const request=async()=>[];
 assert.equal(await follow(db,new Set(),request,2000),true);
 assert.equal(await follow(db,new Set(),request,302000),false);
 assert.equal(await follow(db,new Set(),request,602000),true);
 assert.equal(await follow(db,new Set(),request,1202000),false);
 assert.equal(await follow(db,new Set(),request,1802000),true);
});
test('pause globale après HTTP 429',async()=>{
 const db={};migrate(db);
 const first=await collect(db,null,async()=>{throw Object.assign(Error('quota'),{retryAt:720000});},()=>1000);
 assert.equal(first.api.zoneRequests,1);
 assert.equal(await collect(db,first,()=>assert.fail(),()=>600000),null);
});

import {watchPlans} from './scan.mjs';
const plan={icao24:'717016',site:'TLS',destination:'JED',callsign:'FAD8048',
 registration:'HZ-FBW',type:'A20N',msn:'13714',scheduledUTC:'2026-12-22T14:00:00Z'};
const std=Date.parse(plan.scheduledUTC);
const scheduledRow={...a,r:null,t:null,hex:plan.icao24,flight:plan.callsign};
function watch(overrides={}){
 const db={};migrate(db);watchPlans(db,[{...plan,...overrides}],null,std-3600000);
 return db;
}
test('prévision seule ou au sol sans effet sur les livraisons',async()=>{
 const db=watch();
 assert.equal(screening(db,std).planned.length,1);
 assert.equal(await follow(db,new Set(),()=>assert.fail(),std-3600001),false);
 await follow(db,new Set(),async()=>[{...scheduledRow,alt_baro:'ground'}],std);
 const report=screening(db,std);
 assert.equal(report.planned.length,1);
 assert.equal(report.observed.length,0);
 assert.equal(Object.keys(db).length,0);
 const fresh={};migrate(fresh);watchPlans(fresh,[plan],report,std+1000);
 assert.equal(await follow(fresh,new Set(),()=>assert.fail(),std+1000),false);
});
test('plan recoupé uniquement sur adresse et indicatif concordants',()=>{
 const db=watch();
 observe(db,'TLS',scheduledRow,std+600000);
 const report=screening(db,std+600000);
 assert.equal(report.planned.length,0);
 assert.equal(report.observed[0].registration,'HZ-FBW');
 assert.equal(report.observed[0].plan.msn,'13714');
 for(const changes of [{hex:'abc123'},{flight:'FAD999'},{r:'HZ-ABC'},{t:'A21N'}]){
  const other=watch();observe(other,'TLS',{...scheduledRow,...changes},std+600000);
  assert.equal(Object.values(other)[0].plan,undefined);
 }
});
test('départ raté, vol retrouvé hors zone en palier à vérifier',async()=>{
 const db=watch();
 await follow(db,new Set(),async path=>{
   assert.equal(path,'hex/717016');
   return [{...scheduledRow,lat:40,alt_baro:35000,gs:440,baro_rate:0}];
 },std+3600000);
 const report=screening(db,std+3600000);
 assert.equal(report.review[0].callsign,'FAD8048');
 assert.equal(report.observed.length,0);
});
test('exclusion des plans déjà vus, essais, retours, annulations et plans périmés',()=>{
 for(const delta of [{priorFlight:true},{callsign:'AIB8048'},{destination:'TLS'},{type:'B738'},
  {site:'CDG'},{scheduledUTC:'2026-12-20T14:00:00Z'},{cancelled:true}]){
  assert.equal(screening(watch(delta),std).planned.length,0);
 }
 const db={};migrate(db,{icao:{'717016':std-86400000},calls:{}});
 watchPlans(db,[plan],null,std);
 assert.equal(screening(db,std).planned.length,0);
});

import {predeparture,predepartureReport} from './scan.mjs';
const groundSignal={...scheduledRow,alt_baro:'ground',lat:43.633,lon:1.346,gs:0};
for(const [site,lat,lon] of [['TLS',43.633,1.346],['XFW',53.535,9.835],['YMX',45.679,-74.045],['BFM',30.639,-88.071],['TSN',39.12,117.387]]){
 test(site+' signaux préalables sans pollution du cache',()=>{
   const db={},history={icao:{},calls:{}};
   migrate(db,history);
   const item=predeparture(db,site,{...groundSignal,lat,lon,flight:null},std);
   assert.equal(item.site,site);
   assert.equal(item.status,'au sol · horaire inconnu');
   assert.equal(item.registration,null);
   assert.deepEqual(history,{icao:{},calls:{}});
   assert.equal(pendingHex(db,new Set(),std).length,0);
   assert.equal(candidates(db).length,0);
   assert.equal(observe(db,site,{...scheduledRow,lat,lon,alt_baro:'ground'},std),false);
 });
}
test('filtrage des signaux au sol',()=>{
 for(const delta of [{t:'A337'},{flight:'AIB456'},{flight:'BGA789'},
  {category:'C2'},{seen_pos:65},{alt_baro:3000},{lon:1.375},{t:'B738'}])
   assert.equal(predeparture({},'TLS',{...groundSignal,...delta},std),null);
 const db={};migrate(db,{icao:{'717016':std-86400000},calls:{}});
 assert.equal(predeparture(db,'TLS',groundSignal,std),null);
});
test('les cinq requêtes existantes suffisent, sans déclarer un vol',async()=>{
 const db=watch(),signals=[];
 const data=await collect(db,null,async()=>[groundSignal],()=>std,signals);
 assert.equal(data.api.zoneRequests,5);
 assert.equal(data.api.hexRequests,0);
 assert.equal(signals.length,1);
 assert.equal(signals[0].registration,plan.registration);
 const report=screening(db,std);
 assert.equal(report.observed.length,0);
 const preview=predepartureReport({...report,...data},signals);
 assert.equal(preview.sites.length,5);
 assert.equal(preview.sites[0].planned[0].destination,'JED');
 assert.equal(preview.sites[0].signals[0].status,'prévision associée · au sol');
 assert.equal(observe(db,'TLS',scheduledRow,std+5000),true);
 assert.equal(candidates(db).length,1);
});

const ground316={site:'XFW',icao24:'7824df',callsign:'CSC316',lastSeenUTC:'2026-12-22T14:32:04.324Z'};
const later316={hex:'7824df',flight:'CSC316 ',lat:51.436545,lon:9.90448,alt_baro:37500,gs:464.1,seen_pos:0.053};
const t316=1797952205000;
test('migration du rapport, CSC316 retrouvé au-delà de 100 NM sans modèle',async()=>{
 const db={};migrate(db);
 const previous={predepartures:{sites:[{signals:[ground316]}]}};
 const scan=await collect(db,previous,async path=>path==='hex/7824df'?[later316]:[],()=>t316);
 assert.equal(scan.api.hexRequests,1);
 assert.equal(scan.groundWatch.length,0);
 const report=screening(db,t316);
 assert.equal(report.observed.length,0);
 assert.equal(report.review[0].callsign,'CSC316');
 assert.ok(report.review[0].takeoff.distanceNm>100);
 assert.equal(report.review[0].takeoff.lastGroundUTC,ground316.lastSeenUTC);
});
test('veille conservée après redémarrage, sans doublon si la zone répond',async()=>{
 const db={};migrate(db);
 let n=0;
 const first=await collect(db,null,async()=>++n===1?[groundSignal]:[],()=>std);
 assert.equal(first.api.hexRequests,0);
 assert.equal(first.groundWatch[0].icao24,'717016');
 const second=await collect(db,JSON.parse(JSON.stringify(first)),async()=>[],()=>std+300000);
 assert.equal(second.api.hexRequests,1);
 assert.equal(second.groundWatch.length,1);
 assert.equal(Object.keys(db).length,0);
 const last=await collect(db,second,async()=>[],()=>std+21600000);
 assert.equal(last.api.hexRequests,0);
 assert.equal(last.groundWatch.length,0);
});
test('toutes les adresses par groupes de vingt et exclusion AIB',async()=>{
 const db={};migrate(db);
 const groundWatch=Array.from({length:24},(_,i)=>({...ground316,icao24:(0x123450+i).toString(16)}));
 const calls=[];
 const res=await collect(db,{groundWatch},async path=>{
   if(!path.startsWith('hex/'))return [];
   calls.push(path.slice(4).split(',').length);
   return path.includes('123450')?[{...later316,hex:'123450',flight:'AIB001'}]:[];
 },()=>t316);
 assert.deepEqual(calls,[20,4]);
 assert.equal(res.groundWatch.length,23);
 assert.equal(screening(db,t316).review.length,0);
 assert.equal(candidates(db).length,0);
});

import {enrich} from './scan.mjs';
const reply=data=>({ok:true,json:async()=>data});
const missing=()=>replay({t:'',r:''});
test('ICAO24 au sol puis en vol, cache persistant et modèle',async()=>{
 const history={icao:{},calls:{}},db={};migrate(db,history);
 const p={icao24:a.hex,site:'TLS'},result={groundWatch:[p]};
 let n=0;
 const lookup=async()=>{n++;return reply({response:{aircraft:{mode_s:a.hex,registration:'A6-XYZ',icao_type:'A359',type:'A350-900'}}})};
 await enrich(db,result,[{...p}],1000,lookup);
 assert.equal(p.registration,'A6-XYZ');
 const restored={};migrate(restored,JSON.parse(JSON.stringify(history)));
 observe(restored,'TLS',{...a,t:''},2000);
 await enrich(restored,{groundWatch:[]},[],2000,lookup);
 assert.equal(screening(restored,2000).observed[0].model,'A350-900');
 assert.equal(n,1);
});
test('HexDB en secours, rejet du mauvais hex et du type hors périmètre',async()=>{
 const db=missing();
 await enrich(db,{groundWatch:[]},[],2000,async url=>url.includes('adsbdb')?
 reply({response:{aircraft:{mode_s:'123456',registration:'F-ABCD',icao_type:'A359'}}}):
 reply({ModeS:a.hex,Registration:'N1',ICAOTypeCode:'C680'}));
 assert.equal(db[a.hex].identitySource,'HexDB');
 assert.equal(db[a.hex].test,true);
 assert.equal(candidates(db).length,0);
});
test('identité divergente conservée, aucun remplacement de la donnée directe',async()=>{
 const db=replay({t:'',r:'A6-XYZ'});
 await enrich(db,{groundWatch:[]},[],2000,async()=>reply({response:{aircraft:{mode_s:a.hex,registration:'A6-ABC',icao_type:'A359'}}}));
 assert.equal(db[a.hex].registration,'A6-XYZ');
 assert.ok(!db[a.hex].type);
});
test('absence et panne mises en cache',async()=>{
 const db=missing();let n=0;
 for(const now of [2000,302000])await enrich(db,{groundWatch:[]},[],now,async()=>{n++;throw Error()});
 assert.equal(n,2);
 assert.equal(db[a.hex].status,'identité à vérifier');
});
test('B-32TP limité au départ signalé, origine estimée inchangée',async()=>{
 const now=Date.parse('2026-12-22T15:15:54Z');
 const p={site:'XFW',hex:'7824df',callsign:'CSC316',departed:now,takeoff:{estimated:true},status:'identité à vérifier'};
 const db={'7824df':p};
 await enrich(db,{groundWatch:[]},[],now,async()=>reply({}));
 assert.equal(p.registration,'B-32TP');
 assert.equal(p.type,'A21N');
 assert.equal(p.status,'origine à vérifier');
});

import {webBoard} from './scan.mjs';
test('tableau web du sol au vol même au-delà de 100 NM, sans requête FR24',async()=>{
 const db={};migrate(db);
 const scan=await collect(db,{groundWatch:[ground316]},async path=>{
   assert.ok(path.startsWith('hex/')||path.startsWith('lat/'));
   return path.startsWith('hex/')?[later316]:[];
 },()=>t316);
 await enrich(db,scan,[],t316,async()=>assert.fail());
 const report={...screening(db,t316),...scan};
 const board=webBoard(report);
 assert.match(board,/data\/aircraft\/b-32tp/);
 assert.match(board,/fr24.com\/CSC316/);
 assert.match(board,/14:32/);
 assert.equal(board.match(/7824DF/g).length,1);
 for(const site of ['tls','xfw','ymx','bfm','tsn'])assert.ok(board.includes('/airports/'+site+'/departures'));
 const stale=webBoard({...report,checkedAt:new Date(t316+25*60000).toISOString()});
 assert.ok(!stale.includes('fr24.com/CSC316'));
 assert.ok(!webBoard({...report,checkedAt:new Date(t316+86400000).toISOString()}).includes('7824DF'));
});
test('le tableau ne sélectionne que les départs vus au sol, sans essai ni prévision seule',()=>{
 const db=watch();observe(db,'TLS',scheduledRow,std+600000);
 const report=screening(db,std+600000);
 assert.equal(report.observed.length,1);
 const board=webBoard({...report,groundWatch:[{...ground316,icao24:'123456',callsign:'AIB345',lastSeenUTC:plan.scheduledUTC}]});
 assert.doesNotMatch(board,/717016|123456|FAD8048|AIB345/);
});
test('la dernière fiche au sol survit à une trame incomplète du même avion',async()=>{
 const db={};migrate(db);
 const first=await collect(db,null,async()=>[{...groundSignal,r:'HZ-FBW',t:'A20N'}],()=>std);
 const second=await collect(db,first,async()=>[groundSignal],()=>std+300000);
 assert.equal(second.groundWatch[0].registration,'HZ-FBW');
 assert.equal(second.groundWatch[0].type,'A20N');
 const report={...screening(db,std+300000),...second};
 assert.match(webBoard(report),/aircraft\/hz-fbw/);
 assert.equal(report.observed.length,0);
 const third=await collect(db,second,async()=>[{...groundSignal,r:'HZ-ABC'}],()=>std+600000);
 assert.equal(third.groundWatch[0].registration,'HZ-ABC');
 assert.ok(!third.groundWatch[0].type);
});
test('une adresse seule ouvre Data et un silence ne crée pas de départ',()=>{
 const db={};migrate(db);
 const report={...screening(db,t316),groundWatch:[ground316,ground316]};
 const board=webBoard(report);
 assert.equal(board.match(/7824DF/g).length,1);
 assert.ok(board.includes('[Recherche](https://www.flightradar24.com/data)'));
 assert.doesNotMatch(board,/fr24.com\/CSC316|aircraft\/7824df/);
});

import {loadWorld,priorDay,checkSchedules,timetable} from './scan.mjs';
import {gzipSync} from 'node:zlib';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
test('archive mondiale de la veille, exclusion avant tout suivi de l’adresse',async()=>{
 const folder=await mkdtemp(tmpdir()+'/airbus-test-');
 try{
  const bits=Buffer.alloc(1<<21),key=parseInt(plan.icao24,16);
  bits[key>>3]|=1<<(key&7);
  await writeFile(folder+'/2026-12-21-airborne.bin.gz',gzipSync(bits));
  const db={};migrate(db);
  assert.deepEqual(await loadWorld(db,std,folder),['2026-12-21']);
  assert.equal(priorDay(db,'717017'),undefined);
  assert.equal(priorDay(db,plan.icao24),'2026-12-21');
  const r=await collect(db,null,async()=>[groundSignal],()=>std);
  assert.equal(r.groundWatch.length,0);
  assert.equal(r.priorGround[0].day,'2026-12-21');
 }finally{await rm(folder,{recursive:true});}
});
const sched={dep_iata:'TLS',arr_iata:'JED',dep_time:'2026-12-22 15:10',flight_iata:'F38048'};
test('horaire local, affectation, rejets des incohérences',()=>{
 assert.equal(timetable([sched],plan,std).assigned,false);
 assert.equal(timetable([{...sched,hex:plan.icao24}],plan,std).assigned,true);
 for(const bad of [{dep_iata:'YMX'},{arr_iata:'TLS'},{flight_iata:'F38047'},{hex:'123456'},
    {reg_number:'HZ-FBX'},{dep_time:'2026-12-21 15:10'},{status:'cancelled'}])
  assert.equal(timetable([{...sched,...bad}],plan,std),null);
});
test('horaires gratuits sur indicatif uniquement, cache et budget',async()=>{
 const report=()=>({checkedAt:new Date(std).toISOString(),groundWatch:[{...plan}],planned:[]});
 let requests=0;
 const ask=async url=>{
   requests++;assert.equal(url.searchParams.get('flight_icao'),'FAD8048');
   return {ok:true,json:async()=>({response:[sched]})};
 };
 const a=report();await checkSchedules(a,null,'',ask);
 const b=report();b.groundWatch[0].callsign='A6JHF';await checkSchedules(b,null,'key-test',ask);
 assert.equal(requests,0);
 const c=report();await checkSchedules(c,null,'key-test',ask);
 assert.match(c.groundWatch[0].schedule.label,/Vol possible/);
 assert.ok(!JSON.stringify(c).includes('key-test'));
 await checkSchedules(report(),c,'key-test',ask);
 c.timetable.used=15;c.groundWatch=[];
 await checkSchedules(report(),c,'key-test',ask);
 assert.equal(requests,1);
});

import {reconcile,readPublished} from './scan.mjs';
test('une archive arrivée après le vol retire les anciens dossiers des deux listes',async()=>{
 const folder=await mkdtemp(tmpdir()+'/prior-flight-');
 try{
  const bits=Buffer.alloc(1<<21),key=parseInt('c05ed9',16);
  bits[key>>3]|=1<<(key&7);
  for(const day of ['2026-12-21','2026-12-22'])await writeFile(folder+'/'+day+'-airborne.bin.gz',gzipSync(bits));
  for(const status of ['livraison probable','origine à vérifier','identité modifiée · à vérifier']){
    const db={c05ed9:{hex:'c05ed9',adsbOnly:true,takeoff:{},departed:std,site:'YMX',type:'BCS3',registration:'C-GJXW',callsign:'ACA656',status}};
    migrate(db);await loadWorld(db,std+86400000,folder);
    assert.equal(screening(db,std).review.length,0);
    assert.equal(candidates(db).length,0);
    reconcile(db);
    assert.equal(db.c05ed9.priorFlightDay,'2026-12-21');
    assert.equal(cached(db,'c05ed9'),true);
    const restored=JSON.parse(JSON.stringify(db));migrate(restored);
    assert.equal(screening(restored,std).review.length,0);
  }
  const db={c05ed9:{hex:'c05ed9',adsbOnly:true,takeoff:{},departed:std-86400000,site:'YMX',status:'origine à vérifier'}};
  migrate(db);await loadWorld(db,std,folder);reconcile(db);
  assert.equal(screening(db,std-86400000).review.length,1);
 }finally{await rm(folder,{recursive:true});}
});
test('un vol déjà publié quitte la file sans masquer un autre jour ou une autre identité',()=>{
 const row={registrations:'HZ-ASBG',site:'XFW',callsign:'SVA9024',dateSource:'manual',deliveredAt:'2026-12-22'};
 const rows=readPublished('show('+JSON.stringify({updatedAt:'test',decemberDeliveriesByMsn:{id:row}})+', "Dernière mise à jour");');
 for(const [delta,expected] of [[{},1],[{site:'TLS'},0],[{registration:'HZ-ABC'},0],[{departed:std-86400000},0]]){
   const db={'717011':{hex:'717011',site:'XFW',callsign:'SVA9024',adsbOnly:true,takeoff:{},departed:std,status:'identité à vérifier',...delta}};
   migrate(db);reconcile(db,rows);
   assert.equal(screening(db,std).published.length,expected);
   assert.equal(screening(db,std).review.length,1-expected);
 }
});

test('XFW : suivi sans horaire et identité corrigée sans valider le départ',async()=>{
 const db={},now=Date.parse('2026-12-23T12:00Z');
 const row={icao24:'c08196',registration:'C-GXBX',site:'XFW',type:'A21N',watchDateUTC:'2026-12-23',source:'XFW'};
 migrate(db,{icao:{},calls:{},identities:{c08196:{type:'B06',registration:'C-GXBX',until:now+60000}}});
 watchPlans(db,[row],null,now);
 const r=screening(db,now);
 assert.equal(r.planned.length,1);
 assert.equal(r.observed.length+r.review.length,0);
 r.groundWatch=[{site:'XFW',icao24:'c08196'}];
 await (await import('./scan.mjs')).enrich(db,r,[],now,()=>assert.fail());
 assert.equal(r.groundWatch[0].type,'A21N');
 watchPlans(db,[row],null,now+86400000);
 assert.equal(screening(db,now+86400000).planned.length,0);
});

import {applyConfirmations} from './scan.mjs';
test('AirLabs compte les erreurs et suspend les appels jusqu’au mois suivant',async()=>{
 let n=0,prev={timetable:{month:'2026-12',monthUsed:449}};
 for(const day of ['2026-12-29','2026-12-30','2027-01-01']){
   const r={checkedAt:day+'T12:00:00Z',groundWatch:[{...plan}],planned:[]};
   await checkSchedules(r,prev,'test',async()=>{n++;throw Error()});
   assert.equal(r.timetable.monthUsed,day.startsWith('2027')?1:450);
   prev=r;
 }
 assert.equal(n,2);
});
test('confirmation limitée au vol du jour indiqué',()=>{
 const p={...plan,firstAirborneUTC:plan.scheduledUTC};
 const r={review:[p],observed:[{...p,callsign:'OTHER'}]};
 applyConfirmations(r,[{...plan,watchDateUTC:'2026-12-22',confirmedFlight:plan.callsign}]);
 assert.deepEqual([r.confirmed.length,r.review.length,r.observed.length],[1,0,1]);
});

test('VIV001 : rapprochement de la publication même sans immatriculation ADS-B',()=>{
 const now=Date.parse('2026-12-23T11:40:05Z');
 const p={hex:'0d144d',site:'XFW',callsign:'VIV001',departed:now,takeoff:{estimated:true},status:'identité à vérifier'};
 const db={'0d144d':p};
 const row={day:'2026-12-23',site:'XFW',call:'VIV001',hex:'0d144d',registration:'XA-VWC'};
 reconcile(db,[{...row,hex:'0d144e'}]);
 assert.equal(screening(db,now).review.length,1);
 reconcile(db,[row]);
 const report=screening(db,now);
 assert.equal(report.published[0].registration,'XA-VWC');
 assert.equal(report.review.length+report.observed.length,0);
});

test('AirLabs retrouve XA-VWC par Mode S après deux absences et mémorise le résultat',async()=>{
 const db={},h={icao:{},calls:{}};migrate(db,h);
 const ground=()=>({groundWatch:[{site:'XFW',icao24:'0d144d',callsign:'VIV001'}]});
 const urls=[];
 const ask=async(url,options)=>{
   urls.push(url);
   if(!url.includes('airlabs.co'))return {status:404};
   return reply({response:[{hex:'0D144D',reg_number:'XA-VWC',aircraft_icao:'A21N'}]});
 };
 const r=ground();
 await enrich(db,r,[],1000,ask,'secret-test');
 assert.equal(new URL(urls[2]).searchParams.get('hex'),'0D144D');
 assert.equal(r.groundWatch[0].registration,'XA-VWC');
 assert.equal(r.groundWatch[0].type,'A21N');
 assert.equal(r.timetable.used,1);
 const again=ground();await enrich(db,again,[],2000,ask,'secret-test');
 assert.equal(urls.length,3);
 assert.equal(again.groundWatch[0].registration,'XA-VWC');
 assert.ok(!JSON.stringify([h,r]).includes('secret-test'));
});
test('AirLabs refuse une autre adresse, un conflit de type et respecte les plafonds',async()=>{
 for(const mode of ['hex','type','quota','known','429']){
   const db={},h={icao:{},calls:{}};
   migrate(db,h);
   let count=0;
   const ask=async url=>{
     if(!url.includes('airlabs.co'))return {status:404};
     count++;
     if(mode==='429')return {ok:false,status:429};
     return reply({response:[{hex:mode==='hex'?'abcdef':'0D144D',reg_number:'XA-VWC',aircraft_icao:'A21N'}]});
   };
   const p={site:'XFW',icao24:'0d144d',type:mode==='type'?'A359':null,registration:mode==='known'?'XA-VWC':null};
   let previous={timetable:{day:'1970-01-01',used:mode==='quota'?15:0}};
   for(const time of [1000,2000]){
     const result={groundWatch:[p]};
     await enrich(db,result,[],time,ask,'test',previous);
     previous=result;
   }
   assert.equal(count,['quota','known'].includes(mode)?0:1);
   if(mode!=='known')assert.equal(p.registration,null);
 }
});

test('AirLabs partage le dernier appel mensuel entre identité et horaires',async()=>{
 const db={};migrate(db);
 const r={checkedAt:new Date(std).toISOString(),groundWatch:[{site:'XFW',icao24:'0d144d',callsign:'VIV001'}],planned:[]};
 const prev={timetable:{month:'2026-12',monthUsed:449}};
 let n=0;
 const ask=async url=>{
   if(!String(url).includes('airlabs.co'))return {status:404};
   n++;return reply({response:[]});
 };
 await enrich(db,r,[],std,ask,'test',prev);
 await checkSchedules(r,prev,'test',ask);
 assert.equal(n,1);
 assert.equal(r.timetable.monthUsed,450);
 assert.equal(r.timetable.identityUsed,1);
});

import {upcoming} from './scan.mjs';
test('tableau avant émission, ICAO24 exigé et vols antérieurs exclus',async()=>{
 const state={enabled:true,day:'2026-12-22',monthUsed:0,monthLimit:450,used:0,retryAt:0};
 const row={dep_iata:'TLS',arr_iata:'JED',flight_icao:'FAD8048',status:'scheduled',dep_time_ts:std/1000,
   hex:'717016',reg_number:'HZ-FBW',aircraft_icao:'A20N'};
 const plans=await upcoming(state,'test',std-3600000,async()=>reply({response:[row,{...row,hex:null},{...row,status:'cancelled'}]}));
 assert.equal(plans.length,1);
 assert.equal(state.monthUsed,1);
 const db={};migrate(db,{icao:{'717016':std-86400000},calls:{}});
 watchPlans(db,plans,null,std);
 assert.equal(screening(db,std).planned.length,0);
 state.used=15;
 await upcoming(state,'test',std,async()=>assert.fail());
 assert.equal(state.monthUsed,1);
});
test('suivi avant départ avancé puis un seul contrôle AirLabs après décollage',async()=>{
 const db=watch({estimatedUTC:new Date(std-2400000).toISOString()});
 let lookups=0;
 await follow(db,new Set(),async()=>{lookups++;return []},std-5400000);
 assert.equal(lookups,1);
 assert.equal(Object.keys(db).length,0);
 observe(db,'TLS',scheduledRow,std-2300000);
 let count=0;
 const ask=async()=>{count++;return reply({response:[{hex:plan.icao24,reg_number:plan.registration,aircraft_icao:plan.type,dep_iata:'TLS',arr_iata:'JED'}]})};
 await enrich(db,{groundWatch:[]},[],std,ask,'test');
 observe(db,'TLS',scheduledRow,std+1000);
 await enrich(db,{groundWatch:[]},[],std+1000,ask,'test');
 assert.equal(count,1);
 assert.match(db[plan.icao24].plan.check,/recoupée avec AirLabs/);
});

test('indicatif réutilisé par un autre ICAO24 sur une fiche FR24 vérifiée',()=>{
 const row={...plan,source:'https://www.flightradar24.com/data/aircraft/hz-fbw'};
 for(const old of ['abc123',plan.icao24]){
   const db={};migrate(db,{icao:{},calls:{FAD8048:{hex:old,time:std-86400000}}});
   watchPlans(db,[row],null,std);
   const expected=old===plan.icao24?0:1;
   assert.equal(screening(db,std).planned.length,expected);
   observe(db,'TLS',scheduledRow,std+1000);
   assert.equal(screening(db,std+1000).observed.length,expected);
 }
});

test('le préfixe AIB exclut le vol quelle que soit son immatriculation',()=>{
 for(const r of ['A6-EJG','F-WWAB','D-AZXP',undefined]){
  const report=screening(replay({r,flight:' aib03id '}),1001);
  assert.equal(report.observed.length+report.review.length,0);
  assert.equal(candidates(replay({r,flight:'UAE123'})).length,1);
 }
});

test('alerte par ICAO24 uniquement après contrôle des archives et du départ',async()=>{
 const folder=await mkdtemp(tmpdir()+'/airbus-test-');
 try{
  const bits=Buffer.alloc(1<<21),db={};
  migrate(db,{icao:{},calls:{UAE123:{hex:'abcdef',time:std-86400000}}});
  observe(db,'TLS',a,std);
  const check=()=>screening(db,std).observed.filter(x=>x.notify).length;
  assert.equal(check(),0);
  for(const date of ['2026-12-20','2026-12-21']){
   await writeFile(folder+'/'+date+'-airborne.bin.gz',gzipSync(bits));
   await loadWorld(db,std,folder);
   assert.equal(check(),date.endsWith('21')?1:0);
  }
  const k=parseInt(a.hex,16);
  bits[k>>3]|=1<<(k&7);
  await writeFile(folder+'/2026-12-18-airborne.bin.gz',gzipSync(bits));
  await loadWorld(db,std,folder);
  assert.equal(check(),0);
  assert.equal(candidates(db).length,0);
  for(const hex of ['02a180','c06a9b'])assert.equal(cached(db,hex),true);
 }finally{await rm(folder,{recursive:true});}
});

test('sol puis vol détecté 50 min après le décollage n’est pas exclu par la relecture',()=>{
 const db={};migrate(db);
 const groundAt=Date.parse('2026-12-24T10:16:15Z');
 const takeoffAt=Date.parse('2026-12-24T10:20:42Z');
 const airborneAt=Date.parse('2026-12-24T11:05:25Z');
 db['8851e3']={
  site:'XFW',hex:'8851e3',first:airborneAt,firstFlight:airborneAt,departed:airborneAt,
  time:airborneAt,adsbOnly:true,registration:'HS-TOC',type:'A21N',callsign:'THA8916',
  status:'origine à vérifier',
  takeoff:{estimated:true,source:'sol puis vol · ICAO24',distanceNm:333.24,lastGroundUTC:new Date(groundAt).toISOString()}
 };
 importReplay(db,[{site:'XFW',icao24:'8851e3',registration:'HS-TOC',type:'A21N',callsign:'THA8916',timestamp:takeoffAt/1000,earlierFlight:false,landingSite:null}]);
 assert.equal(db['8851e3'].status,'livraison probable');
 assert.equal(db['8851e3'].takeoff.estimated,false);
 assert.equal(cached(db,'8851e3'),false);
});

test('relecture rattrape un décollage manqué en direct pendant 48 h et gère l’indicatif IATA du plan',()=>{
 const db={};migrate(db);
 const takeoffAt=Date.parse('2026-12-24T05:24:23Z');
 importReplay(db,[{site:'TLS',icao24:'507cd3',registration:'UK35000',type:'A359',callsign:'HY3520',timestamp:takeoffAt/1000,earlierFlight:false,landingSite:null}],{recoverAfter:takeoffAt-3600000});
 const report=screening(db,takeoffAt+36*3600000);
 assert.equal(report.observed.length,1);
 assert.equal(report.observed[0].icao24,'507cd3');

 const dbPlan={};migrate(dbPlan);
 const std=Date.parse('2026-12-24T05:00:00Z');
 watchPlans(dbPlan,[{icao24:'507cd3',site:'TLS',destination:'SAW',callsign:'UZB3520',flight:'HY3520',registration:'UK35000',type:'A359',scheduledUTC:'2026-12-24T05:00:00Z'}],null,std);
 assert.equal(observe(dbPlan,'TLS',{...a,hex:'507cd3',r:null,t:null,flight:'HY3520'},std+600000),true);
 assert.equal(dbPlan['507cd3'].plan.callsign,'UZB3520');
 assert.equal(dbPlan['507cd3'].registration,'UK35000');
});

test('bascule immatriculation vers indicatif de vol sans faux changedCall',()=>{
 const db=replay({hex:'39d2a2',r:'F-HUVC',t:'A359',flight:'F-HUVC'});
 assert.equal(observe(db,'TLS',{...a,hex:'39d2a2',r:'F-HUVC',t:'A359',flight:'AFR375V'},5000),true);
 assert.equal(db['39d2a2'].changedCall,undefined);
 assert.equal(db['39d2a2'].callsign,'AFR375V');
 assert.equal(candidates(db).length,1);
});

test('loadWorld charge jusqu’à 30 jours d’archives mondiales',async()=>{
 const folder=await mkdtemp(tmpdir()+'/airbus-30d-');
 try{
  const bits=Buffer.alloc(1<<21),key=parseInt('abc123',16);
  bits[key>>3]|=1<<(key&7);
  const day25=new Date(std-25*86400000).toISOString().slice(0,10);
  await writeFile(folder+'/'+day25+'-airborne.bin.gz',gzipSync(bits));
  const db={};migrate(db);
  const days=await loadWorld(db,std,folder);
  assert.deepEqual(days,[day25]);
  assert.equal(priorDay(db,'abc123',std),day25);
 }finally{await rm(folder,{recursive:true});}
});

test('pause nocturne locale par site entre 23 h et 6 h locales',async()=>{
 const {localNight}=await import('./scan.mjs');
 const parisNight=Date.parse('2026-12-27T02:00:00Z');
 assert.equal(localNight('TLS',parisNight),true);
 assert.equal(localNight('XFW',parisNight),true);
 assert.equal(localNight('YMX',parisNight),false);
 assert.equal(localNight('BFM',parisNight),false);
 assert.equal(localNight('TSN',parisNight),false);
 const db={};migrate(db);
 const res=await collect(db,null,async()=>[],()=>parisNight);
 assert.equal(res.api.zoneRequests,3);
 assert.equal(res.coverage.TLS.night,true);
 assert.equal(res.coverage.XFW.night,true);
 assert.ok(res.coverage.TSN.checkedAt);
 const preview=predepartureReport({...screening(db,parisNight),...res},[]);
 assert.equal(preview.sites.find(s=>s.site==='TLS').coverage,'nuit locale');
 assert.equal(preview.sites.find(s=>s.site==='TLS').signals,null);
});
