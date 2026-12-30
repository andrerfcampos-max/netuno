// Autoteste da rede CAESB: node scripts/check_rede_caesb.mjs
import assert from 'node:assert/strict';
import { decodeLine, describeNetwork } from '../src/utils/redeCaesb.js';

// Trecho leste-oeste de ~1 km na latitude do ponto, deslocado `metros` para o norte
const line = (diam, type, metros) => decodeLine([diam, 0, type, -4800500, -1580000 + Math.round(metros / 1.106), 1000, 0], ['PVC']);
const p = { lat: -15.8, lng: -48 };

assert.equal(describeNetwork([line(100, 2, 10)], p).text, 'Sim: DN 100 mm PVC a 10 m');
// Rede de distribuição vence a adutora mais próxima
assert.equal(describeNetwork([line(500, 1, 2), line(150, 2, 20)], p).status, 'sim');
assert.match(describeNetwork([line(500, 1, 2), line(60, 2, 1)], p).text, /^Não: só adutora DN 500 mm PVC a 2 m/);
assert.equal(describeNetwork([line(75, 2, 1), line(100, 2, 45)], p).status, 'nao');
assert.match(describeNetwork([line(200, 2, 5), line(85, 2, 5)], p).text, /DN 200/); // junção: maior diâmetro
assert.equal(describeNetwork([], p).status, 'nao');
console.log('Rede CAESB: ok');
