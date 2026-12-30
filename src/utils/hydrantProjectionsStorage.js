import { getPrefixForRA, suggestNextOfficialCode } from './hydrantStatusUtils';
import { normalizeRAName } from './raList';
import {
  syncHydrantProjectionToCloud,
  deleteHydrantProjectionFromCloud
} from '../services/syncService';

const STORAGE_KEY = 'netuno_hydrant_projections_overrides_v1';

// Mapeamento das 4 RAs novas da SEDUH para as 33 RAs operacionais canônicas do Netuno na conversão para hidrante real
const SEDUH_TO_NETUNO_RA = {
  'PLANO PILOTO': 'Brasília',
  'SUDOESTE/OCTOGONAL': 'Sudoeste e Octogonal',
  'SOL NASCENTE E POR DO SOL': 'Sol Nascente/Pôr do Sol',
  'SCIA': 'Estrutural',
  'ARAPOANGA': 'Planaltina',
  'AGUA QUENTE': 'Recanto das Emas',
  'ÁGUA QUENTE': 'Recanto das Emas',
  'PONTE ALTA': 'Gama',
  '26 DE SETEMBRO': 'Vicente Pires'
};

const SEDUH_PROJECTION_PREFIX = {
  'ARAPOANGA': 'ARA',
  'AGUA QUENTE': 'AGQ',
  'ÁGUA QUENTE': 'AGQ',
  'PONTE ALTA': 'PTA',
  '26 DE SETEMBRO': 'S26'
};

export function resolveNetunoRaFromSeduh(raName) {
  if (!raName) return 'Brasília';
  const upper = String(raName).trim().toUpperCase();
  if (SEDUH_TO_NETUNO_RA[upper]) return SEDUH_TO_NETUNO_RA[upper];
  return normalizeRAName(raName) || String(raName).trim();
}

export function getProjectionPrefix(raName) {
  if (!raName) return 'DFH';
  const upper = String(raName).trim().toUpperCase();
  if (SEDUH_PROJECTION_PREFIX[upper]) return SEDUH_PROJECTION_PREFIX[upper];
  const netunoRa = resolveNetunoRaFromSeduh(raName);
  return getPrefixForRA(netunoRa);
}

export function loadProjectionOverrides() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { upserted: {}, deleted: [], converted: {} };
    const parsed = JSON.parse(raw);
    return {
      upserted: parsed?.upserted && typeof parsed.upserted === 'object' ? parsed.upserted : {},
      deleted: Array.isArray(parsed?.deleted) ? parsed.deleted : [],
      converted: parsed?.converted && typeof parsed.converted === 'object' ? parsed.converted : {}
    };
  } catch (e) {
    console.warn('Erro ao ler overrides de projeções de hidrantes:', e);
    return { upserted: {}, deleted: [], converted: {} };
  }
}

export function saveProjectionOverrides(overrides) {
  const clean = {
    upserted: overrides?.upserted && typeof overrides.upserted === 'object' ? overrides.upserted : {},
    deleted: Array.isArray(overrides?.deleted) ? Array.from(new Set(overrides.deleted)) : [],
    converted: overrides?.converted && typeof overrides.converted === 'object' ? overrides.converted : {}
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('netuno:projections-updated'));
    }
  } catch (e) {
    console.warn('Erro ao salvar overrides de projeções de hidrantes:', e);
  }
  return clean;
}

/**
 * Mescla a lista base calculada (public/data/projecoes_hidrantes_df.json) com as edições,
 * adições manuais, exclusões e conversões realizadas pelos gestores.
 */
export function mergeProjectionsWithOverrides(baseProjections = [], overrides = null) {
  const ov = overrides || loadProjectionOverrides();
  const deletedSet = new Set(ov.deleted || []);
  const convertedMap = ov.converted || {};
  const upsertedMap = ov.upserted || {};

  const map = new Map();
  for (const p of baseProjections || []) {
    if (!p?.id) continue;
    if (deletedSet.has(p.id) || convertedMap[p.id]) continue;
    map.set(p.id, { ...p });
  }

  for (const [id, customProj] of Object.entries(upsertedMap)) {
    if (!id || !customProj) continue;
    if (deletedSet.has(id) || convertedMap[id]) continue;
    const prev = map.get(id) || {};
    map.set(id, {
      ...prev,
      ...customProj,
      id
    });
  }

  const PRIO_ORDER = { P1: 1, P2: 2, P3: 3 };
  return Array.from(map.values()).sort((a, b) => {
    const raCmp = String(a.ra || '').localeCompare(String(b.ra || ''), 'pt-BR');
    if (raCmp !== 0) return raCmp;
    const pa = PRIO_ORDER[a.priority] || 9;
    const pb = PRIO_ORDER[b.priority] || 9;
    if (pa !== pb) return pa - pb;
    return String(a.code || '').localeCompare(String(b.code || ''), 'pt-BR');
  });
}

export function suggestNextProjectionCode(raName, activeProjections = []) {
  const pfx = getProjectionPrefix(raName);
  const regex = new RegExp(`^PRJ-${pfx}-0*(\\d+)$`, 'i');
  let maxSeq = 0;
  for (const p of activeProjections || []) {
    const m = String(p?.code || '').trim().match(regex);
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `PRJ-${pfx}-${String(maxSeq + 1).padStart(3, '0')}`;
}

export function upsertHydrantProjection(projection, currentUser = null) {
  if (!projection) return Promise.resolve(false);
  const ov = loadProjectionOverrides();
  const nowIso = new Date().toISOString();
  const id =
    projection.id ||
    `proj_manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const ra = String(projection.ra || 'BRASÍLIA').trim().toUpperCase();
  const netunoRa = projection.netunoRa || resolveNetunoRaFromSeduh(ra);
  const prefix = projection.prefix || getProjectionPrefix(ra);

  const saved = {
    ...projection,
    id,
    ra,
    netunoRa,
    prefix,
    lat: +Number(projection.lat).toFixed(6),
    lng: +Number(projection.lng).toFixed(6),
    normativeRadius: Number(projection.normativeRadius) || 600,
    priority: projection.priority || 'P2',
    pipeDiameter: Number(projection.pipeDiameter) || 150,
    pipeMaterial: String(projection.pipeMaterial || 'FF').trim(),
    updatedAt: nowIso,
    updatedBy: currentUser?.nome || currentUser?.matricula || 'Gestor CBMDF'
  };

  ov.upserted[id] = saved;
  ov.deleted = (ov.deleted || []).filter((d) => d !== id);
  delete ov.converted[id];
  saveProjectionOverrides(ov);
  return syncHydrantProjectionToCloud(saved);
}

export function deleteHydrantProjection(projectionId, currentUser = null) {
  if (!projectionId) return Promise.resolve(false);
  const ov = loadProjectionOverrides();
  delete ov.upserted[projectionId];
  if (!ov.deleted.includes(projectionId)) {
    ov.deleted.push(projectionId);
  }
  saveProjectionOverrides(ov);
  return deleteHydrantProjectionFromCloud(projectionId, {
    reason: 'deleted',
    deletedBy: currentUser?.nome || currentUser?.matricula || 'Gestor CBMDF',
    deletedAt: new Date().toISOString()
  });
}

/**
 * Converte uma projeção em entidade oficial de Hidrante Real pronta para ser salva no Netuno
 * e marca a projeção como convertida para não duplicar na camada de projeções.
 */
export function buildRealHydrantFromProjection(projection, allHydrants = [], currentUser = null) {
  const netunoRa = projection.netunoRa || resolveNetunoRaFromSeduh(projection.ra);
  const officialCode = suggestNextOfficialCode(netunoRa, allHydrants);

  return {
    _internalId: `hid_new_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    isExplicitCreate: true,
    _skipActiveMissionAttach: true,
    codHidrante: officialCode,
    nomHidrante: officialCode,
    dscLocalidade: netunoRa,
    numLatitude: Number(projection.lat).toFixed(6),
    numLongitude: Number(projection.lng).toFixed(6),
    dscEndereco: String(projection.address || '').trim() || `Via pública em ${projection.ra}`,
    pontoReferencia: String(projection.reference || '').trim(),
    dscPontoReferencia: String(projection.reference || '').trim(),
    diametro: projection.pipeDiameter ? `${projection.pipeDiameter}` : '150',
    flgAtivo: projection.flgAtivo !== false,
    status: projection.flgAtivo !== false ? 'Operante' : 'Inoperante',
    classificacao: 'cadastrado',
    origem: 'PROJECAO_NBR12218_CONVERTIDA',
    problemasHidrante: '',
    dscObservacao:
      `Implantado a partir da Projeção ${projection.code} (${projection.ruleCategory || `NBR 12218 - ${projection.normativeRadius}m`}). ` +
      `Rede CAESB DN ${projection.pipeDiameter || 150}mm (${projection.pipeMaterial || 'N/I'}). ` +
      `Convertido em ${new Date().toLocaleDateString('pt-BR')} por ${currentUser?.nome || 'Gestor CBMDF'}.`,
    datHoraUltimaVistoria: '', // converter não é vistoriar: a primeira vistoria continua pendente
    HISTORICO_VISTORIAS: []
  };
}

export function markProjectionConverted(projectionId, officialCode, currentUser = null) {
  if (!projectionId) return Promise.resolve(false);
  const ov = loadProjectionOverrides();
  const convertedMeta = {
    id: projectionId,
    reason: 'converted_to_real',
    officialCode,
    convertedAt: new Date().toISOString(),
    convertedBy: currentUser?.nome || currentUser?.matricula || 'Gestor CBMDF'
  };
  ov.converted[projectionId] = convertedMeta;
  delete ov.upserted[projectionId];
  saveProjectionOverrides(ov);
  return deleteHydrantProjectionFromCloud(projectionId, convertedMeta);
}

/**
 * Mescla mutações vindas do Supabase (polling / inicialização) no localStorage local.
 */
export function mergeCloudProjectionMutations(cloudUpserts = {}, cloudDeletes = []) {
  const hasUpserts = cloudUpserts && Object.keys(cloudUpserts).length > 0;
  const hasDeletes = Array.isArray(cloudDeletes) && cloudDeletes.length > 0;
  if (!hasUpserts && !hasDeletes) return;

  const ov = loadProjectionOverrides();
  let changed = false;

  if (hasDeletes) {
    for (const delItem of cloudDeletes) {
      const id = typeof delItem === 'string' ? delItem : delItem?.id;
      if (!id) continue;
      if (ov.upserted[id]) {
        delete ov.upserted[id];
        changed = true;
      }
      if (delItem?.reason === 'converted_to_real' && !ov.converted[id]) {
        ov.converted[id] = delItem;
        changed = true;
      } else if (!ov.deleted.includes(id)) {
        ov.deleted.push(id);
        changed = true;
      }
    }
  }

  if (hasUpserts) {
    const delSet = new Set(ov.deleted || []);
    for (const [id, proj] of Object.entries(cloudUpserts)) {
      if (!id || !proj || delSet.has(id) || ov.converted[id]) continue;
      const localPrev = ov.upserted[id];
      const localTs = localPrev?.updatedAt ? new Date(localPrev.updatedAt).getTime() : 0;
      const cloudTs = proj?.updatedAt ? new Date(proj.updatedAt).getTime() : 1;
      if (!localPrev || cloudTs >= localTs) {
        ov.upserted[id] = proj;
        changed = true;
      }
    }
  }

  if (changed) {
    saveProjectionOverrides(ov);
  }
}
