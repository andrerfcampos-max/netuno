/**
 * Núcleo de Regras Determinísticas — Vistorias em Lote (Etapa 109)
 * ----------------------------------------------------------------
 * Módulo ESM PURO (sem APIs de navegador) compartilhado entre:
 *   - App (BatchInspectionModal / App.jsx) — lançamento em lote pelo admin no celular
 *   - Script Node (scripts/import_honorato_inspections.cjs) — lançamento via chat/IDE
 *
 * Princípio: a IA (Gemini) apenas EXTRAI os dados brutos (código, relato, data, equipe).
 * Toda decisão crítica (normalização de código, tradução Q1..Q7, defeitos oficiais,
 * status operante/inoperante, validação de datas) é feita AQUI, por regras fixas e testáveis.
 */
import { PROBLEMAS_OFICIAIS, isHidranteRemovido } from './problemUtils.js';

// Espelho de PROBLEMAS_INATIVADORES do InspectionModal.jsx (mantido aqui para uso no Node sem JSX)
export const BATCH_PROBLEMAS_INATIVADORES = [
  'Registro soterrado',
  'Faltam 2 tampões',
  'Faltam todos os tampões',
  'Faltam dois tampões de 2 1/2',
  'Faltam bujões e tampões',
  'Tampa da caixa lacrada',
  'Tampa da caixa lacrada (concretada)',
  'Registro emperrado',
  'Registro não funciona',
  'Hidrante sem água',
  'Hidrante removido ou não encontrado',
  'Registro concretado',
  'Hidrante quebrado no flange',
  'Hidrante quebrado'
];

export const Q1_OPTIONS = ['SIM', 'NÃO, FALTA LUVA'];
export const Q2_OPTIONS = ['SEM ALTERAÇÃO', 'SOTERRADO', 'COM VAZAMENTO', 'EMPERRADO'];
export const Q3_OPTIONS = ['SEM ALTERAÇÃO', 'LACRADA', 'QUEBRADA'];
export const Q4_OPTIONS = ['SIM', 'FALTA 1 TAMPÃO', 'FALTAM 2 TAMPÕES', 'FALTAM TODOS OS TAMPÕES'];

export const DEFAULT_VISTORIADOR = 'Sgt Rrm Honorato';

const stripAccents = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const norm = (s) => stripAccents(s).toLowerCase().replace(/\s+/g, ' ').trim();

// ------------------------------------------------------------------
// 1. Códigos de hidrante
// ------------------------------------------------------------------
/** "TAG 000150" | "tag-150" | "TAG00150" -> "TAG00150" (sempre 5 dígitos). */
export const normalizeHydrantCode = (raw) => {
  if (raw === undefined || raw === null) return '';
  const clean = String(raw).trim().toUpperCase().replace(/[.,;:]/g, '');
  const m = clean.match(/^([A-Z]{3})[\s\-_]*0*(\d+)$/);
  if (m) return m[1] + String(parseInt(m[2], 10)).padStart(5, '0');
  return clean.replace(/[\s\-_]/g, '');
};

// ------------------------------------------------------------------
// 2. Datas
// ------------------------------------------------------------------
/**
 * Interpreta datas no formato dd/mm/aaaa (aceita espaços "23/ 11/2026").
 * Retorna { iso: 'AAAA-MM-DD', display: 'DD/MM/AAAA', valid, issue }.
 * Datas com ano incompleto (ex: "19/11/202") retornam valid=false e issue preenchido.
 */
export const parseBatchDate = (raw, { referenceYear = null, referenceToday = null } = {}) => {
  const out = { raw: raw || '', iso: '', display: '', valid: false, issue: '' };
  if (!raw) { out.issue = 'Data não informada'; return out; }
  const s = String(raw).replace(/\s+/g, '');
  // Anotações de campo costumam trazer só dia/mês ("09/11"): o ano é deduzido do referenceYear
  // (ano anterior se a data cairia no futuro) e sinalizado em yearAssumed para o administrador conferir.
  const short = s.match(/^(\d{1,2})[/\-.](\d{1,2})$/);
  if (short && referenceYear) {
    const day = parseInt(short[1], 10);
    const month = parseInt(short[2], 10);
    const todayIso = referenceToday || `${referenceYear}-12-31`;
    let year = referenceYear;
    const isoOf = (y) => `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (isoOf(year) > todayIso) year -= 1;
    const d = new Date(Date.UTC(year, month - 1, day));
    if (isNaN(d.getTime()) || d.getUTCDate() !== day || d.getUTCMonth() !== month - 1) {
      out.issue = `Data inexistente: "${raw}"`;
      return out;
    }
    out.iso = isoOf(year);
    out.display = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
    out.valid = true;
    out.yearAssumed = true;
    return out;
  }
  const m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{1,4})$/);
  if (!m) { out.issue = `Data em formato não reconhecido: "${raw}"`; return out; }
  const day = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  let yearStr = m[3];
  let year = parseInt(yearStr, 10);
  if (yearStr.length === 2) year = 2000 + year;
  else if (yearStr.length !== 4) {
    out.issue = `Ano incompleto em "${raw}"`;
    if (referenceYear) year = referenceYear; else return out;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  if (isNaN(d.getTime()) || d.getUTCDate() !== day || d.getUTCMonth() !== month - 1) {
    out.issue = `Data inexistente: "${raw}"`;
    return out;
  }
  out.iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  out.display = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
  out.valid = !out.issue;
  return out;
};

/** Diferença absoluta em dias entre duas datas ISO (AAAA-MM-DD). */
const diffDays = (isoA, isoB) => {
  if (!isoA || !isoB) return 0;
  return Math.round(Math.abs(new Date(isoA) - new Date(isoB)) / 86400000);
};

// ------------------------------------------------------------------
// 3. Relato livre -> Formulário Netuno (Q1..Q7)
// ------------------------------------------------------------------
/** Regras de palavras-chave para defeitos do Q6 (sempre nomes da lista oficial). */
const Q6_RULES = [
  { re: /quebrad[oa] no flange/, problem: 'Hidrante quebrado no flange' },
  { re: /(toco|hidrante|coluna|corpo) (esta )?quebrad[oa]/, problem: 'Hidrante quebrado' },
  { re: /vazamento no flange|vazando no flange/, problem: 'Vazamento no flange (operante)' },
  { re: /falta(ndo)? flange|sem flange/, problem: 'Falta flange' },
  { re: /sem agua|nao (sai|tem) agua|seco/, problem: 'Hidrante sem água' },
  { re: /nao encontrad|removid|inexistente/, problem: 'Hidrante removido ou não encontrado' },
  { re: /cercad|bloquead|obstruid[oa] por (muro|grade|cerca)/, problem: 'Hidrante cercado/bloqueado' },
  { re: /esgoto/, problem: 'Caixa do hidrante obstruída com esgoto' },
  { re: /pouca pressao|baixa pressao/, problem: 'Hidrante com pouca pressão' },
  { re: /empenad|torto/, problem: 'Hidrante empenado' },
  { re: /hidrante soterrad/, problem: 'Hidrante soterrado' },
  { re: /abelha/, problem: 'Caixa de registro com enxame de abelhas' },
  { re: /cheia de lixo|com lixo|lixo na caixa/, problem: 'Caixa de registro cheia de lixo' },
  { re: /cheia d.?agua|cheia de agua|alagad/, problem: "Caixa de registro cheia d'água" },
  { re: /muito profund|caixa profunda/, problem: 'Caixa de registro muito profunda' },
  { re: /caixa (de registro )?quebrad/, problem: 'Caixa de registro quebrada' },
  { re: /caixa (de concreto )?danificad/, problem: 'Caixa de concreto danificado' },
  { re: /registro concretad/, problem: 'Registro concretado' },
  { re: /registro danificad/, problem: 'Registro danificado' },
  { re: /registro nao funciona|registro inoperante|registro travado/, problem: 'Registro não funciona' },
  { re: /rosca/, problem: 'Rosca de tampão danificado' },
  { re: /carretel/, problem: 'Carretel do registro danificado' },
  { re: /t ?19|tampa metalica/, problem: 'Tampa metálica T19 quebrada ou removida' },
  { re: /falta(ndo)? (o )?tampao de 4|sem tampao de 4/, problem: 'Falta tampão de 4"' },
  { re: /bujo/, problem: 'Faltam bujões e tampões' }
];

/** Palavras/expressões consideradas "entendidas" (removidas ao medir o que sobrou do relato). */
const KNOWN_FILLERS = /\b(hidra(n|t)antes?|hidrantes?|operantes?|inoperantes?|ok|e|com|sem|o|a|os|as|de|do|da|no|na|esta|estao|tudo|normal|alteracao|alteracoes|falta|faltam|faltando|registro|caixa|tampa)\b/g;

/**
 * Converte o relato textual de campo em respostas do formulário oficial Netuno.
 * @param {string} relato - ex: "inoperante falta tampão e toco quebrado"
 * @param {string|null} statusHint - "OPERANTE" | "INOPERANTE" | null (sugestão da IA, opcional)
 * @returns {{q1,q2,q3,q4,q5,q6:string[],q7,status:'OPERANTE'|'INOPERANTE'|null, unmatched:string, matchedTokens:string[]}}
 */
export const mapRelatoToAnswers = (relato, statusHint = null) => {
  const t = norm(relato);
  const matched = [];
  // Consome a palavra inteira (ex: "tampo" -> "tampoes") para não deixar sobras no relato
  const take = (re) => { const m = t.match(new RegExp(`(?:${re.source})\\w*`)); if (m) { matched.push(m[0]); return true; } return false; };

  let status = null;
  if (/\binoperante\b|\bnao operante\b|\binativo\b/.test(t)) status = 'INOPERANTE';
  else if (/\boperante\b|\bativo\b|\bfuncionando\b/.test(t)) status = 'OPERANTE';
  else if (statusHint === 'OPERANTE' || statusHint === 'INOPERANTE') status = statusHint;
  else if (/\bok\b/.test(t)) status = 'OPERANTE'; // anotação de campo "45 - OK"

  let q1 = 'SIM';
  if (take(/(falta(ndo)?|sem) (a )?luva|luva (faltando|ausente)|falta cabecote/)) q1 = 'NÃO, FALTA LUVA';

  let q2 = 'SEM ALTERAÇÃO';
  if (!/hidrante soterrad/.test(t) && take(/registro soterrad|soterrad/)) q2 = 'SOTERRADO';
  else if (!/flange/.test(t) && take(/vazamento|vazando/)) q2 = 'COM VAZAMENTO';
  else if (take(/emperrad/)) q2 = 'EMPERRADO';

  let q3 = 'SEM ALTERAÇÃO';
  if (!/registro concretad/.test(t) && take(/(caixa|tampa)( da caixa)? (esta )?(lacrad|concretad)|lacrad/)) q3 = 'LACRADA';
  else if (take(/tampa (de concreto |da caixa )?(quebrad|removid)/)) q3 = 'QUEBRADA';

  let q4 = 'SIM';
  if (take(/(faltam|falta|sem) todos (os )?tampo|sem (nenhum )?tampo(es)?\b(?! de 4)/)) q4 = 'FALTAM TODOS OS TAMPÕES';
  else if (take(/(faltam|falta|sem) (2|dois) tampo|faltam (os )?tampoes/)) q4 = 'FALTAM 2 TAMPÕES';
  else if (!/tampao de 4/.test(t) && take(/(falta(ndo)?|sem) (1 |um )?(o )?tampao/)) q4 = 'FALTA 1 TAMPÃO';

  const q6 = [];
  for (const rule of Q6_RULES) {
    if (take(rule.re) && !q6.includes(rule.problem)) q6.push(rule.problem);
  }

  // Mede o que sobrou do relato sem ser compreendido pelas regras
  let leftover = t;
  matched.forEach(m => { leftover = leftover.replace(m, ' '); });
  leftover = leftover.replace(/[^a-z0-9 ]/g, ' ').replace(KNOWN_FILLERS, ' ').replace(/\b\d+\b/g, ' ').replace(/\s+/g, ' ').trim();

  const answers = { q1, q2, q3, q4, q6, q7: '' };
  const inativador = getMotivoInoperante(answers);
  if (inativador) status = 'INOPERANTE';

  return {
    ...answers,
    q7: leftover ? String(relato || '').trim() : '',
    q5: status === 'OPERANTE' ? 'SIM' : status === 'INOPERANTE' ? 'NÃO' : null,
    status,
    unmatched: leftover,
    matchedTokens: matched
  };
};

/** Mesma regra do InspectionModal: problemas que obrigam o hidrante a ser INOPERANTE. */
export const getMotivoInoperante = ({ q2, q3, q4, q6 = [] }) => {
  if ((q6 || []).some(p => /removido|nao encontrado|não encontrado/i.test(p))) return 'Hidrante removido ou não encontrado';
  if (q2 === 'SOTERRADO') return 'Registro está soterrado';
  if (q2 === 'EMPERRADO') return 'Registro está emperrado';
  if (q3 === 'LACRADA') return 'Tampa da caixa está lacrada';
  if (q4 === 'FALTAM 2 TAMPÕES' || q4 === 'FALTAM TODOS OS TAMPÕES') return 'Faltam 2 ou mais tampões';
  const inat = (q6 || []).find(p => BATCH_PROBLEMAS_INATIVADORES.includes(p));
  return inat ? `Problema selecionado: "${inat}"` : null;
};

/** Monta a string de problemas exatamente na ordem do InspectionModal (Q1..Q4, Q6, Obs Q7). */
export const buildProblemList = ({ q1, q2, q3, q4, q6 = [], q7 = '' }, { includeObs = true } = {}) => {
  const p = [];
  if (q1 === 'NÃO, FALTA LUVA') p.push('Falta cabeçote da haste do registro (luva)');
  if (q2 === 'SOTERRADO') p.push('Registro soterrado');
  else if (q2 === 'COM VAZAMENTO') p.push('Registro com vazamento');
  else if (q2 === 'EMPERRADO') p.push('Registro emperrado');
  if (q3 === 'LACRADA') p.push('Tampa da caixa lacrada (concretada)');
  else if (q3 === 'QUEBRADA') p.push('Tampa de concreto quebrada ou removida');
  if (q4 === 'FALTA 1 TAMPÃO') p.push('Falta tampão de 2.1/2"');
  else if (q4 === 'FALTAM 2 TAMPÕES') p.push('Faltam dois tampões de 2 1/2');
  else if (q4 === 'FALTAM TODOS OS TAMPÕES') p.push('Faltam todos os tampões');
  (Array.isArray(q6) ? q6 : []).forEach(x => { const v = String(x || '').trim(); if (v && !p.includes(v)) p.push(v); });
  if (includeObs && q7 && String(q7).trim()) p.push(`Obs: ${String(q7).trim()}`);
  return p.join(' | ');
};

/** Verifica se um defeito pertence à lista oficial de 33 problemas. */
export const isOfficialProblem = (p) => PROBLEMAS_OFICIAIS.some(o => norm(o) === norm(p));

// ------------------------------------------------------------------
// 4. Índice da base e montagem dos itens de revisão
// ------------------------------------------------------------------
export const buildHydrantIndex = (hidrantes = []) => {
  const byCode = new Map();
  hidrantes.forEach((h, idx) => {
    [h.nomHidrante, h.codHidrante].forEach(v => {
      if (v === undefined || v === null || v === '') return;
      const k = normalizeHydrantCode(v);
      if (k && !byCode.has(k)) byCode.set(k, idx);
    });
  });
  return { byCode, list: hidrantes };
};

/** true se o código veio só com número (anotação de campo sem prefixo de região, ex: "45", "013"). */
export const isBareNumericCode = (raw) => /^\d{1,5}$/.test(String(raw || '').trim().replace(/[.,;:]/g, ''));

/** Lista de regiões (prefixo de 3 letras) presentes na base, com a localidade predominante. */
export const listRegionPrefixes = (hidrantes = []) => {
  const map = new Map();
  hidrantes.forEach(h => {
    const m = String(h.nomHidrante || h.codHidrante || '').trim().toUpperCase().match(/^([A-Z]{3})\s*\d/);
    if (!m) return;
    const p = m[1];
    if (!map.has(p)) map.set(p, { prefix: p, count: 0, locs: new Map() });
    const e = map.get(p);
    e.count += 1;
    const loc = String(h.dscLocalidade || '').trim();
    if (loc) e.locs.set(loc, (e.locs.get(loc) || 0) + 1);
  });
  return [...map.values()].map(e => {
    const loc = [...e.locs.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    return { prefix: e.prefix, localidade: loc, count: e.count };
  }).sort((a, b) => a.localidade.localeCompare(b.localidade) || a.prefix.localeCompare(b.prefix));
};

// Nomes usados em campo que não batem 1:1 com a localidade da base (ex: "SUDOESTE E OCTOGONAL" tem SUD e OCT).
const REGION_ALIASES = { sudoeste: 'SUD', octogonal: 'OCT' };

/** Converte o nome da região escrito no lote ("Sudoeste", "SUD", "Taguatinga") no prefixo dos códigos. */
export const resolveRegionPrefix = (regiao, hidrantes = []) => {
  const t = norm(regiao);
  if (!t) return '';
  const regions = listRegionPrefixes(hidrantes);
  const up = t.toUpperCase();
  if (/^[A-Z]{3}$/.test(up) && regions.some(r => r.prefix === up)) return up;
  for (const [alias, prefix] of Object.entries(REGION_ALIASES)) {
    if (new RegExp(`\\b${alias}\\b`).test(t) && regions.some(r => r.prefix === prefix)) return prefix;
  }
  const candidates = regions.filter(r => {
    const l = norm(r.localidade);
    return l && (l === t || t.includes(l) || l.includes(t));
  }).sort((a, b) => b.count - a.count);
  return candidates[0]?.prefix || '';
};

const dateOnlyOf = (s) => {
  const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[1]}/${m[2]}/${m[3]}` : '';
};

/** true se o hidrante já tem vistoria registrada na data (dd/mm/aaaa). */
export const hasInspectionOnDate = (hydrant, dateDisplay) => {
  const d = dateOnlyOf(dateDisplay);
  if (!hydrant || !d) return false;
  const hist = Array.isArray(hydrant.HISTORICO_VISTORIAS) ? hydrant.HISTORICO_VISTORIAS : [];
  return hist.some(hv => dateOnlyOf(hv.datHoraVistoria) === d) || dateOnlyOf(hydrant.datHoraUltimaVistoria) === d;
};

/** Nome canônico do vistoriador (ex: "Sgt Honorato" -> "Sgt Rrm Honorato"). */
export const canonicalVistoriador = (name) => {
  const n = String(name || '').trim();
  if (!n || /honorato/i.test(n)) return DEFAULT_VISTORIADOR;
  return n;
};

/**
 * Converte a extração bruta da IA em itens prontos para revisão, com alertas.
 * @param {{lotes:Array<{data?:string, dataMensagens?:string, vistoriador?:string, equipe?:string, itens:Array<{codigo:string, relato?:string, status?:string, horaMensagem?:string, dataMensagem?:string}>}>}} extraction
 * @param {Array} hidrantes - base atual
 * @param {{today?: string}} opts - today em ISO (AAAA-MM-DD) para validar datas futuras
 */
export const buildReviewItems = (extraction, hidrantes, { today = null, regiaoPrefix = '' } = {}) => {
  const index = buildHydrantIndex(hidrantes);
  const items = [];
  const nowLocal = new Date();
  const todayIso = today || `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;
  const refYear = parseInt(todayIso.slice(0, 4), 10);
  const dateOpts = { referenceYear: refYear, referenceToday: todayIso };
  const forcedPrefix = String(regiaoPrefix || '').trim().toUpperCase();
  const globalPrefix = forcedPrefix || resolveRegionPrefix(extraction?.regiao, hidrantes);

  (extraction?.lotes || []).forEach((lote, loteIdx) => {
    const declared = parseBatchDate(lote.data, dateOpts);
    const msgDate = parseBatchDate(lote.dataMensagens, dateOpts);
    const lotePrefix = forcedPrefix || resolveRegionPrefix(lote.regiao, hidrantes) || globalPrefix;
    const loteAlerts = [];
    let chosen = declared;
    if (declared.valid && declared.yearAssumed) {
      loteAlerts.push({ level: 'warn', code: 'ano_assumido', msg: `Data anotada sem ano ("${declared.raw}"). Assumido ${declared.display} — confirme.` });
    }
    if (!declared.valid) {
      if (msgDate.valid) {
        loteAlerts.push({ level: 'warn', code: 'data_corrigida', msg: `${declared.issue || 'Data do lote inválida'}. Sugerida a data das mensagens (${msgDate.display}) — confirme.` });
        chosen = msgDate;
      } else if (declared.iso) {
        loteAlerts.push({ level: 'warn', code: 'data_suspeita', msg: `${declared.issue}. Assumido ${declared.display} — confirme.` });
      } else if (!lote.data && !lote.dataMensagens) {
        // Folha/texto sem data nenhuma: usa a data de hoje (o administrador confere na revisão).
        chosen = parseBatchDate(todayIso.split('-').reverse().join('/'));
        loteAlerts.push({ level: 'warn', code: 'data_atual', msg: `Data não informada. Assumida a data de hoje (${chosen.display}) — confirme.` });
      } else {
        loteAlerts.push({ level: 'error', code: 'sem_data', msg: declared.issue || 'Data do lote não identificada.' });
      }
    } else if (msgDate.valid && diffDays(declared.iso, msgDate.iso) > 2) {
      loteAlerts.push({ level: 'warn', code: 'data_divergente', msg: `Data informada (${declared.display}) difere ${diffDays(declared.iso, msgDate.iso)} dias da data das mensagens (${msgDate.display}).` });
    }
    if (chosen.iso && chosen.iso > todayIso) {
      loteAlerts.push({ level: 'error', code: 'data_futura', msg: `Data ${chosen.display} está no futuro.` });
    }

    (lote.itens || []).forEach((it, itIdx) => {
      // Código só com número: NUNCA casa direto com a base (era assim que "45" virava SAM00007);
      // recebe o prefixo da região do lote ("Sudoeste" -> SUD00045) ou fica pendente.
      const bare = isBareNumericCode(it.codigo);
      const code = bare
        ? (lotePrefix ? normalizeHydrantCode(`${lotePrefix}${String(it.codigo).trim()}`) : String(parseInt(it.codigo, 10)))
        : normalizeHydrantCode(it.codigo);
      const idx = bare && !lotePrefix ? undefined : index.byCode.get(code);
      const hydrant = idx !== undefined ? hidrantes[idx] : null;
      const ans = mapRelatoToAnswers(it.relato || '', (it.status || '').toUpperCase() || null);
      const alerts = [...loteAlerts];

      if (bare && !lotePrefix) alerts.push({ level: 'error', code: 'sem_regiao', msg: `Código "${it.codigo}" anotado só com número e sem região identificada. Escolha a região no topo da revisão.` });
      else if (!hydrant) alerts.push({ level: 'error', code: 'nao_encontrado', msg: `Hidrante ${code || it.codigo} não encontrado na base.` });
      if (!ans.status) alerts.push({ level: 'error', code: 'sem_status', msg: 'Não foi possível identificar se está operante ou inoperante.' });
      if (ans.unmatched) alerts.push({ level: 'info', code: 'relato_parcial', msg: `Trecho não reconhecido: "${ans.unmatched}". Relato copiado para Observação — selecione o defeito oficial se houver.` });
      const iaStatus = (it.status || '').toUpperCase();
      if (iaStatus && ans.status && iaStatus !== ans.status) alerts.push({ level: 'warn', code: 'status_ajustado', msg: `Status ajustado para ${ans.status} pela regra oficial (relato indica defeito inativador).` });

      const jaCadastrada = Boolean(hydrant && chosen.display && hasInspectionOnDate(hydrant, chosen.display));
      if (jaCadastrada) alerts.push({ level: 'warn', code: 'ja_vistoriado', msg: `DUPLICIDADE: já existe vistoria deste hidrante em ${chosen.display}. Desmarcada — marque só se quiser SUBSTITUIR a existente.` });

      items.push({
        key: `L${loteIdx}_I${itIdx}_${code}`,
        include: Boolean(hydrant) && !jaCadastrada,
        jaCadastrada,
        codigoOriginal: it.codigo,
        code,
        hydrantIdx: idx,
        hydrantLabel: hydrant ? `${hydrant.nomHidrante || code} — ${hydrant.dscLocalidade || ''}`.trim() : '',
        relato: it.relato || '',
        local: it.local || '',
        hora: it.horaMensagem || '',
        date: chosen.display,
        vistoriadorNome: canonicalVistoriador(lote.vistoriador),
        equipeVistoria: lote.equipe || '',
        q1: ans.q1, q2: ans.q2, q3: ans.q3, q4: ans.q4, q5: ans.q5,
        q6: ans.q6, q7: ans.q7,
        status: ans.status,
        alerts
      });
    });
  });

  // Duplicidade dentro do lote (mesmo hidrante): mantém o de data mais recente incluído
  const byCode = new Map();
  items.forEach(item => {
    if (!item.code) return;
    if (!byCode.has(item.code)) byCode.set(item.code, []);
    byCode.get(item.code).push(item);
  });
  byCode.forEach(group => {
    if (group.length < 2) return;
    const toIso = (d) => { const p = parseBatchDate(d); return p.iso || ''; };
    const sorted = [...group].sort((a, b) => toIso(a.date).localeCompare(toIso(b.date)));
    const sameDay = new Set(group.map(g => g.date)).size < group.length;
    group.forEach(item => {
      item.alerts.push({ level: 'warn', code: 'duplicado_lote', msg: `${item.code} aparece ${group.length}x no envio (${group.map(g => g.date || '?').join(', ')}). As vistorias são gravadas em ordem cronológica.` });
    });
    if (sameDay) {
      // Mesmo hidrante na mesma data: inclui apenas a última ocorrência
      const seen = new Set();
      [...sorted].reverse().forEach(item => {
        if (seen.has(item.date)) item.include = false; else seen.add(item.date);
      });
    }
  });

  return items;
};

/** Valida um item antes da gravação. Retorna lista de erros impeditivos. */
export const validateItemForCommit = (item) => {
  const errs = [];
  if (item.hydrantIdx === undefined || item.hydrantIdx === null) errs.push('Hidrante não encontrado na base');
  if (!parseBatchDate(item.date).valid) errs.push('Data inválida');
  if (item.status !== 'OPERANTE' && item.status !== 'INOPERANTE') errs.push('Status não definido');
  const motivo = getMotivoInoperante(item);
  if (item.status === 'OPERANTE' && motivo) errs.push(`Não pode ser OPERANTE: ${motivo}`);
  if (item.status === 'INOPERANTE' && !buildProblemList(item)) errs.push('Inoperante exige ao menos um defeito ou observação');
  return errs;
};

// ------------------------------------------------------------------
// 5. Aplicação da vistoria ao hidrante (idempotente por hidrante + data)
// ------------------------------------------------------------------
/**
 * Gera o objeto do hidrante atualizado com a nova vistoria.
 * - Arquiva a vistoria anterior no HISTORICO_VISTORIAS se ainda não estiver arquivada.
 * - Se já houver registro na mesma data, SUBSTITUI (reenvio não duplica).
 * - Só altera o "estado atual" do hidrante se a vistoria for a mais recente.
 * @param {Object} hydrant
 * @param {Object} item - item revisado (q1..q7, status, date dd/mm/aaaa, hora, vistoriadorNome, equipeVistoria)
 * @param {{lancadoPor?: {nome?:string, matricula?:string}, nowIso?: string}} opts
 */
export const applyBatchInspection = (hydrant, item, { lancadoPor = null, nowIso = null } = {}) => {
  const dt = parseBatchDate(item.date);
  const hora = /^\d{1,2}:\d{2}$/.test(String(item.hora || '').trim()) ? String(item.hora).trim().padStart(5, '0') : '12:00';
  const dataHora = `${dt.display} ${hora}:00`;
  const isOperante = item.status === 'OPERANTE';
  const problemas = buildProblemList(item);
  const obs = String(item.q7 || '').trim();
  const now = nowIso || new Date().toISOString();

  const hist = Array.isArray(hydrant.HISTORICO_VISTORIAS) ? hydrant.HISTORICO_VISTORIAS.map(h => ({ ...h })) : [];

  const prevDate = hydrant.datHoraUltimaVistoria;
  if (prevDate && prevDate !== '-' && dateOnlyOf(prevDate) !== dt.display) {
    const archived = hist.some(h => dateOnlyOf(h.datHoraVistoria) === dateOnlyOf(prevDate));
    if (!archived) {
      hist.push({
        idVistoria: `vist_prev_${normalizeHydrantCode(hydrant.nomHidrante || hydrant.codHidrante)}_${dateOnlyOf(prevDate).replace(/\//g, '')}`,
        datHoraVistoria: prevDate,
        flgAtivo: hydrant.flgAtivo !== undefined ? hydrant.flgAtivo : true,
        problemasHidrante: hydrant.problemasHidrante || '',
        dscObservacao: hydrant.dscObservacao || '',
        vistoriadorNome: hydrant.vistoriadorNome || hydrant.vistoriador || 'Registro Anterior',
        vistoriadorMatricula: hydrant.vistoriadorMatricula || '-',
        equipe: hydrant.equipeVistoria || '-',
        fotoVistoria: hydrant.fotoVistoria || null,
        fotosVistoria: hydrant.fotosVistoria || []
      });
    }
  }

  const record = {
    idVistoria: `vist_lote_${normalizeHydrantCode(hydrant.nomHidrante || hydrant.codHidrante)}_${dt.iso.replace(/-/g, '')}`,
    datHoraVistoria: dataHora,
    flgAtivo: isOperante,
    problemasHidrante: problemas,
    dscObservacao: obs,
    vistoriadorNome: item.vistoriadorNome || DEFAULT_VISTORIADOR,
    vistoriadorMatricula: item.vistoriadorMatricula || '-',
    equipe: item.equipeVistoria || '',
    origem: 'lote_ia',
    lancadoPor: lancadoPor ? { nome: lancadoPor.nome || '', matricula: lancadoPor.matricula || '' } : null,
    lancadoEm: now,
    fotoVistoria: null,
    fotosVistoria: []
  };

  const sameIdx = hist.findIndex(h => dateOnlyOf(h.datHoraVistoria) === dt.display);
  if (sameIdx >= 0) hist[sameIdx] = { ...hist[sameIdx], ...record, datHoraEdicao: now };
  else hist.push(record);

  // Ordena cronologicamente (mais antiga -> mais recente), padrão do histórico
  const toKey = (s) => { const d = dateOnlyOf(s); return d ? d.split('/').reverse().join('') : ''; };
  hist.sort((a, b) => toKey(a.datHoraVistoria).localeCompare(toKey(b.datHoraVistoria)));

  const latest = hist[hist.length - 1];
  const isLatest = dateOnlyOf(latest.datHoraVistoria) === dt.display;

  const marcadoComoRemovido = isHidranteRemovido({ problemasHidrante: problemas });
  const updated = { ...hydrant, HISTORICO_VISTORIAS: hist, ultimaAtualizacao: now };
  if (isLatest || !prevDate || prevDate === '-') {
    Object.assign(updated, {
      flgAtivo: isOperante,
      status: isOperante ? 'Operante' : 'Inoperante',
      problemasHidrante: problemas,
      dscObservacao: obs,
      observacoes: obs,
      obsVistoria: obs,
      datHoraVistoria: dataHora,
      datHoraUltimaVistoria: dataHora,
      vistoriadorNome: record.vistoriadorNome,
      vistoriador: record.vistoriadorNome,
      vistoriadorMatricula: record.vistoriadorMatricula,
      matricula: record.vistoriadorMatricula,
      equipeVistoria: record.equipe,
      fotoVistoria: null,
      fotosVistoria: [],
      isInconsistent: marcadoComoRemovido ? true : (hydrant.isInconsistent || false),
      flgRemovido: marcadoComoRemovido ? true : (hydrant.flgRemovido || false),
      motivoInconsistencia: marcadoComoRemovido ? 'Hidrante removido em vistoria de campo' : (hydrant.motivoInconsistencia || undefined)
    });
  }
  return { hydrant: updated, isLatest, dataHora, problemas, isOperante };
};

/** ID determinístico de auditoria (reenvio do mesmo lote não duplica eventos). */
export const batchAuditId = (code, dateDisplay) => `audit_lote_${normalizeHydrantCode(code)}_${String(dateDisplay || '').replace(/\//g, '')}`;
