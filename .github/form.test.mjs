import {apply} from './form.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
const issue={user:{login:'TCHIDER',id:369087743},created_at:'2026-12-23T23:10:00Z',body:'### Modèle\n\nA321neo\n\n### Site de livraison\n\nTLS — Toulouse\n\n### Compagnie\n\nCompagnie test\n\n### MSN\n\n98765\n\n### Immatriculation\n\nF-TEST'};
const html='show({"updatedAt": "2026","decemberDeliveriesByMsn":{"existing":{"msn":"333","type":"A220-300"}}}, "Dernière mise à jour");';
test('date locale, doublons et auteur',()=>{
 const next=apply(html,issue);
 assert.match(next,/2026-12-24/);
 assert.equal(apply(next,issue),next);
 assert.match(apply(html,{...issue,body:issue.body.replace('98765','À confirmer')}),/REG-F-TEST/);
 for(const v of [{user:{login:'other'}},{body:'invalide'},{body:issue.body.replace('F-TEST','F-XXXX')},{body:issue.body.replace('98765','98766')},{body:issue.body.replace('Compagnie test','<script>')}])assert.throws(()=>apply(next,{...issue,...v}));
});
test('pays et logo par livraison',()=>{
 const submit=(country,url)=>apply(html,{...issue,body:issue.body+'\n\n### Pays d’immatriculation\n\n'+country+'\n\n### Logo de la compagnie\n\n'+url});
 assert.match(submit('Egypte','https://example.org/a.png?x=1&b=2'),/"countryCode":"EG","logoUrl":"https:\/\/example.org\/a.png/);
 assert.doesNotMatch(submit('CA','_No response_'),/logoUrl/);
 assert.throws(()=>submit('inconnu','_No response_'));
 assert.throws(()=>submit('FR','javascript:alert(1)'));
});
