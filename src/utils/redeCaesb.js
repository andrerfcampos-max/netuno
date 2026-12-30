// Rede de água da CAESB em blocos de zoom 13 (gerados por scripts/build_rede_caesb_tiles.cjs)
const REDE_URL = 'https://ixxgleaxmiffflsqaapc.supabase.co/storage/v1/object/public/rede-caesb';
const EARTH_M = 40075016.686;
const NEAR_M = 30;
const DISTRIBUTION = 2;
const TYPE_NAMES = { 1: 'Adutora', 2: 'Rede de distribuição', 3: 'Subadutora', 4: 'Trecho de descarga' };

export const REDE_MIN_ZOOM = 13;
export const REDE_CLASSES = [
  { label: '150 mm ou mais', color: '#3b82f6', weight: 4 },
  { label: '76 a 149 mm', color: '#38bdf8', weight: 2.5 },
  { label: 'Até 75 mm', color: '#bae6fd', weight: 1.25 }
];
const classOf = (diam) => (diam >= 150 ? 0 : diam > 75 ? 1 : 2);

// Coordenadas Web Mercator de 0 a 1: multiplicar por 256 * 2^zoom dá o pixel no mapa
export const project = (lat, lng) => {
  const r = (lat * Math.PI) / 180;
  return [(lng + 180) / 360, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2];
};

export function decodeLine(row, materials) {
  const pts = [];
  let lng = 0;
  let lat = 0;
  for (let i = 3; i < row.length; i += 2) {
    lng += row[i];
    lat += row[i + 1];
    pts.push(project(lat / 1e5, lng / 1e5));
  }
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return {
    diam: row[0], material: materials[row[1]], type: row[2], cls: classOf(row[0]), pts,
    minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys)
  };
}

const getJson = async (name) => {
  const res = await fetch(`${REDE_URL}/${name}.json`);
  if (!res.ok) throw new Error(`Rede CAESB: HTTP ${res.status} em ${name}`);
  return res.json();
};

// Guarda a promessa para não baixar em dobro; em falha, esquece para permitir nova tentativa
const pending = new Map();
const once = (key, load) => {
  if (!pending.has(key)) {
    pending.set(key, load().catch((err) => {
      pending.delete(key);
      throw err;
    }));
  }
  return pending.get(key);
};

const loaded = new Map();
export const loadRedeTile = (x, y) => once(`${x}_${y}`, async () => {
  const index = await once('index', () => getJson('index'));
  const key = `${x}_${y}`;
  const lines = index.tiles.includes(key) ? (await getJson(key)).map((row) => decodeLine(row, index.materials)) : [];
  loaded.set(key, lines);
  return lines;
});

export function nearestLine(lines, [x, y], maxDist, accept) {
  let best = null;
  let bestDist = maxDist;
  for (const line of lines) {
    if (x < line.minX - bestDist || x > line.maxX + bestDist || y < line.minY - bestDist || y > line.maxY + bestDist || !accept(line)) continue;
    for (let i = 1; i < line.pts.length; i++) {
      const [ax, ay] = line.pts[i - 1];
      const dx = line.pts[i][0] - ax;
      const dy = line.pts[i][1] - ay;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lenSq)) : 0;
      const d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
      // Empate (junção de trechos): vale o de maior diâmetro
      if (d < bestDist || (d === bestDist && line.diam > (best?.diam ?? -1))) {
        bestDist = d;
        best = line;
      }
    }
  }
  return best && { line: best, dist: bestDist };
}

const tileOf = ([x, y]) => [Math.floor(x * 2 ** REDE_MIN_ZOOM), Math.floor(y * 2 ** REDE_MIN_ZOOM)];

const pipeText = ({ diam, material }) => [diam ? `DN ${diam} mm` : 'DN não informado', material].filter(Boolean).join(' ');

// Trecho visível sob o toque, só entre os blocos já carregados
export function redeLineAt({ lat, lng }, zoom, visible) {
  const point = project(lat, lng);
  const hit = nearestLine(loaded.get(tileOf(point).join('_')) || [], point, 8 / (256 * 2 ** zoom), (l) => visible[l.cls]);
  return hit && [TYPE_NAMES[hit.line.type] || 'Tipo não informado', pipeText(hit.line)];
}

// Responde à CAESB se há rede de distribuição (DN > 75) junto ao ponto, ou só adutora
export function describeNetwork(lines, { lat, lng }) {
  const point = project(lat, lng);
  const metersPerUnit = EARTH_M * Math.cos((lat * Math.PI) / 180);
  const find = (accept) => nearestLine(lines, point, NEAR_M / metersPerUnit, (l) => l.diam > 75 && accept(l));
  const text = ({ line, dist }) => `${pipeText(line)} a ${Math.round(dist * metersPerUnit)} m`;
  const pipe = find((l) => l.type === DISTRIBUTION);
  if (pipe) return { status: 'sim', text: `Sim: ${text(pipe)}` };
  const main = find(() => true);
  if (main) return { status: 'validar', text: `Não: só ${(TYPE_NAMES[main.line.type] || 'trecho sem tipo').toLowerCase()} ${text(main)}. Validar com a CAESB` };
  return { status: 'nao', text: `Não: nenhuma acima de 75 mm a até ${NEAR_M} m` };
}

export const checkNetwork = async (p) => describeNetwork(await loadRedeTile(...tileOf(project(p.lat, p.lng))), p);
