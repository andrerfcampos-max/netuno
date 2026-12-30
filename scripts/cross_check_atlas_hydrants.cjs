/**
 * Etapa 1: Cruzamento entre Hidrantes do Atlas CAESB (Layer 80) e Base Oficial do Netuno
 * Identifica hidrantes da CAESB que não constam no Netuno, classifica por status operacional
 * e mapeia por Região Administrativa (RA).
 *
 * Uso: node scripts/cross_check_atlas_hydrants.cjs
 */

const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const ROOT = path.join(__dirname, '..');
const ATLAS_DIR = path.join(ROOT, '.sniper_estado', 'atlas_caesb');
const CAESB_HYDRANTS_FILE = path.join(ATLAS_DIR, 'caesb_hidrantes.geojson');
const NETUNO_HYDRANTS_FILE = path.join(ROOT, 'public', 'hidrantes_df_oficial.json');
const DIAG_FILE = path.join(ROOT, 'public', 'data', 'diagnostico_cobertura_df.json');

const DEFAULT_SUPABASE_URL = 'https://ixxgleaxmiffflsqaapc.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_nfAn0i2h5mK-ku2LMuXTYQ_xmdWjNZm';

function loadSupabaseConfig() {
  const envCandidates = [path.join(ROOT, '.env.local'), path.join(ROOT, '.env')];
  let url = process.env.VITE_SUPABASE_URL || '';
  let key = process.env.VITE_SUPABASE_ANON_KEY || '';
  for (const envPath of envCandidates) {
    if (!fs.existsSync(envPath)) continue;
    const raw = fs.readFileSync(envPath, 'utf8');
    if (!url) {
      const m = raw.match(/^VITE_SUPABASE_URL=(.*)$/m);
      if (m) url = m[1].trim().replace(/^["']|["']$/g, '');
    }
    if (!key) {
      const m = raw.match(/^VITE_SUPABASE_ANON_KEY=(.*)$/m);
      if (m) key = m[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return {
    url: url || DEFAULT_SUPABASE_URL,
    key: key || DEFAULT_SUPABASE_ANON_KEY,
  };
}

function sanitizeDfCoord(rawLat, rawLng) {
  let lat = parseFloat(String(rawLat ?? '').replace(',', '.'));
  let lng = parseFloat(String(rawLng ?? '').replace(',', '.'));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const sLat = String(rawLat ?? '').trim();
  const sLng = String(rawLng ?? '').trim();
  if ((lat < -16.5 || lat > -15.2) && /^-15\d\./.test(sLat)) {
    lat = parseFloat(`${sLat.slice(0, 3)}.${sLat.slice(3).replace('.', '')}`);
  }
  if ((lng < -48.6 || lng > -47.0) && /^-40[78]\./.test(sLng)) {
    lng = parseFloat(`-4${sLng.slice(3)}`);
  } else if ((lng < -48.6 || lng > -47.0) && /^-4[78]\d\./.test(sLng)) {
    lng = parseFloat(`${sLng.slice(0, 3)}.${sLng.slice(3).replace('.', '')}`);
  }

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -16.6 || lat > -15.1 || lng < -48.7 || lng > -46.9) return null;
  return { lat, lng };
}

function isUnregisteredAtlasRecord(h) {
  if (!h || typeof h !== 'object') return false;
  if (h.origem === 'ATLAS_CAESB' || h.classificacao === 'nao_cadastrado') return true;
  const st = String(h.status || '').trim().toUpperCase();
  return st === 'NÃO CADASTRADO' || st === 'NAO CADASTRADO';
}

async function fetchLiveSupabaseMutations() {
  if (process.argv.includes('--offline')) {
    return { ok: false, reason: 'Modo --offline solicitado', rows: [] };
  }
  const { url, key } = loadSupabaseConfig();
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const rows = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await sb
      .from('netuno_hydrant_mutations')
      .select('id, type, payload, updated_at')
      .in('type', ['add', 'update', 'delete'])
      .order('updated_at', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) {
      return { ok: false, reason: error.message, rows: [] };
    }
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return { ok: true, rows };
}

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

async function main() {
  if (!fs.existsSync(CAESB_HYDRANTS_FILE)) {
    console.error(`Arquivo não encontrado: ${CAESB_HYDRANTS_FILE}. Rode sync_atlas_caesb.cjs primeiro.`);
    process.exit(1);
  }

  const caesbRaw = JSON.parse(fs.readFileSync(CAESB_HYDRANTS_FILE, 'utf8'));
  const netunoRaw = JSON.parse(fs.readFileSync(NETUNO_HYDRANTS_FILE, 'utf8'));
  const diagRaw = fs.existsSync(DIAG_FILE) ? JSON.parse(fs.readFileSync(DIAG_FILE, 'utf8')) : { ras: [] };
  const ras = diagRaw.ras || [];

  // 1. Filtra registros do próprio Atlas CAESB para garantir idempotência ao re-executar
  const baseRegistered = netunoRaw.filter((h) => !isUnregisteredAtlasRecord(h));

  // 2. Busca mutações vivas do Supabase (add, update, delete) para incluir cadastros/edições em campo
  const cloudRes = await fetchLiveSupabaseMutations();
  if (!cloudRes.ok) {
    console.warn(`⚠️ Aviso: não foi possível reconciliar Supabase (${cloudRes.reason}). Usando apenas JSON local.`);
  }

  const deletedKeys = new Set();
  const notFoundCaesbOids = new Set();
  const cloudUpdates = [];
  const cloudAdds = [];
  for (const row of cloudRes.rows) {
    if (row.type === 'delete') {
      if (row.id) deletedKeys.add(String(row.id).trim().toUpperCase());
      if (typeof row.payload === 'string') {
        deletedKeys.add(row.payload.trim().toUpperCase());
      } else if (row.payload && typeof row.payload === 'object') {
        for (const k of [row.payload.id, row.payload._internalId, row.payload.codHidrante, row.payload.nomHidrante]) {
          if (k) deletedKeys.add(String(k).trim().toUpperCase());
        }
      }
    } else if (row.type === 'update' && row.payload) {
      if (row.payload.origem === 'ATLAS_CAESB_NAO_ENCONTRADO' || row.payload.classificacao === 'nao_encontrado') {
        if (row.payload.caesbObjectId != null) notFoundCaesbOids.add(String(row.payload.caesbObjectId));
      }
      cloudUpdates.push(row);
    } else if (row.type === 'add' && row.payload) {
      cloudAdds.push(row);
    }
  }

  const isDeletedRecord = (h, rowId = null) => {
    const keys = [rowId, h?._internalId, h?.codHidrante, h?.nomHidrante]
      .filter(Boolean)
      .map((k) => String(k).trim().toUpperCase());
    return keys.some((k) => deletedKeys.has(k));
  };

  const liveMap = new Map();
  const keyToPrimary = new Map();
  const codeToPrimary = new Map();
  const registerLive = (h, fallbackId = null) => {
    const primary = String(h._internalId || fallbackId || h.codHidrante || h.nomHidrante || '').trim().toUpperCase();
    if (!primary) return null;
    liveMap.set(primary, h);
    for (const k of [h._internalId, fallbackId]) {
      if (k) keyToPrimary.set(String(k).trim().toUpperCase(), primary);
    }
    for (const c of [h.codHidrante, h.nomHidrante]) {
      if (c) codeToPrimary.set(String(c).trim().toUpperCase(), primary);
    }
    return primary;
  };

  let baseRemovedByDelete = 0;
  for (const h of baseRegistered) {
    if (isDeletedRecord(h)) {
      baseRemovedByDelete++;
      continue;
    }
    registerLive(h);
  }

  let cloudUpdatedApplied = 0;
  let cloudUpdateSkippedStale = 0;
  let cloudUpdateInserted = 0;
  for (const row of cloudUpdates) {
    const p = row.payload;
    if (isDeletedRecord(p, row.id) || isUnregisteredAtlasRecord(p)) continue;

    const pCode = String(p.codHidrante || p.nomHidrante || '').trim().toUpperCase();
    const pInternal = String(p._internalId || row.id || '').trim().toUpperCase();
    let targetPrimary = null;

    // 1. Prioriza correspondência por código oficial (evita colisão de _internalId deslocado entre versões da planilha)
    if (pCode && codeToPrimary.has(pCode)) {
      targetPrimary = codeToPrimary.get(pCode);
    } else if (pInternal && (liveMap.has(pInternal) || keyToPrimary.has(pInternal))) {
      const candidatePrimary = liveMap.has(pInternal) ? pInternal : keyToPrimary.get(pInternal);
      const existing = liveMap.get(candidatePrimary);
      const existingCode = String(existing?.codHidrante || existing?.nomHidrante || '').trim().toUpperCase();
      if (!pCode || !existingCode || pCode === existingCode) {
        targetPrimary = candidatePrimary;
      }
    }

    if (targetPrimary) {
      const existing = liveMap.get(targetPrimary);
      const baseTs = existing?.ultimaAtualizacao ? Date.parse(existing.ultimaAtualizacao) : NaN;
      const cloudTs = row.updated_at ? Date.parse(row.updated_at) : NaN;
      if (Number.isFinite(baseTs) && Number.isFinite(cloudTs) && cloudTs < baseTs) {
        cloudUpdateSkippedStale++;
        continue;
      }
      const merged = { ...existing, ...p };
      liveMap.set(targetPrimary, merged);
      cloudUpdatedApplied++;
    } else if (
      (pInternal.startsWith('HID_NEW_') || !pInternal.startsWith('HID_')) &&
      sanitizeDfCoord(p.numLatitude, p.numLongitude)
    ) {
      // Hidrantes criados no app (hid_new_*) cujo type virou 'update' após edição/vistoria
      registerLive(p, row.id);
      cloudUpdateInserted++;
    }
  }

  let cloudAddedApplied = 0;
  for (const row of cloudAdds) {
    const p = row.payload;
    if (isDeletedRecord(p, row.id) || isUnregisteredAtlasRecord(p)) continue;
    const primary = String(p._internalId || row.id || p.codHidrante || p.nomHidrante || '').trim().toUpperCase();
    if (!primary || liveMap.has(primary)) continue;
    registerLive(p, row.id);
    cloudAddedApplied++;
  }

  const netunoPoints = [];
  const netunoByCode = new Map();
  let coordSanitizedCount = 0;
  for (const h of liveMap.values()) {
    const rawLat = parseFloat(String(h.numLatitude ?? '').replace(',', '.'));
    const rawLng = parseFloat(String(h.numLongitude ?? '').replace(',', '.'));
    const coord = sanitizeDfCoord(h.numLatitude, h.numLongitude);
    if (coord && (Math.abs(coord.lat - rawLat) > 1e-6 || Math.abs(coord.lng - rawLng) > 1e-6)) {
      coordSanitizedCount++;
    }
    const code = String(h.nomHidrante || h.codHidrante || '').trim().toUpperCase();
    const item = {
      code,
      ra: h.dscLocalidade || '',
      active: h.flgAtivo !== false && h.flgAtivo !== 'NÃO' && h.flgAtivo !== 0,
      lat: coord ? coord.lat : null,
      lng: coord ? coord.lng : null,
    };
    if (code) netunoByCode.set(code, item);
    if (item.lat !== null && item.lng !== null) netunoPoints.push(item);
  }

  console.log(
    `Base Netuno viva: ${liveMap.size} cadastrados (${netunoPoints.length} c/ coord válida; ` +
    `Supabase=${cloudRes.ok ? 'OK' : 'OFFLINE'}, -${baseRemovedByDelete} del, ` +
    `~${cloudUpdatedApplied} upd, +${cloudAddedApplied + cloudUpdateInserted} novos, ` +
    `${coordSanitizedCount} coords corrigidas).`
  );

  const stats = {
    totalCaesb: (caesbRaw.features || []).length,
    totalNetuno: liveMap.size,
    totalNetunoComCoord: netunoPoints.length,
    supabaseSynced: cloudRes.ok,
    cloudDeletedApplied: baseRemovedByDelete,
    cloudUpdatedApplied,
    cloudAddedApplied: cloudAddedApplied + cloudUpdateInserted,
    coordSanitizedCount,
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
    if (props.OBJECTID != null && notFoundCaesbOids.has(String(props.OBJECTID))) {
      continue;
    }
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

main().catch((err) => {
  console.error('Erro fatal no cruzamento Atlas CAESB x Netuno:', err);
  process.exit(1);
});
