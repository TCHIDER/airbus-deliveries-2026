import {readFile,writeFile,readdir} from 'node:fs/promises';
const read=async p=>JSON.parse(await readFile(p,'utf8'));
const report=await read('screening.json'),db=await read('aircraft.json');
const rows=[];
function add(p,source,time){
  const hex=(p.icao24||p.hex||'').toUpperCase();
  if(!/^[A-F0-9]{6}$/.test(hex))return;
  rows.push({hex,source,time,site:p.site,reg:p.registration,call:p.callsign,type:p.model||p.type,
    airline:p.airline||p.plan?.airline,dest:p.destination||p.plan?.destination,msn:p.msn||p.plan?.msn,status:p.status});
}
for(const p of await read('planned-flights.json'))add(p,'Prévision',p.scheduledUTC);
for(const file of (await readdir('replays').catch(()=>[])).filter(f=>/^2026-12-\d\d\.json$/.test(f)).sort()){
 for(const p of (await read('replays/'+file)).flights||[])add(p,'Archive ADS-B',p.firstPositionUTC);
}
for(const p of Object.values(db))if(p.departed)add(p,'Vol détecté',new Date(p.departed).toISOString());
for(const p of report.groundWatch||[])add(p,'Au sol',p.lastSeenUTC);
for(const p of report.published||[])add(p,'Déjà publié',p.firstAirborneUTC);
for(const p of (await read('first-flights.json')).publications?.rows||[]){
  if(p.hex&&!rows.some(x=>x.source==='Déjà publié'&&x.hex===p.hex.toUpperCase()))
    add({...p,callsign:p.call},'Déjà publié',p.day+'T00:00:00Z');
}
const snapshot=JSON.stringify({at:report.checkedAt,rows}).replaceAll('<','\\u003c');
await writeFile('recherche.html',(await readFile('search.template.html','utf8')).replace('/*DATA*/',()=>snapshot));
