/**
 * Cálculo ao vivo da cobertura NBR 12218 (300/600/800 m por célula) com e sem as projeções.
 * Mapa e relatório usam esta mesma função, por isso qualquer edição de projeção atualiza os dois.
 */

const M_PER_LAT = 110600;
const M_PER_LNG = 111320 * Math.cos((-15.79 * Math.PI) / 180);
const BUCKET_M = 400;
export const RULE_RADIUS = { 3: 300, 6: 600, 8: 800 };
export const CELL_KM2 = 0.01;

// Nível de prioridade = moradores que a projeção passa a proteger, calculado sobre todas as projeções (DEV-331236)
export const PRIORITY_LEVELS = [
  { id: 'P1', min: 1500, rule: '1.500 moradores ou mais', color: '#a21caf' },
  { id: 'P2', min: 600, rule: '600 a 1.499', color: '#ea580c' },
  { id: 'P3', min: 200, rule: '200 a 599', color: '#ca8a04' },
  { id: 'P4', min: 50, rule: '50 a 199', color: '#0891b2' },
  { id: 'P5', min: 0, rule: 'menos de 50', color: '#64748b' }
];
export const priorityOf = (pop) => PRIORITY_LEVELS.find((l) => pop >= l.min).id;

export const isImmediateNetwork = (p) => Number(p?.pipeDiameter) >= 150;

function indexPoints(points) {
  const grid = new Map();
  points.forEach((p, i) => {
    const y = p.lat * M_PER_LAT;
    const x = p.lng * M_PER_LNG;
    const key = `${Math.floor(y / BUCKET_M)},${Math.floor(x / BUCKET_M)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push([y, x, i]);
  });
  return grid;
}

// Índice do ponto mais próximo dentro do raio, ou -1. Com anyHit devolve o primeiro encontrado.
function findWithin(grid, y, x, radius, anyHit) {
  const span = Math.ceil(radius / BUCKET_M);
  const by = Math.floor(y / BUCKET_M);
  const bx = Math.floor(x / BUCKET_M);
  let best = -1;
  let bestSq = radius * radius;
  for (let r = by - span; r <= by + span; r++) {
    for (let c = bx - span; c <= bx + span; c++) {
      const bucket = grid.get(`${r},${c}`);
      if (!bucket) continue;
      for (const [py, px, i] of bucket) {
        const dSq = (py - y) ** 2 + (px - x) ** 2;
        if (dSq <= bestSq) {
          if (anyHit) return i;
          bestSq = dSq;
          best = i;
        }
      }
    }
  }
  return best;
}

const emptyStats = () => ({
  cells: 0, pop: 0,
  uncovBefore: 0, popUncovBefore: 0,
  uncovAfter: 0, popUncovAfter: 0,
  noNetCells: 0, noNetPop: 0,
  projections: 0, immediate: 0, reinforcement: 0
});

export const pctCovered = (s, when) => (s.cells ? (100 * (s.cells - (when === 'after' ? s.uncovAfter : s.uncovBefore))) / s.cells : 100);

/**
 * state por célula: 0 = coberta hoje, 1 = coberta só com projeções, 2 = descoberta.
 * Cada célula ganha é atribuída à projeção mais próxima, então a soma não conta nada em dobro.
 */
export function analyzeCoverage({ mesh, rules, hydrants, projections }) {
  const { originLat, originLng, latStep, lngStep } = mesh.meta;
  const n = mesh.cells.length / 5;
  const { cellRuleCodes, cellNet, cellPop } = rules;
  if (cellRuleCodes.length !== n || cellNet.length !== n || cellPop.length !== n) {
    throw new Error('Projeções geradas para outra versão da malha: rode scripts/build_projections_nbr12218.cjs');
  }
  const hGrid = indexPoints(hydrants);
  const pGrid = indexPoints(projections);
  const state = new Uint8Array(n);
  const gains = projections.map(() => ({ cells: 0, pop: 0 }));
  const total = emptyStats();
  const byRa = new Map(mesh.raNames.map((name) => [name, emptyStats()]));

  for (let i = 0; i < n; i++) {
    const y = (originLat + (mesh.cells[i * 5] + 0.5) * latStep) * M_PER_LAT;
    const x = (originLng + (mesh.cells[i * 5 + 1] + 0.5) * lngStep) * M_PER_LNG;
    const radius = RULE_RADIUS[cellRuleCodes[i]];
    const pop = cellPop[i];
    const noNet = cellNet[i] !== '2';
    const covered = findWithin(hGrid, y, x, radius, true) >= 0;
    const proj = covered ? -1 : findWithin(pGrid, y, x, radius, false);
    state[i] = covered ? 0 : proj >= 0 ? 1 : 2;
    if (proj >= 0) {
      gains[proj].cells++;
      gains[proj].pop += pop;
    }
    for (const s of [total, byRa.get(mesh.raNames[mesh.cells[i * 5 + 2]])]) {
      s.cells++;
      s.pop += pop;
      if (covered) continue;
      s.uncovBefore++;
      s.popUncovBefore += pop;
      if (proj >= 0) continue;
      s.uncovAfter++;
      s.popUncovAfter += pop;
      if (noNet) {
        s.noNetCells++;
        s.noNetPop += pop;
      }
    }
  }

  const gainById = new Map();
  projections.forEach((p, i) => {
    gainById.set(p.id, gains[i]);
    for (const s of [total, byRa.get(p.ra)]) {
      if (!s) continue;
      s.projections++;
      if (isImmediateNetwork(p)) s.immediate++;
      else s.reinforcement++;
    }
  });
  return { state, gainById, byRa, total };
}

/**
 * Agrupa as células que continuam descobertas por falta de rede DN > 75 mm em manchas contíguas
 * da mesma RA, ordenadas por população: é o anexo de extensão/ampliação de rede para a CAESB.
 */
export function clusterNetworkGaps({ mesh, rules, state }) {
  const { originLat, originLng, latStep, lngStep } = mesh.meta;
  const open = new Map();
  for (let i = 0; i < state.length; i++) {
    if (state[i] === 2 && rules.cellNet[i] !== '2') open.set(`${mesh.cells[i * 5]},${mesh.cells[i * 5 + 1]}`, i);
  }
  const clusters = [];
  for (const [startKey, start] of open) {
    open.delete(startKey);
    const raIdx = mesh.cells[start * 5 + 2];
    const members = [start];
    for (let k = 0; k < members.length; k++) {
      const r = mesh.cells[members[k] * 5];
      const c = mesh.cells[members[k] * 5 + 1];
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const key = `${r + dr},${c + dc}`;
          const j = open.get(key);
          if (j === undefined || mesh.cells[j * 5 + 2] !== raIdx) continue;
          open.delete(key);
          members.push(j);
        }
      }
    }
    let pop = 0;
    let thin = 0;
    // Ponto de referência = célula mais populosa, que sempre cai dentro da mancha
    let peak = start;
    for (const m of members) {
      pop += rules.cellPop[m];
      if (rules.cellNet[m] === '1') thin++;
      if (rules.cellPop[m] > rules.cellPop[peak]) peak = m;
    }
    clusters.push({
      ra: mesh.raNames[raIdx],
      cells: members.length,
      pop,
      thinPct: Math.round((100 * thin) / members.length),
      lat: +(originLat + (mesh.cells[peak * 5] + 0.5) * latStep).toFixed(5),
      lng: +(originLng + (mesh.cells[peak * 5 + 1] + 0.5) * lngStep).toFixed(5)
    });
  }
  return clusters.sort((a, b) => b.pop - a.pop || b.cells - a.cells);
}
