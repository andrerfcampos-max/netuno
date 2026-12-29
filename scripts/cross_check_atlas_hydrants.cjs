/**
 * Etapa 1: Cruzamento entre Hidrantes do Atlas CAESB (Layer 80) e Base Oficial do Netuno
 * Identifica hidrantes da CAESB que não constam no Netuno, classifica por status operacional
 * e mapeia por Região Administrativa (RA).
 *
 * Uso: node scripts/cross_check_atlas_hydrants.cjs
 */

const fs = require('fs');
const path = require('path');

const ATLAS_DIR = path.join(__dirname, '..', '.sniper_estado', 'atlas_caesb');
const CAESB_HYDRANTS_FILE = path.join(ATLAS_DIR, 'caesb_hidrantes.geojson');
const NETUNO_HYDRANTS_FILE = path.join(__dirname, '..', 'public', 'hidrantes_df_oficial.json');
const DIAG_FILE = path.join(__dirname, '..', 'public', 'data', 'diagnostico_cobertura_df.json');

const LIFECYCLE_LABELS = {
  0: 'Desconhecido',
  1: 'Em Projeto',
  2: 'Aprovado',
  3: 'Em Projeto e Aprovado',
  4: 'Em Construção',
  6: 'Aprovado e em construção',
  7: 'Em Projeto, Aprovado e em Construção',
  8: 'Ativo',
  12: 'Em Operação e em Construção',
  14: 'Em Operação, em construção e Aprovado',
  15: 'Em Operação, em construção e em projeto',
  16: 'A ser Retirada',
  24: 'Em operação e a ser desativado',
  32: 'Desativado',
  64: 'Retirado',
  128: 'Removida',
  256: 'Inoperante',
};

const ACTIVE_CODES = new Set([8, 12, 14, 15, 24]);
const PLANNED_CODES = new Set([1, 2, 3, 4, 6, 7]);
const INACTIVE_CODES = new Set([16, 32, 64, 128, 256]);

function distMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function pointInRing(lat, lng, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect =
      yi > lng !== yj > lng &&
      lat < ((xj - xi) * (lng - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function findRA(lat, lng, ras) {
  for (const ra of ras) {
    if (!ra.bbox) continue;
    if (lat < ra.bbox[0] || lat > ra.bbox[2] || lng < ra.bbox[1] || lng > ra.bbox[3]) continue;
    if (ra.rings?.[0] && pointInRing(lat, lng, ra.rings[0])) {
      return ra.name;
    }
  }
  return 'FORA_RA_OU_LIMITE';
}

function csvEscape(v) {
  const s = String(v ?? '').replace(/"/g, '""');
  return `"${s}"`;
}

function main() {
  if (!fs.existsSync(CAESB_HYDRANTS_FILE)) {
    console.error(`Arquivo não encontrado: ${CAESB_HYDRANTS_FILE}. Rode sync_atlas_caesb.cjs primeiro.`);
    process.exit(1);
  }

  const caesbRaw = JSON.parse(fs.readFileSync(CAESB_HYDRANTS_FILE, 'utf8'));
  const netunoRaw = JSON.parse(fs.readFileSync(NETUNO_HYDRANTS_FILE, 'utf8'));
  const diagRaw = fs.existsSync(DIAG_FILE) ? JSON.parse(fs.readFileSync(DIAG_FILE, 'utf8')) : { ras: [] };
  const ras = diagRaw.ras || [];

  const netunoPoints = [];
  const netunoByCode = new Map();
  for (const h of netunoRaw) {
    const lat = parseFloat(h.numLatitude);
    const lng = parseFloat(h.numLongitude);
    const code = String(h.nomHidrante || h.codHidrante || '').trim().toUpperCase();
    const item = {
      code,
      ra: h.dscLocalidade || '',
      active: h.flgAtivo !== false && h.flgAtivo !== 'NÃO' && h.flgAtivo !== 0,
      lat: Number.isFinite(lat) ? lat : null,
      lng: Number.isFinite(lng) ? lng : null,
    };
    if (code) netunoByCode.set(code, item);
    if (item.lat !== null && item.lng !== null) netunoPoints.push(item);
  }

  const stats = {
    totalCaesb: (caesbRaw.features || []).length,
    totalNetuno: netunoRaw.length,
    totalNetunoComCoord: netunoPoints.length,
    semCoordenadaCaesb: 0,
    matchedExact35m: 0,
    matchedClose75m: 0,
    missingOver75m: 0,
    missingActiveCaesb: 0,
    missingPlannedCaesb: 0,
    missingInactiveCaesb: 0,
    missingUnknownCaesb: 0,
  };

  const missingActiveList = [];
  const missingAllList = [];
  const byRA = {};
  const byStatus = {};

  for (const feat of caesbRaw.features || []) {
    const coords = feat.geometry?.coordinates;
    if (!coords || coords.length < 2) {
      stats.semCoordenadaCaesb++;
      continue;
    }
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    const props = feat.properties || {};
    const statusCode = props.lifecyclestatus ?? 0;
    const statusLabel = LIFECYCLE_LABELS[statusCode] || `Código ${statusCode}`;
    const caesbCode = String(props.codigo || '').trim().toUpperCase();

    byStatus[statusLabel] = (byStatus[statusLabel] || 0) + 1;

    // Busca hidrante mais próximo no Netuno
    let bestDist = Infinity;
    let nearest = null;
    for (let i = 0; i < netunoPoints.length; i++) {
      const np = netunoPoints[i];
      if (Math.abs(np.lat - lat) > 0.015 || Math.abs(np.lng - lng) > 0.015) continue;
      const d = distMeters(lat, lng, np.lat, np.lng);
      if (d < bestDist) {
        bestDist = d;
        nearest = np;
      }
    }
    if (!nearest) {
      for (let i = 0; i < netunoPoints.length; i++) {
        const np = netunoPoints[i];
        const d = distMeters(lat, lng, np.lat, np.lng);
        if (d < bestDist) {
          bestDist = d;
          nearest = np;
        }
      }
    }

    if (bestDist <= 35) {
      stats.matchedExact35m++;
      continue;
    }
    if (bestDist <= 75) {
      stats.matchedClose75m++;
      continue;
    }

    stats.missingOver75m++;
    const ra = findRA(lat, lng, ras);
    const isActive = ACTIVE_CODES.has(statusCode);
    const isPlanned = PLANNED_CODES.has(statusCode);
    const isInactive = INACTIVE_CODES.has(statusCode);

    if (isActive) stats.missingActiveCaesb++;
    else if (isPlanned) stats.missingPlannedCaesb++;
    else if (isInactive) stats.missingInactiveCaesb++;
    else stats.missingUnknownCaesb++;

    const rec = {
      objectId: props.OBJECTID,
      codigoCaesb: caesbCode || null,
      ra,
      lat: +lat.toFixed(6),
      lng: +lng.toFixed(6),
      diameter: props.diameter || null,
      material: props.material || null,
      statusCode,
      statusLabel,
      nearestNetunoCode: nearest?.code || null,
      nearestNetunoDistM: Math.round(bestDist),
      notes: props.notes ? String(props.notes).trim() : null,
    };

    missingAllList.push(rec);
    if (isActive) {
      missingActiveList.push(rec);
      byRA[ra] = (byRA[ra] || 0) + 1;
    }
  }

  const byRASorted = Object.entries(byRA)
    .sort((a, b) => b[1] - a[1])
    .map(([ra, qtd]) => ({ ra, qtd }));

  const reportJsonPath = path.join(ATLAS_DIR, 'relatorio_cruzamento_hidrantes.json');
  const reportCsvPath = path.join(ATLAS_DIR, 'hidrantes_caesb_faltantes_ativos.csv');

  fs.writeFileSync(
    reportJsonPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        stats,
        caesbByStatus: byStatus,
        missingActiveByRA: byRASorted,
        missingActiveList,
        missingAllList,
      },
      null,
      2
    )
  );

  const csvHeader = 'OBJECTID,CODIGO_CAESB,RA,LAT,LNG,DIAMETRO_MM,MATERIAL,STATUS_CAESB,HIDRANTE_NETUNO_MAIS_PROX,DIST_NETUNO_M,OBS';
  const csvRows = missingActiveList.map((r) =>
    [
      r.objectId,
      csvEscape(r.codigoCaesb || ''),
      csvEscape(r.ra),
      r.lat,
      r.lng,
      r.diameter ?? '',
      csvEscape(r.material || ''),
      csvEscape(r.statusLabel),
      csvEscape(r.nearestNetunoCode || ''),
      r.nearestNetunoDistM,
      csvEscape(r.notes || ''),
    ].join(',')
  );
  fs.writeFileSync(reportCsvPath, '\uFEFF' + [csvHeader, ...csvRows].join('\n'), 'utf8');

  console.log('\n=== RESULTADO DO CRUZAMENTO ATLAS CAESB x NETUNO ===');
  console.log(JSON.stringify(stats, null, 2));
  console.log('\n=== DISTRIBUIÇÃO POR STATUS NA CAESB ===');
  console.log(JSON.stringify(byStatus, null, 2));
  console.log('\n=== HIDRANTES ATIVOS CAESB FALTANTES NO NETUNO (>75m) POR RA ===');
  for (const row of byRASorted) {
    console.log(`  - ${row.ra}: ${row.qtd}`);
  }
  console.log(`\nRelatório JSON: ${reportJsonPath}`);
  console.log(`Planilha CSV (Ativos Faltantes): ${reportCsvPath}`);
}

main();
