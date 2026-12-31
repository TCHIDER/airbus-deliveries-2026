import test from 'node:test';
import assert from 'node:assert/strict';
import {insert} from './publish.mjs';

test('rejeter une fiche vide et conserver un Delta identifié',()=>{
  const html='show({"updatedAt":"2026-12-30","decemberDeliveriesByMsn":{"other":{}}}, "Dernière mise à jour");';
  const add=fields=>insert(html,fields,new Date('2026-12-31T12:00:00Z'));
  assert.equal(add('123456|À confirmer|À confirmer|À confirmer|À confirmer|TLS||2026-12-31|À confirmer'),html);
  assert.throws(()=>add('ligne invalide'),/ligne complète/);
  assert.match(add('123456|N535DZ|DAL123|A350|Delta Air Lines|TLS||2026-12-31|840'),/N535DZ/);
});
