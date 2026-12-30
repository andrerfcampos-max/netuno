import { getSupabaseClient, isCloudConfigured } from './supabase';
import { loadMissions, saveMissions, loadFolders, saveFolders, loadHydrantChanges, saveHydrantChanges } from '../utils/storage';
import { dateToIsoString, parseDate, formatDateTimeDisplay } from '../utils/dateUtils';
import { saveOfflinePhotoBundle, getOfflinePhotoBundle, deleteOfflinePhotoBundle } from '../utils/photoStorage';

// ============================================================================
// SUPABASE STORAGE: UPLOAD DE FOTOS DE VISTORIAS (EVITA BASE64 NO POSTGRES)
// ============================================================================
const STORAGE_BUCKET_VISTORIAS = 'vistorias-fotos';
const STORAGE_BUCKET_PERFIL = 'hidrantes-perfil';
const IDB_PHOTO_PREFIX = '__IDB_PHOTO__:';
const uploadedDataUrlCache = new Map();

const isBase64Image = (val) => typeof val === 'string' && val.trim().startsWith('data:image/');

const dataUrlToBlob = (dataUrl) => {
  const parts = String(dataUrl).split(',');
  if (parts.length < 2) return null;
  const mimeMatch = parts[0].match(/data:([^;]+);base64/i);
  const contentType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const ext = contentType.includes('png') ? 'png' : (contentType.includes('webp') ? 'webp' : 'jpg');
  const binary = atob(parts[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { blob: new Blob([bytes], { type: contentType }), contentType, ext };
};

const uploadInspectionPhotoToStorage = async (client, dataUrl, hydrantKey, suffix = '0', bucket = STORAGE_BUCKET_VISTORIAS) => {
  if (!isBase64Image(dataUrl)) return dataUrl;
  const cleanUrl = dataUrl.trim();
  const cacheKey = `${bucket}:${cleanUrl}`;
  if (uploadedDataUrlCache.has(cacheKey)) {
    return uploadedDataUrlCache.get(cacheKey);
  }

  try {
    const converted = dataUrlToBlob(cleanUrl);
    if (!converted) return null;
    const safeKey = sanitizeKey(hydrantKey || 'HID');
    const filePath = `${safeKey}/${Date.now()}_${sanitizeKey(suffix)}.${converted.ext}`;

    const { error } = await client.storage
      .from(bucket)
      .upload(filePath, converted.blob, {
        contentType: converted.contentType,
        cacheControl: '31536000',
        upsert: true
      });

    if (error) {
      console.warn(`[Storage] Erro ao enviar foto para ${bucket}:`, error.message);
      return null;
    }

    const { data } = client.storage.from(bucket).getPublicUrl(filePath);
    const publicUrl = data?.publicUrl || null;
    if (publicUrl) {
      if (uploadedDataUrlCache.size > 150) uploadedDataUrlCache.clear();
      uploadedDataUrlCache.set(cacheKey, publicUrl);
    }
    return publicUrl;
  } catch (err) {
    console.warn('[Storage] Falha inesperada no upload de foto:', err);
    return null;
  }
};

/**
 * Sobe todas as fotos Base64 de um hidrante/vistoria para o Supabase Storage,
 * deduplicando fotos idênticas e substituindo-as pelas URLs públicas.
 * Retorna { ok: boolean, data: object }. Se algum upload falhar, ok=false.
 */
const uploadHydrantBase64Photos = async (client, entity) => {
  if (!entity || typeof entity !== 'object') return { ok: true, data: entity };

  const hydrantKey = entity.nomHidrante || entity.codHidrante || entity._internalId || 'HID';
  const localMap = new Map();
  let idxCounter = 0;

  const resolvePhoto = async (val) => {
    if (!isBase64Image(val)) return val;
    const clean = val.trim();
    if (localMap.has(clean)) return localMap.get(clean);
    const uploadedUrl = await uploadInspectionPhotoToStorage(client, clean, hydrantKey, `f${idxCounter++}`);
    if (!uploadedUrl) return null;
    localMap.set(clean, uploadedUrl);
    return uploadedUrl;
  };

  const cloned = { ...entity };

  if (isBase64Image(cloned.fotoPerfil)) {
    const url = await uploadInspectionPhotoToStorage(client, cloned.fotoPerfil.trim(), hydrantKey, 'perfil', STORAGE_BUCKET_PERFIL);
    if (!url) return { ok: false, data: entity };
    cloned.fotoPerfil = url;
  }

  if (isBase64Image(cloned.fotoVistoria)) {
    const url = await resolvePhoto(cloned.fotoVistoria);
    if (!url) return { ok: false, data: entity };
    cloned.fotoVistoria = url;
  }

  if (isBase64Image(cloned.fotoUrl)) {
    const url = await resolvePhoto(cloned.fotoUrl);
    if (!url) return { ok: false, data: entity };
    cloned.fotoUrl = url;
  }

  if (Array.isArray(cloned.fotosVistoria)) {
    const nextFotos = [];
    for (const f of cloned.fotosVistoria) {
      const url = await resolvePhoto(f);
      if (isBase64Image(f) && !url) return { ok: false, data: entity };
      nextFotos.push(url);
    }
    cloned.fotosVistoria = nextFotos;
  }

  if (Array.isArray(cloned.HISTORICO_VISTORIAS)) {
    const nextHist = [];
    for (const v of cloned.HISTORICO_VISTORIAS) {
      if (!v || typeof v !== 'object') {
        nextHist.push(v);
        continue;
      }
      const cleanV = { ...v };
      if (isBase64Image(cleanV.fotoVistoria)) {
        const url = await resolvePhoto(cleanV.fotoVistoria);
        if (!url) return { ok: false, data: entity };
        cleanV.fotoVistoria = url;
      }
      if (Array.isArray(cleanV.fotosVistoria)) {
        const nextVFotos = [];
        for (const f of cleanV.fotosVistoria) {
          const url = await resolvePhoto(f);
          if (isBase64Image(f) && !url) return { ok: false, data: entity };
          nextVFotos.push(url);
        }
        cleanV.fotosVistoria = nextVFotos;
      }
      nextHist.push(cleanV);
    }
    cloned.HISTORICO_VISTORIAS = nextHist;
  }

  return { ok: true, data: cloned };
};

/**
 * Extrai strings Base64 de argumentos antes de gravar a fila offline no localStorage,
 * substituindo por tokens compactos cujas imagens ficam no IndexedDB.
 */
const stripPhotosForOfflineQueue = (value, photoMap = {}, valueToToken = new Map()) => {
  if (isBase64Image(value)) {
    const clean = value.trim();
    if (valueToToken.has(clean)) return valueToToken.get(clean);
    const key = `p_${Object.keys(photoMap).length}`;
    const token = `${IDB_PHOTO_PREFIX}${key}`;
    photoMap[key] = clean;
    valueToToken.set(clean, token);
    return token;
  }
  if (Array.isArray(value)) {
    return value.map(item => stripPhotosForOfflineQueue(item, photoMap, valueToToken));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = stripPhotosForOfflineQueue(v, photoMap, valueToToken);
    }
    return out;
  }
  return value;
};

const hydratePhotosFromOfflineQueue = (value, photoMap = {}) => {
  if (typeof value === 'string' && value.startsWith(IDB_PHOTO_PREFIX)) {
    const key = value.slice(IDB_PHOTO_PREFIX.length);
    return photoMap[key] || null;
  }
  if (Array.isArray(value)) {
    return value.map(item => hydratePhotosFromOfflineQueue(item, photoMap)).filter(v => v !== null);
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = hydratePhotosFromOfflineQueue(v, photoMap);
    }
    return out;
  }
  return value;
};

// ============================================================================
// OFFLINE SYNC MANAGER (FILA DE PENDÊNCIAS OFFLINE)
// ============================================================================
const OFFLINE_QUEUE_KEY = 'netuno_offline_queue';

const getOfflineQueue = () => {
  try {
    const data = localStorage.getItem(OFFLINE_QUEUE_KEY);
    return data ? JSON.parse(data) : [];
  } catch {
    return [];
  }
};

const saveOfflineQueue = (queue) => {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
    window.dispatchEvent(new Event('offline_queue_updated'));
  } catch (err) {
    console.warn('[OfflineSync] Falha ao gravar fila offline no localStorage:', err);
  }
};

const sanitizeKey = (v) => String(v || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');

export const getInspectionCanonicalId = (hidrante) => {
  const hidKey = sanitizeKey(hidrante?.nomHidrante || hidrante?.codHidrante || hidrante?._internalId || 'HID');
  const dtKey = sanitizeKey(hidrante?.datHoraUltimaVistoria || (hidrante?.HISTORICO_VISTORIAS?.[0]?.datHoraVistoria) || 'RECENT');
  return `insp_${hidKey}_${dtKey}`;
};

const enqueueOfflineAction = (action, args) => {
  const queue = getOfflineQueue();

  // Previne tarefas idênticas redundantes na fila offline para o mesmo hidrante/missão
  const existingIdx = queue.findIndex(task => {
    if (task.action !== action) return false;
    if (action === 'syncInspection' || action === 'syncHydrantMutation') {
      const existingH = task.args?.[action === 'syncInspection' ? 0 : 1];
      const newH = args?.[action === 'syncInspection' ? 0 : 1];
      const existingKey = existingH?.nomHidrante || existingH?.codHidrante || existingH?._internalId;
      const newKey = newH?.nomHidrante || newH?.codHidrante || newH?._internalId;
      return existingKey && newKey && String(existingKey) === String(newKey);
    }
    if (action === 'syncMission') {
      const existingMId = task.args?.[0]?.id;
      const newMId = args?.[0]?.id;
      return existingMId && newMId && String(existingMId) === String(newMId);
    }
    return false;
  });

  const taskId = existingIdx >= 0
    ? queue[existingIdx].id
    : (Date.now().toString() + Math.random().toString(36).substr(2, 5));

  const photoMap = {};
  const sanitizedArgs = stripPhotosForOfflineQueue(args, photoMap);
  const hasOfflinePhotos = Object.keys(photoMap).length > 0;
  if (hasOfflinePhotos) {
    saveOfflinePhotoBundle(taskId, photoMap);
  }

  if (existingIdx >= 0) {
    queue[existingIdx] = {
      ...queue[existingIdx],
      args: sanitizedArgs,
      hasOfflinePhotos,
      timestamp: Date.now()
    };
  } else {
    const newTask = {
      id: taskId,
      action,
      args: sanitizedArgs,
      hasOfflinePhotos,
      timestamp: Date.now()
    };
    queue.push(newTask);
  }

  saveOfflineQueue(queue);
  console.log('[OfflineSync] Tarefa colocada/atualizada na fila offline:', action);
};

const processOfflineQueue = async () => {
  if (!navigator.onLine) return 0; 
  
  const queue = getOfflineQueue();
  if (queue.length === 0) return 0;

  console.log(`[OfflineSync] Iniciando processamento de ${queue.length} pendências offline...`);
  let remainingQueue = [...queue];
  let hasErrors = false;
  let processedInspections = 0;

  for (const task of queue) {
    try {
      let resolvedArgs = task.args;
      if (task.hasOfflinePhotos) {
        const photoMap = await getOfflinePhotoBundle(task.id);
        resolvedArgs = hydratePhotosFromOfflineQueue(task.args, photoMap);
      }

      let success = false;
      if (task.action === 'syncMission') {
        success = await _doSyncMissionToCloud(...resolvedArgs);
      } else if (task.action === 'syncInspection') {
        success = await _doSyncInspectionToCloud(...resolvedArgs);
        if (success) processedInspections++;
      } else if (task.action === 'deleteInspection') {
        success = await _doDeleteInspectionFromCloud(...resolvedArgs);
      } else if (task.action === 'syncHydrantMutation') {
        success = await _doSyncHydrantMutationToCloud(...resolvedArgs);
      }

      if (success) {
        if (task.hasOfflinePhotos) {
          deleteOfflinePhotoBundle(task.id);
        }
        remainingQueue = remainingQueue.filter(t => t.id !== task.id);
        saveOfflineQueue(remainingQueue);
      } else {
        hasErrors = true;
        console.warn('[OfflineSync] Falha ao enviar tarefa, mantendo na fila:', task.id);
        break;
      }
    } catch (err) {
      console.error('[OfflineSync] Erro crítico ao processar fila offline:', err);
      hasErrors = true;
      break;
    }
  }
  
  if (!hasErrors) {
    console.log('[OfflineSync] Fila offline processada com sucesso (Vazia).');
  }
  return processedInspections;
};

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    console.log('[OfflineSync] Conexão restabelecida. Processando fila offline...');
    setTimeout(async () => {
      await processOfflineQueue();
      await reconcileLocalChangesToCloud();
    }, 2000);
  });
}
// ============================================================================

/**
 * ==============================================================================
 * SERVIÇO DE SINCRONIZAÇÃO EM NUVEM (CLOUD SYNC SERVICE)
 * Garante persistência permanente e sincronização em tempo real entre Mobile e Desktop.
 * ==============================================================================
 */

// ------------------------------------------------------------------------------
// 1. SINCRONIZAÇÃO DE MISSÕES (netuno_missions)
// ------------------------------------------------------------------------------

/**
 * Busca todas as missões cadastradas no banco em nuvem
 */
export const fetchMissionsFromCloud = async () => {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client
      .from('netuno_missions')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      console.warn('Erro ao buscar missões do Supabase:', error.message);
      return null;
    }

    return (data || []).map(row => {
      let selected = row.selected_ids || [];
      if (typeof selected === 'string') {
        try { selected = JSON.parse(selected); } catch { selected = []; }
      }
      let completed = row.completed_ids || [];
      if (typeof completed === 'string') {
        try { completed = JSON.parse(completed); } catch { completed = []; }
      }

      const validSelected = Array.isArray(selected) ? selected : [];

      return {
        id: String(row.id),
        name: row.name || 'Missão sem título',
        parentFolderId: row.parent_folder_id || null,
        selectedIds: validSelected,
        orderedIds: validSelected,
        completedIds: Array.isArray(completed) ? completed : [],
        isDraft: Boolean(row.is_draft),
        createdBy: row.created_by || null,
        createdByName: row.created_by_name || null,
        createdAt: row.created_at || new Date().toISOString(),
        updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
      };
    });
  } catch (err) {
    console.warn('Falha na requisição de missões:', err);
    return null;
  }
};

/**
 * Salva ou atualiza uma missão no banco em nuvem
 */
export { getOfflineQueue, saveOfflineQueue, processOfflineQueue };

/**
 * RECONCILIAÇÃO BIDIRECIONAL DE EMERGÊNCIA / AUTO-PUSH DE VISTORIAS LOCAIS
 * Varre o localStorage do aparelho e sobe todas as alterações locais (hidrantes e missões)
 * para a nuvem garantindo que nada fique retido no celular mesmo após vistorias offline antigas.
 */
export const reconcileLocalChangesToCloud = async () => {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { count: 0, missions: 0 };
  }
  const client = getSupabaseClient();
  if (!client) return { count: 0, missions: 0 };

  console.log('[OfflineSync] Iniciando reconciliação de dados locais com o Supabase...');
  let syncedHydrants = 0;
  let syncedMissions = 0;

  try {
    // 1. Processa qualquer pendência na fila offline real
    const offlineInspectionsCount = await processOfflineQueue();
    syncedHydrants += (offlineInspectionsCount || 0);

    // 2. Reconcilia alterações de hidrantes marcadas estritamente com pendência local offline (_pendingOfflineSync)
    const localChanges = loadHydrantChanges();
    const updatedEntries = Object.entries(localChanges.updated || {}).filter(([_, h]) => h && h._pendingOfflineSync === true);
    let hasChangesToSave = false;

    if (updatedEntries.length > 0) {
      console.log(`[OfflineSync] Encontrados ${updatedEntries.length} hidrantes pendentes de envio offline para reconciliar.`);
      const syncLog = [];
      for (const [key, hydrant] of updatedEntries) {
        if (!hydrant) continue;
        try {
          const cleanHydrant = { ...hydrant };
          delete cleanHydrant._pendingOfflineSync;

          // Sobe a mutação do hidrante para netuno_hydrant_mutations
          const successMut = await _doSyncHydrantMutationToCloud('update', cleanHydrant);
          
          // Se tiver vistoria recente ou histórico, sobe também para netuno_inspections
          if (cleanHydrant.datHoraUltimaVistoria || (Array.isArray(cleanHydrant.HISTORICO_VISTORIAS) && cleanHydrant.HISTORICO_VISTORIAS.length > 0)) {
            await _doSyncInspectionToCloud(cleanHydrant);
          }

          if (successMut) {
            syncedHydrants++;
            syncLog.push(key);
            localChanges.updated[key] = cleanHydrant;
            hasChangesToSave = true;
          }
        } catch (e) {
          console.warn(`[OfflineSync] Falha ao reconciliar hidrante ${key}:`, e);
        }
      }
      
      if (hasChangesToSave) {
        saveHydrantChanges(localChanges);
        // Registra o histórico detalhado da sincronização para viabilizar verificação de erros e acertos
        try {
          const logs = JSON.parse(localStorage.getItem('netuno_offline_sync_logs') || '[]');
          logs.push({
            timestamp: new Date().toISOString(),
            type: 'RECONCILE_HYDRANTS',
            count: syncedHydrants,
            keys: syncLog
          });
          if (logs.length > 100) logs.shift();
          localStorage.setItem('netuno_offline_sync_logs', JSON.stringify(logs));
        } catch (err) {}
      }
    }

    // 3. Reconcilia missões locais se houver pendências não sincronizadas
    const localMissions = loadMissions();
    if (Array.isArray(localMissions) && localMissions.length > 0) {
      for (const mission of localMissions) {
        if (mission && mission._pendingOfflineSync === true) {
          try {
            const cleanMission = { ...mission };
            delete cleanMission._pendingOfflineSync;
            const successM = await _doSyncMissionToCloud(cleanMission);
            if (successM) {
              syncedMissions++;
              mission._pendingOfflineSync = false;
            }
          } catch (e) {
            console.warn(`[OfflineSync] Falha ao reconciliar missão ${mission.name}:`, e);
          }
        }
      }
    }

    console.log(`[OfflineSync] Reconciliação concluída: ${syncedHydrants} hidrantes e ${syncedMissions} missões sincronizados.`);
  } catch (err) {
    console.error('[OfflineSync] Erro crítico na reconciliação local:', err);
  }

  return { count: syncedHydrants, missions: syncedMissions };
};


export const syncMissionToCloud = async (mission) => {
  if (!navigator.onLine) { enqueueOfflineAction('syncMission', [mission]); return; }
  const success = await _doSyncMissionToCloud(mission);
  if (!success) enqueueOfflineAction('syncMission', [mission]);
};

const _doSyncMissionToCloud = async (mission) => {
  const client = getSupabaseClient();
  if (!client || !mission) return;

  try {
    const allSelected = Array.isArray(mission.selectedIds) ? mission.selectedIds : [];
    const orderedIds = Array.isArray(mission.orderedIds) ? mission.orderedIds : [];
    
    // Preserva a ordem otimizada sem nunca truncar ou perder hidrantes de selectedIds
    const orderedSet = new Set(orderedIds.map(String));
    const fullOrderedList = [
      ...orderedIds,
      ...allSelected.filter(id => !orderedSet.has(String(id)))
    ];
    const finalSelectedIds = fullOrderedList.length >= allSelected.length ? fullOrderedList : allSelected;

    const payload = {
      id: String(mission.id),
      name: mission.name,
      parent_folder_id: mission.parentFolderId || null,
      selected_ids: finalSelectedIds,
      completed_ids: mission.completedIds || [],
      is_draft: Boolean(mission.isDraft),
      created_by: mission.createdBy || null,
      created_by_name: mission.createdByName || null,
      updated_at: new Date().toISOString(),
    };

    if (mission.createdAt) {
      payload.created_at = mission.createdAt;
    }

    const { error } = await client
      .from('netuno_missions')
      .upsert(payload, { onConflict: 'id' });

    if (error) {
      console.warn(`Erro ao sincronizar missão ${mission.id} na nuvem:`, error.message);
      return false;
    }

    // Sincroniza metadados complementares (orderedIds e atribuicao) via netuno_hydrant_mutations
    await syncHydrantMutationToCloud('mission_meta', {
      id: `mission_meta_${mission.id}`,
      missionId: String(mission.id),
      orderedIds: orderedList,
      atribuicao: mission.atribuicao || ""
    });
  } catch (err) {
    console.warn('Falha ao enviar missão para nuvem:', err);
    return false;
  }
  return true;
}

/**
 * Remove uma missão do banco em nuvem
 */
export const deleteMissionFromCloud = async (missionId) => {
  const client = getSupabaseClient();
  if (!client || !missionId) return;

  try {
    const { error } = await client
      .from('netuno_missions')
      .delete()
      .eq('id', String(missionId));

    if (error) {
      console.warn(`Erro ao excluir missão ${missionId} da nuvem:`, error.message);
    }

    // Registra mutação para propagar exclusão para todos os dispositivos conectados
    await client.from('netuno_hydrant_mutations').upsert({
      id: `del_mission_${missionId}`,
      type: 'deleted_mission',
      payload: { missionId: String(missionId), deletedAt: new Date().toISOString() },
      updated_at: new Date().toISOString()
    });
  } catch (err) {
    console.warn('Falha ao excluir missão da nuvem:', err);
  }
};

// ------------------------------------------------------------------------------
// 2. SINCRONIZAÇÃO DE PASTAS (netuno_folders)
// ------------------------------------------------------------------------------

/**
 * Busca todas as pastas do banco em nuvem
 */
export const fetchFoldersFromCloud = async () => {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client
      .from('netuno_folders')
      .select('*')
      .order('name', { ascending: true });

    if (error) {
      console.warn('Erro ao buscar pastas do Supabase:', error.message);
      return null;
    }

    return (data || []).map(row => ({
      id: row.id,
      name: row.name,
      parentFolderId: row.parent_folder_id,
      createdBy: row.created_by,
      createdAt: row.created_at,
    }));
  } catch (err) {
    console.warn('Falha na requisição de pastas:', err);
    return null;
  }
};

/**
 * Salva ou atualiza uma pasta no banco em nuvem
 */
export const syncFolderToCloud = async (folder) => {
  const client = getSupabaseClient();
  if (!client || !folder) return;

  try {
    const payload = {
      id: String(folder.id),
      name: folder.name,
      parent_folder_id: folder.parentFolderId || null,
      created_by: folder.createdBy || null,
    };

    if (folder.createdAt) {
      payload.created_at = folder.createdAt;
    }

    const { error } = await client
      .from('netuno_folders')
      .upsert(payload, { onConflict: 'id' });

    if (error) {
      console.warn(`Erro ao sincronizar pasta ${folder.id} na nuvem:`, error.message);
    }
  } catch (err) {
    console.warn('Falha ao enviar pasta para nuvem:', err);
  }
};

// ------------------------------------------------------------------------------
// 3. SINCRONIZAÇÃO DE VISTORIAS TÉCNICAS (netuno_inspections)
// ------------------------------------------------------------------------------

/**
 * Salva uma nova vistoria técnica realizada no banco em nuvem
 */
export const syncInspectionToCloud = async (hidrante) => {
  if (!navigator.onLine) { enqueueOfflineAction('syncInspection', [hidrante]); return; }
  const success = await _doSyncInspectionToCloud(hidrante);
  if (!success) enqueueOfflineAction('syncInspection', [hidrante]);
};

const _doSyncInspectionToCloud = async (hidrante) => {
  const client = getSupabaseClient();
  if (!client || !hidrante) return false;

  try {
    const uploaded = await uploadHydrantBase64Photos(client, hidrante);
    if (!uploaded.ok) {
      return false;
    }
    const h = uploaded.data;

    const fotoPrincipal = h.fotoVistoria || 
      (Array.isArray(h.fotosVistoria) && h.fotosVistoria[0]) || 
      h.fotoUrl || 
      null;

    const inspId = getInspectionCanonicalId(h);

    const payload = {
      id: inspId,
      cod_hidrante: String(h.nomHidrante || h.codHidrante || ''),
      nom_hidrante: String(h.nomHidrante || ''),
      flg_ativo: Boolean(h.flgAtivo),
      problemas_hidrante: h.problemasHidrante || '',
      nom_vistoriador: h.vistoriadorNome || h.nomVistoriador || '',
      num_matricula: h.vistoriadorMatricula || '',
      data_hora_vistoria: dateToIsoString(h.datHoraUltimaVistoria || h.datHoraVistoria || new Date()),
      observacao: h.dscObservacao || h.observacoes || h.obsVistoria || '',
      foto_url: fotoPrincipal,
      latitude: h.numLatitude ? parseFloat(h.numLatitude) : null,
      longitude: h.numLongitude ? parseFloat(h.numLongitude) : null,
      created_at: new Date().toISOString(),
    };

    const { error } = await client
      .from('netuno_inspections')
      .upsert(payload, { onConflict: 'id' });

    if (error) {
      console.warn('Erro ao salvar vistoria na nuvem:', error.message);
      return false;
    }
  } catch (err) {
    console.warn('Falha ao enviar vistoria para nuvem:', err);
    return false;
  }
  return true;
}

/**
 * Remove uma vistoria técnica excluída/revertida do Supabase (netuno_inspections)
 */
export const deleteInspectionFromCloud = async (hidrante) => {
  if (!hidrante) return;
  if (!navigator.onLine) { enqueueOfflineAction('deleteInspection', [hidrante]); return; }
  const success = await _doDeleteInspectionFromCloud(hidrante);
  if (!success) enqueueOfflineAction('deleteInspection', [hidrante]);
};

const _doDeleteInspectionFromCloud = async (hidrante) => {
  const client = getSupabaseClient();
  if (!client || !hidrante) return false;

  try {
    const inspId = getInspectionCanonicalId(hidrante);
    const { error } = await client
      .from('netuno_inspections')
      .delete()
      .eq('id', inspId);

    if (error) {
      console.warn('Erro ao excluir vistoria da nuvem:', error.message);
      return false;
    }

    const dtRaw = hidrante?.datHoraUltimaVistoria || hidrante?.datHoraVistoria;
    const nom = String(hidrante?.nomHidrante || '').trim();
    if (dtRaw && nom) {
      const isoDt = dateToIsoString(dtRaw);
      await client
        .from('netuno_inspections')
        .delete()
        .eq('nom_hidrante', nom)
        .eq('data_hora_vistoria', isoDt);
    }
  } catch (err) {
    console.warn('Falha ao excluir vistoria na nuvem:', err);
    return false;
  }
  return true;
};

/**
 * Busca as vistorias técnicas salvas no Supabase (netuno_inspections)
 */
export const fetchInspectionsFromCloud = async (limit = 1000) => {
  const client = getSupabaseClient();
  if (!client) return [];

  try {
    const { data, error } = await client
      .from('netuno_inspections')
      .select('*')
      .order('data_hora_vistoria', { ascending: false })
      .limit(limit);

    if (error) {
      console.warn('Erro ao buscar vistorias da nuvem:', error.message);
      return [];
    }

    return data || [];
  } catch (err) {
    console.warn('Falha na requisição de vistorias da nuvem:', err);
    return [];
  }
};

// ------------------------------------------------------------------------------
// 4. SINCRONIZAÇÃO DE MUTAÇÕES DA BASE DE HIDRANTES (netuno_hydrant_mutations)
// ------------------------------------------------------------------------------

let lastKnownMutationTimestamp = null;

export const getLastMutationTimestamp = () => {
  if (lastKnownMutationTimestamp) return lastKnownMutationTimestamp;
  try {
    const ts = localStorage.getItem('netuno_last_mutation_timestamp');
    if (ts) {
      lastKnownMutationTimestamp = ts;
      return ts;
    }
  } catch {}
  return null;
};

export const setLastMutationTimestamp = (ts) => {
  if (!ts) return;
  lastKnownMutationTimestamp = ts;
  try {
    localStorage.setItem('netuno_last_mutation_timestamp', ts);
  } catch {}
};

export const resetMutationSyncTimestamp = () => {
  lastKnownMutationTimestamp = null;
  try {
    localStorage.removeItem('netuno_last_mutation_timestamp');
  } catch {}
};

/**
 * Salva uma mutação de hidrante (atualização, adição, auditoria ou exclusão) no banco em nuvem
 */
export const syncHydrantMutationToCloud = async (type, payloadData) => {
  if (!navigator.onLine) { enqueueOfflineAction('syncHydrantMutation', [type, payloadData]); return; }
  const success = await _doSyncHydrantMutationToCloud(type, payloadData);
  if (!success) enqueueOfflineAction('syncHydrantMutation', [type, payloadData]);
};

const _doSyncHydrantMutationToCloud = async (type, payloadData) => {
  const client = getSupabaseClient();
  if (!client || !payloadData) return false;

  try {
    let finalPayloadData = payloadData;
    if (type === 'update' || type === 'add') {
      const uploaded = await uploadHydrantBase64Photos(client, payloadData);
      if (!uploaded.ok) {
        return false;
      }
      finalPayloadData = uploaded.data;
    }

    const idKey = finalPayloadData.id || finalPayloadData._internalId || finalPayloadData.codHidrante || finalPayloadData.nomHidrante || `mut_${Date.now()}`;
    const payload = {
      id: String(idKey),
      type, // 'update', 'add', 'delete', 'audit_event', 'mission_meta', 'rbac_users'
      payload: finalPayloadData,
      updated_at: new Date().toISOString(),
    };

    const { error } = await client
      .from('netuno_hydrant_mutations')
      .upsert(payload, { onConflict: 'id' });

    if (error) {
      console.warn('Erro ao registrar mutação de hidrante na nuvem:', error.message);
      return false;
    }
  } catch (err) {
    console.warn('Falha ao enviar mutação para nuvem:', err);
    return false;
  }
  return true;
}

/**
 * Busca mutações de hidrantes da nuvem com suporte nativo a Delta Sync (Sincronização Incremental).
 * Evita o download repetido de toda a base (centenas de megabytes em polling) buscando apenas alterações recentes.
 * @param {Object} [options]
 * @param {boolean} [options.forceFull=false] - Força busca completa de toda a tabela
 * @param {string|null} [options.since=null] - Busca registros com updated_at maior que este timestamp
 */
export const fetchHydrantMutationsFromCloud = async (options = {}) => {
  const client = getSupabaseClient();
  if (!client) return null;

  const forceFull = options?.forceFull === true;
  const since = forceFull ? null : (options?.since !== undefined ? options.since : getLastMutationTimestamp());

  try {
    let query = client
      .from('netuno_hydrant_mutations')
      .select('*')
      .order('updated_at', { ascending: true });

    if (since) {
      query = query.gt('updated_at', since);
    }

    const { data, error } = await query;

    if (error) {
      console.warn('Erro ao buscar mutações do Supabase:', error.message);
      return null;
    }

    const result = { 
      updated: {}, 
      added: [], 
      deleted: [],
      deletedMissions: [],
      buildingStudies: {},
      deletedBuildingStudies: [],
      technicalStudies: {},
      deletedTechnicalStudies: [],
      hydrantProjections: {},
      deletedHydrantProjections: [],
      auditLogs: [],
      rbacUsers: null,
      missionMetas: {},
      count: (data || []).length,
      empty: !data || data.length === 0,
      latestTimestamp: since
    };

    if (!data || data.length === 0) {
      return result;
    }

    let maxTs = since;
    data.forEach(row => {
      if (row.updated_at && (!maxTs || row.updated_at > maxTs)) {
        maxTs = row.updated_at;
      }

      if (row.type === 'update' && row.payload) {
        const key = row.payload._internalId || row.payload.codHidrante || row.payload.nomHidrante || row.id;
        result.updated[key] = row.payload;
      } else if (row.type === 'add' && row.payload) {
        result.added.push(row.payload);
      } else if (row.type === 'delete') {
        const key = typeof row.payload === 'string' ? row.payload : (row.payload?._internalId || row.payload?.codHidrante || row.id);
        if (!result.deleted.includes(key)) {
          result.deleted.push(key);
        }
      } else if (row.type === 'deleted_mission') {
        const mId = row.payload?.missionId || row.id.replace('del_mission_', '');
        if (mId && !result.deletedMissions.includes(mId)) {
          result.deletedMissions.push(mId);
        }
      } else if (row.type === 'building_study' && row.payload) {
        const id = row.payload.id || row.id.replace('ppo_', '');
        result.buildingStudies[id] = row.payload;
      } else if (row.type === 'deleted_building_study') {
        const id = row.payload?.id || row.id.replace('del_ppo_', '');
        if (id && !result.deletedBuildingStudies.includes(id)) {
          result.deletedBuildingStudies.push(id);
        }
      } else if (row.type === 'technical_study' && row.payload) {
        const id = row.payload.id || row.id.replace('tech_', '');
        result.technicalStudies[id] = row.payload;
      } else if (row.type === 'deleted_technical_study') {
        const id = row.payload?.id || row.id.replace('del_tech_', '');
        if (id && !result.deletedTechnicalStudies.includes(id)) {
          result.deletedTechnicalStudies.push(id);
        }
      } else if (row.type === 'hydrant_projection' && row.payload) {
        const id = row.payload.id || row.id.replace('proj_mut_', '');
        if (id) result.hydrantProjections[id] = row.payload;
      } else if (row.type === 'deleted_hydrant_projection') {
        const id = row.payload?.id || row.id.replace('del_proj_', '');
        if (id) {
          result.deletedHydrantProjections.push({ ...(row.payload || {}), id });
        }
      } else if (row.type === 'audit_event' && row.payload) {
        result.auditLogs.push(row.payload);
      } else if (row.type === 'rbac_users' && row.payload) {
        result.rbacUsers = row.payload.users || row.payload;
      } else if (row.type === 'mission_meta' && row.payload) {
        const mId = row.payload.missionId || row.payload.id || row.id.replace('mission_meta_', '');
        result.missionMetas[mId] = row.payload;
      }
    });

    if (maxTs) {
      setLastMutationTimestamp(maxTs);
      result.latestTimestamp = maxTs;
    }

    return result;
  } catch (err) {
    console.warn('Falha ao carregar mutações da nuvem:', err);
    return null;
  }
};

/**
 * Busca os eventos mais recentes do histórico de auditoria (netuno_hydrant_mutations type: audit_event)
 * e também sintetiza vistorias técnicas registradas em netuno_inspections.
 * Garante que o modal Histórico e Notificações seja preenchido mesmo se o delta sync não tiver registros novos
 * ou se alguma mutação de auditoria tiver sido omitida em campo.
 */
export const fetchAuditLogsFromCloud = async (limit = 250) => {
  const client = getSupabaseClient();
  if (!client) return [];

  try {
    const [mutationsRes, inspectionsRes] = await Promise.all([
      client
        .from('netuno_hydrant_mutations')
        .select('payload')
        .eq('type', 'audit_event')
        .order('updated_at', { ascending: false })
        .limit(limit),
      client
        .from('netuno_inspections')
        // Colunas explícitas: evita baixar foto_url (fotos em base64, vários MB em 250 linhas)
        .select('id, cod_hidrante, nom_hidrante, flg_ativo, problemas_hidrante, nom_vistoriador, num_matricula, data_hora_vistoria, observacao, latitude, longitude, created_at')
        .order('created_at', { ascending: false })
        .limit(limit)
    ]);

    const mutationLogs = (mutationsRes.data || []).map(r => r.payload).filter(Boolean);
    const cloudInspections = inspectionsRes.data || [];

    // Sintetiza audit logs para quaisquer vistorias em netuno_inspections
    const syntheticLogs = [];
    cloudInspections.forEach(insp => {
      const cod = String(insp.nom_hidrante || insp.cod_hidrante || '').trim();
      if (!cod) return;
      const timestamp = insp.created_at || insp.data_hora_vistoria || new Date().toISOString();
      const statusLabel = insp.flg_ativo ? 'Operante' : 'Inoperante';
      const probLabel = insp.problemas_hidrante ? ` | Problemas: ${insp.problemas_hidrante}` : '';
      const obsLabel = insp.observacao ? ` | Obs: ${insp.observacao}` : '';

      syntheticLogs.push({
        id: `audit_cloud_insp_${insp.id || cod}`,
        timestamp,
        entityType: 'vistoria',
        action: 'create',
        title: `Nova Vistoria Realizada: ${cod}`,
        entityId: cod,
        entityName: `${cod}`,
        location: '',
        author: {
          nome: insp.nom_vistoriador || 'Militar Vistoriador',
          matricula: insp.num_matricula || '-',
          role: 'vistoriador'
        },
        details: `Status: ${statusLabel}${probLabel}${obsLabel}`,
        coords: (insp.latitude && insp.longitude) ? { lat: Number(insp.latitude), lng: Number(insp.longitude) } : null,
        unread: false
      });
    });

    return [...mutationLogs, ...syntheticLogs];
  } catch (err) {
    console.warn('Falha na requisição de audit logs da nuvem:', err);
    return [];
  }
};

/**
 * Sincronização em tempo real de Edificações / Pré-POP (netuno_hydrant_mutations type: building_study)
 */
export const syncBuildingStudyToCloud = async (study) => {
  const client = getSupabaseClient();
  if (!client || !study?.id) return;
  try {
    await client.from('netuno_hydrant_mutations').upsert({
      id: `ppo_${study.id}`,
      type: 'building_study',
      payload: study,
      updated_at: new Date().toISOString()
    });
  } catch (e) {
    console.warn('Falha ao sincronizar estudo de edificação na nuvem:', e);
  }
};

export const deleteBuildingStudyFromCloud = async (studyId) => {
  const client = getSupabaseClient();
  if (!client || !studyId) return;
  try {
    await client.from('netuno_hydrant_mutations').delete().eq('id', `ppo_${studyId}`);
    await client.from('netuno_hydrant_mutations').upsert({
      id: `del_ppo_${studyId}`,
      type: 'deleted_building_study',
      payload: { id: studyId },
      updated_at: new Date().toISOString()
    });
  } catch (e) {
    console.warn('Falha ao registrar exclusão de edificação na nuvem:', e);
  }
};

/**
 * Sincronização em tempo real de Estudos Técnicos (netuno_hydrant_mutations type: technical_study)
 */
export const syncTechnicalStudyToCloud = async (study) => {
  const client = getSupabaseClient();
  if (!client || !study?.id) return;
  try {
    await client.from('netuno_hydrant_mutations').upsert({
      id: `tech_${study.id}`,
      type: 'technical_study',
      payload: study,
      updated_at: new Date().toISOString()
    });
  } catch (e) {
    console.warn('Falha ao sincronizar estudo técnico na nuvem:', e);
  }
};

export const deleteTechnicalStudyFromCloud = async (studyId) => {
  const client = getSupabaseClient();
  if (!client || !studyId) return;
  try {
    await client.from('netuno_hydrant_mutations').delete().eq('id', `tech_${studyId}`);
    await client.from('netuno_hydrant_mutations').upsert({
      id: `del_tech_${studyId}`,
      type: 'deleted_technical_study',
      payload: { id: studyId },
      updated_at: new Date().toISOString()
    });
  } catch (e) {
    console.warn('Falha ao registrar exclusão de estudo técnico na nuvem:', e);
  }
};

/**
 * Sincronização em tempo real de Projeções de Novos Hidrantes NBR 12218
 * (isoladas no Mapa de Áreas Descobertas até conversão explícita em hidrante real)
 */
export const syncHydrantProjectionToCloud = async (projection) => {
  const client = getSupabaseClient();
  if (!client || !projection?.id) return false;
  try {
    const { error } = await client.from('netuno_hydrant_mutations').upsert({
      id: `proj_mut_${projection.id}`,
      type: 'hydrant_projection',
      payload: projection,
      updated_at: new Date().toISOString()
    });
    if (error) throw error;
    return true;
  } catch (e) {
    console.warn('Falha ao sincronizar projeção de hidrante na nuvem:', e);
    return false;
  }
};

export const deleteHydrantProjectionFromCloud = async (projectionId, meta = {}) => {
  const client = getSupabaseClient();
  if (!client || !projectionId) return false;
  try {
    // Grava a exclusão antes de apagar a edição, para nunca perder as duas
    const { error } = await client.from('netuno_hydrant_mutations').upsert({
      id: `del_proj_${projectionId}`,
      type: 'deleted_hydrant_projection',
      payload: { ...meta, id: projectionId },
      updated_at: new Date().toISOString()
    });
    if (error) throw error;
    await client.from('netuno_hydrant_mutations').delete().eq('id', `proj_mut_${projectionId}`);
    return true;
  } catch (e) {
    console.warn('Falha ao registrar exclusão/conversão de projeção na nuvem:', e);
    return false;
  }
};

/**
 * Sincronização em tempo real de Processos SEI (netuno_hydrant_mutations type: sei_process)
 */
export const syncSeiProcessToCloud = async (proc) => {
  const client = getSupabaseClient();
  if (!client || !proc) return;
  const key = String(proc.id || proc.numeroProcesso || proc.idProcedimento || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!key) return;
  try {
    await client.from('netuno_hydrant_mutations').upsert({
      id: `sei_${key}`,
      type: 'sei_process',
      payload: { ...proc, id: proc.id || key },
      updated_at: new Date().toISOString()
    }, { onConflict: 'id' });
  } catch (e) {
    console.warn('Falha ao sincronizar processo SEI na nuvem:', e);
  }
};

export const fetchSeiProcessesFromCloud = async () => {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('netuno_hydrant_mutations')
      .select('payload, updated_at')
      .eq('type', 'sei_process')
      .order('updated_at', { ascending: false })
      .limit(200);
    if (error) return null;
    return (data || []).map(r => r.payload).filter(Boolean);
  } catch (e) {
    console.warn('Falha ao buscar processos SEI da nuvem:', e);
    return null;
  }
};

export const syncCityCycleConfigToCloud = async (cfg) => {
  const client = getSupabaseClient();
  if (!client || !cfg) return;
  try {
    await client.from('netuno_hydrant_mutations').upsert({
      id: 'city_cycle_config',
      type: 'city_cycle_config',
      payload: cfg,
      updated_at: new Date().toISOString()
    }, { onConflict: 'id' });
  } catch (e) {
    console.warn('Falha ao sincronizar marco do ciclo na nuvem:', e);
  }
};

export const fetchCityCycleConfigFromCloud = async () => {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('netuno_hydrant_mutations')
      .select('payload')
      .eq('id', 'city_cycle_config')
      .maybeSingle();
    if (error || !data?.payload) return null;
    return data.payload;
  } catch (e) {
    console.warn('Falha ao buscar marco do ciclo da nuvem:', e);
    return null;
  }
};

// ------------------------------------------------------------------------------
// 5. LISTENER REALTIME EM NUVEM (WEB SOCKETS)
// ------------------------------------------------------------------------------

/**
 * Subscreve às alterações em tempo real no Supabase
 */
export const subscribeToCloudRealtime = ({ onMissionsChange, onFoldersChange, onHydrantChange }) => {
  const client = getSupabaseClient();
  if (!client) return () => {};

  try {
    const channel = client.channel('netuno_realtime_channel')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'netuno_missions' }, async () => {
        if (onMissionsChange) {
          const freshMissions = await fetchMissionsFromCloud();
          if (freshMissions) onMissionsChange(freshMissions);
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'netuno_folders' }, async () => {
        if (onFoldersChange) {
          const freshFolders = await fetchFoldersFromCloud();
          if (freshFolders) onFoldersChange(freshFolders);
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'netuno_hydrant_mutations' }, async () => {
        if (onHydrantChange) {
          // Busca apenas a mutação recente via Delta Sync (econômico, sem trafegar megabytes repetidos)
          const freshMutations = await fetchHydrantMutationsFromCloud();
          if (freshMutations && !freshMutations.empty) onHydrantChange(freshMutations);
        }
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'netuno_inspections' }, async () => {
        if (onHydrantChange) {
          const freshMutations = await fetchHydrantMutationsFromCloud();
          if (freshMutations && !freshMutations.empty) onHydrantChange(freshMutations);
        }
      })
      .subscribe();

    return () => {
      client.removeChannel(channel);
    };
  } catch (err) {
    console.warn('Falha ao configurar canal Realtime:', err);
    return () => {};
  }
};

// ------------------------------------------------------------------------------
// 6. PREFERÊNCIAS DO USUÁRIO (PASTA FAVORITA, ETC.)
// ------------------------------------------------------------------------------

/**
 * Salva as preferências do usuário no banco em nuvem (Supabase)
 */
export const syncUserPreferencesToCloud = async (matricula, preferences) => {
  const client = getSupabaseClient();
  if (!client || !matricula) return;

  try {
    const matStr = String(matricula).trim();
    // Tenta primeiro carregar payload anterior para mesclar
    const existing = await fetchUserPreferencesFromCloud(matStr) || {};
    const updatedPayload = {
      ...existing,
      matricula: matStr,
      ...preferences,
      updatedAt: new Date().toISOString()
    };

    const { error } = await client
      .from('netuno_hydrant_mutations')
      .upsert({
        id: `pref_${matStr}`,
        type: 'user_preference',
        payload: updatedPayload,
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });

    if (error) {
      console.warn('Erro ao salvar preferências do usuário na nuvem:', error.message);
    }
  } catch (err) {
    console.warn('Falha ao enviar preferências do usuário para nuvem:', err);
  }
};

/**
 * Busca as preferências do usuário salvas na nuvem
 */
export const fetchUserPreferencesFromCloud = async (matricula) => {
  const client = getSupabaseClient();
  if (!client || !matricula) return null;

  try {
    const matStr = String(matricula).trim();
    const { data, error } = await client
      .from('netuno_hydrant_mutations')
      .select('payload')
      .eq('id', `pref_${matStr}`)
      .maybeSingle();

    if (error) {
      console.warn('Erro ao buscar preferências do usuário na nuvem:', error.message);
      return null;
    }

    return data?.payload || null;
  } catch (err) {
    console.warn('Falha ao obter preferências do usuário na nuvem:', err);
    return null;
  }
};

// ------------------------------------------------------------------------------
// 7. SINCRONIZAÇÃO DE USUÁRIOS E PERFIS RBAC (netuno_rbac_users)
// ------------------------------------------------------------------------------

/**
 * Salva a lista de usuários e perfis RBAC no banco em nuvem
 */
export const syncRbacUsersToCloud = async (users) => {
  const client = getSupabaseClient();
  if (!client || !Array.isArray(users)) return;

  try {
    await syncHydrantMutationToCloud('rbac_users', {
      id: 'rbac_system_users',
      users,
      updated_at: new Date().toISOString()
    });
  } catch (err) {
    console.warn('Falha ao sincronizar usuários RBAC na nuvem:', err);
  }
};

/**
 * Busca a lista de usuários e perfis RBAC salvos na nuvem
 */
export const fetchRbacUsersFromCloud = async () => {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client
      .from('netuno_hydrant_mutations')
      .select('payload')
      .eq('id', 'rbac_system_users')
      .maybeSingle();

    if (error) {
      console.warn('Erro ao buscar usuários RBAC da nuvem:', error.message);
      return null;
    }

    return data?.payload?.users || null;
  } catch (err) {
    console.warn('Falha ao obter usuários RBAC da nuvem:', err);
    return null;
  }
};

