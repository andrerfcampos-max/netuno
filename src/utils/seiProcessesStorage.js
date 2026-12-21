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

export const loadCityCycleConfig = () => {
  try {
    const raw = localStorage.getItem(CITY_CYCLE_CONFIG_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : { cycleStartDate: null, cycleNumber: 1 };
  } catch (_) {
    return { cycleStartDate: null, cycleNumber: 1 };
  }
};

export const saveCityCycleConfig = (cfg) => {
  try {
    const clean = {
      cycleStartDate: cfg?.cycleStartDate || null,
      cycleNumber: Number(cfg?.cycleNumber) || 1,
      updatedAt: new Date().toISOString()
    };
    localStorage.setItem(CITY_CYCLE_CONFIG_KEY, JSON.stringify(clean));
    return clean;
  } catch (_) {
    return cfg;
  }
};
