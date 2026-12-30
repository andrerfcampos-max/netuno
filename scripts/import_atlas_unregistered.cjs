/**
 * Importa os hidrantes ativos do Atlas CAESB não cadastrados no Netuno
 * com classificação `nao_cadastrado`, pré-preenchendo Endereço e Ponto de Referência
 * com alta precisão geográfica usando:
 *  1) Malha completa de vias OSM DF (incluindo rodovias, arteriais e ref DF/BR) com distância ponto-a-segmento
 *  2) Polígonos de condomínios, quadras, polos e bairros OSM (Point-in-Polygon + distância à borda)
 *  3) Polos/edificações (.sniper_estado/osm_df_buildings_v2_cache.json) e localidades OSM
 *  4) Fallback de geocodificação reversa via Nominatim + ViaCEP (com cache persistente e filtros de sanidade)
 *  5) Fallback estrito de hidrante Netuno vizinho apenas quando <= 200m (evita referências a quilômetros)
 *
 * Preserva mapeamento estável de código ATL por caesbObjectId e metadados já capturados (ex.: fotoPerfil).
 *
 * Atualiza:
 *  - public/hidrantes_df_oficial.json
 *  - public/base-de-dados.xlsx e base-de-dados.xlsx
 *
 * Uso: node scripts/import_atlas_unregistered.cjs [--no-nominatim]
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const xlsx = require('xlsx');

const ROOT = path.join(__dirname, '..');

function resolveSniperStateDir() {
  const localDir = path.join(ROOT, '.sniper_estado');
  if (fs.existsSync(localDir)) return localDir;
  try {
    const gitCommon = execSync('git rev-parse --git-common-dir', { cwd: ROOT, encoding: 'utf8' }).trim();
    const absCommon = path.resolve(ROOT, gitCommon);
    const mainRoot = path.dirname(absCommon);
    const sharedDir = path.join(mainRoot, '.sniper_estado');
    if (fs.existsSync(sharedDir)) return sharedDir;
  } catch (_) {
    // ignora e usa diretório local
  }
  return localDir;
}

const STATE_DIR = resolveSniperStateDir();
const REPORT_FILE = path.join(STATE_DIR, 'atlas_caesb', 'relatorio_cruzamento_hidrantes.json');
const OSM_CACHE_FILE = path.join(STATE_DIR, 'osm_df_urban_v2_cache.json');
const OSM_BUILDINGS_FILE = path.join(STATE_DIR, 'osm_df_buildings_v2_cache.json');
const OSM_ENRICH_FILE = path.join(STATE_DIR, 'osm_df_enrich_cache.json');
const NOMINATIM_CACHE_FILE = path.join(STATE_DIR, 'atlas_nominatim_cache.json');
const JSON_FILE = path.join(ROOT, 'public', 'hidrantes_df_oficial.json');
const XLSX_PUBLIC = path.join(ROOT, 'public', 'base-de-dados.xlsx');
const XLSX_ROOT = path.join(ROOT, 'base-de-dados.xlsx');

const RA_MAP = {
  'PLANO PILOTO': 'BRASILIA',
  'BRASÍLIA': 'BRASILIA',
  'ÁGUAS CLARAS': 'AGUAS CLARAS',
  'BRAZLÂNDIA': 'BRAZLANDIA',
  'CANDANGOLÂNDIA': 'CANDANGOLANDIA',
  'CEILÂNDIA': 'CEILANDIA',
  'GUARÁ': 'GUARA',
  'JARDIM BOTÂNICO': 'JARDIM BOTANICO',
  'NÚCLEO BANDEIRANTE': 'NUCLEO BANDEIRANTE',
  'PARANOÁ': 'PARANOA',
  'SÃO SEBASTIÃO': 'SAO SEBASTIAO',
  'SCIA': 'SCIA (SETOR COMPLEMENTAR DE INDUSTRIA E ABASTAMENTO) E ESTRUTURAL',
  'SIA': 'SIA (SETOR DE INDUSTRIA E ABASTECIMENTO)',
  'SOL NASCENTE E POR DO SOL': 'PÔR DO SOL E SOL NASCENTE',
  'SUDOESTE/OCTOGONAL': 'SUDOESTE E OCTOGONAL',
  'VARJÃO': 'VARJAO',
};

function normText(v) {
  return String(v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function mapRA(ra) {
  const up = String(ra || '').trim().toUpperCase();
  if (up === 'FORA_RA_OU_LIMITE') return 'BRASILIA';
  return RA_MAP[up] || up;
}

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

function pointToSegDistMeters(lat, lng, p1, p2) {
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const x = lng * 111320 * cosLat;
  const y = lat * 110540;
  const x1 = p1.lon * 111320 * cosLat;
  const y1 = p1.lat * 110540;
  const x2 = p2.lon * 111320 * cosLat;
  const y2 = p2.lat * 110540;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((x - x1) * dx + (y - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

function pointInRing(lat, lng, geom) {
  let inside = false;
  for (let i = 0, j = geom.length - 1; i < geom.length; j = i++) {
    const xi = geom[i].lat;
    const yi = geom[i].lon;
    const xj = geom[j].lat;
    const yj = geom[j].lon;
    const inter =
      yi > lng !== yj > lng &&
      lat < ((xj - xi) * (lng - yi)) / (yj - yi + 1e-12) + xi;
    if (inter) inside = !inside;
  }
  return inside;
}

function formatStreetName(tags) {
  if (!tags) return null;
  if (tags.name && String(tags.name).trim()) return String(tags.name).trim();
  if (tags.ref && String(tags.ref).trim()) {
    const cleanRef = String(tags.ref)
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)
      .join(' / ');
    return cleanRef ? `Rodovia ${cleanRef}` : null;
  }
  return null;
}

async function ensureEnrichCache() {
  if (fs.existsSync(OSM_ENRICH_FILE)) {
    return JSON.parse(fs.readFileSync(OSM_ENRICH_FILE, 'utf8'));
  }
  console.log('[Overpass] Baixando vias principais, localidades e condomínios/relações do DF...');
  const bbox = '-16.06,-48.29,-15.49,-47.30';
  const query = `[out:json][timeout:60];(node["place"~"^(suburb|neighbourhood|quarter|village|hamlet|locality|isolated_dwelling|allotments)$"]["name"](${bbox});way["place"]["name"](${bbox});relation["place"]["name"](${bbox});relation["landuse"~"^(residential|commercial|industrial|retail|institutional)$"]["name"](${bbox});way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|service|pedestrian|track)$"]["name"](${bbox});way["highway"]["ref"](${bbox}););out center geom qt;`;
  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'Netuno-CBMDF/2.0',
    },
    body: 'data=' + encodeURIComponent(query),
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
  const data = await res.json();
  const payload = { fetchedAt: new Date().toISOString(), elements: data.elements || [] };
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(OSM_ENRICH_FILE, JSON.stringify(payload));
  console.log(`[Overpass] Cache enriquecido salvo (${payload.elements.length} elementos).`);
  return payload;
}

function buildSpatialIndex(osm, bldg, enrich) {
  const streetBuckets = new Map();
  const addStreet = (w) => {
    const name = formatStreetName(w.tags);
    if (!name || !w.geometry || w.geometry.length < 2) return;
    for (let i = 0; i < w.geometry.length - 1; i++) {
      const p1 = w.geometry[i];
      const p2 = w.geometry[i + 1];
      const midLat = (p1.lat + p2.lat) / 2;
      const midLon = (p1.lon + p2.lon) / 2;
      const key = `${Math.floor(midLat * 100)},${Math.floor(midLon * 100)}`;
      let arr = streetBuckets.get(key);
      if (!arr) {
        arr = [];
        streetBuckets.set(key, arr);
      }
      arr.push({ name, p1, p2, highway: w.tags?.highway || '' });
    }
  };

  for (const w of osm.streets || []) addStreet(w);
  for (const e of enrich.elements || []) {
    if (e.type === 'way' && e.tags?.highway && e.geometry?.length >= 2) {
      addStreet(e);
    }
  }

  const areaEntries = [];
  const placePoints = [];

  const addPolygonArea = (name, tags, geom) => {
    const clean = String(name || '').trim();
    if (!clean || !geom || geom.length < 3) return;
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    for (const p of geom) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
    }
    const bboxArea = Math.max(1e-10, (maxLat - minLat) * (maxLon - minLon));
    areaEntries.push({ name: clean, tags: tags || {}, geom, minLat, maxLat, minLon, maxLon, bboxArea });
  };

  for (const a of [...(osm.areas || []), ...(bldg.poles || [])]) {
    addPolygonArea(a.tags?.name, a.tags, a.geometry);
  }
  for (const e of enrich.elements || []) {
    if (!e.tags?.name) continue;
    if (e.type === 'way' && (e.tags.landuse || e.tags.place) && e.geometry?.length >= 3) {
      addPolygonArea(e.tags.name, e.tags, e.geometry);
    } else if (e.type === 'relation' && Array.isArray(e.members)) {
      for (const mem of e.members) {
        if (mem.role === 'outer' && mem.geometry?.length >= 3) {
          addPolygonArea(e.tags.name, e.tags, mem.geometry);
        }
      }
    } else if (e.type === 'node' && e.tags.place && Number.isFinite(e.lat) && Number.isFinite(e.lon)) {
      placePoints.push({ name: String(e.tags.name).trim(), kind: e.tags.place, lat: e.lat, lon: e.lon });
    }
  }
  for (const b of bldg.buildings || []) {
    if (b.tags?.name && b.center) {
      placePoints.push({
        name: String(b.tags.name).trim(),
        kind: 'building',
        lat: b.center.lat,
        lon: b.center.lon,
      });
    }
  }

  return { streetBuckets, areaEntries, placePoints };
}

function findSpatialContext(lat, lng, index) {
  const br = Math.floor(lat * 100);
  const bc = Math.floor(lng * 100);

  let bestStreet = null;
  let bestStreetDist = Infinity;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const arr = index.streetBuckets.get(`${br + dr},${bc + dc}`);
      if (!arr) continue;
      for (const s of arr) {
        const d = pointToSegDistMeters(lat, lng, s.p1, s.p2);
        if (d < bestStreetDist) {
          bestStreetDist = d;
          bestStreet = s.name;
        }
      }
    }
  }

  const insideAreas = [];
  let bestArea = null;
  let bestAreaDist = Infinity;
  for (const a of index.areaEntries) {
    if (lat >= a.minLat && lat <= a.maxLat && lng >= a.minLon && lng <= a.maxLon) {
      if (pointInRing(lat, lng, a.geom)) {
        insideAreas.push(a);
      }
    }
    if (
      lat >= a.minLat - 0.005 &&
      lat <= a.maxLat + 0.005 &&
      lng >= a.minLon - 0.005 &&
      lng <= a.maxLon + 0.005
    ) {
      for (let i = 0; i < a.geom.length; i++) {
        const p1 = a.geom[i];
        const p2 = a.geom[(i + 1) % a.geom.length];
        const d = pointToSegDistMeters(lat, lng, p1, p2);
        if (d < bestAreaDist) {
          bestAreaDist = d;
          bestArea = a.name;
        }
      }
    }
  }

  insideAreas.sort((a, b) => a.bboxArea - b.bboxArea);
  const primaryInsideArea = insideAreas[0]?.name || null;
  const secondaryInsideArea = insideAreas.find((a) => normText(a.name) !== normText(primaryInsideArea))?.name || null;

  let bestPlace = null;
  let bestPlaceDist = Infinity;
  let bestBuilding = null;
  let bestBuildingDist = Infinity;
  for (const p of index.placePoints) {
    if (Math.abs(p.lat - lat) > 0.015 || Math.abs(p.lon - lng) > 0.015) continue;
    const d = distMeters(lat, lng, p.lat, p.lon);
    if (p.kind === 'building') {
      if (d < bestBuildingDist) {
        bestBuildingDist = d;
        bestBuilding = p.name;
      }
    } else if (d < bestPlaceDist) {
      bestPlaceDist = d;
      bestPlace = p.name;
    }
  }

  return {
    exactStreet: bestStreetDist <= 120 ? bestStreet : null,
    nearStreet: bestStreetDist <= 350 ? bestStreet : null,
    streetDist: Math.round(bestStreetDist),
    insideArea: primaryInsideArea,
    outerInsideArea: secondaryInsideArea,
    nearArea: bestAreaDist <= 300 ? bestArea : null,
    areaDist: Math.round(bestAreaDist),
    nearPlace: bestPlaceDist <= 700 ? bestPlace : null,
    placeDist: Math.round(bestPlaceDist),
    nearBuilding: bestBuildingDist <= 300 ? bestBuilding : null,
    buildingDist: Math.round(bestBuildingDist),
  };
}

function isGenericDFName(candidate, raNorm) {
  const c = normText(candidate);
  if (!c) return true;
  if (c === 'BRASILIA' || c === 'DISTRITO FEDERAL' || c === 'BRASIL') return true;
  if (c === normText(raNorm)) return true;
  return false;
}

async function fetchNominatimCached(lat, lng, cache, allowRemote) {
  const key = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  if (cache[key]) return cache[key];
  if (!allowRemote) return null;

  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`;
  let nom = null;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Netuno-CBMDF/2.0', 'Accept-Language': 'pt-BR,pt;q=0.9' },
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) {
      const j = await res.json();
      nom = {
        name: j.name || '',
        address: j.address || {},
        viacep: null,
      };
      const cep = String(j.address?.postcode || '').replace(/\D/g, '');
      const hasSpecificNom = Boolean(
        j.address?.road || j.address?.residential || j.address?.neighbourhood || j.address?.suburb
      );
      if (!hasSpecificNom && cep.length === 8) {
        try {
          const vRes = await fetch(`https://viacep.com.br/ws/${cep}/json/`, {
            signal: AbortSignal.timeout(8000),
          });
          if (vRes.ok) {
            const vj = await vRes.json();
            if (!vj.erro) {
              nom.viacep = {
                logradouro: vj.logradouro || '',
                complemento: vj.complemento || '',
                bairro: vj.bairro || '',
              };
            }
          }
        } catch (_) {
          // ViaCEP opcional
        }
      }
      cache[key] = nom;
    }
  } catch (_) {
    // falha de rede não interrompe importação
  }
  await new Promise((r) => setTimeout(r, 1100));
  return nom;
}

function buildAddressAndReference({ ctx, nom, raNorm, nearestNetuno, m }) {
  const addr = nom?.address || {};
  const nomRoad = addr.road && !isGenericDFName(addr.road, raNorm) ? String(addr.road).trim() : null;
  const nomCondoOrNeigh = [addr.residential, addr.neighbourhood, addr.quarter, addr.suburb, addr.hamlet, addr.village]
    .map((v) => (v ? String(v).trim() : ''))
    .find((v) => v && !isGenericDFName(v, raNorm)) || null;
  const nomPoi = nom?.name && !isGenericDFName(nom.name, raNorm) ? String(nom.name).trim() : null;

  const street = ctx.exactStreet || nomRoad || null;
  const area =
    ctx.insideArea ||
    (ctx.areaDist <= 220 ? ctx.nearArea : null) ||
    nomCondoOrNeigh ||
    null;

  const viacepBairro = nom?.viacep?.bairro ? nom.viacep.bairro.trim() : '';
  const viacepLog = nom?.viacep?.logradouro ? nom.viacep.logradouro.trim() : '';
  const isRuralHighwayCep = !viacepBairro && /^Rodovia\b/i.test(viacepLog);
  const isWrongRACep =
    normText(raNorm) === 'LAGO SUL' && /\bASA\s+(SUL|NORTE)\b/i.test(viacepBairro);

  const viacepParts = [];
  if (!isRuralHighwayCep && !isWrongRACep) {
    if (viacepLog && !isGenericDFName(viacepLog, raNorm)) {
      const comp = nom.viacep.complemento ? ` ${nom.viacep.complemento}` : '';
      viacepParts.push(`${viacepLog}${comp}`.trim());
    }
    if (viacepBairro && !isGenericDFName(viacepBairro, raNorm)) {
      viacepParts.push(viacepBairro);
    }
  }
  const viacepLabel = viacepParts.join(' - ') || null;

  let endereco = '';
  if (street) {
    const streetNorm = normText(street);
    const areaNorm = normText(area);
    const includeArea = area && !streetNorm.includes(areaNorm) && !areaNorm.includes(streetNorm);
    endereco = includeArea
      ? `${street} (${area}) - ${raNorm}, Brasília - DF`
      : `${street} - ${raNorm}, Brasília - DF`;
  } else if (ctx.insideArea) {
    endereco = `${ctx.insideArea} - ${raNorm}, Brasília - DF`;
  } else if (area) {
    const prefix = ctx.areaDist <= 150 || nomCondoOrNeigh ? '' : 'Próx. a ';
    endereco = `${prefix}${area} - ${raNorm}, Brasília - DF`;
  } else if (ctx.nearPlace || ctx.nearBuilding) {
    endereco = `Próx. a ${ctx.nearPlace || ctx.nearBuilding} - ${raNorm}, Brasília - DF`;
  } else if (ctx.nearStreet) {
    endereco = `Próx. à ${ctx.nearStreet} - ${raNorm}, Brasília - DF`;
  } else if (nearestNetuno?.dscEndereco && m.nearestNetunoDistM <= 200) {
    // Limite estrito de 200m: evita herdar endereços de hidrantes a quilômetros de distância
    endereco = `Próx. a ${nearestNetuno.dscEndereco} (${m.nearestNetunoDistM}m)`;
  } else if (viacepLabel) {
    endereco = `Próx. a ${viacepLabel} - ${raNorm}, Brasília - DF`;
  } else {
    endereco = `${raNorm}, Brasília - DF (Verificar logradouro em campo)`;
  }

  const refParts = [];
  const pushUniqueRef = (txt) => {
    const clean = String(txt || '').trim();
    if (!clean) return;
    const norm = normText(clean);
    if (refParts.some((r) => normText(r).includes(norm) || norm.includes(normText(r)))) return;
    refParts.push(clean);
  };

  if (area) pushUniqueRef(area);
  if (ctx.outerInsideArea) pushUniqueRef(ctx.outerInsideArea);
  if (!area && ctx.nearArea) pushUniqueRef(`Próx. a ${ctx.nearArea}`);
  if (ctx.nearPlace && normText(ctx.nearPlace) !== normText(area)) {
    pushUniqueRef(`Setor/Local: ${ctx.nearPlace}`);
  }
  if (ctx.nearBuilding) {
    pushUniqueRef(`Próx. a ${ctx.nearBuilding}`);
  } else if (nomPoi && normText(nomPoi) !== normText(area) && normText(nomPoi) !== normText(street)) {
    pushUniqueRef(`Próx. a ${nomPoi}`);
  }
  if (!street && ctx.nearStreet) {
    pushUniqueRef(`Via próx.: ${ctx.nearStreet}`);
  }
  if (viacepLabel && !street && !area) {
    pushUniqueRef(`CEP: ${viacepLabel}`);
  }
  if (m.notes && /PEÇA NÃO LOCALIZADA/i.test(m.notes)) {
    pushUniqueRef('Obs. CAESB: Peça não localizada em recadastro');
  }

  const pontoRef = refParts.join(' | ');
  return { endereco, pontoRef, usedStreet: Boolean(street), usedArea: Boolean(area) };
}

async function main() {
  const noNominatim = process.argv.includes('--no-nominatim');
  if (!fs.existsSync(REPORT_FILE)) {
    throw new Error(`Relatório não encontrado: ${REPORT_FILE}`);
  }
  if (!fs.existsSync(OSM_CACHE_FILE)) {
    throw new Error(`Cache OSM não encontrado: ${OSM_CACHE_FILE}`);
  }

  const report = JSON.parse(fs.readFileSync(REPORT_FILE, 'utf8'));
  const missing = report.missingActiveList || [];
  console.log(`Hidrantes faltantes no relatório: ${missing.length}`);

  const osm = JSON.parse(fs.readFileSync(OSM_CACHE_FILE, 'utf8'));
  const bldg = fs.existsSync(OSM_BUILDINGS_FILE)
    ? JSON.parse(fs.readFileSync(OSM_BUILDINGS_FILE, 'utf8'))
    : { buildings: [], poles: [] };
  const enrich = await ensureEnrichCache();
  const index = buildSpatialIndex(osm, bldg, enrich);

  const nomCache = fs.existsSync(NOMINATIM_CACHE_FILE)
    ? JSON.parse(fs.readFileSync(NOMINATIM_CACHE_FILE, 'utf8'))
    : {};

  const baseHydrants = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'));
  const existingAtlasByKey = new Map();
  // Preserva mapeamento de código ATL por caesbObjectId para evitar renumeração instável
  const existingCodeByOid = new Map();
  let maxAtlSeq = 0;
  for (const h of baseHydrants) {
    if (h.origem === 'ATLAS_CAESB' || h.classificacao === 'nao_cadastrado' || String(h.nomHidrante || '').startsWith('ATL')) {
      if (h._internalId) existingAtlasByKey.set(String(h._internalId), h);
      if (h.caesbObjectId !== undefined && h.caesbObjectId !== '') existingAtlasByKey.set(`oid:${h.caesbObjectId}`, h);
    }
    const cod = String(h.codHidrante || h.nomHidrante || '').trim().toUpperCase();
    const mSeq = cod.match(/^ATL0*(\d+)$/);
    if (mSeq) {
      const n = parseInt(mSeq[1], 10);
      if (Number.isFinite(n) && n > maxAtlSeq) maxAtlSeq = n;
    }
    const oid = h.caesbObjectId ?? (String(h._internalId || '').startsWith('hid_atlas_') ? String(h._internalId).replace('hid_atlas_', '') : null);
    if (oid != null && mSeq) {
      existingCodeByOid.set(String(oid), cod);
    }
  }

  // Remove importações anteriores de Atlas não cadastrados (idempotência)
  const cleanedBase = baseHydrants.filter(
    (h) => h.origem !== 'ATLAS_CAESB' && h.classificacao !== 'nao_cadastrado'
  );

  const netunoByCode = new Map();
  for (const h of cleanedBase) {
    const c = String(h.nomHidrante || h.codHidrante || '').toUpperCase();
    if (c) netunoByCode.set(c, h);
  }

  const newRecords = [];
  let withStreet = 0;
  let withArea = 0;
  let queriedNom = 0;

  for (let idx = 0; idx < missing.length; idx++) {
    const m = missing[idx];
    const existingCode = existingCodeByOid.get(String(m.objectId));
    let code = existingCode;
    if (!code) {
      maxAtlSeq += 1;
      code = `ATL${String(maxAtlSeq).padStart(5, '0')}`;
    }

    const raNorm = mapRA(m.ra);
    const ctx = findSpatialContext(m.lat, m.lng, index);
    const nearestNetuno = m.nearestNetunoCode ? netunoByCode.get(m.nearestNetunoCode.toUpperCase()) : null;

    let nom = null;
    const needsNominatim = !ctx.exactStreet || (!ctx.insideArea && ctx.areaDist > 220 && !ctx.nearPlace);
    if (needsNominatim) {
      const key = `${m.lat.toFixed(6)},${m.lng.toFixed(6)}`;
      if (!nomCache[key] && !noNominatim) queriedNom++;
      nom = await fetchNominatimCached(m.lat, m.lng, nomCache, !noNominatim);
    }

    const { endereco, pontoRef, usedStreet, usedArea } = buildAddressAndReference({
      ctx,
      nom,
      raNorm,
      nearestNetuno,
      m,
    });

    if (usedStreet) withStreet++;
    if (usedArea) withArea++;

    const prevAtlas = existingAtlasByKey.get(`hid_atlas_${m.objectId}`) || existingAtlasByKey.get(`oid:${m.objectId}`);

    newRecords.push({
      _internalId: `hid_atlas_${m.objectId}`,
      codHidrante: code,
      nomHidrante: code,
      dscLocalidade: raNorm,
      dscEndereco: endereco,
      pontoReferencia: pontoRef,
      dscPontoReferencia: pontoRef,
      numLatitude: m.lat,
      numLongitude: m.lng,
      flgAtivo: false,
      status: 'Não Cadastrado',
      classificacao: 'nao_cadastrado',
      origem: 'ATLAS_CAESB',
      caesbObjectId: m.objectId,
      caesbCodigo: m.codigoCaesb || '',
      caesbNotes: m.notes || '',
      problemasHidrante: '',
      dscObservacao: m.notes
        ? `[Atlas CAESB OID ${m.objectId}] ${m.notes}`
        : `Detectado no Atlas CAESB (OID ${m.objectId}) — Aguardando constatação em campo.`,
      datHoraVistoria: '',
      datHoraUltimaVistoria: '',
      vistoriadorNome: '',
      diametro: m.diameter ? `${m.diameter}mm` : '',
      fotoPerfil: prevAtlas?.fotoPerfil || '',
      HISTORICO_VISTORIAS: [],
      ultimaAtualizacao: new Date().toISOString(),
    });
  }

  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(NOMINATIM_CACHE_FILE, JSON.stringify(nomCache, null, 2));

  const finalList = [...cleanedBase, ...newRecords];
  fs.writeFileSync(JSON_FILE, JSON.stringify(finalList, null, 2));
  console.log(`[JSON] ${JSON_FILE} atualizado: ${cleanedBase.length} existentes + ${newRecords.length} Não Cadastrados = ${finalList.length} total.`);
  console.log(`[Geocoding] ${withStreet}/${newRecords.length} com via exata | ${withArea}/${newRecords.length} com condomínio/área/bairro | Nominatim novos: ${queriedNom}`);

  // Atualiza também as planilhas XLSX (para manter sincronia com Sniper V9 e exportações)
  const wb = xlsx.utils.book_new();
  const sheetRows = finalList.map((h) => ({
    _internalId: h._internalId || '',
    codHidrante: h.codHidrante || '',
    nomHidrante: h.nomHidrante || '',
    dscLocalidade: h.dscLocalidade || '',
    dscEndereco: h.dscEndereco || '',
    pontoReferencia: h.pontoReferencia || h.dscPontoReferencia || '',
    dscPontoReferencia: h.dscPontoReferencia || h.pontoReferencia || '',
    numLatitude: h.numLatitude ?? '',
    numLongitude: h.numLongitude ?? '',
    flgAtivo: h.flgAtivo ? 'SIM' : 'NÃO',
    status: h.status || (h.flgAtivo ? 'Operante' : 'Inoperante'),
    classificacao: h.classificacao || '',
    origem: h.origem || '',
    caesbObjectId: h.caesbObjectId ?? '',
    caesbCodigo: h.caesbCodigo || '',
    caesbNotes: h.caesbNotes || '',
    diametro: h.diametro || '',
    problemasHidrante: h.problemasHidrante || '',
    dscObservacao: h.dscObservacao || '',
    datHoraUltimaVistoria: h.datHoraUltimaVistoria || '',
    fotoPerfil: h.fotoPerfil || '',
  }));
  const ws = xlsx.utils.json_to_sheet(sheetRows);
  xlsx.utils.book_append_sheet(wb, ws, 'Hidrantes');
  xlsx.writeFile(wb, XLSX_PUBLIC);
  xlsx.writeFile(wb, XLSX_ROOT);
  console.log(`[XLSX] Atualizados ${XLSX_PUBLIC} e ${XLSX_ROOT}.`);
}

main().catch((err) => {
  console.error('Erro fatal:', err);
  process.exit(1);
});
