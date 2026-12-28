import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const names={TLS:'Toulouse',XFW:'Hambourg',YMX:'Mirabel',BFM:'Mobile',TSN:'Tianjin'};
const sites=Object.keys(names);
const actions='https://github.com/TCHIDER/airbus-delivery-lab/actions/workflows/scan.yml';
const fr='https://www.flightradar24.com/data';
const date=t=>Number.isFinite(Date.parse(t))?new Date(t).toISOString():'';
const time=t=>date(t).slice(11,16)||'—';
const short=t=>date(t)?date(t).slice(8,10)+'/'+date(t).slice(5,7)+' '+time(t):'—';
const count=x=>Object.keys(x??{}).length.toLocaleString('fr-FR');
const clean=x=>String(x??'').replace(/[^\p{L}\p{M}\d .,:()·→+’'/-]/gu,' ').replace(/ +/g,' ').trim().slice(0,100)||'—';
const linkSite=s=>Object.hasOwn(names,s)?'['+s+']('+fr+'/airports/'+s.toLowerCase()+'/departures)':'—';
const address=p=>/^[a-f0-9]{6}$/i.test(p.icao24)?'`'+p.icao24.toUpperCase()+'`':'—';
const aircraft=p=>/^[A-Z0-9-]{2,12}$/i.test(p.registration||'')?'['+p.registration+']('+fr+'/aircraft/'+p.registration.toLowerCase()+')':'[Recherche]('+fr+')';
const latest=(rows,key)=>[...rows].sort((a,b)=>Date.parse(b[key])-Date.parse(a[key]));
const table=(cols,rows,empty)=>rows.length?['| '+cols.join(' | ')+' |','|'+'---|'.repeat(cols.length),...rows.map(row=>'| '+row.join(' | ')+' |')].join('\n'):empty;
function panel(r){
  const [ground,plans,review,likely]=[r.groundWatch,r.planned,r.review,r.observed].map(x=>x.length);
  const title=new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(r.checkedAt));
  const ok=sites.filter(s=>r.coverage[s]?.checkedAt&&!r.coverage[s].unavailable&&!r.coverage[s].reused&&!r.coverage[s].night).length;
  const stats=[['Suivis au sol',ground,'#64d6fe'],['Vols prévus',plans,'#b4b1ff'],['À vérifier',review,'#ffc075'],['Livraisons probables',likely,'#53dfba']];
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1040" height="276" viewBox="0 0 1040 276" font-family="Arial, Helvetica, sans-serif">
<title>Suivi des livraisons Airbus · ${title} à ${time(r.checkedAt)} UTC</title>
<defs>
 <linearGradient id="navy"><stop stop-color="#08182d"/><stop offset="1" stop-color="#103956"/></linearGradient>
 <pattern id="grid" width="29" height="29" patternUnits="userSpaceOnUse"><path d="M29 0H0V29" fill="none" stroke="#90d5ff" opacity=".14"/></pattern>
 <clipPath id="top"><rect width="1040" height="153" rx="18"/></clipPath>
</defs>
<rect width="1040" height="276" rx="18" fill="#091a30"/>
<g clip-path="url(#top)">
<path fill="url(#navy)" d="M0 0H1040V153H0Z"/><rect x="474" width="566" height="153" fill="url(#grid)"/>
<g fill="none" stroke="#60d6fb" opacity=".27">
${[48,82,116,150,184].map(n=>'<circle cx="868" cy="79" r="'+n+'"/>').join('')}
<path d="M868 0V153M647 79H1040M747 0L985 153M745 153L988 0"/></g>
<path d="M868 79L994 0H877Z" fill="#6ae3fa" opacity=".12"/>
<path d="M573 152Q667 60 751 91T865 80" fill="none" stroke="#90e4ff" stroke-width="2" stroke-dasharray="6 7"/>
<circle cx="696" cy="87" r="6" fill="#0b2338" stroke="#7eeaff" stroke-width="3"/>
<g transform="translate(868 79) rotate(58) scale(.93)">
<path fill="#f3fbff" d="M0 -63Q6 -61 6 -42L6 -18 59 13 59 20 6 3 4 38 20 51 20 56 0 51 -20 56 -20 51 -4 38 -6 3 -59 20 -59 13 -6 -18 -6 -42Q-6 -61 0 -63"/>
<path fill="#b5ecff" d="M22 -13h7V8h-7zM-29 -13h7V8h-7z"/></g>
</g>
<circle cx="39" cy="33" r="5" fill="${ok===5?'#53dfba':'#ffc075'}"/>
<text x="54" y="38" font-size="15" font-weight="bold" letter-spacing="2" fill="#94defd">AIRBUS  /  ADS-B     ·     ${ok} SUR 5 SITES ACTUALISÉS</text>
<text x="32" y="87" font-size="39" font-weight="bold" fill="#fff">Suivi des livraisons</text>
<text x="34" y="122" font-size="19" fill="#bbd4e8">Dernier relevé   ·   ${title}   ·   ${time(r.checkedAt)} UTC</text>
${stats.map(([label,n,color],i)=>`<g transform="translate(${i*260} 153)"><path d="M0 0H260" stroke="${color}" stroke-width="4"/><text x="33" y="61" fill="${color}" font-size="46" font-weight="bold">${n}</text><text x="34" y="96" fill="#e1edf9" font-size="19">${label}</text></g>`).join('')}
</svg>`;
  return {svg,alt:stats.map(([label,n])=>label+' '+n).join(' · ')};
}

export function checkArchives(days=[],now=Date.now()){
  const today=new Date(now).toISOString().slice(0,10);
  const midnight=Date.parse(today+'T00:00:00Z');
  const expected=[2,1].map(n=>new Date(midnight-n*86400000).toISOString().slice(0,10));
  const missing=expected.filter(day=>!days.includes(day));
  // La seconde tentative de 17 h 27 UTC dispose de 30 minutes.
  const late=missing.filter(day=>day===expected[0]||now>=midnight+18*3600000);
  const status=!missing.length?'OK':late.length?'Incomplet':'En attente';
  const message='Index ADS-B · '+status+' · '+expected.map(day=>
    day+' '+(days.includes(day)?'chargé':late.includes(day)?'manquant':'attendu')).join(' · ');
  return {message,warning:late.length>0};
}

export function dashboard(r,h={},now=Date.parse(r.checkedAt)){
  const {svg,alt}=panel(r);
  const interval=r.cadence?.intervalSeconds;
  const gap=Number.isFinite(interval)?Math.floor(interval/60)+' min '+interval%60+' s':'inconnu';
  const siteRows=sites.map(site=>{
    const c=r.coverage[site];
    const total=rows=>rows.filter(p=>p.site===site).length;
    return [linkSite(site)+' · '+names[site],c?.night?'Nuit locale':!c?.checkedAt||c.unavailable?'Indisponible':(c.reused?'Cache · ':'')+time(c.checkedAt),
      total(r.groundWatch),total(r.planned),total(r.review),total(r.observed)];
  });
  const flightRows=rows=>latest(rows,'firstAirborneUTC').map(p=>[
    short(p.firstAirborneUTC),linkSite(p.site),aircraft(p),address(p),clean(p.callsign),clean(p.type),
    p.arrivalUTC?'Arrivée observée':p.takeoff?.lastGroundUTC?'Sol puis vol':'Vol seul',
    clean([p.status,p.plan?.check].filter(Boolean).join(' · '))]);
  const cols=['Premier signal en vol','Site','Avion','ICAO24','Indicatif','Type','Détection','État'];
  const history=r.historyDays??[],prior=r.priorGround??[];
  const days=Object.entries(h.replays??{}).filter(([f])=>/^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse().slice(0,7);
  const md=[
    '!['+alt+'](tableau.svg)',
    '**'+date(r.checkedAt).slice(0,10)+' · '+time(r.checkedAt)+' UTC**　 /　 [Au sol](#au-sol)　 [Prévisions](#prévisions)　 [Vols](#vols)　 [Historique](#historique)　 [Actions]('+actions+')',
    "## Livraisons saisies",
    "**[＋ Ajouter une livraison](https://github.com/TCHIDER/airbus-deliveries-2026/issues/new?template=livraison.yml)**　·　[Mes fiches publiques](https://github.com/TCHIDER/airbus-deliveries-2026/issues?q=is%3Aissue%20is%3Aopen%20author%3ATCHIDER)",
    "Choisis le modèle et le site, renseigne la compagnie, le MSN et l’immatriculation, puis clique sur **Create**. Les cinq champs seront publics. La date de saisie locale est utilisée. Seule la création publie la fiche. Les huit dernières publications du formulaire sont reprises au prochain relevé.",
    "![Livraisons publiées](publications.svg)　·　[Archives privées](fiches.svg)",
    'Intervalle entre les deux derniers relevés **'+gap+'** · cible de 5 min. '+(r.cadence?.delayed?'Le dernier relevé a été retardé. ':'')+'Toutes les heures sont en UTC, sauf mention locale.',
    '## Sites Airbus',
    table(['Site et départs ↗','Relevé','Au sol','Prévus','À vérifier','Probables'],siteRows),
    'Les deux dernières colonnes couvrent les 24 dernières heures. Les vols prévus peuvent aussi figurer au sol. Un signal ne suffit pas à confirmer une livraison.',
    '## Au sol',
    'Dernier signal au sol dans les 6 heures. Un clic sur l’avion ouvre sa fiche Flightradar24. Si son immatriculation manque, utiliser le code ICAO24 dans [Search for aircraft]('+fr+').',
    table(['Dernier signal','Site','Avion','ICAO24','Indicatif','Type','Départ prévu'],
      latest(r.groundWatch,'lastSeenUTC').map(p=>[short(p.lastSeenUTC),linkSite(p.site),aircraft(p),address(p),clean(p.callsign),clean(p.model||p.type),clean(p.schedule?.label)]),
      'Aucun candidat au sol dans la fenêtre de suivi.'),
    '## Prévisions',
    ...(r.boardStatus?['**Flightradar24** · '+clean(r.boardStatus.status)+' · '+r.boardStatus.sites.length+'/5 sites · dernier essai UTC '+short(r.boardStatus.startedUTC)+' · prochain au plus tôt '+short(r.boardStatus.nextUTC)]:[]),
    table(['Heure prévue','Origine','Destination','Avion','ICAO24','Vol','MSN'],
      latest(r.planned,'scheduledUTC').reverse().map(p=>[short(p.estimatedUTC||p.scheduledUTC),linkSite(p.site),clean(p.destination),aircraft(p),address(p),clean(p.flight||p.callsign),clean(p.msn)]),
      'Aucun vol prévu enregistré. Un horaire peut manquer même si un départ est programmé.'),
    '**AirLabs** · '+(r.timetable?.enabled?'Clé configurée · '+Number(r.timetable.used)+'/15 aujourd’hui dont '+(r.timetable.identityUsed||0)+' pour les immatriculations · '+(r.timetable.monthUsed??r.timetable.used)+'/450 ce mois (bot)':'Clé non configurée')+' · [Prévisions saisies](planned-flights.json)',
    '## Vols',
    ...(r.confirmed?.length?['### Livraisons confirmées manuellement',table(cols,flightRows(r.confirmed),'')]:[]),
    '### Livraisons probables',
    table(cols,flightRows(r.observed),'Aucune livraison classée probable sur les dernières 24 heures.'),
    '### À vérifier',
    table(cols,flightRows(r.review),'Aucun vol en attente de vérification.'),
    'Le premier signal en vol peut être postérieur au décollage. « Vol seul » signifie que le bot n’a pas rapproché le vol d’une observation au sol.',
    '### Déjà publiées sur le [site](https://tchider.github.io/airbus-deliveries-2026/)',
    table(['Site','Avion','ICAO24'],(r.published??[]).map(p=>[linkSite(p.site),aircraft(p),address(p)]),'Aucune correspondance sur les dernières 24 heures.'),
    '## Historique',
    '**'+checkArchives(history,now).message+'**',
    '<details><summary>Vols écartés après vérification de l’historique ('+(r.excludedPrior??[]).length+')</summary>\n\n'+
      table(['Avion','ICAO24','Vol antérieur UTC'],(r.excludedPrior??[]).map(p=>[aircraft(p),address(p),clean(p.day)]),'Aucun vol écarté sur les dernières 24 heures.')+'\n\n</details>',

    '**'+count(h.icao)+'** adresses ICAO24 · **'+count(h.calls)+'** indicatifs dans le cache · **'+history.length+'/30** jours d’archives mondiales disponibles.',
    'Archives [ADSB.lol](https://www.adsb.lol/docs/open-data/historical) · ODbL 1.0 · '+(history.length?history.map(clean).join(' · '):'En attente du premier index')+'. L’absence de trace ne prouve pas qu’un avion est neuf.',
    '<details><summary>Appareils écartés au sol pour vol antérieur ('+prior.length+')</summary>\n\n'+
      table(['Site','ICAO24','Jour observé en vol'],prior.map(p=>[clean(p.site),address(p),clean(p.day)]),'Aucune exclusion signalée sur ce relevé.')+'\n\n</details>',
    table(['Relecture des sites','Départs repérés'],days.map(([f,n])=>['['+f.slice(0,10)+'](replays/'+f+')',Number(n)]),'Aucune relecture importée.'),
    '---',
    '[Suivi sol → vol](suivi.md)　·　[Rapport JSON](screening.json)　·　[Avions](aircraft.json)　·　[Historique brut](first-flights.json)　·　[Méthode](README.md)',
    'Page générée à chaque scan. Recharger la page pour voir le relevé suivant.',''
  ].join('\n\n');
  return {md,svg};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const read=async file=>JSON.parse(await readFile(file,'utf8'));
  const report=await read('screening.json');
  const now=Date.now();
  const {message,warning}=checkArchives(report.historyDays,now);
  console.log((warning?'::warning::':'')+message);
  const {md,svg}=dashboard(report,await read('first-flights.json'),now);
  await writeFile('tableau.md',md);
  await writeFile('tableau.svg',svg);
  try{
    const {publishedCards}=await import('./fiches.mjs');
    const page=await fetch('https://tchider.github.io/airbus-deliveries-2026/',{signal:AbortSignal.timeout(8000)});
    if(!page.ok)throw Error('Site indisponible');
    await writeFile('publications.svg',publishedCards(await page.text()));
  }catch{console.warn('Dernières fiches publiques conservées');}
}
