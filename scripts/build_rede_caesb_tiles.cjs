/**
 * Converte o backup da rede CAESB (scripts/sync_atlas_caesb.cjs) em blocos compactos de zoom 13
 * e, com --upload, envia ao bucket 'rede-caesb' do Supabase Storage. Os blocos nunca vão para o Git.
 *
 * Uso: node scripts/build_rede_caesb_tiles.cjs [--dir=pasta_do_backup] [--upload]
 * Trecho no bloco: [diâmetro, índice do material, tipo, lng0, lat0, dLng, dLat, ...] em 1e-5 grau.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const dirArg = process.argv.find((a) => a.startsWith('--dir='));
const DIR = dirArg ? path.resolve(dirArg.slice(6)) : path.join(ROOT, '.sniper_estado', 'atlas_caesb');
const OUT = path.join(DIR, 'tiles');
const BUCKET = 'rede-caesb';
const N = 2 ** 13;
const PAD = 0.0004; // ~40 m: o vizinho também recebe o trecho, então a busca por proximidade lê um bloco só

const tileX = (lng) => Math.floor(((lng + 180) / 360) * N);
const tileY = (lat) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N);
};

// Douglas-Peucker com tolerância de ~1 m
function simplify(pts, eps = 1e-5) {
  if (pts.length < 3) return pts;
  const a = pts[0];
  const b = pts[pts.length - 1];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  let far = 0;
  let max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = len
      ? Math.abs(dy * (pts[i][0] - a[0]) - dx * (pts[i][1] - a[1])) / len
      : Math.hypot(pts[i][0] - a[0], pts[i][1] - a[1]);
    if (d > max) { max = d; far = i; }
  }
  return max > eps ? [...simplify(pts.slice(0, far + 1), eps).slice(0, -1), ...simplify(pts.slice(far), eps)] : [a, b];
}

function build() {
  const geo = JSON.parse(fs.readFileSync(path.join(DIR, 'caesb_rede_distribuicao.geojson'), 'utf8'));
  const materials = [];
  const tiles = {};
  let skipped = 0;
  for (const f of geo.features) {
    const g = f.geometry;
    const parts = !g ? [] : g.type === 'LineString' ? [g.coordinates] : g.coordinates;
    const { diameter, material, ASSETTYPE } = f.properties;
    const name = String(material || '').trim();
    if (!materials.includes(name)) materials.push(name);
    if (!parts.some((p) => p.length > 1)) skipped++;
    for (const part of parts) {
      if (part.length < 2) continue;
      const row = [Number(diameter) || 0, materials.indexOf(name), ASSETTYPE];
      let px = 0;
      let py = 0;
      for (const [lng, lat] of simplify(part)) {
        const x = Math.round(lng * 1e5);
        const y = Math.round(lat * 1e5);
        row.push(x - px, y - py);
        px = x;
        py = y;
      }
      const lngs = part.map((p) => p[0]);
      const lats = part.map((p) => p[1]);
      for (let x = tileX(Math.min(...lngs) - PAD); x <= tileX(Math.max(...lngs) + PAD); x++) {
        for (let y = tileY(Math.max(...lats) + PAD); y <= tileY(Math.min(...lats) - PAD); y++) (tiles[`${x}_${y}`] ??= []).push(row);
      }
    }
  }
  fs.mkdirSync(OUT, { recursive: true });
  const files = Object.keys(tiles);
  for (const key of files) fs.writeFileSync(path.join(OUT, `${key}.json`), JSON.stringify(tiles[key]));
  // O índice diz quais blocos existem: bloco ausente = sem rede, e não falha de download
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ fetchedAt: geo.fetchedAt, materials, tiles: files }));
  console.log(`${geo.features.length} trechos (${skipped} sem traçado) em ${files.length} blocos: ${OUT}`);
  return files;
}

async function upload(files) {
  const envPath = path.join(ROOT, '.env');
  if (fs.existsSync(envPath)) process.loadEnvFile(envPath);
  const { createClient } = require('@supabase/supabase-js');
  const client = createClient(process.env.VITE_SUPABASE_URL, process.env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const send = async (key) => {
    const { error } = await client.storage.from(BUCKET).upload(`${key}.json`, fs.readFileSync(path.join(OUT, `${key}.json`)), {
      contentType: 'application/json', cacheControl: '86400', upsert: true
    });
    if (error) throw new Error(`${key}.json: ${error.message}`);
  };
  for (let i = 0; i < files.length; i += 8) await Promise.all(files.slice(i, i + 8).map(send));
  await send('index'); // por último: só anuncia blocos já enviados
  console.log(`${files.length + 1} arquivos enviados ao bucket ${BUCKET}`);
}

const files = build();
if (process.argv.includes('--upload')) {
  upload(files).catch((err) => {
    console.error('Falha no envio:', err.message);
    process.exit(1);
  });
}
