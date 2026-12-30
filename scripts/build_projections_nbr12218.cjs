/**
 * Motor de Projeção de Novos Hidrantes Urbanos — ABNT NBR 12218 + Malha Viária CBMDF + Rede CAESB
 *
 * Regras oficiais alinhadas:
 * 1. Distância euclidiana em metros para cobertura espacial das células urbanas 100m x 100m.
 * 2. Rede de distribuição CAESB elegível: DN > 75 mm (priorizando DN >= 150 mm no score tático).
 * 3. Base existente considerada na cobertura: TODOS os hidrantes válidos do sistema
 *    (Operantes + Inoperantes + Tipo Atlas CAESB não cadastrados, exceto removidos/não encontrados).
 * 4. Raio normativo híbrido NBR 12218 por célula/setor:
 *    - 300 m (dist. máx. 600 m): Ocupações especiais (hospitais, escolas, shoppings, presídios,
 *      museus, depósitos de alto risco), alto adensamento vertical e setores industriais (item 5.10.1).
 *      Pequenos locais de reunião de público NÃO acionam 300 m (só os de grande porte, ver LARGE_VENUE).
 *    - 600 m (dist. máx. 1.200 m): > 20 mil hab. com verticalização adensada / baixa mobilidade
 *      (trânsito intenso, vias estreitas, dificuldade de deslocamento) + exceções densas (ex.: Varjão).
 *    - 800 m (dist. máx. 1.600 m): > 20 mil hab. unifamiliar / horizontalizada com boa fluidez viária
 *      (Lago Sul, Lago Norte, Jardim Botânico, Park Way, Ponte Alta, Fercal).
 * 5. Posicionamento tático (visibilidade para população e acesso da viatura ABT do CBMDF):
 *    - Ancorado sobre trecho real da rede CAESB DN > 75 mm coincidente (<= 28 m) com via transitável;
 *    - Bônus para esquinas/cruzamentos, vias arteriais/coletoras, DN >= 150 mm e proximidade a POIs
 *      notáveis (escolas, hospitais, comércios, edifícios Prepop/OSM).
 * 6. Saída isolada em public/data/projecoes_hidrantes_df.json (exibida apenas no Mapa de Áreas
 *    Descobertas até conversão explícita em hidrante real).
 *
 * Uso: node scripts/build_projections_nbr12218.cjs
 */

const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const ROOT = path.join(__dirname, '..');
const CACHE_DIR = path.join(ROOT, '.sniper_estado');
const ATLAS_DIR = path.join(CACHE_DIR, 'atlas_caesb');

const PIPES_FILE = path.join(ATLAS_DIR, 'caesb_rede_distribuicao.geojson');
const VRP_FILE = path.join(ATLAS_DIR, 'caesb_vrp.geojson');
const OSM_URBAN_CACHE = path.join(CACHE_DIR, 'osm_df_urban_v2_cache.json');
const OSM_BUILDINGS_CACHE = path.join(CACHE_DIR, 'osm_df_buildings_v2_cache.json');
const OSM_MAJOR_CACHE = path.join(CACHE_DIR, 'osm_df_major_roads_pois_cache.json');

const BASE_DIAG_FILE = path.join(ROOT, 'public', 'data', 'diagnostico_cobertura_df.json');
const MESH_V2_FILE = path.join(ROOT, 'public', 'data', 'diagnostico_malha_v2.json');
const HYDRANTS_FILE = path.join(ROOT, 'public', 'hidrantes_df_oficial.json');
const PREPOP_FILE = path.join(ROOT, 'public', 'prepop_estabelecimentos.json');
const OUT_FILE = path.join(ROOT, 'public', 'data', 'projecoes_hidrantes_df.json');

const M_PER_LAT = 110600;
const COS_LAT = Math.cos((-15.79 * Math.PI) / 180);
const M_PER_LNG = 111320 * COS_LAT;

function distMetersFast(lat1, lng1, lat2, lng2) {
  const dy = (lat2 - lat1) * M_PER_LAT;
  const dx = (lng2 - lng1) * M_PER_LNG;
  return Math.sqrt(dx * dx + dy * dy);
}

function distSqFast(lat1, lng1, lat2, lng2) {
  const dy = (lat2 - lat1) * M_PER_LAT;
  const dx = (lng2 - lng1) * M_PER_LNG;
  return dx * dx + dy * dy;
}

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
    url: url || 'https://ixxgleaxmiffflsqaapc.supabase.co',
    key: key || 'sb_publishable_nfAn0i2h5mK-ku2LMuXTYQ_xmdWjNZm'
  };
}

async function fetchLiveMutations() {
  if (process.argv.includes('--offline')) return [];
  try {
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
        console.warn(`[Supabase] Aviso ao ler mutações (${error.message}), seguindo com base local.`);
        return [];
      }
      if (!data || data.length === 0) break;
      rows.push(...data);
      if (data.length < pageSize) break;
      from += pageSize;
    }
    return rows;
  } catch (err) {
    console.warn(`[Supabase] Offline (${err.message}), seguindo com base local.`);
    return [];
  }
}

async function loadMajorRoadsAndPois() {
  if (fs.existsSync(OSM_MAJOR_CACHE)) {
    console.log(`[Cache] Usando vias principais e POIs OSM de ${OSM_MAJOR_CACHE}`);
    return JSON.parse(fs.readFileSync(OSM_MAJOR_CACHE, 'utf8'));
  }
  const bbox = '-16.06,-48.29,-15.49,-47.30';
  const query = `[out:json][timeout:75];(
    way["highway"~"^(primary|secondary|tertiary|trunk)$"](${bbox});
    nwr["amenity"~"^(prison|clinic|hospital|fire_station|police|bus_station|marketplace)$"](${bbox});
    nwr["tourism"="museum"](${bbox});
    nwr["shop"~"^(mall|supermarket|department_store)$"](${bbox});
  );out center geom;`;

  try {
    console.log('[Overpass] Baixando vias arteriais/coletoras e ocupações especiais complementares...');
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'User-Agent': 'hydrant-planning-script/1.0',
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: 'data=' + encodeURIComponent(query),
      signal: AbortSignal.timeout(85000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const majorRoads = [];
    const extraPois = [];
    for (const el of json.elements || []) {
      if (el.type === 'way' && el.tags?.highway && Array.isArray(el.geometry)) {
        majorRoads.push(el);
      } else {
        const lat = el.lat ?? el.center?.lat;
        const lon = el.lon ?? el.center?.lon;
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          extraPois.push({ lat, lng: lon, tags: el.tags || {} });
        }
      }
    }
    const payload = { fetchedAt: new Date().toISOString(), majorRoads, extraPois };
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(OSM_MAJOR_CACHE, JSON.stringify(payload));
    console.log(`[Overpass] Salvo: ${majorRoads.length} vias principais e ${extraPois.length} POIs.`);
    return payload;
  } catch (err) {
    console.warn(`[Overpass] Falha opcional (${err.message}), usando cache urbano local.`);
    return { majorRoads: [], extraPois: [] };
  }
}

// Matriz normativa base por Região Administrativa (ABNT NBR 12218)
const RA_RULE_TABLE = {
  'ÁGUAS CLARAS': { baseRadius: 300, profile: 'Alto adensamento vertical', netunoRa: 'Águas Claras', prefix: 'ACL' },
  'SUDOESTE/OCTOGONAL': { baseRadius: 300, profile: 'Alto adensamento vertical / comercial', netunoRa: 'Sudoeste e Octogonal', prefix: 'SUD' },
  'SIA': { baseRadius: 300, profile: 'Setor industrial e logístico (item 5.10.1)', netunoRa: 'SIA', prefix: 'SIA' },
  'SCIA': { baseRadius: 300, profile: 'Setor industrial (5.10.1) e alta densidade viária', netunoRa: 'Estrutural', prefix: 'STR' },

  'CEILÂNDIA': { baseRadius: 600, profile: '> 20 mil hab. • Adensamento urbano e baixa mobilidade', netunoRa: 'Ceilândia', prefix: 'CEI' },
  'PLANO PILOTO': { baseRadius: 600, profile: '> 20 mil hab. • Verticalização / trânsito intenso (300m nos setores centrais/especiais)', netunoRa: 'Brasília', prefix: 'BSB' },
  'TAGUATINGA': { baseRadius: 600, profile: '> 20 mil hab. • Verticalização e trânsito intenso', netunoRa: 'Taguatinga', prefix: 'TAG' },
  'SAMAMBAIA': { baseRadius: 600, profile: '> 20 mil hab. • Verticalização e adensamento urbano', netunoRa: 'Samambaia', prefix: 'SAM' },
  'PLANALTINA': { baseRadius: 600, profile: '> 20 mil hab. • Malha urbana adensada / vias estreitas no centro', netunoRa: 'Planaltina', prefix: 'PLN' },
  'GAMA': { baseRadius: 600, profile: '> 20 mil hab. • Setores adensados e áreas comerciais/industriais', netunoRa: 'Gama', prefix: 'GAM' },
  'SANTA MARIA': { baseRadius: 600, profile: '> 20 mil hab. • Adensamento urbano e Pólo JK', netunoRa: 'Santa Maria', prefix: 'SMA' },
  'RECANTO DAS EMAS': { baseRadius: 600, profile: '> 20 mil hab. • Adensamento urbano e corredores comerciais', netunoRa: 'Recanto das Emas', prefix: 'REC' },
  'GUARÁ': { baseRadius: 600, profile: '> 20 mil hab. • Verticalização adensada e vias internas estreitas', netunoRa: 'Guará', prefix: 'GUA' },
  'SOBRADINHO II': { baseRadius: 600, profile: '> 20 mil hab. • Parcelamentos adensados e relevo/mobilidade restrita', netunoRa: 'Sobradinho II', prefix: 'SB2' },
  'SÃO SEBASTIÃO': { baseRadius: 600, profile: '> 20 mil hab. • Vias estreitas e baixa mobilidade urbana', netunoRa: 'São Sebastião', prefix: 'SSB' },
  'SOBRADINHO': { baseRadius: 600, profile: '> 20 mil hab. • Quadras urbanas e condomínios em encosta', netunoRa: 'Sobradinho', prefix: 'SOB' },
  'SOL NASCENTE E POR DO SOL': { baseRadius: 600, profile: '> 20 mil hab. • Baixa mobilidade e vias estreitas', netunoRa: 'Sol Nascente/Pôr do Sol', prefix: 'SNP' },
  'VICENTE PIRES': { baseRadius: 600, profile: '> 20 mil hab. • Condomínios adensados e vias estreitas', netunoRa: 'Vicente Pires', prefix: 'VCP' },
  'ITAPOÃ': { baseRadius: 600, profile: '> 20 mil hab. • Alta densidade construtiva e vias estreitas', netunoRa: 'Itapoã', prefix: 'ITP' },
  'ARAPOANGA': { baseRadius: 600, profile: '> 20 mil hab. • Parcelamento adensado e vias estreitas', netunoRa: 'Planaltina', prefix: 'ARA' },
  'ARNIQUEIRA': { baseRadius: 600, profile: '> 20 mil hab. • Condomínios em vias estreitas e adensamento misto', netunoRa: 'Arniqueira', prefix: 'ARN' },
  'RIACHO FUNDO II': { baseRadius: 600, profile: '> 20 mil hab. • Malha urbana adensada', netunoRa: 'Riacho Fundo II', prefix: 'RF2' },
  'RIACHO FUNDO': { baseRadius: 600, profile: '> 20 mil hab. • Adensamento misto e vias locais', netunoRa: 'Riacho Fundo', prefix: 'RIA' },
  'CRUZEIRO': { baseRadius: 600, profile: '> 20 mil hab. • Verticalização adensada (gabarito 3-6 pav.)', netunoRa: 'Cruzeiro', prefix: 'CRU' },
  'NÚCLEO BANDEIRANTE': { baseRadius: 600, profile: '> 20 mil hab. • Comércio adensado e avenidas estreitas', netunoRa: 'Núcleo Bandeirante', prefix: 'NUB' },
  'BRAZLÂNDIA': { baseRadius: 600, profile: '> 20 mil hab. • Núcleo urbano adensado', netunoRa: 'Brazlândia', prefix: 'BRA' },
  'PARANOÁ': { baseRadius: 600, profile: '> 20 mil hab. • Alta densidade habitacional e vias locais estreitas', netunoRa: 'Paranoá', prefix: 'PAR' },
  'VARJÃO': { baseRadius: 600, profile: '< 20 mil hab. (exceção técnica: alta densidade e vias estreitas)', netunoRa: 'Varjão', prefix: 'VAR' },
  'CANDANGOLÂNDIA': { baseRadius: 600, profile: '< 20 mil hab. • Núcleo urbano consolidado contíguo', netunoRa: 'Candangolândia', prefix: 'CAN' },
  'AGUA QUENTE': { baseRadius: 600, profile: '< 20 mil hab. • Expansão urbana adensada (pontos no sistema / 600m)', netunoRa: 'Recanto das Emas', prefix: 'AGQ' },
  '26 DE SETEMBRO': { baseRadius: 600, profile: '< 20 mil hab. • Parcelamento em vias estreitas (pontos no sistema / 600m)', netunoRa: 'Vicente Pires', prefix: 'S26' },

  'LAGO SUL': { baseRadius: 800, profile: '> 20 mil hab. • Unifamiliar horizontalizada e boa fluidez viária', netunoRa: 'Lago Sul', prefix: 'LGS' },
  'LAGO NORTE': { baseRadius: 800, profile: '> 20 mil hab. • Unifamiliar horizontalizada e boa fluidez viária', netunoRa: 'Lago Norte', prefix: 'LGN' },
  'JARDIM BOTÂNICO': { baseRadius: 800, profile: '> 20 mil hab. • Condomínios horizontais unifamiliares', netunoRa: 'Jardim Botânico', prefix: 'JDB' },
  'PARK WAY': { baseRadius: 800, profile: 'Unifamiliar horizontalizada de baixa densidade', netunoRa: 'Park Way', prefix: 'PKW' },
  'PONTE ALTA': { baseRadius: 800, profile: '< 20 mil hab. • Área horizontalizada (pontos no sistema / 800m)', netunoRa: 'Gama', prefix: 'PTA' },
  'FERCAL': { baseRadius: 800, profile: '< 20 mil hab. • Núcleos horizontalizados e polo cimenteiro (300m industrial)', netunoRa: 'Fercal', prefix: 'FRC' }
};

function isValidDfCoord(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -16.15 && lat <= -15.45 && lng >= -48.35 && lng <= -47.25;
}

function isHydrantRemoved(h) {
  if (!h || typeof h !== 'object') return true;
  if (h.flgRemovido === true) return true;
  if (h.classificacao === 'nao_encontrado') return true;
  if (h.origem === 'ATLAS_CAESB_NAO_ENCONTRADO') return true;
  // Mesmo critério de isHidranteRemovido (src/utils/problemUtils.js)
  if (/removido|n[ãa]o encontrado/i.test(`${h.problemasHidrante || ''} ${h.motivoInoperante || ''} ${h.motivoInconsistencia || ''}`)) return true;
  return false;
}

// Spatial grid helper
class SpatialGrid {
  constructor(bucketDeg = 0.005) {
    this.b = bucketDeg;
    this.map = new Map();
  }
  _key(r, c) {
    return `${r},${c}`;
  }
  add(lat, lng, item) {
    const r = Math.floor(lat / this.b);
    const c = Math.floor(lng / this.b);
    const k = this._key(r, c);
    let arr = this.map.get(k);
    if (!arr) {
      arr = [];
      this.map.set(k, arr);
    }
    arr.push(item);
  }
  queryRadius(lat, lng, radiusMeters) {
    const degPad = radiusMeters / 100000;
    const rMin = Math.floor((lat - degPad) / this.b);
    const rMax = Math.floor((lat + degPad) / this.b);
    const cMin = Math.floor((lng - degPad) / this.b);
    const cMax = Math.floor((lng + degPad) / this.b);
    const out = [];
    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        const arr = this.map.get(this._key(r, c));
        if (arr) {
          for (let i = 0; i < arr.length; i++) out.push(arr[i]);
        }
      }
    }
    return out;
  }
}

async function main() {
  const t0 = Date.now();
  console.log('=== MOTOR DE PROJEÇÕES DE NOVOS HIDRANTES (NBR 12218 + CAESB + MALHA VIÁRIA) ===');

  const diag = JSON.parse(fs.readFileSync(BASE_DIAG_FILE, 'utf8'));
  const meshV2 = JSON.parse(fs.readFileSync(MESH_V2_FILE, 'utf8'));
  const rawHydrants = JSON.parse(fs.readFileSync(HYDRANTS_FILE, 'utf8'));
  const prepop = fs.existsSync(PREPOP_FILE) ? JSON.parse(fs.readFileSync(PREPOP_FILE, 'utf8')) : [];
  const osmUrban = JSON.parse(fs.readFileSync(OSM_URBAN_CACHE, 'utf8'));
  const osmMajor = await loadMajorRoadsAndPois();

  // 1. Reconciliar hidrantes existentes (Operantes + Inoperantes + Tipo Atlas CAESB)
  const mutations = await fetchLiveMutations();
  const hydMap = new Map();
  rawHydrants.forEach((h, idx) => {
    const key = String(h._internalId || h.codHidrante || h.nomHidrante || `idx_${idx}`);
    hydMap.set(key, { ...h });
  });
  const deletedKeys = new Set();
  for (const row of mutations) {
    if (row.type === 'delete') {
      const k = typeof row.payload === 'string'
        ? row.payload
        : (row.payload?._internalId || row.payload?.codHidrante || row.payload?.nomHidrante || row.id);
      if (k) deletedKeys.add(String(k));
    } else if ((row.type === 'add' || row.type === 'update') && row.payload) {
      const p = row.payload;
      const k = String(p._internalId || p.codHidrante || p.nomHidrante || row.id);
      let matchedKey = hydMap.has(k) ? k : null;
      if (!matchedKey && (p.codHidrante || p.nomHidrante)) {
        for (const [ek, eh] of hydMap.entries()) {
          if (
            (p.codHidrante && (eh.codHidrante === p.codHidrante || eh.nomHidrante === p.codHidrante)) ||
            (p.nomHidrante && (eh.nomHidrante === p.nomHidrante || eh.codHidrante === p.nomHidrante))
          ) {
            matchedKey = ek;
            break;
          }
        }
      }
      hydMap.set(matchedKey || k, { ...(matchedKey ? hydMap.get(matchedKey) : {}), ...p });
    }
  }

  const allExistingHydrants = [];
  let countOperantes = 0;
  let countInoperantes = 0;
  let countAtlas = 0;

  for (const [k, h] of hydMap.entries()) {
    if (deletedKeys.has(k) || deletedKeys.has(String(h.codHidrante || '')) || deletedKeys.has(String(h.nomHidrante || ''))) {
      continue;
    }
    if (isHydrantRemoved(h)) continue;
    const lat = parseFloat(String(h.numLatitude ?? '').replace(',', '.'));
    const lng = parseFloat(String(h.numLongitude ?? '').replace(',', '.'));
    if (!isValidDfCoord(lat, lng)) continue;

    const isAtlas = h.classificacao === 'nao_cadastrado' || String(h.status || '').toUpperCase().includes('CADASTRADO');
    const isActive = !isAtlas && (h.flgAtivo === true || h.flgAtivo === 'SIM' || h.flgAtivo === 'S' || h.flgAtivo === 1 || h.flgAtivo === '1');
    if (isAtlas) countAtlas++;
    else if (isActive) countOperantes++;
    else countInoperantes++;

    allExistingHydrants.push({
      lat,
      lng,
      code: String(h.nomHidrante || h.codHidrante || k).trim(),
      kind: isAtlas ? 'atlas' : (isActive ? 'operante' : 'inoperante')
    });
  }

  console.log(
    `[Hidrantes] Considerados na cobertura: ${allExistingHydrants.length} ` +
    `(Operantes=${countOperantes}, Inoperantes=${countInoperantes}, Atlas=${countAtlas})`
  );

  // 2. Construir índice espacial de Ocupações Especiais (300m), Setores Industriais (300m) e POIs Notáveis
  const special300Grid = new SpatialGrid(0.004);
  const poiGrid = new SpatialGrid(0.003);

  const SPECIAL_PREPOP_TYPES = new Set([
    'Hospitalar / Saúde',
    'Escolar / Educacional',
    'Depósito / Alto Risco',
    'DEPÓSITOS',
    'Industrial'
  ]);
  // Reunião de público / especiais: só grande porte, patrimônio ou combustível, identificados pelo nome
  const LARGE_VENUE = /museu|memorial|pante[ãa]o|catedral|aeroporto|est[áa]dio|gin[áa]sio|conven[çc]|teatro|shopping|centro cultural|planet[áa]rio|biblioteca|pal[áa]cio|c[âa]mara dos|senado|casa de show|posto (ipiranga|shell)|combust[íi]ve|interna[çc][ãa]o/i;

  let specialTriggerCount = 0;
  let namedPoiCount = 0;

  for (const e of prepop) {
    const lat = parseFloat(e.numLatitude);
    const lng = parseFloat(e.numLongitude);
    if (!isValidDfCoord(lat, lng)) continue;
    const name = String(e.nomeFantasia || e.nomeEstabelecimento || '').trim();
    const ocup = String(e.ocupacao || '').trim();
    const pav = Number(e.qtdPavimentos) || 1;

    const isLargeVenue = (ocup === 'Reunião de Público' || ocup === 'ESPECIAIS') && LARGE_VENUE.test(name);
    if (SPECIAL_PREPOP_TYPES.has(ocup) || isLargeVenue || pav >= 5) {
      const cat = ocup === 'Industrial'
        ? 'Setor Industrial (5.10.1)'
        : pav >= 5 && !SPECIAL_PREPOP_TYPES.has(ocup) && !isLargeVenue
          ? 'Alto Adensamento Vertical'
          : `Ocupação Especial (${ocup || 'Risco Especial'})`;
      special300Grid.add(lat, lng, { lat, lng, label: name || cat, category: cat });
      specialTriggerCount++;
    }
    if (name && name.length >= 3) {
      poiGrid.add(lat, lng, { lat, lng, name, type: ocup || 'Referência CBMDF', weight: 1.25 });
      namedPoiCount++;
    }
  }

  const SPECIAL_OSM_AMENITIES = new Set(['hospital', 'clinic', 'school', 'university', 'college', 'prison']);
  const ringAreaM2 = (geom) => {
    let a = 0;
    for (let i = 0, j = geom.length - 1; i < geom.length; j = i++) {
      a += (geom[j].lon * geom[i].lat - geom[i].lon * geom[j].lat) * M_PER_LAT * M_PER_LNG;
    }
    return Math.abs(a / 2);
  };

  for (const area of osmUrban.areas || []) {
    const tags = area.tags || {};
    const geom = area.geometry;
    if (!Array.isArray(geom) || geom.length === 0) continue;

    // Sample vertices and centroid of polygon
    let sLat = 0, sLng = 0;
    for (let i = 0; i < geom.length; i++) {
      sLat += geom[i].lat;
      sLng += geom[i].lon;
    }
    const cLat = sLat / geom.length;
    const cLng = sLng / geom.length;
    if (!isValidDfCoord(cLat, cLng)) continue;

    const isSpecialAmenity = SPECIAL_OSM_AMENITIES.has(tags.amenity);
    // Comércio só conta como shopping/centro comercial a partir de 1 ha
    const isSpecialLanduse = tags.landuse === 'industrial' || (tags.landuse === 'retail' && ringAreaM2(geom) >= 10000);

    if (isSpecialAmenity || isSpecialLanduse) {
      const cat = tags.landuse === 'industrial'
        ? 'Setor Industrial (5.10.1)'
        : tags.amenity === 'hospital' || tags.amenity === 'clinic'
          ? 'Ocupação Especial (Hospital/Saúde)'
          : tags.amenity === 'school' || tags.amenity === 'university' || tags.amenity === 'college'
            ? 'Ocupação Especial (Escolar/Universidade)'
            : 'Ocupação Especial (Shopping/Comércio)';

      special300Grid.add(cLat, cLng, { lat: cLat, lng: cLng, label: tags.name || cat, category: cat });
      const step = Math.max(1, Math.floor(geom.length / 8));
      for (let i = 0; i < geom.length; i += step) {
        special300Grid.add(geom[i].lat, geom[i].lon, {
          lat: geom[i].lat,
          lng: geom[i].lon,
          label: tags.name || cat,
          category: cat
        });
      }
      specialTriggerCount++;
    }

    if (tags.name && tags.name.length >= 3) {
      poiGrid.add(cLat, cLng, {
        lat: cLat,
        lng: cLng,
        name: tags.name,
        type: tags.amenity || tags.landuse || 'Polo Urbano',
        weight: isSpecialAmenity ? 1.3 : 1.15
      });
      namedPoiCount++;
    }
  }

  for (const p of osmMajor.extraPois || []) {
    const tags = p.tags || {};
    const isSpec =
      tags.amenity === 'prison' ||
      tags.amenity === 'hospital' ||
      tags.amenity === 'clinic' ||
      tags.tourism === 'museum' ||
      tags.shop === 'mall';
    if (isSpec) {
      const cat = tags.amenity === 'prison'
        ? 'Ocupação Especial (Presídio)'
        : tags.tourism === 'museum'
          ? 'Ocupação Especial (Museu/Patrimônio)'
          : tags.shop === 'mall'
            ? 'Ocupação Especial (Shopping)'
            : 'Ocupação Especial';
      special300Grid.add(p.lat, p.lng, { lat: p.lat, lng: p.lng, label: tags.name || cat, category: cat });
      specialTriggerCount++;
    }
    if (tags.name && tags.name.length >= 3) {
      poiGrid.add(p.lat, p.lng, {
        lat: p.lat,
        lng: p.lng,
        name: tags.name,
        type: tags.amenity || tags.tourism || tags.shop || 'Referência',
        weight: 1.25
      });
      namedPoiCount++;
    }
  }

  // 2B. Detectar verticalização real pelos edifícios GDF/OSM (building:levels / height)
  const highVertCells = new Set(); // >= 5 pav ou >= 15m -> 300m
  const medVertCells = new Set();  // >= 3 pav ou >= 10m -> 600m
  const buildingWeight = new Map(); // célula -> soma de pavimentos (pondera a população)
  const { originLat, originLng, latStep, lngStep } = meshV2.meta;

  if (fs.existsSync(OSM_BUILDINGS_CACHE)) {
    console.log('[Verticalização] Analisando gabarito das edificações (cache GDF/OSM)...');
    const bData = JSON.parse(fs.readFileSync(OSM_BUILDINGS_CACHE, 'utf8'));
    const highCounts = new Map();
    const medCounts = new Map();
    for (const b of bData.buildings || []) {
      const lat = b.center?.lat;
      const lng = b.center?.lon;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const levels = parseFloat(b.tags?.['building:levels'] || '0');
      const height = parseFloat(b.tags?.height || '0');
      const r = Math.floor((lat - originLat) / latStep);
      const c = Math.floor((lng - originLng) / lngStep);
      const ck = `${r},${c}`;
      buildingWeight.set(ck, (buildingWeight.get(ck) || 0) + Math.max(1, levels || 0));
      if (levels < 3 && height < 10) continue;

      if (levels >= 5 || height >= 15.5) {
        highCounts.set(ck, (highCounts.get(ck) || 0) + 1);
      } else {
        medCounts.set(ck, (medCounts.get(ck) || 0) + 1);
      }
    }
    for (const [ck, cnt] of highCounts.entries()) {
      if (cnt >= 2) highVertCells.add(ck);
      else medVertCells.add(ck);
    }
    for (const [ck, cnt] of medCounts.entries()) {
      if (cnt >= 2) medVertCells.add(ck);
    }
    console.log(`[Verticalização] Células alto adensamento vertical (300m): ${highVertCells.size} | médio (600m): ${medVertCells.size}`);
  }

  console.log(`[Polos/POIs] Gatilhos especiais 300m: ${specialTriggerCount} | POIs nomeados p/ referência: ${namedPoiCount}`);

  // 3. Classificar cada uma das 110.031 células da malha v2 segundo a NBR 12218 (300m, 600m ou 800m)
  const rawCells = meshV2.cells;
  const totalCells = rawCells.length / 5;
  const cellData = new Array(totalCells);
  const cellRuleChars = new Array(totalCells);
  let ruleCounts = { 300: 0, 600: 0, 800: 0 };

  for (let idx = 0; idx < totalCells; idx++) {
    const base = idx * 5;
    const r = rawCells[base];
    const c = rawCells[base + 1];
    const raIdx = rawCells[base + 2];
    const kind = rawCells[base + 3];
    const flags = rawCells[base + 4];
    const raName = meshV2.raNames[raIdx] || 'PLANO PILOTO';
    const raRule = RA_RULE_TABLE[raName] || { baseRadius: 600 };

    const lat = originLat + (r + 0.5) * latStep;
    const lng = originLng + (c + 0.5) * lngStep;
    const ck = `${r},${c}`;

    let reqRadius = raRule.baseRadius;
    let reason = raRule.profile;

    if (reqRadius > 300) {
      if (highVertCells.has(ck)) {
        reqRadius = 300;
        reason = 'Alto adensamento vertical';
      } else {
        // Verifica vizinhança imediata de verticalização alta (1 célula = 100m) ou ocupação especial <= 240m
        let nearHighVert = false;
        for (let dr = -1; dr <= 1 && !nearHighVert; dr++) {
          for (let dc = -1; dc <= 1 && !nearHighVert; dc++) {
            if (highVertCells.has(`${r + dr},${c + dc}`)) nearHighVert = true;
          }
        }
        if (nearHighVert) {
          reqRadius = 300;
          reason = 'Alto adensamento vertical';
        } else {
          const nearSpecs = special300Grid.queryRadius(lat, lng, 250);
          let bestSpec = null;
          let bestD = 250 * 250;
          for (let s = 0; s < nearSpecs.length; s++) {
            const dSq = distSqFast(lat, lng, nearSpecs[s].lat, nearSpecs[s].lng);
            if (dSq <= bestD) {
              bestD = dSq;
              bestSpec = nearSpecs[s];
            }
          }
          if (bestSpec) {
            reqRadius = 300;
            reason = bestSpec.category;
          } else if (reqRadius === 800 && (medVertCells.has(ck) || kind === 2)) {
            reqRadius = 600;
            reason = 'Verticalização / polo comercial local';
          }
        }
      }
    }

    ruleCounts[reqRadius]++;
    cellRuleChars[idx] = reqRadius === 300 ? '3' : (reqRadius === 600 ? '6' : '8');
    cellData[idx] = {
      idx,
      r,
      c,
      lat,
      lng,
      raIdx,
      raName,
      kind,
      flags,
      reqRadius,
      reason,
      coveredByExisting: false,
      coveredByProjection: false,
      reachableByCaesbPipe: false
    };
  }

  console.log(`[NBR 12218] Células por regra: 300m=${ruleCounts[300]}, 600m=${ruleCounts[600]}, 800m=${ruleCounts[800]}`);

  // 4. Avaliar cobertura atual considerando TODOS os hidrantes existentes (Operantes + Inop. + Atlas)
  const existingGrid = new SpatialGrid(0.006);
  for (const h of allExistingHydrants) existingGrid.add(h.lat, h.lng, h);

  let uncoveredBeforeCount = 0;
  const uncoveredCellGrid = new SpatialGrid(0.006);

  for (let i = 0; i < totalCells; i++) {
    const cell = cellData[i];
    const rSq = cell.reqRadius * cell.reqRadius;
    const nearH = existingGrid.queryRadius(cell.lat, cell.lng, cell.reqRadius + 50);
    let cov = false;
    for (let j = 0; j < nearH.length; j++) {
      if (distSqFast(cell.lat, cell.lng, nearH[j].lat, nearH[j].lng) <= rSq) {
        cov = true;
        break;
      }
    }
    cell.coveredByExisting = cov;
    if (!cov) {
      uncoveredBeforeCount++;
      uncoveredCellGrid.add(cell.lat, cell.lng, cell);
    }
  }

  console.log(
    `[Diagnóstico Base] Células descobertas antes das projeções: ${uncoveredBeforeCount} / ${totalCells} ` +
    `(${((uncoveredBeforeCount / totalCells) * 100).toFixed(1)}%)`
  );

  // 5. Indexar Malha Viária de Trânsito (acesso da viatura ABT + detecção de esquinas e nomes de ruas)
  console.log('[Malha Viária] Indexando vias transitáveis e cruzamentos/esquinas...');
  const roadPointGrid = new SpatialGrid(0.0025);
  const nodeStreets = new Map(); // nodeKey -> { lat, lng, names: Set, count, bestRank }

  const HW_RANK = {
    trunk: 4,
    primary: 4,
    secondary: 4,
    tertiary: 3,
    residential: 2,
    unclassified: 2,
    living_street: 1
  };

  const UNPAVED = /^(unpaved|dirt|ground|earth|gravel|sand|mud|grass|fine_gravel|compacted|clay)$/;

  function indexRoadWay(way) {
    const geom = way.geometry;
    if (!Array.isArray(geom) || geom.length < 2) return;
    const hw = way.tags?.highway || 'residential';
    // Piloto de Ceilândia: estrada de terra e "unclassified" sem nome são acesso rural, não ponto visível
    if (UNPAVED.test(way.tags?.surface || '') || (hw === 'unclassified' && !way.tags?.name && !way.tags?.ref)) return;
    const rank = HW_RANK[hw] || 2;
    const name = String(way.tags?.name || way.tags?.ref || '').trim();
    const lanes = parseInt(way.tags?.lanes || '0', 10) || (rank >= 3 ? 2 : 1);
    const oneway = way.tags?.oneway === 'yes';

    for (let i = 0; i < geom.length; i++) {
      const pt = geom[i];
      roadPointGrid.add(pt.lat, pt.lon, { lat: pt.lat, lng: pt.lon, hw, rank, name, lanes, oneway });

      // Amostra ponto intermediário em segmentos longos (> 45m) para snap preciso
      if (i < geom.length - 1) {
        const nxt = geom[i + 1];
        const segLen = distMetersFast(pt.lat, pt.lon, nxt.lat, nxt.lon);
        if (segLen > 45) {
          const steps = Math.min(8, Math.ceil(segLen / 40));
          for (let s = 1; s < steps; s++) {
            const f = s / steps;
            const mLat = pt.lat + (nxt.lat - pt.lat) * f;
            const mLng = pt.lon + (nxt.lon - pt.lon) * f;
            roadPointGrid.add(mLat, mLng, { lat: mLat, lng: mLng, hw, rank, name, lanes, oneway });
          }
        }
      }

      // Cruzamentos / esquinas (quantizado em ~6m)
      const nk = `${Math.round(pt.lat * 18000)},${Math.round(pt.lon * 18000)}`;
      let nd = nodeStreets.get(nk);
      if (!nd) {
        nd = { lat: pt.lat, lng: pt.lon, ways: 0, names: new Set(), bestRank: rank };
        nodeStreets.set(nk, nd);
      }
      nd.ways++;
      if (name) nd.names.add(name);
      if (rank > nd.bestRank) nd.bestRank = rank;
    }
  }

  for (const w of osmUrban.streets || []) indexRoadWay(w);
  for (const w of osmMajor.majorRoads || []) indexRoadWay(w);

  const cornerGrid = new SpatialGrid(0.0025);
  let cornerCount = 0;
  for (const nd of nodeStreets.values()) {
    if (nd.ways >= 2) {
      cornerGrid.add(nd.lat, nd.lng, {
        lat: nd.lat,
        lng: nd.lng,
        ways: nd.ways,
        names: Array.from(nd.names),
        bestRank: nd.bestRank
      });
      cornerCount++;
    }
  }
  console.log(`[Malha Viária] ${cornerCount.toLocaleString('pt-BR')} esquinas/entroncamentos mapeados.`);

  // 6. Indexar VRPs da CAESB (para alerta hidráulico) e filtrar Rede de Distribuição CAESB (DN > 75 mm)
  const vrpGrid = new SpatialGrid(0.004);
  if (fs.existsSync(VRP_FILE)) {
    const vrpGeo = JSON.parse(fs.readFileSync(VRP_FILE, 'utf8'));
    for (const f of vrpGeo.features || []) {
      const coords = f.geometry?.coordinates;
      if (Array.isArray(coords) && coords.length >= 2) {
        vrpGrid.add(coords[1], coords[0], { lat: coords[1], lng: coords[0] });
      }
    }
  }

  console.log('[Rede CAESB] Lendo caesb_rede_distribuicao.geojson e filtrando DN > 75 mm...');
  const pipesGeo = JSON.parse(fs.readFileSync(PIPES_FILE, 'utf8'));

  // Hash de deduplicação de candidatos (~40m x 40m) guardando sempre o candidato com melhor tubulação/esquina
  const candidateBuckets = new Map();
  let eligiblePipesCount = 0;
  let pipesGe150Count = 0;

  // Também marcamos quais células descobertas possuem rede CAESB DN > 75 mm alcançável
  const pipePointGrid = new SpatialGrid(0.006);
  const smallPipeGrid = new SpatialGrid(0.003);

  for (const feat of pipesGeo.features || []) {
    const props = feat.properties || {};
    const diam = Number(props.diameter) || 0;
    const coords = feat.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    if (diam <= 75) { // Regra estrita: DN > 75 mm; a rede fina só indica onde basta ampliar o diâmetro
      for (const [lng, lat] of coords) if (isValidDfCoord(lat, lng)) smallPipeGrid.add(lat, lng, { lat, lng });
      continue;
    }

    eligiblePipesCount++;
    if (diam >= 150) pipesGe150Count++;

    const mat = String(props.material || 'N/I').trim();
    const oid = props.OBJECTID || null;

    // Extrai pontos candidatos ao longo do trecho (vértices + interpolação a cada ~55m)
    const samplePts = [];
    for (let i = 0; i < coords.length; i++) {
      const lng = coords[i][0];
      const lat = coords[i][1];
      if (!isValidDfCoord(lat, lng)) continue;
      samplePts.push([lat, lng]);
      if (i < coords.length - 1) {
        const nLng = coords[i + 1][0];
        const nLat = coords[i + 1][1];
        if (isValidDfCoord(nLat, nLng)) {
          const len = distMetersFast(lat, lng, nLat, nLng);
          if (len > 55) {
            const steps = Math.min(10, Math.ceil(len / 55));
            for (let s = 1; s < steps; s++) {
              const f = s / steps;
              samplePts.push([lat + (nLat - lat) * f, lng + (nLng - lng) * f]);
            }
          }
        }
      }
    }

    for (let p = 0; p < samplePts.length; p++) {
      const [lat, lng] = samplePts[p];
      pipePointGrid.add(lat, lng, { lat, lng, diam });

      // Só gera candidato de projeção se houver alguma célula descoberta num raio de até 820m
      const nearUncov = uncoveredCellGrid.queryRadius(lat, lng, 820);
      if (nearUncov.length === 0) continue;

      // Não projetar colado (< 185m) a um hidrante existente (Operante, Inoperante ou Atlas)
      const nearExist = existingGrid.queryRadius(lat, lng, 195);
      let tooCloseToExisting = false;
      for (let e = 0; e < nearExist.length; e++) {
        if (distSqFast(lat, lng, nearExist[e].lat, nearExist[e].lng) < 185 * 185) {
          tooCloseToExisting = true;
          break;
        }
      }
      if (tooCloseToExisting) continue;

      // Verifica acesso viário da viatura do CBMDF (<= 28m de via pública transitável)
      const nearRoads = roadPointGrid.queryRadius(lat, lng, 32);
      if (nearRoads.length === 0) continue;
      let bestRoad = null;
      let bestRoadDistSq = 28 * 28;
      const nearbyStreetNames = new Set();
      for (let r = 0; r < nearRoads.length; r++) {
        const rd = nearRoads[r];
        const dSq = distSqFast(lat, lng, rd.lat, rd.lng);
        if (dSq <= 30 * 30 && rd.name) nearbyStreetNames.add(rd.name);
        if (dSq <= bestRoadDistSq) {
          if (!bestRoad || rd.rank > bestRoad.rank || (rd.rank === bestRoad.rank && dSq < bestRoadDistSq)) {
            bestRoad = rd;
            bestRoadDistSq = dSq;
          }
        }
      }
      if (!bestRoad) continue;

      // Verifica se está em esquina/entroncamento (<= 25m)
      const nearCorners = cornerGrid.queryRadius(lat, lng, 26);
      let bestCorner = null;
      let bestCornerDSq = 25 * 25;
      for (let c = 0; c < nearCorners.length; c++) {
        const cn = nearCorners[c];
        const dSq = distSqFast(lat, lng, cn.lat, cn.lng);
        if (dSq <= bestCornerDSq) {
          bestCornerDSq = dSq;
          bestCorner = cn;
        }
        for (const nm of cn.names) {
          if (dSq <= 32 * 32) nearbyStreetNames.add(nm);
        }
      }

      // Calcula score intrínseco estático (hidráulico + viário + esquina) para manter o melhor ponto no bucket 40m
      let hydraulicMult = 1.0;
      if (diam >= 150) hydraulicMult = 1.38 + Math.min(0.10, (diam - 150) / 3000);
      else if (diam >= 100) hydraulicMult = 1.14;
      if (mat === 'FF' || mat === 'PEAD' || mat === 'PVC DEFOFO' || mat === 'ACO') {
        hydraulicMult += 0.04;
      }

      let roadMult = 1.0;
      if (bestRoad.rank >= 4) roadMult = 1.24; // arterial
      else if (bestRoad.rank === 3) roadMult = 1.18; // coletora
      else if (bestRoad.rank === 2) roadMult = bestRoad.lanes >= 2 ? 1.08 : 1.0;
      else roadMult = 0.78; // living_street (via estreita compartilhada)

      const cornerMult = bestCorner ? (bestCorner.names.length >= 2 ? 1.28 : 1.18) : 1.0;
      const staticScore = hydraulicMult * roadMult * cornerMult;

      const bk = `${Math.floor(lat / 0.00038)},${Math.floor(lng / 0.00039)}`;
      const prev = candidateBuckets.get(bk);
      if (!prev || staticScore > prev.staticScore || (staticScore === prev.staticScore && diam > prev.pipeDiameter)) {
        candidateBuckets.set(bk, {
          lat: +lat.toFixed(6),
          lng: +lng.toFixed(6),
          pipeDiameter: diam,
          pipeMaterial: mat,
          pipeObjectId: oid,
          roadRank: bestRoad.rank,
          roadHw: bestRoad.hw,
          roadName: bestRoad.name || '',
          streetNames: Array.from(nearbyStreetNames).slice(0, 3),
          isCorner: !!bestCorner,
          staticScore
        });
      }
    }
  }

  // Marca alcançabilidade por rede CAESB DN > 75 mm em todas as células (para identificar déficit estrutural sem rede)
  // '2' = rede DN > 75 mm dentro do raio; '1' = só rede fina a <= 150 m (ampliar); '0' = sem rede (estender)
  const cellNetChars = new Array(totalCells);
  let uncovWithCaesbPipe = 0;
  let uncovWithoutCaesbPipe = 0;
  for (let i = 0; i < totalCells; i++) {
    const cell = cellData[i];
    const rSq = cell.reqRadius * cell.reqRadius;
    const nearPipes = pipePointGrid.queryRadius(cell.lat, cell.lng, cell.reqRadius + 30);
    let reachable = false;
    for (let j = 0; j < nearPipes.length; j++) {
      if (distSqFast(cell.lat, cell.lng, nearPipes[j].lat, nearPipes[j].lng) <= rSq) {
        reachable = true;
        break;
      }
    }
    cell.reachableByCaesbPipe = reachable;
    cellNetChars[i] = reachable ? '2'
      : smallPipeGrid.queryRadius(cell.lat, cell.lng, 160).some((p) => distSqFast(cell.lat, cell.lng, p.lat, p.lng) <= 150 * 150) ? '1' : '0';
    if (!cell.coveredByExisting) {
      if (reachable) uncovWithCaesbPipe++;
      else uncovWithoutCaesbPipe++;
    }
  }

  console.log(
    `[Rede CAESB] Trechos DN > 75mm: ${eligiblePipesCount} (DN >= 150mm: ${pipesGe150Count}) | ` +
    `Candidatos viários únicos: ${candidateBuckets.size}`
  );
  console.log(
    `[Viabilidade] Células descobertas COM rede CAESB DN > 75mm no raio: ${uncovWithCaesbPipe} | ` +
    `SEM rede compatível (déficit estrutural): ${uncovWithoutCaesbPipe}`
  );

  // 7. Pré-computar para cada candidato: POI memorável mais próximo + lista de células descobertas que ele cobre
  const candidates = [];
  for (const cand of candidateBuckets.values()) {
    // Busca células descobertas até 800m
    const nearUncov = uncoveredCellGrid.queryRadius(cand.lat, cand.lng, 810);
    const coveredIndices = [];
    for (let i = 0; i < nearUncov.length; i++) {
      const cell = nearUncov[i];
      const dSq = distSqFast(cand.lat, cand.lng, cell.lat, cell.lng);
      // Regra euclidiana híbrida NBR 12218: a célula 'cell' é coberta se dist(cand, cell) <= cell.reqRadius
      if (dSq <= cell.reqRadius * cell.reqRadius) {
        coveredIndices.push(cell.idx);
      }
    }
    if (coveredIndices.length === 0) continue;

    // Busca POI notável mais próximo (até 140m para bônus visual/memorização, até 260m para referência textual)
    const nearPois = poiGrid.queryRadius(cand.lat, cand.lng, 270);
    let bestPoi = null;
    let bestPoiDist = Infinity;
    for (let i = 0; i < nearPois.length; i++) {
      const d = distMetersFast(cand.lat, cand.lng, nearPois[i].lat, nearPois[i].lng);
      if (d <= 260 && d < bestPoiDist) {
        bestPoiDist = d;
        bestPoi = nearPois[i];
      }
    }

    let poiMult = 1.0;
    if (bestPoi && bestPoiDist <= 90) poiMult = 1.22;
    else if (bestPoi && bestPoiDist <= 160) poiMult = 1.10;

    cand.totalTacticalMult = cand.staticScore * poiMult;
    cand.bestPoi = bestPoi ? { name: bestPoi.name, type: bestPoi.type, distMeters: Math.round(bestPoiDist) } : null;
    cand.coveredIndices = coveredIndices;
    candidates.push(cand);
  }

  console.log(`[Otimizador] Rodando Greedy Set Cover sobre ${candidates.length} candidatos qualificados...`);

  // 8. Indexar setores da IDE/DF para enriquecer nome de bairro/setor e estimativa populacional por célula
  const sectors = diag.sectors || [];
  // População por célula: setor censitário quando conhecido, senão o restante da RA; sempre
  // distribuída pelos pavimentos das edificações, de modo que a soma bate com o censo.
  for (const cell of cellData) { cell.pop = 0; cell.weight = cell.kind === 2 ? 0 : (buildingWeight.get(`${cell.r},${cell.c}`) || 0); }
  function spreadPop(cells, pop) {
    if (!cells.length || !(pop > 0)) return;
    const sum = cells.reduce((s, c) => s + c.weight, 0);
    for (const c of cells) c.pop += sum > 0 ? (pop * c.weight) / sum : pop / cells.length;
  }
  function inRing(lat, lng, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > lng) !== (yj > lng) && lat < ((xj - xi) * (lng - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const cellsBySector = new Map();
  const restByRa = {};
  for (const cell of cellData) {
    const sec = cell.kind === 0 && sectors.find((s) =>
      cell.lat >= s.bbox[0] && cell.lat <= s.bbox[2] && cell.lng >= s.bbox[1] && cell.lng <= s.bbox[3] && inRing(cell.lat, cell.lng, s.rings[0]));
    if (sec) {
      if (!cellsBySector.has(sec)) cellsBySector.set(sec, []);
      cellsBySector.get(sec).push(cell);
    } else {
      (restByRa[cell.raName] ??= []).push(cell);
    }
  }
  const sectorPopByRa = {};
  for (const [sec, cells] of cellsBySector) {
    spreadPop(cells, sec.pop);
    sectorPopByRa[sec.ra] = (sectorPopByRa[sec.ra] || 0) + sec.pop;
  }
  for (const r of diag.ras || []) spreadPop(restByRa[r.name] || [], (r.popUrbana || 0) - (sectorPopByRa[r.name] || 0));

  // Arredonda com transporte do resto para preservar o total
  const cellPop = new Array(totalCells);
  let carry = 0;
  for (let i = 0; i < totalCells; i++) {
    carry += cellData[i].pop;
    cellPop[i] = Math.round(carry);
    carry -= cellPop[i];
  }
  const popSum = cellPop.reduce((a, b) => a + b, 0);
  const popCenso = (diag.ras || []).reduce((a, r) => a + (r.popUrbana || 0), 0);
  console.log(`[População] Distribuída nas células: ${popSum} de ${popCenso} hab.`);
  if (Math.abs(popSum - popCenso) > popCenso * 0.01) throw new Error('População distribuída não bate com o censo (> 1%).');

  function findLocalityRefName(lat, lng, raName) {
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < sectors.length; i++) {
      const s = sectors[i];
      if (s.ra !== raName || !s.center) continue;
      const d = distMetersFast(lat, lng, s.center[0], s.center[1]);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best && bestD <= 1800 ? best.refName : raName;
  }

  // 9. Loop Iterativo Greedy Set Cover (Máxima Cobertura com Mínimo de Hidrantes e Espaçamento Tático)
  const selectedProjections = [];
  const selectedGrid = new SpatialGrid(0.006);

  while (true) {
    let bestCand = null;
    let bestScore = 0;
    let bestGainCells = 0;
    let bestGain300 = 0;
    let bestGain600 = 0;

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      if (cand._disabled) continue;

      let weightedGain = 0;
      let rawGain = 0;
      let g300 = 0;
      let g600 = 0;
      let popGain = 0;

      const idxs = cand.coveredIndices;
      for (let j = 0; j < idxs.length; j++) {
        const cell = cellData[idxs[j]];
        if (cell.coveredByExisting || cell.coveredByProjection) continue;
        rawGain++;
        popGain += cell.pop;
        if (cell.reqRadius === 300) {
          weightedGain += 4.2;
          g300++;
        } else if (cell.reqRadius === 600) {
          weightedGain += 2.0;
          g600++;
        } else {
          weightedGain += 1.15;
        }
      }

      // Descarta fragmentos residuais isolados de borda (< 2 células = < 0.02 km²), exceto ocupação especial 300m (>= 2 células ou polo crítico)
      // e pontos que não protegem moradores (< 10 hab.) nem ocupação especial
      if (rawGain < 2 || (popGain < 10 && g300 < 2)) {
        cand._disabled = true;
        continue;
      }

      // Verifica espaçamento mínimo contra projeções já escolhidas (evita agrupar hidrantes projetados)
      const governingRadius = g300 >= 2 ? 300 : (g600 >= 2 ? 600 : 800);
      const minSpacing = governingRadius === 300 ? 250 : (governingRadius === 600 ? 460 : 620);
      const nearProj = selectedGrid.queryRadius(cand.lat, cand.lng, minSpacing + 20);
      let tooClose = false;
      for (let p = 0; p < nearProj.length; p++) {
        if (distSqFast(cand.lat, cand.lng, nearProj[p].lat, nearProj[p].lng) < minSpacing * minSpacing) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const score = weightedGain * cand.totalTacticalMult;
      if (score > bestScore) {
        bestScore = score;
        bestCand = cand;
        bestGainCells = rawGain;
        bestGain300 = g300;
        bestGain600 = g600;
      }
    }

    if (!bestCand) break;

    // Marca células cobertas por esta nova projeção
    const raVotes = new Map();
    const reason300Votes = new Map();
    let estPopGain = 0;
    for (const cIdx of bestCand.coveredIndices) {
      const cell = cellData[cIdx];
      if (!cell.coveredByExisting && !cell.coveredByProjection) {
        cell.coveredByProjection = true;
        estPopGain += cell.pop;
        raVotes.set(cell.raName, (raVotes.get(cell.raName) || 0) + 1);
        if (cell.reqRadius === 300) {
          reason300Votes.set(cell.reason, (reason300Votes.get(cell.reason) || 0) + 1);
        }
      }
    }

    // Determina RA predominante da projeção
    let projRa = 'CEILÂNDIA';
    let maxVotes = -1;
    for (const [rn, v] of raVotes.entries()) {
      if (v > maxVotes) {
        maxVotes = v;
        projRa = rn;
      }
    }

    // Determina raio normativo regente e prioridade (P1, P2, P3)
    const raInfo = RA_RULE_TABLE[projRa] || { baseRadius: 600, profile: 'Urbano NBR 12218', netunoRa: projRa, prefix: 'DFH' };
    let topReason300 = 'Ocupação Especial / Alto Adensamento (300m)';
    let maxR300 = -1;
    for (const [rsn, v] of reason300Votes.entries()) {
      if (v > maxR300) {
        maxR300 = v;
        topReason300 = rsn;
      }
    }

    let normativeRadius = raInfo.baseRadius;
    if (bestGain300 >= Math.max(3, Math.round(bestGainCells * 0.35)) || raInfo.baseRadius === 300) {
      normativeRadius = 300;
    } else if (bestGain600 >= Math.max(2, Math.round((bestGainCells - bestGain300) * 0.35)) || raInfo.baseRadius === 600) {
      normativeRadius = 600;
    } else {
      normativeRadius = 800;
    }

    const ruleCategory =
      normativeRadius === 300
        ? topReason300
        : normativeRadius === 600
          ? 'Verticalização / Baixa Mobilidade (600m)'
          : 'Urbano Horizontalizado (800m)';

    let priority = 'P2';
    if (normativeRadius === 300 || bestGain300 >= 3 || estPopGain >= 1400) {
      priority = 'P1';
    } else if (normativeRadius === 600 || bestGain300 >= 1 || estPopGain >= 450) {
      priority = 'P2';
    } else {
      priority = 'P3';
    }

    // Verifica proximidade de VRP (<= 120m)
    const nearVrps = vrpGrid.queryRadius(bestCand.lat, bestCand.lng, 130);
    let nearVrp = false;
    for (let v = 0; v < nearVrps.length; v++) {
      if (distSqFast(bestCand.lat, bestCand.lng, nearVrps[v].lat, nearVrps[v].lng) <= 120 * 120) {
        nearVrp = true;
        break;
      }
    }

    // Monta endereço e ponto de referência fáceis de visualizar e lembrar pela população e guarnição
    const neighborhood = findLocalityRefName(bestCand.lat, bestCand.lng, projRa);
    const stNames = bestCand.streetNames.filter(Boolean);
    let address = '';
    if (stNames.length >= 2) {
      address = `Esq. ${stNames[0]} c/ ${stNames[1]} — ${neighborhood}`;
    } else if (stNames.length === 1) {
      address = `${bestCand.isCorner ? 'Esquina em ' : ''}${stNames[0]} — ${neighborhood}`;
    } else {
      address = `${bestCand.isCorner ? 'Esquina viária em ' : 'Via pública em '}${neighborhood}`;
    }

    const roadTypeLabel =
      bestCand.roadRank >= 4
        ? 'Via Arterial (acesso amplo ABT)'
        : bestCand.roadRank === 3
          ? 'Via Coletora (acesso fácil ABT)'
          : bestCand.isCorner
            ? 'Esquina de Via Local'
            : 'Via Local Transitável';

    const refParts = [];
    if (bestCand.isCorner) refParts.push('Esquina / Cruzamento visível');
    if (bestCand.bestPoi) {
      refParts.push(`Próx. ${bestCand.bestPoi.name} (${bestCand.bestPoi.distMeters}m)`);
    } else {
      refParts.push(roadTypeLabel);
    }
    refParts.push(`Rede CAESB DN ${bestCand.pipeDiameter}mm (${bestCand.pipeMaterial})`);

    const selectedCandObj = {
      ra: projRa,
      netunoRa: raInfo.netunoRa,
      prefix: raInfo.prefix,
      lat: bestCand.lat,
      lng: bestCand.lng,
      normativeRadius,
      ruleCategory,
      priority,
      pipeDiameter: bestCand.pipeDiameter,
      pipeMaterial: bestCand.pipeMaterial,
      pipeObjectId: bestCand.pipeObjectId,
      nearVrp,
      address,
      reference: refParts.join(' • '),
      poiName: bestCand.bestPoi?.name || '',
      poiDistMeters: bestCand.bestPoi?.distMeters ?? null,
      roadType: roadTypeLabel,
      isCorner: bestCand.isCorner,
      coveredCellsGain: bestGainCells,
      origin: 'AUTO_NBR12218',
      notes:
        `Projeção NBR 12218 (raio ${normativeRadius}m • ${ruleCategory}` +
        `${bestGain300 > 0 && normativeRadius > 300 ? ` + protege polo especial a <=300m` : ''}). ` +
        `Rede CAESB existente DN ${bestCand.pipeDiameter}mm (${bestCand.pipeMaterial})` +
        `${bestCand.pipeObjectId ? `, OID ${bestCand.pipeObjectId}` : ''}` +
        `${nearVrp ? ' [Atenção: VRP a <= 120m — validar pressão com CAESB]' : ''}.`
    };

    selectedProjections.push(selectedCandObj);
    selectedGrid.add(bestCand.lat, bestCand.lng, bestCand);
    bestCand._disabled = true;
  }

  // Ordena projeções por RA e por prioridade/ganho e gera códigos sequenciais mnemônicos (ex.: PRJ-CEI-001)
  const PRIO_ORDER = { P1: 1, P2: 2, P3: 3 };
  selectedProjections.sort((a, b) => {
    if (a.ra !== b.ra) return a.ra.localeCompare(b.ra, 'pt-BR');
    const pa = PRIO_ORDER[a.priority] || 9;
    const pb = PRIO_ORDER[b.priority] || 9;
    if (pa !== pb) return pa - pb;
    return b.coveredCellsGain - a.coveredCellsGain;
  });

  const seqByPrefix = {};
  for (const p of selectedProjections) {
    delete p.coveredCellsGain; // área e população são calculadas ao vivo em src/utils/projectionCoverage.js
    const pfx = p.prefix || 'DFH';
    seqByPrefix[pfx] = (seqByPrefix[pfx] || 0) + 1;
    const seqStr = String(seqByPrefix[pfx]).padStart(3, '0');
    // Id pela posição: as edições dos gestores continuam no ponto certo se o motor rodar de novo
    p.id = `proj_${Math.round(-p.lat * 1e6)}_${Math.round(-p.lng * 1e6)}`;
    p.code = `PRJ-${pfx}-${seqStr}`;
  }

  // 10. Consolidar estatísticas Antes x Depois por Região Administrativa (37 RAs)
  const raStatsMap = {};
  for (const r of diag.ras || []) {
    const rule = RA_RULE_TABLE[r.name] || { baseRadius: 600, profile: 'Urbano NBR 12218', netunoRa: r.name, prefix: 'DFH' };
    raStatsMap[r.name] = {
      ra: r.name,
      netunoRa: rule.netunoRa,
      prefix: rule.prefix,
      popUrbana: r.popUrbana || 0,
      baseRadius: rule.baseRadius,
      profile: rule.profile,
      totalCells: 0,
      pipedCells: 0,
      cells300: 0,
      cells600: 0,
      cells800: 0,
      uncoveredBeforeCells: 0,
      uncoveredPipedBeforeCells: 0,
      uncoveredAfterCells: 0,
      uncoveredPipedAfterCells: 0,
      structuralNoPipeCells: 0,
      projectionsCount: 0,
      p1Count: 0,
      p2Count: 0,
      p3Count: 0,
      dn150PlusCount: 0
    };
  }

  let uncoveredAfterCount = 0;
  let totalPipedCells = 0;
  let uncoveredPipedAfterCount = 0;
  for (let i = 0; i < totalCells; i++) {
    const cell = cellData[i];
    const st = raStatsMap[cell.raName];
    if (cell.reachableByCaesbPipe) totalPipedCells++;
    if (st) {
      st.totalCells++;
      if (cell.reachableByCaesbPipe) st.pipedCells++;
      if (cell.reqRadius === 300) st.cells300++;
      else if (cell.reqRadius === 600) st.cells600++;
      else st.cells800++;
    }
    if (!cell.coveredByExisting) {
      if (st) {
        st.uncoveredBeforeCells++;
        if (cell.reachableByCaesbPipe) st.uncoveredPipedBeforeCells++;
      }
      if (!cell.coveredByProjection) {
        uncoveredAfterCount++;
        if (cell.reachableByCaesbPipe) uncoveredPipedAfterCount++;
        if (st) {
          st.uncoveredAfterCells++;
          if (cell.reachableByCaesbPipe) st.uncoveredPipedAfterCells++;
          else st.structuralNoPipeCells++;
        }
      }
    }
  }

  for (const p of selectedProjections) {
    const st = raStatsMap[p.ra];
    if (!st) continue;
    st.projectionsCount++;
    if (p.priority === 'P1') st.p1Count++;
    else if (p.priority === 'P2') st.p2Count++;
    else st.p3Count++;
    if (p.pipeDiameter >= 150) st.dn150PlusCount++;
  }

  const raRulesSummary = Object.values(raStatsMap)
    .map((st) => ({
      ...st,
      pctCoveredBefore: st.totalCells > 0 ? +(((st.totalCells - st.uncoveredBeforeCells) / st.totalCells) * 100).toFixed(1) : 100,
      pctCoveredAfter: st.totalCells > 0 ? +(((st.totalCells - st.uncoveredAfterCells) / st.totalCells) * 100).toFixed(1) : 100,
      pctPipedCoveredBefore: st.pipedCells > 0 ? +(((st.pipedCells - st.uncoveredPipedBeforeCells) / st.pipedCells) * 100).toFixed(1) : 100,
      pctPipedCoveredAfter: st.pipedCells > 0 ? +(((st.pipedCells - st.uncoveredPipedAfterCells) / st.pipedCells) * 100).toFixed(1) : 100
    }))
    .sort((a, b) => b.projectionsCount - a.projectionsCount || b.uncoveredBeforeCells - a.uncoveredBeforeCells);

  const p1Total = selectedProjections.filter((p) => p.priority === 'P1').length;
  const p2Total = selectedProjections.filter((p) => p.priority === 'P2').length;
  const p3Total = selectedProjections.filter((p) => p.priority === 'P3').length;
  const dn150Total = selectedProjections.filter((p) => p.pipeDiameter >= 150).length;
  const cornerTotal = selectedProjections.filter((p) => p.isCorner).length;

  const output = {
    meta: {
      version: 1,
      generatedAt: new Date().toISOString(),
      elapsedSeconds: +((Date.now() - t0) / 1000).toFixed(1),
      normativeStandard: 'ABNT NBR 12218 (Híbrido 300m / 600m / 800m • Distância Euclidiana)',
      minPipeDiameterMm: 75,
      preferredPipeDiameterMm: 150,
      eligibleCaesbPipesGt75: eligiblePipesCount,
      eligibleCaesbPipesGe150: pipesGe150Count,
      existingHydrantsConsidered: {
        total: allExistingHydrants.length,
        operantes: countOperantes,
        inoperantes: countInoperantes,
        atlas: countAtlas
      },
      meshSummary: {
        totalCells,
        totalPipedCells,
        cells300: ruleCounts[300],
        cells600: ruleCounts[600],
        cells800: ruleCounts[800],
        uncoveredBeforeCells: uncoveredBeforeCount,
        uncoveredBeforeWithPipeCells: uncovWithCaesbPipe,
        structuralDeficitNoPipeCells: uncovWithoutCaesbPipe,
        uncoveredAfterCells: uncoveredAfterCount,
        uncoveredPipedAfterCells: uncoveredPipedAfterCount,
        pctCoveredBefore: +(((totalCells - uncoveredBeforeCount) / totalCells) * 100).toFixed(1),
        pctCoveredAfter: +(((totalCells - uncoveredAfterCount) / totalCells) * 100).toFixed(1),
        pctPipedCoveredBefore: totalPipedCells > 0 ? +(((totalPipedCells - uncovWithCaesbPipe) / totalPipedCells) * 100).toFixed(1) : 100,
        pctPipedCoveredAfter: totalPipedCells > 0 ? +(((totalPipedCells - uncoveredPipedAfterCount) / totalPipedCells) * 100).toFixed(1) : 100
      },
      projectionsSummary: {
        total: selectedProjections.length,
        p1: p1Total,
        p2: p2Total,
        p3: p3Total,
        onPipeGe150mm: dn150Total,
        onPipe76To149mm: selectedProjections.length - dn150Total,
        onCorners: cornerTotal
      }
    },
    raRules: raRulesSummary,
    // Compact 1-to-1 arrays/strings aligned with diagnostico_malha_v2.json cells (length = 110031)
    cellRuleCodes: cellRuleChars.join(''),
    cellNet: cellNetChars.join(''),
    cellPop,
    projections: selectedProjections
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(output));
  const sizeKb = (fs.statSync(OUT_FILE).size / 1024).toFixed(1);

  console.log('\n================ RESUMO FINAL DAS PROJEÇÕES ================');
  console.log(`Arquivo gerado: ${OUT_FILE} (${sizeKb} KB)`);
  console.log(`Total de Novos Hidrantes Projetados: ${selectedProjections.length}`);
  console.log(`  - Prioridade P1 (Crítica / 300m / Alta Pop.): ${p1Total}`);
  console.log(`  - Prioridade P2 (Alta / 600m Urbano):         ${p2Total}`);
  console.log(`  - Prioridade P3 (Complementar / 800m):        ${p3Total}`);
  console.log(`  - Em Rede CAESB DN >= 150 mm:                 ${dn150Total} (${((dn150Total / Math.max(1, selectedProjections.length)) * 100).toFixed(1)}%)`);
  console.log(`  - Em Rede CAESB 75 < DN < 150 mm:             ${selectedProjections.length - dn150Total}`);
  console.log(`  - Posicionados em Esquinas/Cruzamentos:       ${cornerTotal} (${((cornerTotal / Math.max(1, selectedProjections.length)) * 100).toFixed(1)}%)`);
  console.log(
    `Cobertura Urbana DF (NBR 12218): Antes = ${output.meta.meshSummary.pctCoveredBefore}% -> ` +
    `Depois = ${output.meta.meshSummary.pctCoveredAfter}% ` +
    `(Déficit residual s/ rede CAESB > 75mm: ${uncovWithoutCaesbPipe} células = ${(uncovWithoutCaesbPipe * 0.01).toFixed(1)} km²)`
  );
  console.log('\nTop 12 RAs com mais projeções:');
  for (const r of raRulesSummary.slice(0, 12)) {
    console.log(
      `  - ${r.ra.padEnd(26)} | Base ${r.baseRadius}m | Proj: ${String(r.projectionsCount).padStart(3)} ` +
      `(P1:${r.p1Count} P2:${r.p2Count} P3:${r.p3Count}) | Cob: ${r.pctCoveredBefore}% -> ${r.pctCoveredAfter}%`
    );
  }
}

main().catch((err) => {
  console.error('[ERRO FATAL]', err);
  process.exit(1);
});
