// Lista Oficial dos 33 Problemas Técnicos (memorial_DESCRITIVO.MD.txt)
export const PROBLEMAS_OFICIAIS = [
  "Caixa do hidrante obstruída com esgoto",
  "Hidrante sem água",
  "Hidrante removido ou não encontrado",
  "Hidrante cercado/bloqueado",
  "Falta tampão de 2.1/2\"",
  "Falta tampão de 4\"",
  "Tampa da caixa lacrada (concretada)",
  "Tampa de concreto quebrada ou removida",
  "Tampa metálica T19 quebrada ou removida",
  "Caixa de registro muito profunda",
  "Caixa de registro cheia de lixo",
  "Caixa de registro cheia d'água",
  "Caixa de registro quebrada",
  "Caixa de registro com enxame de abelhas",
  "Falta cabeçote da haste do registro (luva)",
  "Registro com vazamento",
  "Registro emperrado",
  "Faltam bujões e tampões",
  "Rosca de tampão danificado",
  "Carretel do registro danificado",
  "Hidrante com pouca pressão",
  "Hidrante quebrado no flange",
  "Registro concretado",
  "Faltam dois tampões de 2 1/2",
  "Registro danificado",
  "Caixa de concreto danificado",
  "Falta flange",
  "Registro não funciona",
  "Hidrante quebrado",
  "Hidrante soterrado",
  "Registro soterrado",
  "Hidrante empenado",
  "Vazamento no flange (operante)"
];

/**
 * Remove aspas espúrias (início e fim) preservando notação de polegadas (ex: 2.1/2" ou 4")
 * e remove pontuações residuais de separação.
 */
export const sanitizeProblem = (problemStr) => {
  if (!problemStr) return '';
  let str = String(problemStr).trim();
  
  // Remove aspas no início: ", ', “, ”, `, etc.
  str = str.replace(/^["'“”`]+/, '').trim();
  
  // Remove aspas no final se não for precedido de dígito (polegadas)
  if (!/\d["'“”]$/.test(str)) {
    str = str.replace(/["'“”`]+$/, '').trim();
  }
  
  // Corrige aspas duplas no final como 2.1/2"" -> 2.1/2"
  str = str.replace(/""+$/, '"');
  
  // Remove pontuações de separação soltas nas extremidades
  str = str.replace(/^[;|,.\s]+/, '').replace(/[;|,.\s]+$/, '').trim();
  
  return str;
};

/**
 * Normaliza o nome do problema para o padrão canônico em UPPERCASE,
 * casando com a lista oficial de 33 problemas técnicos.
 */
export const normalizeProblemName = (p) => {
  const clean = sanitizeProblem(p);
  if (!clean) return '';
  
  const upper = clean.toUpperCase();
  
  // 1. Casamento direto por comparação exata maiúscula
  const exactMatch = PROBLEMAS_OFICIAIS.find(oficial => oficial.toUpperCase() === upper);
  if (exactMatch) {
    return exactMatch.toUpperCase();
  }
  
  // 2. Casamento sem acentos e espaços normalizados
  const cleanNorm = upper.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, ' ');
  const matchFuzzy = PROBLEMAS_OFICIAIS.find(oficial => {
    const ofNorm = oficial.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, ' ');
    return ofNorm === cleanNorm;
  });
  if (matchFuzzy) {
    return matchFuzzy.toUpperCase();
  }
  
  return upper;
};

/**
 * Extrai lista de problemas únicos a partir de uma string composta delimitada por ; | ou quebra de linha.
 */
export const extractProblemsList = (raw) => {
  if (!raw || typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '-' || trimmed.toLowerCase() === 'nenhum' || trimmed.toLowerCase() === 'falso' || trimmed === '.') return [];
  
  return trimmed.split(/[;|\n]+|\s+[-/]\s+/)
    .map(p => p.trim())
    .filter(p => {
      if (!p || p === '-' || p === '.') return false;
      const lower = p.toLowerCase();
      // Ignora observações textuais descritivas livres para não poluir os 33 defeitos técnicos
      if (lower.startsWith('obs:') || lower.startsWith('obs.:') || lower.startsWith('observação:') || lower.startsWith('observacao:')) {
        return false;
      }
      return true;
    })
    .map(p => normalizeProblemName(p))
    .filter(p => p && p !== '-' && p !== '.');
};

/**
 * Verifica se o hidrante possui a condição ou defeito de removido / não encontrado.
 * Pela regra institucional, hidrantes com esse defeito não devem constar no relatório CAESB.
 */
export const isHidranteRemovido = (h) => {
  if (!h) return false;
  if (h.flgRemovido) return true;
  
  if (h.problemasHidrante) {
    const list = extractProblemsList(String(h.problemasHidrante));
    if (list.some(p => p.includes('REMOVIDO') || p.includes('NÃO ENCONTRADO') || p.includes('NAO ENCONTRADO'))) {
      return true;
    }
    const rawLower = String(h.problemasHidrante).toLowerCase();
    if (rawLower.includes('removido') || rawLower.includes('não encontrado') || rawLower.includes('nao encontrado')) {
      return true;
    }
  }

  if (h.motivoInoperante) {
    const mLower = String(h.motivoInoperante).toLowerCase();
    if (mLower.includes('removido') || mLower.includes('não encontrado') || mLower.includes('nao encontrado')) {
      return true;
    }
  }

  if (h.motivoInconsistencia) {
    const mLower = String(h.motivoInconsistencia).toLowerCase();
    if (mLower.includes('removido') || mLower.includes('não encontrado') || mLower.includes('nao encontrado')) {
      return true;
    }
  }

  return false;
};

/**
 * Verifica se o hidrante possui o defeito "Hidrante cercado/bloqueado".
 * A CAESB não resolve esse problema, então o hidrante não deve constar no relatório CAESB.
 */
export const isHidranteCercadoBloqueado = (h) => {
  if (!h || !h.problemasHidrante) return false;
  const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return norm(h.problemasHidrante).includes('cercado');
};

/** Hidrantes que ficam de fora do relatório CAESB (removido/não encontrado ou cercado/bloqueado). */
export const isExcluidoRelatorioCaesb = (h) => isHidranteRemovido(h) || isHidranteCercadoBloqueado(h);

/**
 * Retorna a descrição resumida dos problemas atuais de um hidrante para registro de Processo SEI.
 */
export const getHydrantCurrentProblemSnapshot = (h) => {
  if (!h) return '';
  const probs = sanitizeProblem(h.problemasHidrante || '');
  if (probs) return probs;
  if (h.flgAtivo === false) return 'INOPERANTE (Necessita Manutenção)';
  return '';
};

/**
 * Verifica se um hidrante já possui Processo SEI registrado e se o problema atual
 * coincide com o problema registrado naquele processo (reincidência).
 */
export const getHydrantSeiRecurrence = (h) => {
  if (!h) {
    return { hasSei: false, processoSei: '', isSameProblem: false, registeredProblem: '' };
  }
  const processoSei = String(h.processoSei || '').trim();
  if (!processoSei) {
    return { hasSei: false, processoSei: '', isSameProblem: false, registeredProblem: '' };
  }

  const registeredProblem = String(h.processoSeiProblema || '').trim();
  const currentProbs = extractProblemsList(h.problemasHidrante || '');
  const hasCurrentIssue = !h.flgAtivo || currentProbs.length > 0;

  if (!hasCurrentIssue) {
    return { hasSei: true, processoSei, isSameProblem: false, registeredProblem };
  }

  // Se o processo foi salvo sem snapshot de problema, assume que se refere ao problema atual
  if (!registeredProblem) {
    return { hasSei: true, processoSei, isSameProblem: true, registeredProblem: '' };
  }

  const regProbs = extractProblemsList(registeredProblem);
  if (regProbs.length === 0 || currentProbs.length === 0) {
    const currentSnapshot = getHydrantCurrentProblemSnapshot(h).toLowerCase();
    const isSameFallback =
      registeredProblem.toLowerCase() === currentSnapshot ||
      (!h.flgAtivo && registeredProblem.toLowerCase().includes('inoperante'));
    return { hasSei: true, processoSei, isSameProblem: isSameFallback, registeredProblem };
  }

  const currentSet = new Set(currentProbs);
  const isSameProblem = regProbs.some((p) => currentSet.has(p));
  return { hasSei: true, processoSei, isSameProblem, registeredProblem };
};
