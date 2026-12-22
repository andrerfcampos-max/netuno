/**
 * Persistência local e sincronização de Processos SEI (Parte 1 & Parte 2)
 * e do Marco de Ciclo de Vistorias das RAs.
 */

const SEI_PROCESSES_KEY = 'netuno_sei_processes_v1';
const CITY_CYCLE_CONFIG_KEY = 'netuno_city_cycle_config_v1';

export const SEI_STATUS = {
  AGUARDANDO_ASSINATURA: 'aguardando_assinatura',
  ASSINADO_PRONTO: 'assinado_pronto',
  CONCLUIDO: 'concluido'
};

export const normalizeSeiProcessKey = (numeroOrId) => {
  return String(numeroOrId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
};

export const loadSeiProcesses = () => {
  try {
    const raw = localStorage.getItem(SEI_PROCESSES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
};

export const saveSeiProcesses = (list) => {
  try {
    const clean = Array.isArray(list) ? list : [];
    localStorage.setItem(SEI_PROCESSES_KEY, JSON.stringify(clean));
    return clean;
  } catch (_) {
    return [];
  }
};

export const mergeSeiProcesses = (localList = [], cloudList = []) => {
  const map = new Map();
  const put = (item) => {
    if (!item) return;
    const key = normalizeSeiProcessKey(item.numeroProcesso || item.idProcedimento || item.id);
    if (!key) return;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...item, id: item.id || key });
      return;
    }
    const prevTs = new Date(prev.updatedAt || prev.createdAt || 0).getTime();
    const curTs = new Date(item.updatedAt || item.createdAt || 0).getTime();
    if (curTs >= prevTs) {
      map.set(key, {
        ...prev,
        ...item,
        id: item.id || prev.id || key,
        hydrantIds: (Array.isArray(item.hydrantIds) && item.hydrantIds.length > 0) ? item.hydrantIds : (prev.hydrantIds || [])
      });
    }
  };
  (localList || []).forEach(put);
  (cloudList || []).forEach(put);
  return Array.from(map.values()).sort((a, b) => {
    const ta = new Date(a.updatedAt || a.createdAt || 0).getTime();
    const tb = new Date(b.updatedAt || b.createdAt || 0).getTime();
    return tb - ta;
  });
};

export const upsertSeiProcessLocal = (record) => {
  if (!record) return loadSeiProcesses();
  const current = loadSeiProcesses();
  const key = normalizeSeiProcessKey(record.numeroProcesso || record.idProcedimento || record.id);
  if (!key) return current;

  const nowIso = new Date().toISOString();
  const idx = current.findIndex(p => normalizeSeiProcessKey(p.numeroProcesso || p.idProcedimento || p.id) === key);
  const nextRecord = {
    ...(idx >= 0 ? current[idx] : {}),
    ...record,
    id: record.id || (idx >= 0 ? current[idx].id : key),
    updatedAt: record.updatedAt || nowIso,
    createdAt: (idx >= 0 ? current[idx].createdAt : null) || record.createdAt || nowIso
  };

  if (idx >= 0) {
    current[idx] = nextRecord;
  } else {
    current.unshift(nextRecord);
  }
  return saveSeiProcesses(current);
};

export const ensureCurrentYearCycleConfig = (cfg = null) => {
  const now = new Date();
  const currentYear = now.getFullYear();
  const rawYear = Number(cfg?.cycleYear) || (cfg?.cycleStartDate ? new Date(cfg.cycleStartDate).getFullYear() : currentYear);
  const manualList = Array.isArray(cfg?.manualCompletedCities) ? cfg.manualCompletedCities : [];

  // Virada automática de ano: inicia novo ciclo com o nome do novo ano e limpa marcações manuais,
  // mantendo a sequência contínua da fila de cidades intacta.
  if (rawYear < currentYear) {
    return {
      cycleYear: currentYear,
      cycleName: String(currentYear),
      cycleStartDate: new Date(currentYear, 0, 1, 0, 0, 0, 0).toISOString(),
      cycleNumber: (Number(cfg?.cycleNumber) || 1) + 1,
      manualCompletedCities: [],
      updatedAt: now.toISOString(),
      autoRolledOver: true
    };
  }

  return {
    cycleYear: rawYear,
    cycleName: String(cfg?.cycleName || rawYear),
    cycleStartDate: cfg?.cycleStartDate || new Date(rawYear, 0, 1, 0, 0, 0, 0).toISOString(),
    cycleNumber: Number(cfg?.cycleNumber) || 1,
    manualCompletedCities: manualList,
    updatedAt: cfg?.updatedAt || null,
    autoRolledOver: false
  };
};

export const loadCityCycleConfig = () => {
  try {
    const raw = localStorage.getItem(CITY_CYCLE_CONFIG_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    const normalized = ensureCurrentYearCycleConfig(parsed && typeof parsed === 'object' ? parsed : null);
    if (normalized.autoRolledOver) {
      saveCityCycleConfig(normalized);
    }
    return normalized;
  } catch (_) {
    return ensureCurrentYearCycleConfig(null);
  }
};

export const saveCityCycleConfig = (cfg) => {
  try {
    const currentYear = new Date().getFullYear();
    const cycleYear = Number(cfg?.cycleYear) || currentYear;
    const clean = {
      cycleYear,
      cycleName: String(cfg?.cycleName || cycleYear),
      cycleStartDate: cfg?.cycleStartDate || new Date(cycleYear, 0, 1, 0, 0, 0, 0).toISOString(),
      cycleNumber: Number(cfg?.cycleNumber) || 1,
      manualCompletedCities: Array.isArray(cfg?.manualCompletedCities) ? cfg.manualCompletedCities : [],
      updatedAt: cfg?.updatedAt || new Date().toISOString()
    };
    localStorage.setItem(CITY_CYCLE_CONFIG_KEY, JSON.stringify(clean));
    return clean;
  } catch (_) {
    return cfg;
  }
};
