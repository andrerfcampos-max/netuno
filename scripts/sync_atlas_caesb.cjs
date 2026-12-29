/**
 * Etapa 2: Backup completo das camadas pertinentes do Atlas CAESB (ArcGIS REST)
 * Salva em .sniper_estado/atlas_caesb/ (fora do Git) em formato GeoJSON (WGS84 / EPSG:4326).
 *
 * Uso: node scripts/sync_atlas_caesb.cjs [--force]
 */

const fs = require('fs');
const path = require('path');

const BASE_URL = 'https://atlas.caesb.df.gov.br/server/rest/services/INTEGRACAO_GDF/SistemaAbastecimentoAguaDF/FeatureServer';
const OUT_DIR = path.join(__dirname, '..', '.sniper_estado', 'atlas_caesb');

const LAYERS = [
  { id: 80, file: 'caesb_hidrantes.geojson', label: 'Hidrantes CAESB', pageSize: 5000 },
  { id: 84, file: 'caesb_vrp.geojson', label: 'Válvulas Reguladoras de Pressão (VRP)', pageSize: 5000 },
  { id: 85, file: 'caesb_unidades_operacionais.geojson', label: 'Elementos e Unidades Operacionais', pageSize: 5000 },
  { id: 83, file: 'caesb_valvulas_fluxo.geojson', label: 'Válvulas de Fluxo', pageSize: 5000 },
  { id: 91, file: 'caesb_interligacoes.geojson', label: 'Interligações de Unidades Operacionais', pageSize: 5000 },
  { id: 3, file: 'caesb_adutoras.geojson', label: 'Adutoras', pageSize: 5000 },
  { id: 92, file: 'caesb_rede_distribuicao.geojson', label: 'Rede de Distribuição (Conduto Forçado)', pageSize: 10000 },
];

async function fetchJsonWithRetry(url, retries = 4) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      if (data.error) {
        throw new Error(`ArcGIS error ${data.error.code}: ${data.error.message}`);
      }
      return data;
    } catch (err) {
      if (attempt === retries) throw err;
      const waitMs = attempt * 2000;
      console.warn(`  [Retry ${attempt}/${retries}] ${err.message} — aguardando ${waitMs}ms...`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

async function downloadLayer(layer, force) {
  const outPath = path.join(OUT_DIR, layer.file);
  if (!force && fs.existsSync(outPath)) {
    const sizeMb = (fs.statSync(outPath).size / (1024 * 1024)).toFixed(2);
    console.log(`[SKIP] ${layer.label} já existe (${sizeMb} MB). Use --force para rebaixar.`);
    return { id: layer.id, label: layer.label, file: layer.file, skipped: true, sizeMb: Number(sizeMb) };
  }

  const metaUrl = `${BASE_URL}/${layer.id}?f=json`;
  const countUrl = `${BASE_URL}/${layer.id}/query?where=1%3D1&returnCountOnly=true&f=json`;
  const [meta, countRes] = await Promise.all([
    fetchJsonWithRetry(metaUrl),
    fetchJsonWithRetry(countUrl),
  ]);

  const total = countRes.count || 0;
  console.log(`\n[Layer ${layer.id}] ${layer.label}: ${total.toLocaleString('pt-BR')} registros...`);

  const allFeatures = [];
  for (let offset = 0; offset < total; offset += layer.pageSize) {
    const pageUrl = `${BASE_URL}/${layer.id}/query?where=1%3D1&outFields=*&returnGeometry=true&outSR=4326&orderByFields=OBJECTID&resultOffset=${offset}&resultRecordCount=${layer.pageSize}&f=geojson`;
    const geo = await fetchJsonWithRetry(pageUrl);
    const feats = geo.features || [];
    allFeatures.push(...feats);
    process.stdout.write(`  -> Baixados ${allFeatures.length.toLocaleString('pt-BR')} / ${total.toLocaleString('pt-BR')}\r`);
    if (feats.length === 0) break;
  }
  console.log('');

  const fc = {
    type: 'FeatureCollection',
    name: meta.name || layer.label,
    layerId: layer.id,
    fetchedAt: new Date().toISOString(),
    sourceUrl: `${BASE_URL}/${layer.id}`,
    totalFeatures: allFeatures.length,
    features: allFeatures,
  };

  fs.writeFileSync(outPath, JSON.stringify(fc));
  const sizeMb = (fs.statSync(outPath).size / (1024 * 1024)).toFixed(2);
  console.log(`[OK] Salvo ${layer.file} (${allFeatures.length.toLocaleString('pt-BR')} feições, ${sizeMb} MB)`);

  return {
    id: layer.id,
    label: layer.label,
    file: layer.file,
    count: allFeatures.length,
    sizeMb: Number(sizeMb),
  };
}

async function main() {
  const force = process.argv.includes('--force');
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const t0 = Date.now();
  const summary = [];
  for (const layer of LAYERS) {
    const res = await downloadLayer(layer, force);
    summary.push(res);
  }

  const manifestPath = path.join(OUT_DIR, 'manifest.json');
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        syncedAt: new Date().toISOString(),
        elapsedSeconds: +((Date.now() - t0) / 1000).toFixed(1),
        source: BASE_URL,
        layers: summary,
      },
      null,
      2
    )
  );

  console.log(`\nConcluído em ${((Date.now() - t0) / 1000).toFixed(1)}s. Manifesto em ${manifestPath}`);
}

main().catch((err) => {
  console.error('Erro fatal:', err);
  process.exit(1);
});
