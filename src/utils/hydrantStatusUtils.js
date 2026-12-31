import { RA_LIST, PREFIX_TO_RA_MAP, normalizeRAName } from './raList';

/**
 * Retorna true se o hidrante ainda é da classificação "Não Cadastrado" (oriundo do Atlas CAESB).
 * Após ser constatado em campo e promovido a hidrante normal do Netuno, retorna false.
 */
export function isUnregisteredHydrant(h) {
  if (!h || typeof h !== 'object') return false;
  if (h.classificacao === 'nao_cadastrado') return true;
  const st = String(h.status || '').trim().toUpperCase();
  if (st === 'NÃO CADASTRADO' || st === 'NAO CADASTRADO') return true;
  return false;
}

/**
 * Retorna true se o hidrante é oriundo do Atlas CAESB e ainda não passou pela transição
 * para código oficial definitivo do Netuno (inclui "Não Cadastrado" e "Não Encontrado" com prefixo ATL).
 */
export function isAtlasHydrant(h) {
  if (!h || typeof h !== 'object') return false;
  if (isUnregisteredHydrant(h)) return true;
  if (h.classificacao === 'cadastrado') return false;
  const code = String(h.nomHidrante || h.codHidrante || '').trim().toUpperCase();
  return /^ATL\s*\d+$/.test(code);
}

// Números ATL sem imagem do Street View perto do ponto (relatorio_auditoria_sniper_atlas.json, 30/12/2026).
// shortcut: lista fixa dessa varredura, atualizar se o Sniper rodar de novo com --atlas.
const ATLAS_SEM_COBERTURA = new Set([
  11, 17, 19, 20, 21, 29, 34, 35, 36, 37, 48, 49, 56, 69, 92, 93,
  116, 126, 128, 129, 138, 139, 142, 143, 149, 250, 275, 278, 307, 310, 348, 402,
  403, 404, 406, 411, 412, 463, 480, 494, 495, 496, 497, 508, 535, 537, 544, 560,
  562, 563, 564, 583, 589, 597, 602, 603, 604, 607, 609, 610, 613, 614, 624, 627
]);

/**
 * Situação da foto de Street View de um hidrante "Não Cadastrado" (null para os demais):
 * 'visto' | 'nao_identificado' (havia imagem, sem hidrante nítido) | 'sem_cobertura' (não deu para olhar).
 */
export function getAtlasPhotoStatus(h) {
  if (!isUnregisteredHydrant(h)) return null;
  if (String(h.fotoPerfil || '').trim()) return 'visto';
  const num = Number(String(h.nomHidrante || h.codHidrante || '').replace(/\D/g, ''));
  return ATLAS_SEM_COBERTURA.has(num) ? 'sem_cobertura' : 'nao_identificado';
}

/**
 * Resolve o prefixo canônico de 3 letras da RA (ex.: 'Samambaia' -> 'SAM', 'Brasília' -> 'BSB').
 */
export function getPrefixForRA(raName) {
  if (!raName) return 'DFH';
  const canonical = normalizeRAName(raName) || raName;
  const normalizeText = (s) =>
    String(s)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .trim();

  const norm = normalizeText(canonical);
  const rawNorm = normalizeText(raName);

  // 1. Busca exata primeiro (evita colisão entre 'Riacho Fundo' e 'Riacho Fundo II', 'Sobradinho' e 'Sobradinho II')
  for (const [prefix, mappedRa] of Object.entries(PREFIX_TO_RA_MAP)) {
    const mappedNorm = normalizeText(mappedRa);
    if (norm === mappedNorm || rawNorm === mappedNorm) {
      return prefix;
    }
  }

  for (const item of RA_LIST) {
    const itemNorm = normalizeText(item.name);
    if (norm === itemNorm || rawNorm === itemNorm) {
      return item.prefix;
    }
  }

  // 2. Fallback por inclusão parcial
  for (const [prefix, mappedRa] of Object.entries(PREFIX_TO_RA_MAP)) {
    const mappedNorm = normalizeText(mappedRa);
    if (norm.includes(mappedNorm) || mappedNorm.includes(norm)) {
      return prefix;
    }
  }

  for (const item of RA_LIST) {
    const itemNorm = normalizeText(item.name);
    if (norm.includes(itemNorm)) {
      return item.prefix;
    }
  }

  return norm.replace(/[^A-Z]/g, '').slice(0, 3).padEnd(3, 'X');
}

/**
 * Calcula o próximo código oficial disponível para a RA (ex.: SAM00237).
 */
export function suggestNextOfficialCode(raName, allHydrants = []) {
  const prefix = getPrefixForRA(raName);
  let maxNum = 0;
  const regex = new RegExp(`^${prefix}\\s*0*(\\d+)$`, 'i');

  for (const h of allHydrants) {
    if (isUnregisteredHydrant(h)) continue;
    const candidates = [h.nomHidrante, h.codHidrante];
    for (const c of candidates) {
      if (!c) continue;
      const m = String(c).trim().match(regex);
      if (m) {
        const num = parseInt(m[1], 10);
        if (Number.isFinite(num) && num > maxNum) maxNum = num;
      }
    }
  }

  return `${prefix}${String(maxNum + 1).padStart(5, '0')}`;
}

/**
 * Remove anotações auxiliares internas do Atlas (ex.: "Ref. Netuno: CODE (90m)"
 * ou "Atlas CAESB OID 123") para que não poluam nem sejam gravadas em definitivo
 * no Ponto de Referência do hidrante.
 */
export function sanitizeAtlasPontoReferencia(rawRef) {
  if (!rawRef) return '';
  const parts = String(rawRef)
    .split('|')
    .map((p) => p.trim())
    .filter(
      (p) =>
        p &&
        !/^Ref\.\s*Netuno\s*:/i.test(p) &&
        !/^Atlas\s+CAESB\s+OID\s+\d+$/i.test(p)
    );
  return parts.join(' | ');
}

function sanitizeDfCoordForMatch(rawLat, rawLng) {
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

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Remove registros "Não Cadastrado" do Atlas CAESB que estejam a <= maxDistMeters
 * de qualquer hidrante já cadastrado no Netuno (incluindo os vindos de mutações na nuvem).
 */
export function suppressDuplicateAtlasHydrants(hydrants = [], maxDistMeters = 75) {
  if (!Array.isArray(hydrants) || hydrants.length === 0) return hydrants;

  const registeredCoords = [];
  for (const h of hydrants) {
    if (!h || isUnregisteredHydrant(h) || h.classificacao === 'nao_encontrado') continue;
    const c = sanitizeDfCoordForMatch(h.numLatitude, h.numLongitude);
    if (c) registeredCoords.push(c);
  }
  if (registeredCoords.length === 0) return hydrants;

  return hydrants.filter((h) => {
    if (!isUnregisteredHydrant(h)) return true;
    const c = sanitizeDfCoordForMatch(h.numLatitude, h.numLongitude);
    if (!c) return true;
    for (let i = 0; i < registeredCoords.length; i++) {
      const r = registeredCoords[i];
      if (Math.abs(r.lat - c.lat) > 0.0012 || Math.abs(r.lng - c.lng) > 0.0012) continue;
      if (haversineMeters(c.lat, c.lng, r.lat, r.lng) <= maxDistMeters) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Mescla mutações (deleted, updated, added) sobre a lista atual de hidrantes,
 * garantindo inclusão de hidrantes adicionados na nuvem (inclusive hid_new_* que
 * receberam 'update' posterior via upsert) e deduplicação contra o Atlas CAESB.
 */
export function applyHydrantMutationsToList(baseList = [], changes = {}) {
  const deletedSet = new Set((changes.deleted || []).map((k) => String(k).trim().toUpperCase()));
  const updatedMap = changes.updated || {};
  const addedList = Array.isArray(changes.added) ? changes.added : [];

  const isDeleted = (h) => {
    if (!h) return true;
    const keys = [h._internalId, h.codHidrante, h.nomHidrante]
      .filter(Boolean)
      .map((k) => String(k).trim().toUpperCase());
    return keys.some((k) => deletedSet.has(k));
  };

  let merged = baseList.filter((h) => !isDeleted(h));
  const matchedUpdateKeys = new Set();

  // Pré-indexa updatedMap por código (para evitar que _internalId numérico deslocado sobrescreva outro hidrante)
  const updatesByCode = new Map();
  Object.entries(updatedMap).forEach(([key, payload]) => {
    if (!payload || typeof payload !== 'object') return;
    [payload.codHidrante, payload.nomHidrante].filter(Boolean).forEach((c) => {
      const cu = String(c).trim().toUpperCase();
      if (!updatesByCode.has(cu)) updatesByCode.set(cu, { key, payload });
    });
  });

  merged = merged.map((h) => {
    const hCode = String(h.codHidrante || h.nomHidrante || '').trim().toUpperCase();
    if (hCode && updatesByCode.has(hCode)) {
      const { key, payload } = updatesByCode.get(hCode);
      matchedUpdateKeys.add(key);
      return { ...h, ...payload };
    }
    const candidates = [h._internalId, h.codHidrante, h.nomHidrante].filter(Boolean);
    for (const key of candidates) {
      const upd = updatedMap[key];
      if (upd) {
        const updCode = String(upd.codHidrante || upd.nomHidrante || '').trim().toUpperCase();
        // Só aplica por _internalId se código bater, estiver vazio, ou for promoção Atlas
        if (!hCode || !updCode || hCode === updCode || upd.origem === 'ATLAS_CAESB_CONFIRMADO') {
          matchedUpdateKeys.add(key);
          return { ...h, ...upd };
        }
      }
    }
    return h;
  });

  const existingPrimaryIds = new Set();
  const registerPrimary = (h) => {
    const p = String(h._internalId || h.codHidrante || h.nomHidrante || '').trim().toUpperCase();
    if (p) existingPrimaryIds.add(p);
  };
  merged.forEach(registerPrimary);

  const extraToAppend = [...addedList];
  Object.entries(updatedMap).forEach(([key, payload]) => {
    if (matchedUpdateKeys.has(key) || !payload || typeof payload !== 'object') return;
    if (!payload.codHidrante && !payload.nomHidrante && !payload._internalId) return;
    const rawId = String(payload._internalId || key).toUpperCase();
    if (rawId.startsWith('HID_NEW_') || !rawId.startsWith('HID_')) {
      extraToAppend.push(payload);
    }
  });

  for (const item of extraToAppend) {
    if (!item || isDeleted(item)) continue;
    const primary = String(item._internalId || item.codHidrante || item.nomHidrante || '').trim().toUpperCase();
    if (!primary || existingPrimaryIds.has(primary)) continue;
    merged.push(item);
    registerPrimary(item);
  }

  return suppressDuplicateAtlasHydrants(merged, 75);
}
