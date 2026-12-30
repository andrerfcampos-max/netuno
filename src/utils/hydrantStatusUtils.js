import { RA_LIST, PREFIX_TO_RA_MAP } from './raList';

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
 * Resolve o prefixo canônico de 3 letras da RA (ex.: 'Samambaia' -> 'SAM', 'Brasília' -> 'BSB').
 */
export function getPrefixForRA(raName) {
  if (!raName) return 'DFH';
  const norm = String(raName)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();

  // Procura primeiro em PREFIX_TO_RA_MAP (mais completo para prefixos históricos)
  for (const [prefix, mappedRa] of Object.entries(PREFIX_TO_RA_MAP)) {
    const mappedNorm = String(mappedRa)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .trim();
    if (norm === mappedNorm || norm.includes(mappedNorm) || mappedNorm.includes(norm)) {
      return prefix;
    }
  }

  for (const item of RA_LIST) {
    const itemNorm = item.name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .trim();
    if (norm === itemNorm || norm.includes(itemNorm)) {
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
