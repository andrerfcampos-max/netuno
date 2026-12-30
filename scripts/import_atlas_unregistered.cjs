/**
 * Importa os 643 hidrantes ativos do Atlas CAESB não cadastrados no Netuno
 * com classificação `nao_cadastrado`, pré-preenchendo Endereço e Ponto de Referência
 * via malha de vias e áreas do OpenStreetMap DF (.sniper_estado/osm_df_urban_v2_cache.json).
 *
 * Atualiza:
 *  - public/hidrantes_df_oficial.json
 *  - public/base-de-dados.xlsx e base-de-dados.xlsx
 *
 * Uso: node scripts/import_atlas_unregistered.cjs
 */

const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');

const ROOT = path.join(__dirname, '..');
const REPORT_FILE = path.join(ROOT, '.sniper_estado', 'atlas_caesb', 'relatorio_cruzamento_hidrantes.json');
const OSM_CACHE_FILE = path.join(ROOT, '.sniper_estado', 'osm_df_urban_v2_cache.json');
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

function buildSpatialStreetIndex(osm) {
  // Bucket 0.01° (~1.1 km) para busca instantânea de vias e locais nomeados
  const buckets = new Map();
  const addPoint = (lat, lng, name, kind) => {
    const key = `${Math.floor(lat * 100)},${Math.floor(lng * 100)}`;
    let arr = buckets.get(key);
    if (!arr) {
      arr = [];
      buckets.set(key, arr);
    }
    arr.push({ lat, lng, name, kind });
  };

  for (const w of osm.streets || []) {
    const name = w.tags?.name;
    if (!name || !w.geometry?.length) continue;
    for (let i = 0; i < w.geometry.length; i += 2) {
      const p = w.geometry[i];
      addPoint(p.lat, p.lon, name, 'street');
    }
  }

  for (const a of osm.areas || []) {
    const name = a.tags?.name;
    if (!name || !a.geometry?.length) continue;
    const p = a.geometry[0];
    addPoint(p.lat, p.lon, name, 'area');
  }

  return buckets;
}

function findNearestContext(lat, lng, buckets) {
  const br = Math.floor(lat * 100);
  const bc = Math.floor(lng * 100);
  let bestStreet = null;
  let bestStreetDist = Infinity;
  let bestArea = null;
  let bestAreaDist = Infinity;

  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const arr = buckets.get(`${br + dr},${bc + dc}`);
      if (!arr) continue;
      for (const item of arr) {
        const d = distMeters(lat, lng, item.lat, item.lng);
        if (item.kind === 'street' && d < bestStreetDist) {
          bestStreetDist = d;
          bestStreet = item.name;
        } else if (item.kind === 'area' && d < bestAreaDist) {
          bestAreaDist = d;
          bestArea = item.name;
        }
      }
    }
  }

  return {
    street: bestStreetDist <= 180 ? bestStreet : null,
    streetDist: Math.round(bestStreetDist),
    area: bestAreaDist <= 350 ? bestArea : null,
    areaDist: Math.round(bestAreaDist),
  };
}

function main() {
  if (!fs.existsSync(REPORT_FILE)) {
    throw new Error(`Relatório não encontrado: ${REPORT_FILE}`);
  }
  const report = JSON.parse(fs.readFileSync(REPORT_FILE, 'utf8'));
  const missing = report.missingActiveList || [];
  console.log(`Hidrantes faltantes no relatório: ${missing.length}`);

  let buckets = new Map();
  if (fs.existsSync(OSM_CACHE_FILE)) {
    console.log('Carregando cache OSM para pré-preenchimento de endereço...');
    const osm = JSON.parse(fs.readFileSync(OSM_CACHE_FILE, 'utf8'));
    buckets = buildSpatialStreetIndex(osm);
  }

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

  // Mapa rápido para pegar endereço/quadra do hidrante Netuno mais próximo como fallback
  const netunoByCode = new Map();
  for (const h of cleanedBase) {
    const c = String(h.nomHidrante || h.codHidrante || '').toUpperCase();
    if (c) netunoByCode.set(c, h);
  }

  const newRecords = [];
  let withStreet = 0;

  missing.forEach((m) => {
    const existingCode = existingCodeByOid.get(String(m.objectId));
    let code = existingCode;
    if (!code) {
      maxAtlSeq += 1;
      code = `ATL${String(maxAtlSeq).padStart(5, '0')}`;
    }
    const raNorm = mapRA(m.ra);
    const ctx = findNearestContext(m.lat, m.lng, buckets);
    const nearestNetuno = m.nearestNetunoCode ? netunoByCode.get(m.nearestNetunoCode.toUpperCase()) : null;

    if (ctx.street) withStreet++;

    let endereco = '';
    if (ctx.street) {
      endereco = `${ctx.street} - ${raNorm}, Brasília - DF`;
    } else if (nearestNetuno?.dscEndereco) {
      endereco = `Próx. a ${nearestNetuno.dscEndereco} (${m.nearestNetunoDistM}m)`;
    } else {
      endereco = `${raNorm}, Brasília - DF (Coordenada Atlas CAESB)`;
    }

    const refParts = [];
    if (ctx.area) refParts.push(`Próx. a ${ctx.area}`);
    else if (ctx.street) refParts.push(`Via: ${ctx.street}`);
    if (m.notes && /PEÇA NÃO LOCALIZADA/i.test(m.notes)) {
      refParts.push('Obs. CAESB: Peça não localizada em recadastro');
    }

    const pontoRef = refParts.join(' | ');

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
  });

  const finalList = [...cleanedBase, ...newRecords];
  fs.writeFileSync(JSON_FILE, JSON.stringify(finalList, null, 2));
  console.log(`[JSON] ${JSON_FILE} atualizado: ${cleanedBase.length} existentes + ${newRecords.length} Não Cadastrados = ${finalList.length} total.`);
  console.log(`[Geocoding OSM] ${withStreet}/${newRecords.length} com nome de via exata encontrada.`);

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

main();
