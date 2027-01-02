import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const norm=v=>String(v||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
export function insert(html,line,now=new Date()){
  const fields=line.trim().split('|').map(v=>v.trim());
  if(fields.length!==9)throw Error('Copier la ligne complète du tableau privé.');
  const [icao24,registrations,callsign,type,airline,site,to,deliveredAt,msn]=fields;
  if(!/^[A-Fa-f0-9]{6}$/.test(icao24)||/^(000000|FFFFFF)$/.test(icao24)||
    (registrations !== 'À confirmer' && (!/^[A-Z0-9][A-Z0-9-]{2,9}$/.test(registrations)||!/[A-Z]/.test(registrations)))||
    (callsign !== 'À confirmer' && (!/^[A-Z0-9]{3,8}$/.test(callsign)||/^(AIB|ABK|AIRBUS|TST|TEST|BGA|UNKNOWN|000)/.test(callsign)))||
    (!/^(À confirmer|A(?:220|318|319|320|321|330|350)(?:-[A-Z0-9/]{1,12})?)$/.test(type))||
    (airline !== 'À confirmer' && !/^[\p{L}\p{M}0-9 .&'’()+-]{2,65}$/u.test(airline))||!/[\p{L}]/u.test(airline)||
    !/^(TLS|XFW|YMX|BFM|TSN)$/.test(site)||!/^([A-Z]{3})?$/.test(to)||
    ['TLS','XFW','YMX','BFM','TSN'].includes(to)||(!/^(À confirmer|[1-9]\d{0,5})?$/.test(msn)))
    { console.log('Validation failed:', {icao24,registrations,callsign,type,airline,site,to,deliveredAt,msn}); throw Error('Vérifier identité, indicatif, type et trajet. Essais exclus.'); }
  if(!/^(2026-12|2027-01)-\d\d$/.test(deliveredAt)||new Date(deliveredAt).toISOString().slice(0,10)!==deliveredAt||
    deliveredAt>new Intl.DateTimeFormat('sv-SE',{timeZone:{TLS:'Europe/Paris',XFW:'Europe/Berlin',BFM:'America/Chicago',YMX:'America/Toronto',TSN:'Asia/Shanghai'}[site]}).format(now))
    throw Error('Date locale attendue en décembre 2026 ou janvier 2027, jamais dans le futur.');
  const start=html.lastIndexOf('show({"updatedAt"'),end=html.indexOf(', "Dernière mise à jour");',start);
  if(start<0||end<0)throw Error('Format du site inconnu.');
  const data=JSON.parse(html.slice(start+5,end)),rows=data.januaryDeliveriesByMsn||data.decemberDeliveriesByMsn;
  const family=t=>/^A3(18|19|20|21)/.test(t)?'A320':t.slice(0,4);
  const unknown=v=>!v||/^(À confirmer|—|)$/u.test(String(v).trim());
  if([registrations,type,airline,msn].every(unknown))return html;
  const key=!unknown(msn)?family(type)+'-'+msn:!unknown(registrations)?'REG-'+registrations:'AUTO-'+icao24.toUpperCase();
  const dupe=Object.values(rows).find(x=>norm(x.icao24)===icao24||
    (!unknown(registrations)&&!unknown(x.registrations)&&norm(x.registrations)===norm(registrations))||
    (!unknown(msn)&&!unknown(x.msn)&&String(x.msn)===msn&&family(x.type||'')===family(type)));
  if(dupe||Object.hasOwn(rows,key))throw Error('Appareil déjà présent. Vérifier le site avant toute correction.');
  const row={key,msn:msn||'À confirmer',type,registrations,airline,route:site+' → '+(to||'destination à confirmer'),site,deliveredAt,dateSource:'manual',callsign,flight:callsign,icao24};
  const json=html.slice(start+5,end);
  if(!json.endsWith('}}'))throw Error('Format de liste inattendu.');
  const nowIso = now.toISOString();
  // Using a regex to be more robust for space after colon
  const next = json.replace(/"updatedAt"\s*:\s*"[^"]+"/, '"updatedAt":"'+nowIso+'"').slice(0,-2)+', '+JSON.stringify(key)+': '+JSON.stringify(row)+'}}';
  const check=JSON.parse(next);
  if(check.updatedAt!==nowIso||check.decemberDeliveriesByMsn[key].icao24!==icao24) {
    throw Error('Échec de vérification');
  }
  delete check.decemberDeliveriesByMsn[key];
  check.updatedAt=data.updatedAt;
  if(JSON.stringify(data)!==JSON.stringify(check))throw Error('Modification inattendue');
  return html.slice(0,start+5)+next+html.slice(end);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const html=fs.readFileSync('index.html','utf8');
  const next=insert(html,process.env.DELIVERY);
  if(next!==html)fs.writeFileSync('index.html',next);
  else {
    const message='Fiche ignorée. Immatriculation, type, compagnie et MSN inconnus. Le site reste inchangé.';
    console.log('::notice::'+message);
    if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,message+'\n');
  }
}
