/**
 * Gerador do Motor de Diagnóstico v2 (Malha Urbana Fina 100m x 100m)
 *
 * Corrige as 3 lacunas do motor v1 (baseado apenas em setores urbanos IBGE inteiros):
 * 1. Discretização em grade 100m x 100m (elimina falso-positivo de cobertura quando 1 hidrante
 *    toca apenas a borda de um setor grande como Taquari, Mansões de Sobradinho, Contagem, Park Way).
 * 2. Inclusão de manchas urbanas/condomínios consolidados via OpenStreetMap (mesmo quando
 *    classificados como rurais ou em regularização no IBGE: Privê Lago Norte, La Font,
 *    Quintas Amanhecer III, Bica do Der, SMDB).
 * 3. Inclusão de polos não-residenciais/institucionais/comerciais/lazer (UnB, SCES, etc.).
 *
 * Uso: node scripts/build_coverage_v2.cjs
 */

const fs = require('fs');
const path = require('path');

const CACHE_DIR = path.join(__dirname, '..', '.sniper_estado');
const OSM_CACHE_FILE = path.join(CACHE_DIR, 'osm_df_urban_v2_cache.json');
const OSM_BUILDINGS_CACHE = path.join(CACHE_DIR, 'osm_df_buildings_v2_cache.json');
const BASE_DIAG_FILE = path.join(__dirname, '..', 'public', 'data', 'diagnostico_cobertura_df.json');
const HYDRANTS_FILE = path.join(__dirname, '..', 'public', 'hidrantes_df_oficial.json');
const OUT_FILE = path.join(__dirname, '..', 'public', 'data', 'diagnostico_malha_v2.json');

// Grade ~100m x 100m no DF (-15.79°)
const ORIGIN_LAT = -16.06;
const ORIGIN_LNG = -48.29;
const MAX_LAT = -15.49;
const MAX_LNG = -47.30;
const LAT_STEP = 0.000904; // ~100m em latitude
const LNG_STEP = 0.000934; // ~100m em longitude a -15.8°

function toCell(lat, lng) {
  return [
    Math.floor((lat - ORIGIN_LAT) / LAT_STEP),
    Math.floor((lng - ORIGIN_LNG) / LNG_STEP)
  ];
}

function cellCenter(row, col) {
  return [
    +(ORIGIN_LAT + (row + 0.5) * LAT_STEP).toFixed(5),
    +(ORIGIN_LNG + (col + 0.5) * LNG_STEP).toFixed(5)
  ];
}

function cellKey(row, col) {
  return `${row},${col}`;
}

function pointInRing(lat, lng, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = ((yi > lng) !== (yj > lng)) &&
      (lat < (xj - xi) * (lng - yi) / (yj - yi + 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInBBox(lat, lng, bbox) {
  return lat >= bbox[0] && lat <= bbox[2] && lng >= bbox[1] && lng <= bbox[3];
}

function distMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fetchOverpass(query, label) {
  console.log(`[Overpass] Consultando: ${label}...`);
  const t0 = Date.now();
  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: {
      'User-Agent': 'Netuno-CBMDF-Diagnostico/2.0',
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: 'data=' + encodeURIComponent(query),
    signal: AbortSignal.timeout(120000)
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Overpass HTTP ${res.status}: ${txt.slice(0, 200)}`);
  }
  const data = await res.json();
  console.log(`[Overpass] ${label}: ${data.elements?.length || 0} elementos em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return data.elements || [];
}

async function loadOsmData() {
  let base;
  const bbox = `${ORIGIN_LAT},${ORIGIN_LNG},${MAX_LAT},${MAX_LNG}`;
  if (fs.existsSync(OSM_CACHE_FILE)) {
    console.log(`[Cache] Usando cache OSM em ${OSM_CACHE_FILE}`);
    base = JSON.parse(fs.readFileSync(OSM_CACHE_FILE, 'utf8'));
  } else {
    const streets = await fetchOverpass(
      `[out:json][timeout:90];(way["highway"~"^(residential|living_street|unclassified)$"](${bbox}););out geom;`,
      'Vias urbanas e condomínios (incl. unclassified)'
    );
    const areas = await fetchOverpass(
      `[out:json][timeout:90];(way["landuse"~"^(residential|commercial|industrial|retail|institutional|recreation_ground)$"](${bbox});way["amenity"~"^(university|hospital|college|school)$"](${bbox});way["leisure"~"^(sports_centre|stadium)$"](${bbox}););out geom;`,
      'Polígonos urbanos e polos não-residenciais'
    );
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    base = { fetchedAt: new Date().toISOString(), streets, areas };
    fs.writeFileSync(OSM_CACHE_FILE, JSON.stringify(base));
    console.log(`[Cache] Salvo em ${OSM_CACHE_FILE}`);
  }

  let extra;
  if (fs.existsSync(OSM_BUILDINGS_CACHE)) {
    console.log(`[Cache] Usando cache de edificações em ${OSM_BUILDINGS_CACHE}`);
    extra = JSON.parse(fs.readFileSync(OSM_BUILDINGS_CACHE, 'utf8'));
  } else {
    // Busca edificações em 2 faixas (Sul e Norte do DF) para evitar timeout na Overpass
    const midLat = -15.79;
    const bSul = await fetchOverpass(
      `[out:json][timeout:120];way["building"](${ORIGIN_LAT},${ORIGIN_LNG},${midLat},${MAX_LNG});out center qt;`,
      'Edificações OSM (Faixa Sul DF)'
    );
    const bNorte = await fetchOverpass(
      `[out:json][timeout:120];way["building"](${midLat},${ORIGIN_LNG},${MAX_LAT},${MAX_LNG});out center qt;`,
      'Edificações OSM (Faixa Norte DF)'
    );
    const poles = await fetchOverpass(
      `[out:json][timeout:60];(way["amenity"~"^(arts_centre|conference_centre|community_centre|public_building|courthouse|fire_station|police|townhall)$"](${bbox});way["tourism"="museum"](${bbox}););out geom;`,
      'Polos públicos, culturais e convenções (CCBB, CICB, órgãos)'
    );
    extra = { buildings: [...bSul, ...bNorte], poles };
    fs.writeFileSync(OSM_BUILDINGS_CACHE, JSON.stringify(extra));
    console.log(`[Cache] Edificações/polos salvos em ${OSM_BUILDINGS_CACHE}`);
  }

  return {
    streets: base.streets || [],
    areas: [...(base.areas || []), ...(extra.poles || [])],
    buildings: extra.buildings || []
  };
}

async function main() {
  const baseDiag = JSON.parse(fs.readFileSync(BASE_DIAG_FILE, 'utf8'));
  const hydrantsRaw = JSON.parse(fs.readFileSync(HYDRANTS_FILE, 'utf8'));
  const osm = await loadOsmData();

  const ras = baseDiag.ras || [];
  const sectors = baseDiag.sectors || [];

  // Mapa de células: key -> { row, col, streetHits, hasResLanduse, hasNonResLanduse, sectorIdx, raIdx, hasWater }
  const cells = new Map();
  function ensureCell(row, col) {
    const k = cellKey(row, col);
    let c = cells.get(k);
    if (!c) {
      c = { row, col, streetHits: 0, hasResLanduse: false, hasNonResLanduse: false, sectorIdx: -1, raIdx: -1, hasWater: false };
      cells.set(k, c);
    }
    return c;
  }

  // 1. Rasterizar vias urbanas (passo de ~45m ao longo de cada segmento)
  console.log(`[Malha] Processando ${osm.streets.length} vias...`);
  for (const w of osm.streets) {
    const geom = w.geometry;
    if (!geom || geom.length < 2) continue;
    const hw = w.tags?.highway || '';
    const isStrongStreet = hw === 'residential' || hw === 'living_street' || !!w.tags?.name;
    const seenInWay = new Set();
    for (let i = 0; i < geom.length - 1; i++) {
      const a = geom[i], b = geom[i + 1];
      const d = Math.hypot((b.lat - a.lat) * 110600, (b.lon - a.lon) * 107100);
      const steps = Math.max(1, Math.ceil(d / 45));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const lat = a.lat + (b.lat - a.lat) * t;
        const lng = a.lon + (b.lon - a.lon) * t;
        if (lat < ORIGIN_LAT || lat > MAX_LAT || lng < ORIGIN_LNG || lng > MAX_LNG) continue;
        const [r, c] = toCell(lat, lng);
        const k = cellKey(r, c);
        if (!seenInWay.has(k)) {
          seenInWay.add(k);
          const cell = ensureCell(r, c);
          cell.streetHits++;
          if (isStrongStreet) cell.hasStrongStreet = true;
        }
      }
    }
  }

  // 2. Rasterizar polígonos de uso do solo e polos não-residenciais
  console.log(`[Malha] Processando ${osm.areas.length} polígonos de uso do solo / polos...`);
  for (const w of osm.areas) {
    const geom = w.geometry;
    if (!geom || geom.length < 4) continue;
    const ring = geom.map((p) => [p.lat, p.lon]);
    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    for (const [la, lo] of ring) {
      if (la < minLat) minLat = la;
      if (la > maxLat) maxLat = la;
      if (lo < minLng) minLng = lo;
      if (lo > maxLng) maxLng = lo;
    }
    if (minLat < ORIGIN_LAT || maxLat > MAX_LAT || minLng < ORIGIN_LNG || maxLng > MAX_LNG) continue;
    // Ignorar polígonos gigantes mal mapeados (> 6km x 6km)
    if ((maxLat - minLat) > 0.06 || (maxLng - minLng) > 0.06) continue;

    const tags = w.tags || {};
    const isRes = tags.landuse === 'residential';
    const isNonRes = !isRes;

    const [r0, c0] = toCell(minLat, minLng);
    const [r1, c1] = toCell(maxLat, maxLng);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const [clat, clng] = cellCenter(r, c);
        if (pointInRing(clat, clng, ring)) {
          const cell = ensureCell(r, c);
          if (isRes) cell.hasResLanduse = true;
          if (isNonRes) cell.hasNonResLanduse = true;
        }
      }
    }
  }

  // 2B. Rasterizar edificações (way["building"])
  console.log(`[Malha] Processando ${(osm.buildings || []).length} edificações...`);
  for (const b of osm.buildings || []) {
    const center = b.center;
    if (!center) continue;
    const lat = center.lat, lng = center.lon;
    if (lat < ORIGIN_LAT || lat > MAX_LAT || lng < ORIGIN_LNG || lng > MAX_LNG) continue;
    const [r, c] = toCell(lat, lng);
    const cell = ensureCell(r, c);
    cell.buildingHits = (cell.buildingHits || 0) + 1;
    const bType = b.tags?.building || '';
    if (/^(commercial|industrial|retail|public|civic|university|hospital|school|church|office|warehouse|hotel)$/i.test(bType)) {
      cell.hasNonResBuilding = true;
    }
  }

  // 3. Filtrar ruído rural isolado:
  //    - Polígono urbano/polo, >= 2 edificações, edificação institucional/comercial, ou rua forte com vizinhos
  //    - Via unclassified sem nome: exige >= 6 células vizinhas em 5x5 (só passa arruamento de condomínio, nunca estrada rural)
  const validCells = new Map();
  for (const [k, cell] of cells) {
    if (cell.hasResLanduse || cell.hasNonResLanduse || (cell.buildingHits || 0) >= 2 || cell.hasNonResBuilding) {
      validCells.set(k, cell);
      continue;
    }
    let neighbors = 0;
    const minReq = cell.hasStrongStreet ? (cell.streetHits >= 2 ? 0 : 2) : 6;
    if (minReq === 0) {
      validCells.set(k, cell);
      continue;
    }
    for (let dr = -2; dr <= 2 && neighbors < minReq; dr++) {
      for (let dc = -2; dc <= 2 && neighbors < minReq; dc++) {
        if (dr === 0 && dc === 0) continue;
        if (cells.has(cellKey(cell.row + dr, cell.col + dc))) neighbors++;
      }
    }
    if (neighbors >= minReq) {
      validCells.set(k, cell);
    }
  }
  console.log(`[Malha] Células filtradas: ${validCells.size} (de ${cells.size} brutas)`);

  // 3B. Fechamento morfológico de buracos internos (célula vazia cercada por >= 6 células ocupadas em 3x3)
  const holeCandidates = new Set();
  for (const cell of validCells.values()) {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const hk = cellKey(cell.row + dr, cell.col + dc);
        if (!validCells.has(hk)) holeCandidates.add(hk);
      }
    }
  }
  let filledHoles = 0;
  for (const hk of holeCandidates) {
    const [hr, hc] = hk.split(',').map(Number);
    let occ = 0, resVotes = 0, nonResVotes = 0;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nb = validCells.get(cellKey(hr + dr, hc + dc));
        if (nb) {
          occ++;
          if (nb.hasNonResLanduse && !nb.hasResLanduse && !nb.hasStrongStreet) nonResVotes++;
          else resVotes++;
        }
      }
    }
    if (occ >= 6) {
      validCells.set(hk, {
        row: hr,
        col: hc,
        streetHits: 0,
        hasResLanduse: resVotes >= nonResVotes,
        hasNonResLanduse: nonResVotes > resVotes,
        hasStrongStreet: resVotes >= nonResVotes,
        sectorIdx: -1,
        raIdx: -1,
        hasWater: false
      });
      filledHoles++;
    }
  }
  console.log(`[Malha] Fechamento morfológico: +${filledHoles} buracos internos preenchidos`);

  // 4. Associar células às RAs e aos Setores IBGE conhecidos
  for (const cell of validCells.values()) {
    const [lat, lng] = cellCenter(cell.row, cell.col);
    for (let i = 0; i < sectors.length; i++) {
      const s = sectors[i];
      if (!s.bbox || !pointInBBox(lat, lng, s.bbox)) continue;
      if (s.rings?.[0] && pointInRing(lat, lng, s.rings[0])) {
        cell.sectorIdx = i;
        cell.hasWater = !!s.hasWaterNetwork;
        const rIdx = ras.findIndex((r) => r.name === s.ra);
        if (rIdx >= 0) cell.raIdx = rIdx;
        break;
      }
    }
    if (cell.raIdx === -1) {
      // Vence a menor RA que contém o ponto: o Varjão é um enclave dentro do anel externo do Lago Norte
      for (let i = 0; i < ras.length; i++) {
        const ra = ras[i];
        if (!ra.bbox || !pointInBBox(lat, lng, ra.bbox)) continue;
        if (ra.rings?.[0] && pointInRing(lat, lng, ra.rings[0])) {
          if (cell.raIdx === -1 || ra.areaKm2 < ras[cell.raIdx].areaKm2) cell.raIdx = i;
        }
      }
    }
  }

  // 5. Classificar kind:
  //    0 = Setor IBGE urbano mapeado (sectorIdx >= 0)
  //    1 = Mancha residencial/condomínio consolidada OSM fora dos 692 setores (streetHits > 0 ou hasResLanduse)
  //    2 = Polo não-residencial / institucional / comercial / clube (hasNonResLanduse sem rua residencial)
  const packedCells = [];
  const validationCells = [];
  let counts = [0, 0, 0];
  for (const cell of validCells.values()) {
    if (cell.raIdx === -1) continue; // fora das RAs do DF
    let kind = 1;
    if (cell.sectorIdx >= 0) kind = 0;
    else if (cell.hasNonResLanduse && !cell.hasResLanduse && !cell.hasStrongStreet) kind = 2;
    counts[kind]++;
    const flags = cell.hasWater ? 1 : 0;
    packedCells.push(cell.row, cell.col, cell.raIdx, kind, flags);
    validationCells.push([cell.row, cell.col, cell.raIdx, kind]);
  }

  const out = {
    meta: {
      version: 2,
      generatedAt: new Date().toISOString(),
      source: 'OpenStreetMap DF (Overpass) + IDE/DF SEDUH (RAs e Setores)',
      cellSizeMeters: 100,
      originLat: ORIGIN_LAT,
      originLng: ORIGIN_LNG,
      latStep: LAT_STEP,
      lngStep: LNG_STEP,
      stride: 5,
      totalCells: counts[0] + counts[1] + counts[2],
      countsByKind: {
        ibgeSectorCells: counts[0],
        osmUrbanCells: counts[1],
        nonResidentialPoles: counts[2]
      }
    },
    raNames: ras.map((r) => r.name),
    // Flat array: [row, col, raIdx, kind, flags, ...]
    cells: packedCells
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(out));
  const sizeKb = (fs.statSync(OUT_FILE).size / 1024).toFixed(1);
  console.log(`[OK] ${OUT_FILE} gerado: ${out.meta.totalCells} células (${sizeKb} KB) | kind 0=${counts[0]}, 1=${counts[1]}, 2=${counts[2]}`);

  // 6. Validação rápida nas áreas dos 12 prints do usuário
  const activeHydrants = hydrantsRaw
    .filter((h) => h.flgAtivo !== false && h.numLatitude && h.numLongitude)
    .map((h) => ({ lat: parseFloat(h.numLatitude), lng: parseFloat(h.numLongitude) }));

  const testAreas = [
    ['Taquari Centro', -15.723, -47.844],
    ['Prive Lago Norte', -15.714, -47.810],
    ['Condominio La Font', -15.724, -47.790],
    ['Quintas Amanhecer III', -15.643, -47.628],
    ['Bica do Der', -15.676, -47.665],
    ['Sobradinho Mansoes Q09', -15.641, -47.830],
    ['Contagem Sobradinho', -15.648, -47.868],
    ['UnB BCE/Direito', -15.763, -47.871],
    ['SCES Trecho 2 CCBB', -15.816, -47.846],
    ['Park Way Q18', -15.900, -47.945],
    ['Lago Sul SMDB Conj 6', -15.874, -47.882],
  ];

  console.log('\n[Validação nas áreas dos prints (raio 300m, busca em raio 800m do ponto)]:');
  for (const [name, tlat, tlng] of testAreas) {
    let totalNear = 0, uncov300 = 0;
    for (const [r, c, , kind] of validationCells) {
      const [clat, clng] = cellCenter(r, c);
      if (Math.abs(clat - tlat) > 0.008 || Math.abs(clng - tlng) > 0.008) continue;
      if (distMeters(tlat, tlng, clat, clng) > 800) continue;
      totalNear++;
      let minD = Infinity;
      for (const h of activeHydrants) {
        if (Math.abs(h.lat - clat) > 0.006 || Math.abs(h.lng - clng) > 0.006) continue;
        const d = distMeters(clat, clng, h.lat, h.lng);
        if (d < minD) minD = d;
      }
      if (minD > 300) uncov300++;
    }
    console.log(`  - ${name}: ${totalNear} células urbanas encontradas | ${uncov300} descobertas (>300m)`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
