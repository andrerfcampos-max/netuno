// Autoteste do cálculo de cobertura das projeções. Uso: node scripts/check_projection_coverage.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyzeCoverage, clusterNetworkGaps, priorityOf } from '../src/utils/projectionCoverage.js';

// Linha de 5 células de ~100 m, regra 300 m; hidrante na 1ª e projeção na última
const meta = { originLat: -15.8, originLng: -48, latStep: 0.000904, lngStep: 0.000934 };
const center = (r, c) => ({ lat: meta.originLat + (r + 0.5) * meta.latStep, lng: meta.originLng + (c + 0.5) * meta.lngStep });
const mesh = { meta, raNames: ['A'], cells: [0, 1, 6, 12, 13].flatMap((c) => [0, c, 0, 1, 0]) };
const rules = { cellRuleCodes: '33333', cellNet: '22200', cellPop: [10, 20, 30, 40, 50] };
const run = (projections, r = rules) => analyzeCoverage({ mesh, rules: r, hydrants: [center(0, 0)], projections });

const none = run([]);
assert.deepEqual([...none.state], [0, 0, 2, 2, 2]);
assert.equal(none.total.popUncovBefore, 120);
assert.equal(none.total.noNetPop, 90);
const [gap, ...rest] = clusterNetworkGaps({ mesh, rules, state: none.state });
assert.equal(rest.length, 0);
assert.deepEqual([gap.cells, gap.pop, gap.thinPct], [2, 90, 0]);

const one = run([{ id: 'p', ra: 'A', pipeDiameter: 100, ...center(0, 7) }]);
assert.deepEqual([...one.state], [0, 0, 1, 2, 2]);
assert.deepEqual(one.gainById.get('p'), { cells: 1, pop: 30 });
assert.equal(one.byRa.get('A').reinforcement, 1);
// Duas projeções no mesmo lugar não contam a célula duas vezes
const two = run([{ id: 'p', ra: 'A', ...center(0, 7) }, { id: 'q', ra: 'A', ...center(0, 7) }]);
assert.equal(two.gainById.get('p').cells + two.gainById.get('q').cells, 1);
// Regra de 800 m alcança o que a de 300 m não alcança
assert.deepEqual([...run([{ id: 'p', ra: 'A', ...center(0, 7) }], { ...rules, cellRuleCodes: '88888' }).state], [0, 0, 0, 1, 1].map((v, i) => (i === 2 ? 0 : v)));
assert.throws(() => run([], { ...rules, cellNet: '2' }), /outra versão da malha/);

// Dados reais publicados: malha e projeções alinhadas, ids únicos, rede elegível
const read = (f) => JSON.parse(fs.readFileSync(new URL(`../public/${f}`, import.meta.url)));
const realMesh = read('data/diagnostico_malha_v2.json');
const real = read('data/projecoes_hidrantes_df.json');
const hydrants = read('hidrantes_df_oficial.json')
  .map((h) => ({ lat: parseFloat(h.numLatitude), lng: parseFloat(h.numLongitude) }))
  .filter((h) => Number.isFinite(h.lat) && Number.isFinite(h.lng));
const t = performance.now();
const full = analyzeCoverage({ mesh: realMesh, rules: real, hydrants, projections: real.projections });
const ms = Math.round(performance.now() - t);
assert.equal(new Set(real.projections.map((p) => p.id)).size, real.projections.length);
assert.ok(real.projections.every((p) => p.pipeDiameter > 75));
const gained = [...full.gainById.values()].reduce((s, g) => s + g.pop, 0);
assert.equal(gained, full.total.popUncovBefore - full.total.popUncovAfter);
console.log('OK', { ms, ...full.total, varjao: full.byRa.get('VARJÃO').cells });
console.log(clusterNetworkGaps({ mesh: realMesh, rules: real, state: full.state }).slice(0, 5));

assert.deepEqual([5000, 1500, 1499, 600, 200, 199, 50, 49, 0].map(priorityOf), ['P1', 'P1', 'P2', 'P2', 'P3', 'P4', 'P4', 'P5', 'P5']);
