/**
 * Gerenciador nativo de armazenamento de mídia/fotos via IndexedDB
 * Permite persistir fotos de vistorias offline sem consumir a cota de 5MB do localStorage.
 */

const DB_NAME = 'netuno_media_db';
const DB_VERSION = 1;
const STORE_NAME = 'inspection_photos';

const openPhotoDB = () => {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve(null);
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      console.warn('[photoStorage] Erro ao abrir IndexedDB:', request.error);
      resolve(null);
    };
  });
};

/**
 * Remove as fotos associadas a um hidrante ou vistoria do IndexedDB
 */
export const deletePhotosFromIndexedDB = async (inspectionId) => {
  try {
    const db = await openPhotoDB();
    if (!db || !inspectionId) return false;

    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(String(inspectionId));

      tx.oncomplete = () => resolve(true);
      tx.onerror = () => {
        console.warn('[photoStorage] Erro ao remover fotos do IndexedDB:', tx.error);
        resolve(false);
      };
    });
  } catch (err) {
    console.warn('[photoStorage] Falha ao remover do IndexedDB:', err);
    return false;
  }
};

/**
 * Salva uma ou mais fotos associadas a um hidrante ou vistoria no IndexedDB
 */
export const savePhotosToIndexedDB = async (inspectionId, photos = []) => {
  try {
    const validPhotos = Array.isArray(photos) ? photos.filter(Boolean) : [];
    if (validPhotos.length === 0) {
      return deletePhotosFromIndexedDB(inspectionId);
    }

    const db = await openPhotoDB();
    if (!db) return false;

    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      const entry = {
        id: String(inspectionId),
        photos: validPhotos,
        timestamp: Date.now()
      };

      store.put(entry);

      tx.oncomplete = () => resolve(true);
      tx.onerror = () => {
        console.warn('[photoStorage] Erro ao salvar fotos no IndexedDB:', tx.error);
        resolve(false);
      };
    });
  } catch (err) {
    console.warn('[photoStorage] Falha ao persistir no IndexedDB:', err);
    return false;
  }
};

/**
 * Recupera as fotos salvas para uma vistoria ou hidrante do IndexedDB
 */
export const getPhotosFromIndexedDB = async (inspectionId) => {
  try {
    const db = await openPhotoDB();
    if (!db || !inspectionId) return [];

    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(String(inspectionId));

      req.onsuccess = () => {
        const result = req.result;
        resolve(result && Array.isArray(result.photos) ? result.photos : []);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
};

/**
 * Remove fotos antigas de mais de 30 dias para liberar espaço no IndexedDB
 */
export const cleanOldIndexedDBPhotos = async (maxAgeDays = 30) => {
  try {
    const db = await openPhotoDB();
    if (!db) return;

    const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
    const now = Date.now();

    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.openCursor();

    req.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        const entryId = String(cursor.value?.id || '');
        if (!entryId.startsWith('offline_queue_') && cursor.value && cursor.value.timestamp && (now - cursor.value.timestamp > maxAgeMs)) {
          cursor.delete();
        }
        cursor.continue();
      }
    };
  } catch (e) {
    console.warn('[photoStorage] Erro na limpeza do IndexedDB:', e);
  }
};

/**
 * Salva um mapa de fotos Base64 pendentes da fila offline no IndexedDB,
 * evitando armazenar strings Base64 pesadas no localStorage.
 */
export const saveOfflinePhotoBundle = async (queueKey, photoMap = {}) => {
  try {
    if (!queueKey || !photoMap || Object.keys(photoMap).length === 0) return true;
    const db = await openPhotoDB();
    if (!db) return false;

    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({
        id: `offline_queue_${queueKey}`,
        photoMap,
        timestamp: Date.now()
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => {
        console.warn('[photoStorage] Erro ao salvar pacote offline no IndexedDB:', tx.error);
        resolve(false);
      };
    });
  } catch (err) {
    console.warn('[photoStorage] Falha ao salvar pacote offline no IndexedDB:', err);
    return false;
  }
};

/**
 * Recupera o mapa de fotos pendentes da fila offline do IndexedDB.
 */
export const getOfflinePhotoBundle = async (queueKey) => {
  try {
    const db = await openPhotoDB();
    if (!db || !queueKey) return {};

    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(`offline_queue_${queueKey}`);
      req.onsuccess = () => {
        const result = req.result;
        resolve(result && result.photoMap && typeof result.photoMap === 'object' ? result.photoMap : {});
      };
      req.onerror = () => resolve({});
    });
  } catch {
    return {};
  }
};

/**
 * Remove o pacote de fotos da fila offline após sincronização com sucesso.
 */
export const deleteOfflinePhotoBundle = async (queueKey) => {
  if (!queueKey) return false;
  return deletePhotosFromIndexedDB(`offline_queue_${queueKey}`);
};
