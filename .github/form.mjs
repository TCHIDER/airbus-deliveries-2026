import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const models=['A220-100','A220-300','A319neo','A320neo','A321neo','A321LR','A321XLR','A330-800','A330-900','A350-900','A350-1000','A350F','A319-153N','A320-251N','A320-252N','A320-253N','A320-271N','A320-272N','A320-273N','A320-251NCJ','A321-251NX','A321-251NX/LR','A321-252NX','A321-253NX','A321-271NX','A321-272NX','A321-253NY','A321-271NY','A330-841','A330-941','A350-941','A350-1041'];
const sites={TLS:'Toulouse',XFW:'Hambourg',YMX:'Mirabel',BFM:'Mobile',TSN:'Tianjin'};
const labels=['Modèle','Site de livraison','Compagnie','MSN','Immatriculation','Pays d’immatriculation','Logo de la compagnie'];
const locations=Object.entries(sites).map(([k,v])=>k+' — '+v);
export function decode(body){
  const blocks=String(body||'').trim().replaceAll('\r','').split(/^### /m);
  if(![6,7,8].includes(blocks.length)||blocks.shift().trim())return;
  const values=blocks.map((b,i)=>{
    const [label,...rest]=b.trim().split('\n');
    if(label.trim()!==labels[i])return null;
    const value=rest.join('\n').trim().normalize('NFC');
    return i===6 && value==='_No response_'?'':value;
  });
  if(!models.includes(values[0])||!locations.includes(values[1])||
    values.some((x,i)=>x===null||(!x&&i!==6)||x==='_No response_'||/[\x00-\x1f]/.test(x)))return;
  return values;
}
const tz={TLS:'Europe/Paris',XFW:'Europe/Berlin',YMX:'America/Toronto',BFM:'America/Chicago',TSN:'Asia/Shanghai'};
const family=t=>/^A3(18|19|20|21)/.test(t)?'A320':t.slice(0,4);
const norm=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
function countryCode(input){
 const names=new Intl.DisplayNames('fr',{type:'region',fallback:'none'});
 const key=x=>norm(x.normalize('NFD'));
 const wanted=key(input);
 for(let i=0;i<676;i++){
   const cc=String.fromCharCode(65+Math.floor(i/26),65+i%26);
   const name=names.of(cc);
   if(name&&cc!=='ZZ'&&(cc===wanted||key(name)===wanted))return cc;
 }
 throw Error('Pays inconnu. Utiliser le code ISO à deux lettres.');
}
function logoUrl(input){
 const url=new URL(input);
 if(!/^https:\/\//i.test(input)||url.username||url.password||/[<>"\s]/.test(input)||input.length>2048)
   throw Error('Lien HTTPS direct requis pour le logo.');
 return url.href;
}
export function apply(html,issue,now=new Date()){
 if(issue.user?.login!=='TCHIDER'||issue.user?.id!==369087743||issue.pull_request)throw Error('Auteur non autorisé');
 const values=decode(issue.body);
 if(!values)throw Error('Formulaire incomplet');
 const [type,location,airline,input,reg,pays,logo]=values;
 const registrations=reg.toUpperCase(),site=location.slice(0,3);
 const msn=/^(à confirmer|a confirmer|inconnu|n\/a|[-—?])$/iu.test(input)?'À confirmer':input.replace(/^0+(?=\d)/,'');
 if(!/^[A-Z0-9][A-Z0-9-]{2,11}$/.test(registrations)||!/[A-Z]/.test(registrations)||
    !/^[\p{L}\p{M}0-9 .&'’()+,/-]{2,90}$/u.test(airline)||!/\p{L}/u.test(airline)||
    (msn!=='À confirmer'&&!/^[1-9]\d{0,5}$/.test(msn)))throw Error('Vérifier la compagnie, l’immatriculation et le MSN (numéro ou À confirmer).');
 const deliveredAt=new Intl.DateTimeFormat('sv-SE',{timeZone:tz[site]}).format(new Date(issue.created_at));
 if(!deliveredAt.startsWith('2026-12-'))throw Error('Tableau limité à décembre 2026');
 const start=html.lastIndexOf('show({"updatedAt"'),end=html.indexOf(', "Dernière mise à jour");',start);
 if(start<0||end<0)throw Error('Format du site inconnu');
 const json=html.slice(start+5,end),data=JSON.parse(json),rows=data.decemberDeliveriesByMsn;
 const key=msn==='À confirmer'?'REG-'+registrations:family(type)+'-'+msn;
 const dupe=Object.values(rows).find(x=>norm(x.registrations)===norm(registrations)||(msn!=='À confirmer'&&Number(x.msn)===Number(msn)&&family(x.type||'')===family(type)));
 if(dupe&&norm(dupe.registrations)===norm(registrations)&&dupe.site===site&&dupe.type===type&&dupe.airline===airline&&String(dupe.msn)===msn)return html;
 if(dupe&&dupe.auto===true){delete rows[dupe.key];}
 else if(dupe||Object.hasOwn(rows,key))throw Error('Doublon ou conflit sur immatriculation ou MSN. Aucune modification.');
 if(!json.endsWith('}}'))throw Error('Format inattendu');
 const row={key,msn,type,registrations,airline,route:site+' → destination à confirmer',site,deliveredAt,dateSource:'manual'};
 if(pays)row.countryCode=countryCode(pays);
 if(logo)row.logoUrl=logoUrl(logo);
 const next=json.replace(/^(\{"updatedAt":\s*)"[^"]+"/,'$1"'+now.toISOString()+'"').slice(0,-2)+', '+JSON.stringify(key)+': '+JSON.stringify(row)+'}}';
 data.updatedAt=now.toISOString();rows[key]=row;
 if(JSON.stringify(data)!==JSON.stringify(JSON.parse(next)))throw Error('Contenu inattendu');
 return html.slice(0,start+5)+next+html.slice(end);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const issue=JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH,'utf8')).issue;
 const updated=apply(fs.readFileSync('index.html','utf8'),issue);
 fs.writeFileSync('index.html',updated);
 fs.appendFileSync(process.env.GITHUB_OUTPUT,'reg='+decode(issue.body)[4].toUpperCase()+'\n');
}
