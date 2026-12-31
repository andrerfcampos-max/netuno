import { useState, useMemo, useEffect, useRef, Suspense, lazy } from 'react';
import { FolderOpen, PlusCircle, Calculator, LogOut, List, Navigation, BarChart3, Building2, Map as MapIcon, ShieldAlert, RefreshCw, Bell, History, Route as RouteIcon, X, FileSpreadsheet, CalendarRange, Eye, EyeOff, Sparkles, Share2, Layers, MessageSquarePlus } from 'lucide-react';
import { ToastContainer, toast } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import MapComponent from './components/MapComponent';
import FilterBar from './components/FilterBar';
import DataTable from './components/DataTable';
import MissionRoutePanel from './components/MissionRoutePanel';
import MissionReportPanel from './components/MissionReportPanel';
import ErrorBoundary from './components/ErrorBoundary';
import SelectionCart from './components/SelectionCart';
import { lazyWithRetry } from './utils/lazyWithRetry';

const InspectionModal = lazyWithRetry(() => import('./components/InspectionModal'));
const EditHydrantModal = lazyWithRetry(() => import('./components/EditHydrantModal'));
const UserManagerModal = lazyWithRetry(() => import('./components/UserManagerModal'));
const MissionManagerModal = lazyWithRetry(() => import('./components/MissionManagerModal'));
const TechnicalStudyModal = lazyWithRetry(() => import('./components/TechnicalStudyModal'));
const BuildingStudiesModal = lazyWithRetry(() => import('./components/BuildingStudiesModal'));
const InconsistentHydrantsModal = lazyWithRetry(() => import('./components/InconsistentHydrantsModal'));
const CloudConfigModal = lazyWithRetry(() => import('./components/CloudConfigModal'));
const SystemHistoryModal = lazyWithRetry(() => import('./components/SystemHistoryModal'));
const InspectionHistoryModal = lazyWithRetry(() => import('./components/InspectionHistoryModal'));
const DownloadDatabaseModal = lazyWithRetry(() => import('./components/DownloadDatabaseModal'));
const ShareAppModal = lazyWithRetry(() => import('./components/ShareAppModal'));
const CityInspectionPlanningModal = lazyWithRetry(() => import('./components/CityInspectionPlanningModal'));
const BatchInspectionModal = lazyWithRetry(() => import('./components/BatchInspectionModal'));
const CoverageDiagnosisModal = lazyWithRetry(() => import('./components/CoverageDiagnosisModal'));
const DevFeedbackModal = lazyWithRetry(() => import('./components/DevFeedbackModal'));
import { isUnregisteredHydrant, getAtlasPhotoStatus, isAtlasHydrant, suggestNextOfficialCode, sanitizeAtlasPontoReferencia, applyHydrantMutationsToList, suppressDuplicateAtlasHydrants } from './utils/hydrantStatusUtils';
import { applyBatchInspection, buildHydrantIndex, normalizeHydrantCode, parseBatchDate, batchAuditId } from './utils/batchInspectionCore';
import { logAuditEvent, getUnreadAuditCount, mergeAuditLogs } from './utils/auditLogger';
import { loadPreloadedDatabase } from './utils/xlsxParser';
import { loadMissions, saveMissions, createNewMission, loadFolders, saveFolders, loadHydrantChanges, saveHydrantChanges, loadActiveMissionState, saveActiveMissionState, mergeMissions, mergeFolders, loadRbacUsers, mergeRbacUsers, purgeExcessLocalStorage } from './utils/storage';
import { savePhotosToIndexedDB } from './utils/photoStorage';
import { processOfflineQueue, reconcileLocalChangesToCloud, fetchMissionsFromCloud, syncMissionToCloud, deleteMissionFromCloud, fetchFoldersFromCloud, syncFolderToCloud, syncInspectionToCloud, deleteInspectionFromCloud, syncHydrantMutationToCloud, fetchHydrantMutationsFromCloud, fetchAuditLogsFromCloud, fetchInspectionsFromCloud, getLastMutationTimestamp, subscribeToCloudRealtime, fetchUserPreferencesFromCloud, syncUserPreferencesToCloud, fetchRbacUsersFromCloud, syncSeiProcessToCloud, fetchSeiProcessesFromCloud, syncCityCycleConfigToCloud, fetchCityCycleConfigFromCloud } from './services/syncService';
import { loadSeiProcesses, saveSeiProcesses, mergeSeiProcesses, upsertSeiProcessLocal, loadCityCycleConfig, saveCityCycleConfig, ensureCurrentYearCycleConfig, SEI_STATUS, normalizeSeiProcessKey } from './utils/seiProcessesStorage';
import { mergeCloudProjectionMutations } from './utils/hydrantProjectionsStorage';
import { isCloudConfigured } from './services/supabase';
import { normalizeRAName, RA_LIST } from './utils/raList';
import { isValidDFCoordinate, calculateDistanceMeters } from './utils/geoUtils';
import { extractProblemsList, isHidranteRemovido, getHydrantCurrentProblemSnapshot } from './utils/problemUtils';
import { fixEncoding } from './utils/textUtils';
import { getLastKnownLocation, startGlobalGeoTracking, subscribeLocation } from './utils/geoTracker';
import { optimizeRouteEuclidean } from './utils/routeOptimization';
import { isHydrantInSet, getHydrantAllIds, areIdsEquivalent, translateId, isHydrantCompletedInMission, getMissionProgressMetrics, getHydrantsForIds } from './utils/idMapping';
import { getHydrantPhoto, preloadHydrantPhoto, preloadHydrantsList } from './utils/hydrantPhotoUtils';
import { parseDate, formatDateOnly, formatDateTimeDisplay, getHydrantVistoriaDate, isToday } from './utils/dateUtils';

const calculateDistance = (lat1, lon1, lat2, lon2) => calculateDistanceMeters(lat1, lon1, lat2, lon2) / 1000;

const normalizeSearchText = (str) => {
  if (!str) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
};

const getFilteredData = (filters = {}, dataList = []) => {
  let result = [...dataList];

  // 1. Filtro por Região Administrativa (RA)
  if (filters.ra && String(filters.ra).trim() !== '') {
    const targetRA = normalizeRAName(filters.ra);
    result = result.filter(h => {
      const hRA = normalizeRAName(h.dscLocalidade);
      return hRA === targetRA || (h.dscLocalidade && h.dscLocalidade.toLowerCase() === filters.ra.toLowerCase());
    });
  }

  // 2. Filtro de Busca Livre Inteligente (conectado à Cidade/RA e cruzando todos os campos)
  if (filters.buscaGeral && String(filters.buscaGeral).trim() !== '') {
    const termoNorm = normalizeSearchText(filters.buscaGeral);
    const palavras = termoNorm.split(/\s+/).filter(Boolean);
    if (palavras.length > 0) {
      result = result.filter(h => {
        const nom = normalizeSearchText(h.nomHidrante);
        const cod = normalizeSearchText(h.codHidrante);
        const end = normalizeSearchText(h.dscEndereco);
        const ref = normalizeSearchText(h.dscPontoReferencia);
        const loc = normalizeSearchText(h.dscLocalidade);
        const prob = normalizeSearchText(h.problemasHidrante);
        
        // Todas as palavras digitadas devem estar presentes em algum dos campos do hidrante
        return palavras.every(palavra => 
          nom.includes(palavra) || 
          cod.includes(palavra) || 
          end.includes(palavra) || 
          ref.includes(palavra) || 
          loc.includes(palavra) ||
          prob.includes(palavra)
        );
      });
    }
  }
  if (filters.periodo && String(filters.periodo).trim() !== '') {
    const periodoStr = String(filters.periodo);
    result = result.filter(h => {
      const d = parseDate(h.datHoraUltimaVistoria);
      if (!d) return false;
      
      const hoje = new Date();
      hoje.setHours(0, 0, 0, 0);
      
      if (periodoStr === 'hoje') {
        return d.getTime() === hoje.getTime();
      } else if (periodoStr === 'semana') {
        const start = new Date(hoje);
        start.setDate(start.getDate() - start.getDay());
        return d >= start;
      } else if (periodoStr === 'mes') {
        return d.getMonth() === hoje.getMonth() && d.getFullYear() === hoje.getFullYear();
      } else if (periodoStr === 'ano_atual') {
        return d.getFullYear() === hoje.getFullYear();
      } else if (periodoStr.startsWith('ano-')) {
        const targetYear = parseInt(periodoStr.split('-')[1], 10);
        return d.getFullYear() === targetYear;
      } else if (periodoStr === 'personalizado') {
        if (filters.dataInicio) {
          const start = new Date(filters.dataInicio + 'T00:00:00');
          if (d < start) return false;
        }
        if (filters.dataFim) {
          const end = new Date(filters.dataFim + 'T23:59:59');
          if (d > end) return false;
        }
        return true;
      }
      return true;
    });
  }
  if (filters.status && filters.status !== 'Todos') {
    if (filters.status === 'Não Cadastrado') {
      result = result.filter(h => filters.atlasComFoto ? getAtlasPhotoStatus(h) === 'visto' : isUnregisteredHydrant(h));
    } else {
      const isOperante = filters.status === 'Operante';
      result = result.filter(h => !isUnregisteredHydrant(h) && h.flgAtivo === isOperante);
    }
  }
  if (filters.problema && String(filters.problema).trim() !== '') {
    const targetProb = String(filters.problema).toUpperCase().trim();
    result = result.filter(h => {
      if (!h.problemasHidrante) return false;
      const list = extractProblemsList(String(h.problemasHidrante));
      return list.some(p => String(p).toUpperCase().includes(targetProb));
    });
  }
  return result;
};

function App() {
  const [currentUser, setCurrentUser] = useState(() => {
    const saved = localStorage.getItem('netuno_user');
    return saved ? JSON.parse(saved) : null;
  });
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const [hidrantes, setHidrantes] = useState([]);

  const getUserKey = (base) => `${base}_${currentUser?.matricula || 'guest'}`;
  
  // Throttle for sync
  const syncPrefsThrottle = useRef(null);
  const syncPreferences = (newPrefs) => {
    if (!currentUser?.matricula) return;
    if (syncPrefsThrottle.current) clearTimeout(syncPrefsThrottle.current);
    syncPrefsThrottle.current = setTimeout(() => {
      syncUserPreferencesToCloud(currentUser.matricula, newPrefs);
    }, 2000);
  };

  const [activeView, _setActiveView] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const view = params.get('view');
    if (view && ['map', 'table', 'route', 'report'].includes(view)) return view;
    return localStorage.getItem(`netuno_active_view_${currentUser?.matricula || 'guest'}`) || 'map';
  });
  const [reportMode, setReportMode] = useState('global');

  const setActiveView = (view) => {
    _setActiveView(view);
    localStorage.setItem(`netuno_active_view_${currentUser?.matricula || 'guest'}`, view);
syncPreferences({ activeView: view });
    const url = new URL(window.location.href);
    url.searchParams.set('view', view);
    window.history.pushState({ view }, '', url.toString());
  };

  useEffect(() => {
    const handlePopState = (event) => {
      if (event.state && event.state.view) {
        _setActiveView(event.state.view);
        localStorage.setItem(`netuno_active_view_${currentUser?.matricula || 'guest'}`, event.state.view);
syncPreferences({ activeView: event.state.view });
      } else {
        const params = new URLSearchParams(window.location.search);
        const view = params.get('view') || localStorage.getItem(`netuno_active_view_${currentUser?.matricula || 'guest'}`) || 'map';
        _setActiveView(view);
        localStorage.setItem(`netuno_active_view_${currentUser?.matricula || 'guest'}`, view);
syncPreferences({ activeView: view });
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const [activeFilters, setActiveFilters] = useState(() => {
    try {
      const saved = localStorage.getItem(`netuno_saved_filters_${currentUser?.matricula || 'guest'}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (e) {
      console.warn('Erro ao carregar netuno_saved_filters', e);
    }
    return {};
  });

  const filteredList = useMemo(() => {
    return getFilteredData(activeFilters, hidrantes);
  }, [activeFilters, hidrantes]);

  const [isMapFullscreen, setIsMapFullscreen] = useState(false);
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
  const [isPhotoFullscreen, setIsPhotoFullscreen] = useState(false);
  const [inspectingHidrante, setInspectingHidrante] = useState(null);
  const [editingHydrante, setEditingHydrante] = useState(null);
  const [historyHidrante, setHistoryHidrante] = useState(null);
  const [lastInspectedCoords, setLastInspectedCoords] = useState(null);
  const [mapCenterPosition, setMapCenterPosition] = useState(null);
  const [cartSelectionIds, setCartSelectionIds] = useState([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [userLocation, setUserLocation] = useState(() => getLastKnownLocation());

  // Rastreamento Contínuo e Global de GPS
  useEffect(() => {
    startGlobalGeoTracking();
    const unsub = subscribeLocation((loc) => {
      if (loc && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
        setUserLocation(loc);
      }
    });
    return () => unsub();
  }, []);

  // Notificação Não Invasiva de Nova Versão do Netuno (PWA)
  useEffect(() => {
    const handleUpdateAvailable = () => {
      toast.info(
        ({ closeToast }) => (
          <div className="flex flex-col gap-1.5 text-xs text-slate-100">
            <span className="font-bold text-cyan-300 flex items-center gap-1.5">
              <span>🚀</span> Nova versão do Netuno pronta!
            </span>
            <span className="text-slate-300 leading-snug">
              Uma atualização foi baixada em segundo plano. Ela entrará em vigor na próxima vez que abrir o app, ou atualize agora:
            </span>
            <div className="flex items-center gap-2 mt-1.5">
              <button
                type="button"
                onClick={() => {
                  closeToast();
                  if (typeof window.__netuno_update_sw === 'function') {
                    window.__netuno_update_sw();
                  } else {
                    window.location.reload();
                  }
                }}
                className="px-2.5 py-1 bg-cyan-600 hover:bg-cyan-500 text-white font-semibold rounded text-[11px] shadow-sm transition-colors cursor-pointer"
              >
                Atualizar agora
              </button>
              <button
                type="button"
                onClick={closeToast}
                className="px-2.5 py-1 bg-slate-700/80 hover:bg-slate-600 text-slate-300 rounded text-[11px] transition-colors cursor-pointer"
              >
                Continuar usando
              </button>
            </div>
          </div>
        ),
        {
          autoClose: 12000,
          closeOnClick: false,
          toastId: 'pwa-update-available'
        }
      );
    };

    window.addEventListener('netuno-pwa-update-available', handleUpdateAvailable);
    return () => window.removeEventListener('netuno-pwa-update-available', handleUpdateAvailable);
  }, []);

  // Pré-carregamento suave em segundo plano para módulos dinâmicos frequentes
  useEffect(() => {
    const timer = setTimeout(() => {
      import('./components/CityInspectionPlanningModal').catch(() => {});
      import('./components/InspectionModal').catch(() => {});
      import('./components/MissionManagerModal').catch(() => {});
    }, 2500);
    return () => clearTimeout(timer);
  }, []);
  
  // Controle de Missões Persistentes
  const [missions, setMissions] = useState(loadMissions());
  const [folders, setFolders] = useState(loadFolders());
  const savedMissionState = useMemo(() => loadActiveMissionState(), []);
  const initialActiveId = savedMissionState.activeMissionId || (savedMissionState.openMissionIds && savedMissionState.openMissionIds[0]) || null;
  const [openMissionIds, setOpenMissionIds] = useState(initialActiveId ? [initialActiveId] : []);
  const [activeMissionId, setActiveMissionId] = useState(initialActiveId);
  const [routeFitTrigger, setRouteFitTrigger] = useState(null);
  const [isRouteActiveOnMap, setIsRouteActiveOnMap] = useState(() => Boolean(initialActiveId));

  // Derivações da Missão Ativa
  const currentMission = useMemo(() => {
    const m = missions.find(item => item.id === activeMissionId);
    if (!m) return null;
    if ((!m.orderedIds || !Array.isArray(m.orderedIds) || m.orderedIds.length === 0) && m.id) {
      try {
        const cached = localStorage.getItem(`netuno_mission_ordered_${m.id}`);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return { ...m, orderedIds: parsed };
          }
        }
      } catch (e) {}
    }
    return m;
  }, [missions, activeMissionId]);
  // Extrai TODOS os hidrantes da rota da missão ativa (concluídos e faltantes)
  const allMissionRouteHydrants = useMemo(() => {
    if (!currentMission || !currentMission.selectedIds || currentMission.selectedIds.length === 0) return [];
    return getHydrantsForIds(currentMission.selectedIds, hidrantes);
  }, [currentMission, hidrantes]);

  const selectedMissionIds = useMemo(() => currentMission?.selectedIds || [], [currentMission?.selectedIds]);
  
  const activeMissionMetrics = useMemo(() => {
    return getMissionProgressMetrics(currentMission, hidrantes);
  }, [currentMission, hidrantes]);
  
  const completedMissionIds = useMemo(() => {
    if (!currentMission) return [];
    const directCompleted = Array.isArray(currentMission.completedIds) ? currentMission.completedIds : [];
    const compSet = new Set(directCompleted.map(String));
    
    // Auto-reconcilia com hidrantes vistoriados da rota ativa (inclusive offline/mutações locais)
    const localChanges = loadHydrantChanges();
    allMissionRouteHydrants.forEach(h => {
      if (isHydrantCompletedInMission(h, currentMission, localChanges)) {
        getHydrantAllIds(h).forEach(id => compSet.add(id));
      }
    });

    return Array.from(compSet);
  }, [currentMission, allMissionRouteHydrants, hidrantes]);

  // Extrai APENAS os hidrantes PENDENTES (não vistoriados) da rota da missão ativa rigorosamente ordenados pela rota
  const pendingRouteHydrants = useMemo(() => {
    if (!allMissionRouteHydrants || allMissionRouteHydrants.length === 0) return [];
    const pendingList = allMissionRouteHydrants.filter(h => !isHydrantInSet(h, completedMissionIds));
    if (pendingList.length === 0) return [];

    // 1. Prioriza a rota otimizada salva em currentMission.orderedIds
    let ordered = (currentMission?.orderedIds && Array.isArray(currentMission.orderedIds) && currentMission.orderedIds.length > 0)
      ? currentMission.orderedIds
      : null;

    // 2. Recuperação ultra-resiliente via cache local se currentMission perdeu orderedIds
    if (!ordered && currentMission?.id) {
      try {
        const cached = localStorage.getItem(`netuno_mission_ordered_${currentMission.id}`);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            ordered = parsed;
          }
        }
      } catch (e) {}
    }

    if (ordered && ordered.length > 0) {
      const orderedMap = new Map();
      ordered.forEach((id, idx) => {
        const s = String(id).trim();
        orderedMap.set(s, idx);
        const trans = translateId(s);
        if (trans) orderedMap.set(trans, idx);
      });
      return [...pendingList].sort((a, b) => {
        const allA = getHydrantAllIds(a);
        const allB = getHydrantAllIds(b);
        let idxA = 999999;
        for (const id of allA) {
          if (orderedMap.has(id)) { idxA = Math.min(idxA, orderedMap.get(id)); }
        }
        let idxB = 999999;
        for (const id of allB) {
          if (orderedMap.has(id)) { idxB = Math.min(idxB, orderedMap.get(id)); }
        }
        return idxA - idxB;
      });
    }

    // 3. Fallback instantâneo ordenado por distância GPS (idêntico ao MapComponent)
    try {
      const loc = userLocation || getLastKnownLocation();
      const anchorLat = loc?.lat || pendingList[0]?.numLatitude;
      const anchorLng = loc?.lng || pendingList[0]?.numLongitude;
      return optimizeRouteEuclidean(pendingList, anchorLat, anchorLng);
    } catch (e) {
      return pendingList;
    }
  }, [allMissionRouteHydrants, completedMissionIds, currentMission?.completedIds, currentMission?.orderedIds, currentMission?.id, userLocation]);

  // Pré-carregamento agressivo em background dos primeiros hidrantes da rota para acesso instantâneo pós-login
  useEffect(() => {
    if (pendingRouteHydrants && pendingRouteHydrants.length > 0) {
      preloadHydrantsList(pendingRouteHydrants, 3);
    }
  }, [pendingRouteHydrants]);

  // Sempre que uma rota de missão estiver aberta, ativa a plotagem dos pinos na sequência automaticamente no mapa
  useEffect(() => {
    if (activeMissionId) {
      setIsRouteActiveOnMap(true);
    } else {
      setIsRouteActiveOnMap(false);
    }
  }, [activeMissionId]);

  // Autocura e persistência: assegura que hidrantes vistoriados offline ou na base
  // sejam devidamente gravados em completedIds da missão no localStorage e na nuvem
  useEffect(() => {
    if (!currentMission || !currentMission.id || allMissionRouteHydrants.length === 0) return;
    
    const localChanges = loadHydrantChanges();
    const existingComp = Array.isArray(currentMission.completedIds) ? currentMission.completedIds : [];
    const missingIds = [];

    allMissionRouteHydrants.forEach(h => {
      if (isHydrantCompletedInMission(h, currentMission, localChanges)) {
        if (!isHydrantInSet(h, existingComp)) {
          const canonicalId = String(h.codHidrante || h._internalId || h.nomHidrante);
          missingIds.push(canonicalId);
        }
      }
    });

    if (missingIds.length > 0) {
      const mergedComp = Array.from(new Set([...existingComp.map(String), ...missingIds]));
      const updatedMission = {
        ...currentMission,
        completedIds: mergedComp,
        updatedAt: new Date().toISOString()
      };
      setMissions(prev => {
        const next = prev.map(m => m.id === updatedMission.id ? updatedMission : m);
        saveMissions(next);
        return next;
      });
      syncMissionToCloud(updatedMission);
    }
  }, [currentMission?.id, allMissionRouteHydrants, hidrantes]);

  // Dispara o zoom tático na rota ao retornar para a tela de mapa quando o modo rota estiver ativo
  const prevViewRef = useRef(activeView);
  useEffect(() => {
    if (prevViewRef.current !== 'map' && activeView === 'map' && activeMissionId && isRouteActiveOnMap) {
      setMapCenterPosition(null);
      setRouteFitTrigger(Date.now());
    }
    prevViewRef.current = activeView;
  }, [activeView, activeMissionId, isRouteActiveOnMap]);
  const [isMissionManagerOpen, setIsMissionManagerOpen] = useState(false);
  const [isUserManagerOpen, setIsUserManagerOpen] = useState(false);
  const [isTechnicalStudyOpen, setIsTechnicalStudyOpen] = useState(false);
  const [isBuildingStudiesOpen, setIsBuildingStudiesOpen] = useState(false);
  const [isInconsistentModalOpen, setIsInconsistentModalOpen] = useState(false);
  const [isCloudModalOpen, setIsCloudModalOpen] = useState(false);
  const [isSystemHistoryOpen, setIsSystemHistoryOpen] = useState(false);
  const [isCityPlanningOpen, setIsCityPlanningOpen] = useState(false);
  const [isBatchInspectionOpen, setIsBatchInspectionOpen] = useState(false);
  const [isCoverageDiagnosisOpen, setIsCoverageDiagnosisOpen] = useState(false);
  const [unreadAuditCount, setUnreadAuditCount] = useState(0);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isDownloadDbModalOpen, setIsDownloadDbModalOpen] = useState(false);
  const [isShareAppModalOpen, setIsShareAppModalOpen] = useState(false);
  const [isDevFeedbackModalOpen, setIsDevFeedbackModalOpen] = useState(false);
  const [devFeedbackResolvedCount, setDevFeedbackResolvedCount] = useState(0);
  const [pendingDeleteQueue, setPendingDeleteQueue] = useState([]);
  const pendingDeleteHydrant = pendingDeleteQueue[0] || null;
  const enqueuePendingDeleteHydrants = (items) => {
    const list = (Array.isArray(items) ? items : [items]).filter(Boolean);
    if (list.length === 0) return;
    setPendingDeleteQueue(prev => {
      const next = [...prev];
      list.forEach(h => {
        const keys = getHydrantAllIds(h).map(k => String(k).toUpperCase());
        const alreadyQueued = next.some(existing => {
          const exKeys = getHydrantAllIds(existing).map(k => String(k).toUpperCase());
          return keys.some(k => exKeys.includes(k));
        });
        if (!alreadyQueued) next.push(h);
      });
      return next;
    });
  };
  const menuRef = useRef(null);

  // Monitora contagem de logs de auditoria não lidos
  useEffect(() => {
    const updateUnread = () => {
      setUnreadAuditCount(getUnreadAuditCount());
    };
    updateUnread();
    window.addEventListener('netuno_audit_updated', updateUnread);
    return () => window.removeEventListener('netuno_audit_updated', updateUnread);
  }, []);

  // Notificação suave e não-bloqueante de otimização de armazenamento local
  useEffect(() => {
    const handleStorageWarning = (e) => {
      const msg = e?.detail?.message || 'Armazenamento local otimizado para economia de dados.';
      toast.info(msg, { toastId: 'storage-opt-info', autoClose: 4000 });
    };
    window.addEventListener('netuno_storage_warning', handleStorageWarning);
    return () => window.removeEventListener('netuno_storage_warning', handleStorageWarning);
  }, []);

  // Centraliza o hidrante no mapa e sincroniza automaticamente a cidade (RA) do filtro
  const handleFocusHydrantOnMap = (h) => {
    if (!h) return;
    // Se há uma missão ativa e o hidrante pertence a ela ou estamos navegando a rota, preserva o traçado tático
    const isPartOfActiveMission = Boolean(
      activeMissionId && allMissionRouteHydrants?.some(mh => 
        (mh._internalId && h._internalId && mh._internalId === h._internalId) ||
        (mh.codHidrante && h.codHidrante && mh.codHidrante === h.codHidrante) ||
        (mh.nomHidrante && h.nomHidrante && mh.nomHidrante === h.nomHidrante)
      )
    );

    if (isPartOfActiveMission || activeMissionId) {
      setIsRouteActiveOnMap(true);
    }

    const hydrantRA = normalizeRAName(h.dscLocalidade);
    if (hydrantRA && activeFilters?.ra !== hydrantRA) {
      const newFilters = { ...activeFilters, ra: hydrantRA };
      setActiveFilters(newFilters);
      try {
        localStorage.setItem(`netuno_saved_filters_${currentUser?.matricula || 'guest'}`, JSON.stringify(newFilters));
syncPreferences({ filters: newFilters });
      } catch (e) { console.warn("[SafeCatch] Erro mitigado:", e); }
    }
    setMapCenterPosition({ ...h, _ts: Date.now() });
    setActiveView('map');
  };

  // Fecha o menu suspenso ao clicar em qualquer lugar fora da tela
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setIsMenuOpen(false);
      }
    };
    if (isMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [isMenuOpen]);

  const inconsistentCount = useMemo(() => {
    return hidrantes.filter(h => {
      const isCoordInvalid = !isValidDFCoordinate(h.numLatitude, h.numLongitude);
      const isRemovido = Boolean(
        h.isInconsistent || 
        h.flgRemovido || 
        (h.problemasHidrante && h.problemasHidrante.toLowerCase().includes('removido ou não encontrado'))
      );
      return isCoordInvalid || isRemovido;
    }).length;
  }, [hidrantes]);

  const hasSecondaryFilter = useMemo(() => {
    if (!activeFilters || typeof activeFilters !== 'object') return false;
    return Boolean(
      (activeFilters.buscaGeral && activeFilters.buscaGeral.trim() !== '') ||
      (activeFilters.periodo && activeFilters.periodo !== '') ||
      (activeFilters.status && activeFilters.status !== 'Todos') ||
      (activeFilters.problema && activeFilters.problema !== '')
    );
  }, [activeFilters]);

  const isCitySelected = useMemo(() => {
    return Boolean(activeFilters?.ra && activeFilters.ra.trim() !== '');
  }, [activeFilters?.ra]);

  const canPlotAllCities = useMemo(() => {
    return activeFilters?.status === 'Não Cadastrado';
  }, [activeFilters?.status]);

  const mapHidrantes = useMemo(() => {
    // REGRA DE EXCLUSIVIDADE MÚTUA ESTREITA:
    // Se a Rota de Missão estiver ativa no mapa, o mapa plota ESTRITAMENTE os hidrantes da missão ativa (concluídos e faltantes).
    // Nenhum hidrante de filtros externos (outras cidades/RAs) é plotado para garantir zero confusão ao operador.
    if (isRouteActiveOnMap && allMissionRouteHydrants && allMissionRouteHydrants.length > 0) {
      let list = [...allMissionRouteHydrants];
      if (mapCenterPosition) {
        const alreadyInList = list.some(h => 
          (h._internalId && mapCenterPosition._internalId && h._internalId === mapCenterPosition._internalId) ||
          (h.codHidrante && mapCenterPosition.codHidrante && h.codHidrante === mapCenterPosition.codHidrante) ||
          (h.nomHidrante && mapCenterPosition.nomHidrante && h.nomHidrante === mapCenterPosition.nomHidrante)
        );
        if (!alreadyInList) {
          list.push(mapCenterPosition);
        }
      }
      return list;
    }

    // MODO EXPLORAÇÃO / FILTROS GERAIS:
    let list = (isCitySelected || canPlotAllCities) ? [...filteredList] : [];

    if (mapCenterPosition) {
      const alreadyInList = list.some(h => 
        (h._internalId && mapCenterPosition._internalId && h._internalId === mapCenterPosition._internalId) ||
        (h.codHidrante && mapCenterPosition.codHidrante && h.codHidrante === mapCenterPosition.codHidrante) ||
        (h.nomHidrante && mapCenterPosition.nomHidrante && h.nomHidrante === mapCenterPosition.nomHidrante)
      );
      if (!alreadyInList) {
        list.push(mapCenterPosition);
      }
    }
    return list;
  }, [isCitySelected, canPlotAllCities, mapCenterPosition, filteredList, isRouteActiveOnMap, allMissionRouteHydrants]);

  // Suporte a abertura direta de modais e deep links de hidrante (?hid=...) via URL parameter
  useEffect(() => {
    if (!currentUser) return;
    const params = new URLSearchParams(window.location.search);
    const modal = params.get('modal') || params.get('view');
    if ((modal === 'estudo-tecnico' || modal === 'technical-study') && (currentUser?.role === 'gestor' || currentUser?.role === 'admin')) {
      setIsTechnicalStudyOpen(true);
    } else if ((modal === 'estudo-edificacoes' || modal === 'estudo-edificacao' || modal === 'building-study' || modal === 'ppo') && (currentUser?.role === 'gestor' || currentUser?.role === 'admin')) {
      setIsBuildingStudiesOpen(true);
    } else if ((modal === 'novo-hidrante' || modal === 'new-hydrant') && (currentUser?.role === 'gestor' || currentUser?.role === 'admin')) {
      setEditingHydrante({ _mode: 'create' });
    } else if (modal === 'admin' && currentUser?.role === 'admin') {
      setIsUserManagerOpen(true);
    } else if (modal === 'inconsistentes' && (currentUser?.role === 'gestor' || currentUser?.role === 'admin')) {
      setIsInconsistentModalOpen(true);
    } else if ((modal === 'historico' || modal === 'history' || modal === 'auditoria') && (currentUser?.role === 'gestor' || currentUser?.role === 'admin')) {
      setIsSystemHistoryOpen(true);
    } else if (modal === 'central-missoes' || modal === 'missoes' || modal === 'missions') {
      setIsMissionManagerOpen(true);
    } else if ((modal === 'planejamento' || modal === 'planejamento-cidades' || modal === 'city-planning') && (currentUser?.role === 'gestor' || currentUser?.role === 'admin')) {
      setIsCityPlanningOpen(true);
    } else if ((modal === 'cobertura-df' || modal === 'areas-descobertas' || modal === 'coverage-diagnosis') && (currentUser?.role === 'gestor' || currentUser?.role === 'admin')) {
      setIsCoverageDiagnosisOpen(true);
    } else if ((modal === 'lote-ia' || modal === 'vistorias-lote') && currentUser?.role === 'admin') {
      setIsBatchInspectionOpen(true);
    } else if (modal === 'feedback-dev' || modal === 'mensagens' || modal === 'dev-feedback') {
      setIsDevFeedbackModalOpen(true);
    }

    const hidParam = params.get('hid') || params.get('hidrante') || params.get('id');
    if (hidParam && hidrantes.length > 0) {
      const target = hidrantes.find(h => 
        String(h.nomHidrante || '').trim().toUpperCase() === hidParam.trim().toUpperCase() ||
        String(h.codHidrante || '').trim().toUpperCase() === hidParam.trim().toUpperCase() ||
        String(h._internalId || '').trim().toUpperCase() === hidParam.trim().toUpperCase()
      );
      if (target) {
        setMapCenterPosition({ ...target, _ts: Date.now() });
        setActiveView('map');
      }
    }
  }, [currentUser, hidrantes]);

  const handleCloseCityPlanning = () => {
    setIsCityPlanningOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.delete('modal');
    window.history.replaceState({}, '', url.pathname + url.search);
  };

  const handleCloseTechnicalStudy = () => {
    setIsTechnicalStudyOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.delete('modal');
    window.history.replaceState({}, '', url.pathname + url.search);
  };

  const handleCloseCoverageDiagnosis = () => {
    setIsCoverageDiagnosisOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.delete('modal');
    window.history.replaceState({}, '', url.pathname + url.search);
  };

  const handleCloseBuildingStudies = () => {
    setIsBuildingStudiesOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.delete('modal');
    window.history.replaceState({}, '', url.pathname + url.search);
  };

  const handleBatchUpdateSeiProcess = (targetHydrants = [], seiNumber = '', options = {}) => {
    const cleanSei = String(seiNumber || '').trim();
    if (!cleanSei && !options.allowClear) return 0;
    if (!Array.isArray(targetHydrants) || targetHydrants.length === 0) return 0;

    const targetKeySet = new Set();
    targetHydrants.forEach((th) => {
      getHydrantAllIds(th).forEach((k) => {
        if (k) targetKeySet.add(String(k).trim().toUpperCase());
      });
    });

    const changes = loadHydrantChanges();
    const updatedEntities = [];

    const newHidrantes = hidrantes.map((h) => {
      const hKeys = getHydrantAllIds(h).map((k) => String(k).trim().toUpperCase());
      const matches = hKeys.some((k) => targetKeySet.has(k));
      if (!matches) return h;

      const updated = {
        ...h,
        processoSei: cleanSei,
        processoSeiProblema: cleanSei ? getHydrantCurrentProblemSnapshot(h) : ''
      };
      const saveKey = updated._internalId || updated.codHidrante || updated.nomHidrante;
      if (saveKey) {
        changes.updated[saveKey] = updated;
      }
      updatedEntities.push(updated);
      return updated;
    });

    if (updatedEntities.length === 0) return 0;

    saveHydrantChanges(changes);
    setHidrantes(suppressDuplicateAtlasHydrants(newHidrantes, 75));
    updatedEntities.forEach((entity) => syncHydrantMutationToCloud('update', entity));

    const codesList = updatedEntities
      .slice(0, 10)
      .map((e) => e.nomHidrante || e.codHidrante)
      .filter(Boolean)
      .join(', ');
    const extraCount = updatedEntities.length > 10 ? ` e mais ${updatedEntities.length - 10}` : '';

    logAuditEvent({
      entityType: 'hidrante',
      action: 'edit',
      title: cleanSei
        ? `Processo SEI vinculado (${updatedEntities.length} ${updatedEntities.length === 1 ? 'hidrante' : 'hidrantes'})`
        : `Processo SEI removido (${updatedEntities.length} ${updatedEntities.length === 1 ? 'hidrante' : 'hidrantes'})`,
      entityId: updatedEntities.length === 1 ? (updatedEntities[0].nomHidrante || updatedEntities[0].codHidrante) : 'LOTE_SEI',
      entityName: codesList + extraCount,
      author: currentUser,
      details: cleanSei ? `Processo SEI: ${cleanSei}` : 'Processo SEI limpo'
    });

    return updatedEntities.length;
  };

  // Estado global de Processos SEI (Parte 1 & Parte 2) e Marco do Ciclo Anual de Cidades
  const [seiProcesses, setSeiProcesses] = useState(() => loadSeiProcesses());
  const [cityCycleConfig, setCityCycleConfig] = useState(() => loadCityCycleConfig());

  useEffect(() => {
    let active = true;
    const syncSeiAndCycleFromCloud = async () => {
      const [cloudProcs, cloudCycle] = await Promise.all([
        fetchSeiProcessesFromCloud(),
        fetchCityCycleConfigFromCloud()
      ]);
      if (!active) return;
      if (Array.isArray(cloudProcs)) {
        setSeiProcesses(prev => {
          const merged = mergeSeiProcesses(prev, cloudProcs);
          saveSeiProcesses(merged);
          return merged;
        });
      }
      if (cloudCycle && (cloudCycle.cycleStartDate || cloudCycle.cycleNumber || cloudCycle.cycleYear)) {
        const normalizedCloud = ensureCurrentYearCycleConfig(cloudCycle);
        setCityCycleConfig(prev => {
          const prevTs = new Date(prev?.updatedAt || 0).getTime();
          const cloudTs = new Date(normalizedCloud.updatedAt || 0).getTime();
          if (normalizedCloud.autoRolledOver || cloudTs >= prevTs) {
            const saved = saveCityCycleConfig(normalizedCloud);
            if (normalizedCloud.autoRolledOver) {
              syncCityCycleConfigToCloud(saved);
            }
            return saved;
          }
          return prev;
        });
      }
    };
    syncSeiAndCycleFromCloud();
    return () => { active = false; };
  }, []);

  // Verifica automaticamente a virada de ano (ex.: 2026 -> 2027) mesmo com o app aberto
  useEffect(() => {
    const checkYearRollover = () => {
      const currentYear = new Date().getFullYear();
      const cfgYear = Number(cityCycleConfig?.cycleYear) || currentYear;
      if (cfgYear < currentYear) {
        const rolled = ensureCurrentYearCycleConfig(cityCycleConfig);
        const saved = saveCityCycleConfig(rolled);
        setCityCycleConfig(saved);
        syncCityCycleConfigToCloud(saved);
        toast.info(`Virada de ano detectada! Ciclo ${saved.cycleName} iniciado mantendo a sequência da fila.`);
      }
    };
    checkYearRollover();
    const timer = setInterval(checkYearRollover, 60000);
    window.addEventListener('focus', checkYearRollover);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', checkYearRollover);
    };
  }, [cityCycleConfig]);

  // Mantém a ponte do APK Android atualizada com os processos aguardando assinatura do Cmt GPCIU
  useEffect(() => {
    try {
      if (window.NetunoAndroid && typeof window.NetunoAndroid.syncPendingSeiProcesses === 'function') {
        const aguardando = seiProcesses.filter(p => p.status === SEI_STATUS.AGUARDANDO_ASSINATURA && p.numeroProcesso);
        window.NetunoAndroid.syncPendingSeiProcesses(JSON.stringify(aguardando));
      }
    } catch (_) {}
  }, [seiProcesses]);

  const handleStartNewCycle = () => {
    const currentYear = new Date().getFullYear();
    const nextCfg = {
      cycleYear: currentYear,
      cycleName: String(currentYear),
      cycleStartDate: new Date().toISOString(),
      cycleNumber: (Number(cityCycleConfig?.cycleNumber) || 1) + 1,
      manualCompletedCities: [],
      updatedAt: new Date().toISOString()
    };
    const saved = saveCityCycleConfig(nextCfg);
    setCityCycleConfig(saved);
    syncCityCycleConfigToCloud(saved);
    toast.success(`Ciclo ${saved.cycleName} (#${saved.cycleNumber}) iniciado! A sequência contínua das RAs foi preservada.`);
  };

  const handleToggleManualCityComplete = (raName) => {
    if (!raName) return;
    const currentList = Array.isArray(cityCycleConfig?.manualCompletedCities)
      ? cityCycleConfig.manualCompletedCities
      : [];
    const exists = currentList.includes(raName);
    const nextManual = exists
      ? currentList.filter(name => name !== raName)
      : [...currentList, raName];
    const cycleYear = Number(cityCycleConfig?.cycleYear) || new Date().getFullYear();
    const nextCfg = {
      ...cityCycleConfig,
      cycleYear,
      cycleName: cityCycleConfig?.cycleName || String(cycleYear),
      manualCompletedCities: nextManual,
      updatedAt: new Date().toISOString()
    };
    const saved = saveCityCycleConfig(nextCfg);
    setCityCycleConfig(saved);
    syncCityCycleConfigToCloud(saved);
    toast.success(
      exists
        ? `${raName} reaberta no Ciclo ${saved.cycleName}.`
        : `${raName} marcada como concluída no Ciclo ${saved.cycleName}!`
    );
  };

  const handleSaveManualSeiProcess = ({ cidade, numeroProcesso, ano, status }) => {
    const cleanNum = String(numeroProcesso || '').trim();
    const cleanCity = String(cidade || '').trim();
    if (!cleanNum || !cleanCity) {
      toast.error('Informe a cidade e o número do processo SEI.');
      return;
    }
    const nowIso = new Date().toISOString();
    const anoNum = Number(ano) || Number(cityCycleConfig?.cycleYear) || new Date().getFullYear();
    const finalStatus = status || SEI_STATUS.CONCLUIDO;
    const procRecord = {
      id: normalizeSeiProcessKey(cleanNum),
      numeroProcesso: cleanNum,
      cidade: cleanCity,
      ano: anoNum,
      cycleYear: anoNum,
      nomeCiclo: `${cleanCity} ${anoNum}`,
      destinoEnvio: 'CBMDF/COESP/SEAAD',
      status: finalStatus,
      ...(finalStatus === SEI_STATUS.CONCLUIDO ? { dataEnvioSeaad: nowIso } : {}),
      manualEntry: true,
      updatedAt: nowIso
    };
    const updatedList = upsertSeiProcessLocal(procRecord);
    setSeiProcesses(updatedList);
    const savedItem = updatedList.find(p => p.id === procRecord.id) || procRecord;
    syncSeiProcessToCloud(savedItem);
    toast.success(`Processo SEI ${cleanNum} (${cleanCity} ${anoNum}) salvo e sincronizado!`);
  };

  const handleCheckSeiSignatures = (items) => {
    const list = Array.isArray(items) && items.length > 0
      ? items
      : seiProcesses.filter(p => p.status === SEI_STATUS.AGUARDANDO_ASSINATURA);
    if (list.length === 0) {
      toast.info('Nenhum processo SEI aguardando assinatura no momento.');
      return;
    }
    if (window.NetunoAndroid && typeof window.NetunoAndroid.requestSeiAction === 'function') {
      window.NetunoAndroid.requestSeiAction(JSON.stringify({ type: 'check_signatures', items: list }));
    } else {
      toast.info('Abra o Netuno pelo aplicativo Android Netuno-SEI.apk para conferir assinaturas automaticamente no SEI.');
    }
  };

  const handleSendSeiToCoespSeaad = (items) => {
    const list = (Array.isArray(items) ? items : [items]).filter(Boolean);
    if (list.length === 0) {
      toast.info('Nenhum processo assinado selecionado para envio.');
      return;
    }
    if (window.NetunoAndroid && typeof window.NetunoAndroid.requestSeiAction === 'function') {
      window.NetunoAndroid.requestSeiAction(JSON.stringify({ type: 'send_coesp_seaad', items: list }));
    } else {
      toast.info('Abra o Netuno pelo aplicativo Android Netuno-SEI.apk para enviar processos automaticamente para CBMDF/COESP/SEAAD.');
    }
  };

  // Escuta processos SEI gerados e resultados da Parte 2 vindos do APK Netuno-SEI
  const [pendingExtSeiQueue, setPendingExtSeiQueue] = useState([]);
  const batchUpdateSeiRef = useRef(null);
  batchUpdateSeiRef.current = handleBatchUpdateSeiProcess;
  const hidrantesCountRef = useRef(0);
  hidrantesCountRef.current = hidrantes.length;

  useEffect(() => {
    const handleExtSeiMessage = (event) => {
      if (event.source !== window || !event.data) return;

      if (event.data.type === 'NETUNO_SEI_PROCESS_CREATED') {
        const payload = event.data.payload;
        const numeroProcesso = String(payload?.numeroProcesso || '').trim();
        const hydrantIds = Array.isArray(payload?.hydrantIds) ? payload.hydrantIds : [];
        if (!numeroProcesso) return;

        // Registra/atualiza o processo no Controle SEI Unificado (Parte 1 concluída -> Aguardando Cmt GPCIU)
        const nowIso = new Date().toISOString();
        const anoProc = Number(payload?.ano) || Number(cityCycleConfig?.cycleYear) || new Date().getFullYear();
        const cidadeProc = String(payload?.cidade || '').trim() || 'Distrito Federal';
        const procRecord = {
          id: normalizeSeiProcessKey(numeroProcesso),
          numeroProcesso,
          idProcedimento: String(payload?.idProcedimento || '').trim(),
          cidade: cidadeProc,
          raRomano: payload?.raRomano || '',
          ano: anoProc,
          cycleYear: anoProc,
          nomeCiclo: `${cidadeProc} ${anoProc}`,
          idDocumentoMemo1: String(payload?.idDocumentoMemo1 || '').trim(),
          numeroSeiMemo1: String(payload?.numeroSeiMemo1 || '').trim(),
          idDocumentoMemo2: String(payload?.idDocumentoMemo2 || '').trim(),
          numeroSeiMemo2: String(payload?.numeroSeiMemo2 || '').trim(),
          numeroSeiRelatorio: String(payload?.numeroSeiRelatorio || '').trim(),
          blocoId: String(payload?.blocoId || '5499811'),
          blocoNome: String(payload?.blocoNome || 'Comandante do GPCIU'),
          destinoEnvio: 'CBMDF/COESP/SEAAD',
          status: payload?.status || SEI_STATUS.AGUARDANDO_ASSINATURA,
          hydrantIds,
          updatedAt: nowIso
        };
        const updatedList = upsertSeiProcessLocal(procRecord);
        setSeiProcesses(updatedList);
        const savedItem = updatedList.find(p => p.id === procRecord.id) || procRecord;
        syncSeiProcessToCloud(savedItem);

        if (hydrantIds.length === 0) return;

        if (hidrantesCountRef.current === 0) {
          setPendingExtSeiQueue((prev) => {
            if (prev.some((p) => p.numeroProcesso === numeroProcesso)) return prev;
            return [...prev, { numeroProcesso, hydrantIds }];
          });
          return;
        }

        const count = batchUpdateSeiRef.current?.(hydrantIds, numeroProcesso) || 0;
        if (count > 0) {
          window.postMessage({ type: 'NETUNO_SEI_PROCESS_APPLIED', numeroProcesso }, '*');
          toast.success(`Processo SEI ${numeroProcesso} vinculado automaticamente a ${count} hidrante(s)!`);
        }
      }

      if (event.data.type === 'NETUNO_SEI_ACTION_RESULT') {
        const resPayload = event.data.payload;
        if (!resPayload || !Array.isArray(resPayload.results)) return;
        const nowIso = new Date().toISOString();

        if (resPayload.type === 'check_signatures') {
          let signedNewly = 0;
          const currentProcs = loadSeiProcesses();
          const nextProcs = currentProcs.map(proc => {
            const match = resPayload.results.find(r => r.numeroProcesso === proc.numeroProcesso);
            if (match && match.signed && proc.status !== SEI_STATUS.CONCLUIDO) {
              if (proc.status !== SEI_STATUS.ASSINADO_PRONTO) signedNewly++;
              const updated = {
                ...proc,
                status: SEI_STATUS.ASSINADO_PRONTO,
                idDocumentoMemo2: match.idDocumentoMemo2 || proc.idDocumentoMemo2,
                assinadoPor: match.assinadoPor || proc.assinadoPor || 'Comandante do GPCIU',
                dataAssinatura: proc.dataAssinatura || nowIso,
                updatedAt: nowIso
              };
              syncSeiProcessToCloud(updated);
              return updated;
            }
            return proc;
          });
          saveSeiProcesses(nextProcs);
          setSeiProcesses(nextProcs);
          if (signedNewly > 0) {
            toast.success(`✍️ ${signedNewly} Memorando(s) COESP assinado(s) pelo Comandante do GPCIU! Pronto(s) para envio ao COESP/SEAAD.`);
          } else if (!resPayload.isSilentAuto) {
            toast.info('Conferência concluída: nenhuma nova assinatura do Comandante do GPCIU detectada ainda.');
          }
        }

        if (resPayload.type === 'send_coesp_seaad') {
          let sentOk = 0;
          const currentProcs = loadSeiProcesses();
          const nextProcs = currentProcs.map(proc => {
            const match = resPayload.results.find(r => r.numeroProcesso === proc.numeroProcesso && r.success);
            if (match) {
              sentOk++;
              const updated = {
                ...proc,
                status: SEI_STATUS.CONCLUIDO,
                destinoEnvio: match.destino || 'CBMDF/COESP/SEAAD',
                dataEnvioSeaad: nowIso,
                updatedAt: nowIso
              };
              syncSeiProcessToCloud(updated);
              return updated;
            }
            return proc;
          });
          saveSeiProcesses(nextProcs);
          setSeiProcesses(nextProcs);
          if (sentOk > 0) {
            toast.success(`🎉 ${sentOk} processo(s) enviado(s) para CBMDF/COESP/SEAAD (mantido(s) aberto(s) na SEHUR)!`);
          }
        }
      }
    };

    window.addEventListener('message', handleExtSeiMessage);
    return () => window.removeEventListener('message', handleExtSeiMessage);
  }, []);

  useEffect(() => {
    if (hidrantes.length === 0 || pendingExtSeiQueue.length === 0) return;
    const queueCopy = [...pendingExtSeiQueue];
    setPendingExtSeiQueue([]);
    queueCopy.forEach(({ numeroProcesso, hydrantIds }) => {
      const count = batchUpdateSeiRef.current?.(hydrantIds, numeroProcesso) || 0;
      if (count > 0) {
        window.postMessage({ type: 'NETUNO_SEI_PROCESS_APPLIED', numeroProcesso }, '*');
        toast.success(`Processo SEI ${numeroProcesso} vinculado automaticamente a ${count} hidrante(s)!`);
      }
    });
  }, [hidrantes.length, pendingExtSeiQueue]);

  const handleCloseEditHydrant = () => {
    setEditingHydrante(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('modal');
    url.searchParams.delete('id');
    url.searchParams.delete('hid');
    url.searchParams.delete('hidrante');
    window.history.replaceState({}, '', url.pathname + url.search);
  };

  const handleInspect = (h) => {
    const isGestor = currentUser?.role === 'gestor' || currentUser?.role === 'admin';
    if (isGestor) {
      setInspectingHidrante({ ...h, _isEditing: false });
      return;
    }

    const bloqueioMsg = "vc está a mais de 100 M de distância do hidrante. Não pode. Se houver problemas técnico, envie o relatório da vistoria através do sei para GPCIU/sehur";

    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (!pos || !pos.coords) {
            alert(bloqueioMsg);
            return;
          }
          const distKm = calculateDistance(pos.coords.latitude, pos.coords.longitude, h.numLatitude, h.numLongitude);
          const distMeters = distKm * 1000;
          if (distMeters > 100) {
            alert(bloqueioMsg);
          } else {
            setInspectingHidrante({ ...h, _isEditing: false });
          }
        },
        (err) => {
          console.warn('Erro ao obter GPS do vistoriador:', err);
          alert(bloqueioMsg);
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 }
      );
    } else {
      alert(bloqueioMsg);
    }
  };

  const handleEditInspection = (h) => {
    // Modo de edição: Abre imediatamente sem trava de GPS (isenção total de distância para retificação)
    setInspectingHidrante({ ...h, _isEditing: true });
  };

  // Sincroniza estado de pastas com LocalStorage
  useEffect(() => {
    saveFolders(folders);
  }, [folders]);

  // Sincroniza estado de missões com LocalStorage sempre que alterar
  useEffect(() => {
    saveMissions(missions);
  }, [missions]);

  // Sincroniza abas abertas e missão ativa com LocalStorage
  useEffect(() => {
    saveActiveMissionState({ openMissionIds, activeMissionId });
  }, [openMissionIds, activeMissionId]);

  // Sincroniza preferências do usuário (pasta favorita, etc.) com a nuvem (Supabase)
  useEffect(() => {
    if (!currentUser?.matricula || !isCloudConfigured()) return;

    fetchUserPreferencesFromCloud(currentUser.matricula).then(prefs => {
      if (prefs && prefs.defaultFolderId !== undefined) {
        const defaultFolderKey = `netuno_default_folder_${currentUser.matricula}`;
        if (prefs.defaultFolderId) {
          localStorage.setItem(defaultFolderKey, prefs.defaultFolderId);
        } else {
          localStorage.removeItem(defaultFolderKey);
        }
        window.dispatchEvent(new CustomEvent('netuno_default_folder_changed', { detail: prefs.defaultFolderId }));
      }
    }).catch(err => {
      console.warn('Falha ao restaurar preferências do usuário da nuvem:', err);
    });
  }, [currentUser?.matricula]);

  // Sincronização com o Banco de Dados em Nuvem (Supabase / Cloud DB)
  useEffect(() => {
    const applyCloudMutations = (cloudMutations) => {
      if (!cloudMutations || cloudMutations.empty) return;

      const hasHydrantChanges = (
        Object.keys(cloudMutations.updated || {}).length > 0 ||
        (cloudMutations.added || []).length > 0 ||
        (cloudMutations.deleted || []).length > 0
      );

      if (hasHydrantChanges) {
        const localChanges = loadHydrantChanges();
        const mergedChanges = {
          updated: { ...localChanges.updated, ...cloudMutations.updated },
          added: [...localChanges.added, ...cloudMutations.added.filter(ca => !localChanges.added.some(la => (la._internalId || la.codHidrante) === (ca._internalId || ca.codHidrante)))],
          deleted: Array.from(new Set([...localChanges.deleted, ...cloudMutations.deleted]))
        };
        // Mutações da nuvem nunca devem conter flag de pendência offline local
        Object.keys(cloudMutations.updated || {}).forEach(k => {
          if (mergedChanges.updated[k]) {
            delete mergedChanges.updated[k]._pendingOfflineSync;
          }
        });
        saveHydrantChanges(mergedChanges);

        setHidrantes(prevHidrantes => {
          if (prevHidrantes.length === 0) return prevHidrantes;
          return applyHydrantMutationsToList(prevHidrantes, mergedChanges);
        });

        // Se houver hidrantes excluídos na nuvem, desvincula automaticamente de todas as missões locais
        if (Array.isArray(cloudMutations.deleted) && cloudMutations.deleted.length > 0) {
          const deletedKeys = cloudMutations.deleted.map(String);
          setMissions(prevMissions => {
            let changed = false;
            const nextMissions = prevMissions.map(m => {
              const prevSel = m.selectedIds || [];
              const prevOrd = m.orderedIds || [];
              const prevComp = m.completedIds || [];

              const newSel = prevSel.filter(id => !deletedKeys.some(ck => areIdsEquivalent(id, ck)));
              const newOrd = prevOrd.filter(id => !deletedKeys.some(ck => areIdsEquivalent(id, ck)));
              const newComp = prevComp.filter(id => !deletedKeys.some(ck => areIdsEquivalent(id, ck)));

              if (newSel.length !== prevSel.length || newOrd.length !== prevOrd.length || newComp.length !== prevComp.length) {
                changed = true;
                return {
                  ...m,
                  selectedIds: newSel,
                  orderedIds: newOrd,
                  completedIds: newComp,
                  updatedAt: new Date().toISOString()
                };
              }
              return m;
            });
            if (changed) {
              saveMissions(nextMissions);
              return nextMissions;
            }
            return prevMissions;
          });
        }
      }

      // Sincronização em tempo real de Edificações (PPO) vindas da nuvem
      if (cloudMutations.buildingStudies && Object.keys(cloudMutations.buildingStudies).length > 0) {
        try {
          const customsRaw = localStorage.getItem('netuno_custom_building_studies');
          const currentCustoms = customsRaw ? JSON.parse(customsRaw) : [];
          const deletedPPO = new Set(cloudMutations.deletedBuildingStudies || []);
          const updatedPPO = currentCustoms.filter(s => !deletedPPO.has(s.id));
          Object.values(cloudMutations.buildingStudies).forEach(cs => {
            if (!deletedPPO.has(cs.id)) {
              const idx = updatedPPO.findIndex(s => s.id === cs.id);
              if (idx >= 0) {
                updatedPPO[idx] = { ...updatedPPO[idx], ...cs };
              } else {
                updatedPPO.push(cs);
              }
            }
          });
          localStorage.setItem('netuno_custom_building_studies', JSON.stringify(updatedPPO));
        } catch (errPPO) {
          console.warn('Erro ao mesclar PPO da nuvem:', errPPO);
        }
      }

      // Sincronização em tempo real de Estudos Técnicos vindos da nuvem
      if (cloudMutations.technicalStudies && Object.keys(cloudMutations.technicalStudies).length > 0) {
        try {
          const techRaw = localStorage.getItem('netuno_technical_studies');
          const currentTech = techRaw ? JSON.parse(techRaw) : [];
          const deletedTech = new Set(cloudMutations.deletedTechnicalStudies || []);
          const updatedTech = currentTech.filter(s => !deletedTech.has(s.id));
          Object.values(cloudMutations.technicalStudies).forEach(ts => {
            if (!deletedTech.has(ts.id)) {
              const idx = updatedTech.findIndex(s => s.id === ts.id);
              if (idx >= 0) {
                updatedTech[idx] = { ...updatedTech[idx], ...ts };
              } else {
                updatedTech.push(ts);
              }
            }
          });
          localStorage.setItem('netuno_technical_studies', JSON.stringify(updatedTech));
        } catch (errTech) {
          console.warn('Erro ao mesclar Estudos Técnicos da nuvem:', errTech);
        }
      }

      // Sincronização em tempo real de Projeções de Novos Hidrantes NBR 12218
      if (
        (cloudMutations.hydrantProjections && Object.keys(cloudMutations.hydrantProjections).length > 0) ||
        (cloudMutations.deletedHydrantProjections && cloudMutations.deletedHydrantProjections.length > 0)
      ) {
        mergeCloudProjectionMutations(
          cloudMutations.hydrantProjections,
          cloudMutations.deletedHydrantProjections
        );
      }

      // Sincronização em tempo real do Histórico de Ações / Auditoria
      if (cloudMutations.auditLogs && cloudMutations.auditLogs.length > 0) {
        mergeAuditLogs(cloudMutations.auditLogs);
      }

      // Sincronização em tempo real de Usuários e Perfis RBAC
      if (cloudMutations.rbacUsers && Array.isArray(cloudMutations.rbacUsers)) {
        mergeRbacUsers(loadRbacUsers(), cloudMutations.rbacUsers);
      }

      // Sincronização em tempo real de metadados de missões (ordem otimizada e atribuição)
      if (cloudMutations.missionMetas && Object.keys(cloudMutations.missionMetas).length > 0) {
        setMissions(prevMissions => {
          let hasChange = false;
          const updated = prevMissions.map(m => {
            const meta = cloudMutations.missionMetas[String(m.id)];
            if (meta) {
              let changedItem = false;
              const nextOrdered = (Array.isArray(meta.orderedIds) && meta.orderedIds.length > 0)
                ? meta.orderedIds
                : m.orderedIds;
              const nextAtribuicao = meta.atribuicao !== undefined ? meta.atribuicao : m.atribuicao;

              if (JSON.stringify(nextOrdered) !== JSON.stringify(m.orderedIds) || nextAtribuicao !== m.atribuicao) {
                changedItem = true;
                hasChange = true;
              }

              if (changedItem) {
                if (nextOrdered && nextOrdered.length > 0) {
                  try {
                    localStorage.setItem(`netuno_mission_ordered_${m.id}`, JSON.stringify(nextOrdered));
                  } catch (e) {}
                }
                return { ...m, orderedIds: nextOrdered, atribuicao: nextAtribuicao };
              }
            }
            return m;
          });
          if (hasChange) {
            saveMissions(updated);
            return updated;
          }
          return prevMissions;
        });
      }
    };

    const syncWithCloud = async (options = {}) => {
      if (!isCloudConfigured()) return;

      const isDelta = options?.isDelta !== false;
      const forceFull = options?.forceFull === true;

      try {
        const [cloudMissions, cloudFolders, cloudMutations] = await Promise.all([
          fetchMissionsFromCloud(),
          fetchFoldersFromCloud(),
          fetchHydrantMutationsFromCloud({ forceFull: forceFull || (!isDelta) })
        ]);

        if (Array.isArray(cloudMissions)) {
          setMissions(prevMissions => {
            const deletedSet = new Set(cloudMutations?.deletedMissions || []);
            const validPrev = prevMissions.filter(m => !deletedSet.has(String(m.id)));
            const merged = mergeMissions(validPrev, cloudMissions);
            const finalMissions = merged.filter(m => !deletedSet.has(String(m.id)));
            if (JSON.stringify(prevMissions) === JSON.stringify(finalMissions)) {
              return prevMissions;
            }
            saveMissions(finalMissions);
            return finalMissions;
          });
        }

        if (Array.isArray(cloudFolders) && cloudFolders.length > 0) {
          setFolders(prevFolders => {
            const merged = mergeFolders(prevFolders, cloudFolders);
            if (JSON.stringify(prevFolders) === JSON.stringify(merged)) {
              return prevFolders;
            }
            saveFolders(merged);
            return merged;
          });
        }

        if (cloudMutations) {
          applyCloudMutations(cloudMutations);
        }

        // Reconciliação direta de vistorias técnicas (netuno_inspections) para blindar o mapa e rotas
        fetchInspectionsFromCloud(500).then(cloudInspections => {
          if (Array.isArray(cloudInspections) && cloudInspections.length > 0) {
            setHidrantes(prevHidrantes => {
              if (!prevHidrantes || prevHidrantes.length === 0) return prevHidrantes;
              let hasChanges = false;
              const updated = prevHidrantes.map(h => {
                const nom = (h.nomHidrante || '').toUpperCase();
                const cod = (h.codHidrante || '').toUpperCase();
                const insp = cloudInspections.find(ci => 
                  (ci.nom_hidrante && ci.nom_hidrante.toUpperCase() === nom) ||
                  (ci.cod_hidrante && ci.cod_hidrante.toUpperCase() === cod)
                );
                if (insp) {
                  let dtStr = insp.data_hora_vistoria;
                  const d = parseDate(insp.data_hora_vistoria);
                  if (d) {
                    const hasTime = (d.getHours() !== 0 || d.getMinutes() !== 0 || d.getSeconds() !== 0);
                    dtStr = hasTime ? formatDateTimeDisplay(d) : formatDateOnly(d);
                  }

                  const currentDt = h.datHoraUltimaVistoria || h.datHoraVistoria || '';
                  const isFutureDate = d && d.getTime() > (Date.now() + 86400000); // Mais de 24h no futuro
                  if (!isFutureDate && (!currentDt || currentDt === '18/06/2025 12:00:00' || currentDt !== dtStr)) {
                    hasChanges = true;
                    const prevHist = Array.isArray(h.HISTORICO_VISTORIAS) ? [...h.HISTORICO_VISTORIAS] : [];
                    const alreadyInHist = prevHist.some(item => (item.datHoraVistoria === dtStr || item.idVistoria === insp.id));
                    if (!alreadyInHist) {
                      prevHist.unshift({
                        idVistoria: insp.id || `insp_${Date.now()}`,
                        datHoraVistoria: dtStr,
                        problemasHidrante: insp.problemas_hidrante || '',
                        flgAtivo: Boolean(insp.flg_ativo),
                        fotoVistoria: insp.foto_url || null,
                        dscObservacao: insp.observacao || '',
                        vistoriadorNome: insp.nom_vistoriador || 'Militar Vistoriador',
                        vistoriadorMatricula: insp.num_matricula || '-'
                      });
                    }
                    return {
                      ...h,
                      datHoraUltimaVistoria: dtStr,
                      datHoraVistoria: dtStr,
                      vistoriadorNome: insp.nom_vistoriador || h.vistoriadorNome,
                      vistoriador: insp.nom_vistoriador || h.vistoriador,
                      flgAtivo: Boolean(insp.flg_ativo),
                      status: insp.flg_ativo ? 'Operante' : 'Inoperante',
                      problemasHidrante: insp.problemas_hidrante || h.problemasHidrante,
                      fotoVistoria: insp.foto_url || h.fotoVistoria,
                      HISTORICO_VISTORIAS: prevHist
                    };
                  }
                }
                return h;
              });
              return hasChanges ? updated : prevHidrantes;
            });
          }
        }).catch(e => console.warn('Erro ao reconciliar vistorias da nuvem:', e));

        // Reconcilia histórico de auditoria completo com a nuvem (multiusuário e atualizações em campo)
        fetchAuditLogsFromCloud(250).then(cloudAudits => {
          if (Array.isArray(cloudAudits) && cloudAudits.length > 0) {
            mergeAuditLogs(cloudAudits);
          }
        }).catch(e => console.warn('Erro ao carregar audit logs na inicialização:', e));
      } catch (e) {
        console.warn('Erro ao sincronizar com banco em nuvem:', e);
      }
    };

    // No carregamento inicial, se já houver cache local de hidrantes e timestamp, faz delta; caso contrário, busca completo
    const localChanges = loadHydrantChanges();
    const hasCachedMutations = Object.keys(localChanges.updated || {}).length > 0;
    syncWithCloud({ forceFull: !hasCachedMutations || !getLastMutationTimestamp() });
    processOfflineQueue();
    // Executa auto-reconciliação de vistorias pendentes no celular em segundo plano
    reconcileLocalChangesToCloud().then(res => {
      if (res && res.count > 0) {
        toast.success(`${res.count} vistoria(s) offline sincronizada(s) com a rede!`);
      }
    }).catch(console.warn);

    // Listener Realtime (WebSockets) para atualizações instantâneas entre Mobile e Desktop
    const unsubscribe = subscribeToCloudRealtime({
      onMissionsChange: (freshMissions) => {
        if (Array.isArray(freshMissions)) {
          setMissions(prevMissions => {
            const merged = mergeMissions(prevMissions, freshMissions);
            if (JSON.stringify(prevMissions) === JSON.stringify(merged)) return prevMissions;
            saveMissions(merged);
            return merged;
          });
        }
      },
      onFoldersChange: (freshFolders) => {
        if (Array.isArray(freshFolders)) {
          setFolders(prevFolders => {
            const merged = mergeFolders(prevFolders, freshFolders);
            if (JSON.stringify(prevFolders) === JSON.stringify(merged)) return prevFolders;
            saveFolders(merged);
            return merged;
          });
        }
      },
      onHydrantChange: (deltaMutations) => {
        if (deltaMutations && !deltaMutations.empty) {
          applyCloudMutations(deltaMutations);
        }
      }
    });

    // Polling inteligente e econômico (Fallback de 3 minutos, apenas se a aba estiver em primeiro plano)
    // O WebSockets Realtime é o canal principal que já atualiza instantaneamente sem tráfego HTTP repetido.
    const HEARTBEAT_INTERVAL_MS = 3 * 60 * 1000;
    const pollInterval = setInterval(() => {
      if (isCloudConfigured() && navigator.onLine && !document.hidden) {
        syncWithCloud({ isDelta: true });
      }
    }, HEARTBEAT_INTERVAL_MS);

    // Sincroniza em background sob demanda quando o usuário retorna à aba após ausência prolongada
    let lastVisibilitySync = Date.now();
    const handleVisibilityChange = () => {
      if (!document.hidden && isCloudConfigured() && navigator.onLine) {
        const elapsed = Date.now() - lastVisibilitySync;
        if (elapsed > 45000) { // pelo menos 45s de intervalo para não disparar em alternâncias rápidas
          lastVisibilitySync = Date.now();
          syncWithCloud({ isDelta: true });
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      unsubscribe();
      clearInterval(pollInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [hidrantes.length]);

  // Hidratação por Link Mágico (?ds=ID1,ID2) e Carregamento Automático com Fusão de Mutações
  useEffect(() => {
    // 1. Carregar Base Pre-carregada automaticamente se estiver vazio e aplicar mutações persistidas
    if (hidrantes.length === 0) {
      loadPreloadedDatabase((data) => {
        if (data.length > 0) {
          const changes = loadHydrantChanges();
          const merged = applyHydrantMutationsToList(data, changes);

          setHidrantes(merged);
        }
      });
    }

    // 2. Link Mágico e Links Curtos de Missão (?m=ID ou ?ds=ID1,ID2)
    const params = new URLSearchParams(window.location.search);
    const missionIdParam = params.get('m') || params.get('mission') || params.get('rota');
    if (missionIdParam) {
      const existingM = missions.find(m => String(m.id) === String(missionIdParam));
      if (existingM) {
        setOpenMissionIds([existingM.id]);
        setActiveMissionId(existingM.id);
        setActiveView('route');
        window.history.replaceState({}, document.title, window.location.pathname);
      } else {
        // Se ainda não estiver em cache local no aparelho, busca direto na nuvem
        fetchMissionsFromCloud().then(cloudMissions => {
          if (cloudMissions && cloudMissions.length > 0) {
            const found = cloudMissions.find(m => String(m.id) === String(missionIdParam));
            if (found) {
              setMissions(prev => {
                const exists = prev.some(p => String(p.id) === String(found.id));
                const updated = exists ? prev : [found, ...prev];
                saveMissions(updated);
                return updated;
              });
              setOpenMissionIds([found.id]);
              setActiveMissionId(found.id);
              setActiveView('route');
              window.history.replaceState({}, document.title, window.location.pathname);
            }
          }
        }).catch(err => console.warn('Falha ao carregar missão remota por deep link:', err));
      }
    }

    const ds = params.get('ds');
    if (ds) {
      const ids = ds.split(',').filter(Boolean);
      if (ids.length > 0) {
        // Cria uma nova missão com esses IDs importados
        const newMission = createNewMission("Missão Importada", null, currentUser);
        newMission.selectedIds = ids;
        newMission.createdBy = currentUser?.matricula;
        newMission.createdByName = currentUser?.nome;
        setMissions(prev => [...prev, newMission]);
        setOpenMissionIds([newMission.id]);
        setActiveMissionId(newMission.id);
        setActiveView('route');
        syncMissionToCloud(newMission);
        // Limpa a URL para não duplicar no F5
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    }
  }, [hidrantes.length, missions.length, currentUser?.matricula, currentUser?.nome]);

  const updateCurrentMission = (updates, targetId = null) => {
    const idToUpdate = targetId || activeMissionId;
    if (!idToUpdate) return;
    let target = null;
    setMissions(prev => {
      const updated = prev.map(m => {
        if (m.id === idToUpdate) {
          const mergedOrdered = (updates.orderedIds && Array.isArray(updates.orderedIds) && updates.orderedIds.length > 0)
            ? updates.orderedIds
            : (m.orderedIds || []);
          target = { ...m, ...updates, orderedIds: mergedOrdered, updatedAt: new Date().toISOString() };
          return target;
        }
        return m;
      });
      saveMissions(updated);
      return updated;
    });
    if (target) {
      if (target.orderedIds && target.orderedIds.length > 0) {
        try {
          localStorage.setItem(`netuno_mission_ordered_${target.id}`, JSON.stringify(target.orderedIds));
        } catch (e) {}
      }
      syncMissionToCloud(target);
    }
  };

  const toggleCartSelection = (id) => {
    setCartSelectionIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const selectAllCart = (isChecked, currentFilteredData) => {
    const filteredIds = currentFilteredData.map(h => h.nomHidrante || h.codHidrante || h._internalId);
    if (isChecked) {
      setCartSelectionIds(prev => [...new Set([...prev, ...filteredIds])]);
    } else {
      setCartSelectionIds(prev => prev.filter(id => !filteredIds.includes(id)));
    }
  };

  const handleCreateMissionFromCart = (missionParams = {}) => {
    if (cartSelectionIds.length === 0) return;
    const year = new Date().getFullYear();
    const firstHydrant = hidrantes.find(h => 
      cartSelectionIds.includes(h.nomHidrante) || cartSelectionIds.includes(h.codHidrante) || cartSelectionIds.includes(h._internalId)
    );
    const loc = firstHydrant?.dscLocalidade ? (normalizeRAName(firstHydrant.dscLocalidade) || fixEncoding(firstHydrant.dscLocalidade)) : (activeFilters?.ra ? normalizeRAName(activeFilters.ra) : 'Brasília');
    const defaultName = `${loc} ${year}`;
    const finalName = (missionParams.name && missionParams.name.trim()) 
      ? missionParams.name.trim() 
      : defaultName;
    const targetFolderId = missionParams.parentFolderId || null;

    const newMission = createNewMission(finalName, targetFolderId, currentUser);
    newMission.selectedIds = [...cartSelectionIds];
    newMission.completedIds = [];
    newMission.isDraft = false;
    newMission.createdBy = currentUser?.matricula;
    newMission.createdByName = currentUser?.nome;
    newMission.updatedAt = new Date().toISOString();

    // Pré-calcula orderedIds inicial otimizado via GPS se disponível imediatamente
    const currentLoc = userLocation || getLastKnownLocation();
    if (currentLoc && typeof currentLoc.lat === 'number' && typeof currentLoc.lng === 'number') {
      const missionHydrants = hidrantes.filter(h => {
        const k1 = h.nomHidrante ? String(h.nomHidrante) : null;
        const k2 = h.codHidrante !== undefined && h.codHidrante !== null ? String(h.codHidrante) : null;
        const k3 = h._internalId ? String(h._internalId) : null;
        return cartSelectionIds.some(id => String(id) === k1 || String(id) === k2 || String(id) === k3);
      });
      const initialOrdered = optimizeRouteEuclidean(missionHydrants, currentLoc.lat, currentLoc.lng);
      if (initialOrdered.length > 0) {
        newMission.orderedIds = initialOrdered.map(h => h.nomHidrante || h.codHidrante || h._internalId);
      }
    }
    
    setMissions(prev => {
      const updated = [...prev, newMission];
      saveMissions(updated);
      return updated;
    });
    setOpenMissionIds([newMission.id]);
    setActiveMissionId(newMission.id);
    syncMissionToCloud(newMission);
    setCartSelectionIds([]);
    setIsCartOpen(false);
    setActiveView('route');
    toast.success(`Nova Missão "${newMission.name}" criada com ${newMission.selectedIds.length} hidrantes!`);
  };

  const handleAddToMissionFromCart = (targetMissionId) => {
    if (cartSelectionIds.length === 0) return;
    const missionIdToUse = targetMissionId || activeMissionId;
    const targetM = missions.find(m => m.id === missionIdToUse);
    if (!targetM) {
      toast.warn('Nenhuma missão selecionada para adicionar os hidrantes.');
      return;
    }
    const merged = [...new Set([...(targetM.selectedIds || []), ...cartSelectionIds])];
    const addedCount = merged.length - (targetM.selectedIds || []).length;
    const updatedMission = {
      ...targetM,
      selectedIds: merged,
      orderedIds: [], // Reseta para recalcular otimizado para o novo conjunto
      updatedAt: new Date().toISOString()
    };
    setMissions(prev => {
      const updated = prev.map(m => m.id === updatedMission.id ? updatedMission : m);
      saveMissions(updated);
      return updated;
    });
    setOpenMissionIds([updatedMission.id]);
    setActiveMissionId(updatedMission.id);
    syncMissionToCloud(updatedMission);
    setCartSelectionIds([]);
    setIsCartOpen(false);
    setActiveView('route');
    toast.success(`${addedCount > 0 ? addedCount : 'Itens'} hidrante(s) atualizados na missão "${targetM.name}"!`);
  };

  const removeHydrantFromMission = (hydrantOrId) => {
    let currentM = missions.find(m => m.id === activeMissionId);
    if (!currentM) return;

    let candidateKeys = [];
    if (typeof hydrantOrId === 'object' && hydrantOrId !== null) {
      candidateKeys = getHydrantAllIds(hydrantOrId);
    } else if (hydrantOrId) {
      const strId = String(hydrantOrId);
      const found = hidrantes.find(h => isHydrantInSet(h, [strId]));
      candidateKeys = found ? getHydrantAllIds(found) : [strId];
    }

    const currentSel = currentM.selectedIds || [];
    const currentOrd = currentM.orderedIds || [];
    const currentComp = currentM.completedIds || [];

    const newSelected = currentSel.filter(selId => !candidateKeys.some(ck => areIdsEquivalent(selId, ck)));
    const newOrdered = currentOrd.filter(ordId => !candidateKeys.some(ck => areIdsEquivalent(ordId, ck)));
    const newCompleted = currentComp.filter(compId => !candidateKeys.some(ck => areIdsEquivalent(compId, ck)));

    const target = {
      ...currentM,
      selectedIds: newSelected,
      orderedIds: newOrdered,
      completedIds: newCompleted,
      updatedAt: new Date().toISOString()
    };

    setMissions(prev => {
      const updated = prev.map(m => m.id === target.id ? target : m);
      saveMissions(updated);
      return updated;
    });
    try {
      localStorage.setItem(`netuno_mission_ordered_${target.id}`, JSON.stringify(newOrdered));
    } catch (e) {}
    syncMissionToCloud(target);
    toast.info('Hidrante removido da rota de missão.');
  };

  const toggleMissionSelection = (id) => {
    let currentM = missions.find(m => m.id === activeMissionId);
    if (!currentM) return;

    const strId = String(id);
    const currentSel = currentM.selectedIds || [];
    const currentComp = currentM.completedIds || [];

    const found = hidrantes.find(h => isHydrantInSet(h, [strId]));
    const candidateKeys = found ? getHydrantAllIds(found) : [strId];

    const isAlreadySelected = currentSel.some(x => candidateKeys.some(ck => areIdsEquivalent(x, ck)));

    const newSelected = isAlreadySelected 
      ? currentSel.filter(missionId => !candidateKeys.some(ck => areIdsEquivalent(missionId, ck))) 
      : [...currentSel, id];
    
    const newCompleted = isAlreadySelected
      ? currentComp.filter(cId => !candidateKeys.some(ck => areIdsEquivalent(cId, ck)))
      : currentComp;

    const target = {
      ...currentM,
      selectedIds: newSelected,
      completedIds: newCompleted,
      updatedAt: new Date().toISOString()
    };

    setMissions(prev => prev.map(m => m.id === target.id ? target : m));
    syncMissionToCloud(target);
  };

  const selectAllFiltered = (isChecked, currentFilteredData) => {
    let currentM = missions.find(m => m.id === activeMissionId);
    if (!currentM) return;

    const currentSel = currentM.selectedIds || [];
    const currentComp = currentM.completedIds || [];

    const filteredIds = currentFilteredData.map(h => h.codHidrante || h.nomHidrante || h._internalId);
    let newSelected = currentSel;
    let newCompleted = currentComp;
    
    if (isChecked) {
      const idsToAdd = filteredIds.filter(id => !currentSel.includes(id));
      newSelected = [...currentSel, ...idsToAdd];
    } else {
      newSelected = currentSel.filter(id => !filteredIds.includes(id));
      newCompleted = currentComp.filter(id => !filteredIds.includes(id));
    }

    const target = {
      ...currentM,
      selectedIds: newSelected,
      completedIds: newCompleted,
      updatedAt: new Date().toISOString()
    };

    
      setMissions(prev => prev.map(m => m.id === target.id ? target : m));
    

    syncMissionToCloud(target);
  };

  // Extrair Regiões (RAs) únicas dinamicamente
  const regions = useMemo(() => {
    if (hidrantes.length > 0) {
      const r = new Set();
      hidrantes.forEach(h => {
        const norm = normalizeRAName(h.dscLocalidade);
        if (norm) r.add(norm);
      });
      if (r.size > 0) {
        return Array.from(r).sort((a, b) => a.localeCompare(b, 'pt-BR'));
      }
    }
    return RA_LIST.map(r => r.name).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [hidrantes]);

  // Extrair Anos dinamicamente baseado na Cidade/RA selecionada
  const anosVistoria = useMemo(() => {
    let baseList = hidrantes;
    if (activeFilters.ra && activeFilters.ra.trim() !== '') {
      const targetRA = normalizeRAName(activeFilters.ra);
      baseList = baseList.filter(h => normalizeRAName(h.dscLocalidade) === targetRA || h.dscLocalidade === activeFilters.ra);
    }
    const anos = new Set();
    baseList.forEach(h => {
      if (h.datHoraUltimaVistoria && h.datHoraUltimaVistoria !== '-') {
        const match = String(h.datHoraUltimaVistoria).match(/\b(20\d{2})\b/);
        if (match) anos.add(match[1]);
      }
    });
    return Array.from(anos).sort((a, b) => b - a); // decrescente
  }, [hidrantes, activeFilters.ra]);

  // Extrair Problemas dinamicamente baseado na Cidade/RA e Período selecionados
  const problemasVistoria = useMemo(() => {
    let baseList = hidrantes;
    if (activeFilters.ra && activeFilters.ra.trim() !== '') {
      const targetRA = normalizeRAName(activeFilters.ra);
      baseList = baseList.filter(h => normalizeRAName(h.dscLocalidade) === targetRA || h.dscLocalidade === activeFilters.ra);
    }
    if (activeFilters.periodo) {
      const periodoStr = String(activeFilters.periodo);
      baseList = baseList.filter(h => {
        const d = parseDate(h.datHoraUltimaVistoria);
        if (!d) return false;
        const hoje = new Date();
        hoje.setHours(0, 0, 0, 0);
        if (periodoStr === 'hoje') {
          return d.getTime() === hoje.getTime();
        } else if (periodoStr === 'semana') {
          const start = new Date(hoje);
          start.setDate(start.getDate() - start.getDay());
          return d >= start;
        } else if (periodoStr === 'mes') {
          return d.getMonth() === hoje.getMonth() && d.getFullYear() === hoje.getFullYear();
        } else if (periodoStr === 'ano_atual') {
          return d.getFullYear() === hoje.getFullYear();
        } else if (periodoStr.startsWith('ano-')) {
          const targetYear = parseInt(periodoStr.split('-')[1], 10);
          return d.getFullYear() === targetYear;
        } else if (periodoStr === 'personalizado') {
          if (activeFilters.dataInicio) {
            const start = new Date(activeFilters.dataInicio + 'T00:00:00');
            if (d < start) return false;
          }
          if (activeFilters.dataFim) {
            const end = new Date(activeFilters.dataFim + 'T23:59:59');
            if (d > end) return false;
          }
          return true;
        }
        return true;
      });
    }
    if (activeFilters.status && activeFilters.status !== 'Todos') {
      if (activeFilters.status === 'Não Cadastrado') {
        baseList = baseList.filter(h => activeFilters.atlasComFoto ? getAtlasPhotoStatus(h) === 'visto' : isUnregisteredHydrant(h));
      } else {
        const isOperante = activeFilters.status === 'Operante';
        baseList = baseList.filter(h => !isUnregisteredHydrant(h) && h.flgAtivo === isOperante);
      }
    }
    const problemas = new Set();
    baseList.forEach(h => {
      if (h.problemasHidrante) {
        const list = extractProblemsList(String(h.problemasHidrante));
        list.forEach(p => problemas.add(p));
      }
    });
    return Array.from(problemas).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [hidrantes, activeFilters.ra, activeFilters.periodo, activeFilters.dataInicio, activeFilters.dataFim, activeFilters.status, activeFilters.atlasComFoto]);

  const handleFilterChange = (filters) => {
    setMapCenterPosition(null);
    if (isRouteActiveOnMap) {
      setIsRouteActiveOnMap(false);
    }
    setActiveFilters(filters);
    try {
      localStorage.setItem(`netuno_saved_filters_${currentUser?.matricula || 'guest'}`, JSON.stringify(filters));
syncPreferences({ filters: filters });
    } catch (e) { console.warn("[SafeCatch] Erro mitigado:", e); }
  };

  const handleSaveInspection = (updatedHidrante, isEditing = false) => {
    const existingHydrant = hidrantes.find(h =>
      (updatedHidrante._internalId && h._internalId === updatedHidrante._internalId) ||
      (h.nomHidrante === updatedHidrante.nomHidrante && h.codHidrante === updatedHidrante.codHidrante)
    ) || updatedHidrante;

    const previousCode = existingHydrant.nomHidrante || existingHydrant.codHidrante || '';
    const wasAtlas = isAtlasHydrant(existingHydrant) || isAtlasHydrant(updatedHidrante);
    const isRemovidoResult = isHidranteRemovido(updatedHidrante);

    let sanitized = {
      ...updatedHidrante,
      dscLocalidade: normalizeRAName(updatedHidrante.dscLocalidade)
    };
    delete sanitized._isEditing;

    let promotedFromAtlasCode = null;

    if (wasAtlas) {
      const originalSnapshot = existingHydrant._atlasOriginalSnapshot || {
        codHidrante: existingHydrant.codHidrante,
        nomHidrante: existingHydrant.nomHidrante,
        classificacao: existingHydrant.classificacao || 'nao_cadastrado',
        status: existingHydrant.status || 'Não Cadastrado',
        origem: existingHydrant.origem || 'ATLAS_CAESB',
        dscObservacao: existingHydrant.dscObservacao || '',
        dscEndereco: existingHydrant.dscEndereco || '',
        pontoReferencia: existingHydrant.pontoReferencia || '',
        dscPontoReferencia: existingHydrant.dscPontoReferencia || '',
        diametro: existingHydrant.diametro || '',
      };
      const originalAtlasCode = existingHydrant._atlasOriginalCode || originalSnapshot.codHidrante || previousCode;

      if (isRemovidoResult) {
        // Hidrante removido/não encontrado: permanece com código Atlas, fica inoperante e gera sugestão de exclusão
        sanitized = {
          ...sanitized,
          codHidrante: originalAtlasCode || sanitized.codHidrante,
          nomHidrante: originalAtlasCode || sanitized.nomHidrante,
          flgAtivo: false,
          status: 'Inoperante',
          classificacao: 'nao_encontrado',
          origem: 'ATLAS_CAESB_NAO_ENCONTRADO',
          flgRemovido: true,
          isInconsistent: true,
          _atlasOriginalCode: originalAtlasCode,
          _atlasOriginalSnapshot: originalSnapshot,
        };
      } else {
        // Vistoria normal de hidrante existente: transiciona automaticamente do prefixo ATL para o prefixo da RA
        const newOfficialCode = suggestNextOfficialCode(sanitized.dscLocalidade, hidrantes);
        const cleanRef = sanitizeAtlasPontoReferencia(
          sanitized.pontoReferencia || sanitized.dscPontoReferencia || existingHydrant.pontoReferencia || existingHydrant.dscPontoReferencia || ''
        ).trim();
        const cleanEnd = (sanitized.dscEndereco || existingHydrant.dscEndereco || '').trim();

        promotedFromAtlasCode = originalAtlasCode;
        sanitized = {
          ...sanitized,
          codHidrante: newOfficialCode,
          nomHidrante: newOfficialCode,
          dscEndereco: cleanEnd,
          pontoReferencia: cleanRef,
          dscPontoReferencia: cleanRef,
          status: sanitized.flgAtivo ? 'Operante' : 'Inoperante',
          classificacao: 'cadastrado',
          origem: 'ATLAS_CAESB_CONFIRMADO',
          flgRemovido: false,
          isInconsistent: false,
          _atlasOriginalCode: originalAtlasCode,
          _atlasOriginalSnapshot: originalSnapshot,
        };
      }
    } else {
      sanitized.status = sanitized.flgAtivo ? 'Operante' : 'Inoperante';
    }

    const newHidrantes = hidrantes.map(h => {
      if ((sanitized._internalId && h._internalId === sanitized._internalId) ||
         (previousCode && (h.nomHidrante === previousCode || h.codHidrante === previousCode)) ||
         (h.nomHidrante === sanitized.nomHidrante && h.codHidrante === sanitized.codHidrante)) {
        return sanitized;
      }
      return h;
    });
    setHidrantes(suppressDuplicateAtlasHydrants(newHidrantes, 75));
    
    // Grava alteração no localStorage para persistir após F5
    const changes = loadHydrantChanges();
    const idKey = sanitized._internalId || sanitized.codHidrante || sanitized.nomHidrante;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      sanitized._pendingOfflineSync = true;
    } else {
      delete sanitized._pendingOfflineSync;
    }

    // Persiste fotos no IndexedDB local de alta capacidade para redundância offline (ou remove se todas foram excluídas)
    if (Array.isArray(sanitized.fotosVistoria) && sanitized.fotosVistoria.length > 0) {
      savePhotosToIndexedDB(idKey, sanitized.fotosVistoria);
    } else if (sanitized.fotoVistoria) {
      savePhotosToIndexedDB(idKey, [sanitized.fotoVistoria]);
    } else {
      savePhotosToIndexedDB(idKey, []);
    }

    changes.updated[idKey] = sanitized;
    saveHydrantChanges(changes);

    try {
      if (activeMissionId) {
        const currentM = missions.find(m => m.id === activeMissionId);
        if (currentM) {
          const curSel = (currentM.selectedIds || []).map(x => String(x));
          const curComp = (currentM.completedIds || []).map(x => String(x));
          
          const matchedInMission = isHydrantInSet(sanitized, curSel);
          const allSanitizedIds = getHydrantAllIds(sanitized);
          if (previousCode && !allSanitizedIds.includes(previousCode)) {
            allSanitizedIds.push(previousCode);
          }
          const primaryId = String(sanitized.codHidrante || sanitized._internalId || sanitized.nomHidrante);

          // Se o militar encontrou o hidrante no caminho e vistoriou, inclui na missão e marca como concluído
          const newSelected = matchedInMission ? curSel : Array.from(new Set([...curSel, primaryId]));
          const newCompleted = Array.from(new Set([...curComp, primaryId, ...allSanitizedIds]));
          const updatedMission = {
            ...currentM,
            selectedIds: newSelected,
            completedIds: newCompleted,
            updatedAt: new Date().toISOString()
          };
          setMissions(prev => {
            const updated = prev.map(m => m.id === updatedMission.id ? updatedMission : m);
            saveMissions(updated);
            return updated;
          });
          syncMissionToCloud(updatedMission);
        }
      }
    } catch (missionErr) {
      console.warn('Erro ao atualizar missão vinculada à vistoria:', missionErr);
    }

    setLastInspectedCoords({ lat: sanitized.numLatitude, lng: sanitized.numLongitude });
    setInspectingHidrante(null);
    syncInspectionToCloud(sanitized);
    syncHydrantMutationToCloud('update', sanitized);

    // Registra ação no Histórico de Auditoria do Gestor
    // Se for edição OU se o hidrante já tiver vistoria registrada hoje, classifica como atualização/correção
    const isAlreadyInspectedToday = () => {
      if (isEditing) return true;
      const hNom = String(sanitized.nomHidrante || '').trim().toUpperCase();
      const hCod = String(sanitized.codHidrante || '').trim();
      const hInternal = String(sanitized._internalId || '').trim();
      const currentLogs = getAuditLogs();
      return currentLogs.some(l => {
        if (l.entityType !== 'vistoria' || l.action === 'delete') return false;
        if (!isToday(l.timestamp)) return false;
        const eId = String(l.entityId || '').trim().toUpperCase();
        const eName = String(l.entityName || '').trim().toUpperCase();
        if (hNom && (eId === hNom || eName.includes(hNom))) return true;
        if (hCod && (eId === hCod || eName.includes(hCod))) return true;
        if (hInternal && eId === hInternal.toUpperCase()) return true;
        return false;
      });
    };

    const isUpdateAction = isEditing || isAlreadyInspectedToday();

    logAuditEvent({
      entityType: 'vistoria',
      action: isUpdateAction ? 'edit' : 'create',
      title: isUpdateAction 
        ? `Vistoria Atualizada: ${sanitized.nomHidrante || sanitized.codHidrante || 'Hidrante'}`
        : `Nova Vistoria Realizada: ${sanitized.nomHidrante || sanitized.codHidrante || 'Hidrante'}`,
      entityId: String(sanitized.codHidrante || sanitized._internalId || sanitized.nomHidrante || ''),
      entityName: `${sanitized.nomHidrante || sanitized.codHidrante || 'Hidrante'} - ${sanitized.dscEndereco || ''}`.trim(),
      location: sanitized.dscLocalidade || '',
      author: currentUser,
      details: `Status: ${sanitized.flgAtivo ? 'Operante' : 'Inoperante'}${promotedFromAtlasCode ? ` | Transição Atlas: ${promotedFromAtlasCode} → ${sanitized.nomHidrante}` : ''}${sanitized.problemasHidrante ? ` | Problemas: ${sanitized.problemasHidrante}` : ''}`,
      coords: (sanitized.numLatitude && sanitized.numLongitude) ? { lat: Number(sanitized.numLatitude), lng: Number(sanitized.numLongitude) } : null
    });

    if (promotedFromAtlasCode) {
      toast.success(`Vistoria salva! Hidrante ${promotedFromAtlasCode} efetivado como ${sanitized.nomHidrante}.`);
    } else {
      toast.success(isEditing ? 'Vistoria atualizada com sucesso e sincronizada!' : 'Vistoria salva com sucesso e sincronizada!');
    }

    // Se for perfil gestor/admin e o hidrante estiver marcado como removido/não encontrado, pergunta se deseja remover da base
    const isGestor = currentUser?.role === 'gestor' || currentUser?.role === 'admin';
    if (isGestor && isHidranteRemovido(sanitized)) {
      enqueuePendingDeleteHydrants(sanitized);
    }
  };

  /**
   * Etapa 109 — Grava vistorias em lote revisadas pelo admin (BatchInspectionModal).
   * Mesmo efeito de vistorias feitas em campo: estado local + localStorage, netuno_inspections,
   * mutação 'update' do hidrante, evento de auditoria individual (ID determinístico) e
   * conclusão do hidrante em TODAS as missões que o contenham.
   */
  const handleBatchInspectionsCommit = async (items) => {
    if (currentUser?.role !== 'admin') throw new Error('Apenas administradores podem cadastrar vistorias em lote.');
    const toIso = (d) => parseBatchDate(d).iso || '';
    const ordered = [...items].sort((a, b) => toIso(a.date).localeCompare(toIso(b.date)) || String(a.hora || '').localeCompare(String(b.hora || '')));

    const working = [...hidrantes];
    const index = buildHydrantIndex(working);
    const finalByIdx = new Map();
    const auditEntries = [];
    const nowIso = new Date().toISOString();
    let saved = 0;

    for (const item of ordered) {
      const idx = index.byCode.get(normalizeHydrantCode(item.code));
      if (idx === undefined) continue;
      const { hydrant, dataHora, problemas, isOperante } = applyBatchInspection(working[idx], item, { lancadoPor: currentUser, nowIso });
      hydrant.dscLocalidade = normalizeRAName(hydrant.dscLocalidade);
      working[idx] = hydrant;
      finalByIdx.set(idx, hydrant);
      saved++;

      // Registro individual da vistoria em netuno_inspections (ID canônico hidrante + data/hora)
      syncInspectionToCloud({ ...hydrant, flgAtivo: isOperante, problemasHidrante: problemas, dscObservacao: item.q7 || '', datHoraUltimaVistoria: dataHora, vistoriadorNome: item.vistoriadorNome, vistoriadorMatricula: '-', fotoVistoria: null, fotosVistoria: [] });

      const code = hydrant.nomHidrante || item.code;
      auditEntries.push({
        id: batchAuditId(code, item.date),
        timestamp: nowIso,
        entityType: 'vistoria',
        action: 'create',
        title: `Nova Vistoria Realizada: ${code}`,
        entityId: String(hydrant.codHidrante || hydrant._internalId || code),
        entityName: `${code} - ${hydrant.dscEndereco || ''}`.trim(),
        location: hydrant.dscLocalidade || '',
        author: { nome: item.vistoriadorNome, matricula: '-', role: 'vistoriador', equipe: item.equipeVistoria },
        details: `Status: ${isOperante ? 'Operante' : 'Inoperante'}${problemas ? ` | Problemas: ${problemas}` : ''} | Data da vistoria: ${dataHora} | Lançado em lote (IA) por ${currentUser?.nome || 'Admin'}`,
        coords: (hydrant.numLatitude && hydrant.numLongitude) ? { lat: Number(hydrant.numLatitude), lng: Number(hydrant.numLongitude) } : null,
        unread: true
      });
    }

    // Estado + persistência local (sobrevive a F5) + mutação em nuvem (1 por hidrante, sem conflito)
    setHidrantes(working);
    const changes = loadHydrantChanges();
    finalByIdx.forEach(h => {
      const idKey = h._internalId || h.codHidrante || h.nomHidrante;
      changes.updated[idKey] = h;
      syncHydrantMutationToCloud('update', h);
    });
    saveHydrantChanges(changes);

    // Auditoria: local + nuvem com IDs determinísticos (reenvio não duplica)
    mergeAuditLogs(auditEntries);
    auditEntries.forEach(e => syncHydrantMutationToCloud('audit_event', e));

    // Missões: marca como concluído em todas as missões que contenham os hidrantes
    const finals = Array.from(finalByIdx.values());
    const missionLines = [];
    const changedMissions = [];
    const nextMissions = missions.map(m => {
      const sel = (m.selectedIds || []).map(String);
      const comp = (m.completedIds || []).map(String);
      const additions = [];
      finals.forEach(h => {
        if (isHydrantInSet(h, sel) && !isHydrantInSet(h, comp)) additions.push(...getHydrantAllIds(h).map(String));
      });
      if (!additions.length) return m;
      const updated = { ...m, completedIds: Array.from(new Set([...comp, ...additions])), updatedAt: nowIso };
      changedMissions.push(updated);
      return updated;
    });
    if (changedMissions.length) {
      setMissions(nextMissions);
      saveMissions(nextMissions);
      changedMissions.forEach(m => {
        syncMissionToCloud(m);
        const done = (m.selectedIds || []).filter(id => isHydrantInSet(working.find(h => isHydrantInSet(h, [id])) || { nomHidrante: id }, m.completedIds)).length;
        missionLines.push(`${m.name || m.id}: ${done}/${(m.selectedIds || []).length} concluídos`);
      });
    }

    logAuditEvent({
      entityType: 'vistoria',
      action: 'create',
      title: `Carga em Lote Concluída: ${saved} Vistorias Efetivadas`,
      entityId: `LOTE_${Date.now()}`,
      entityName: `${saved} vistorias processadas (IA)`,
      location: finals[0]?.dscLocalidade || 'DF (Geral)',
      author: currentUser,
      details: `Lote revisado e confirmado por ${currentUser?.nome || 'Admin'}. Missões atualizadas: ${changedMissions.length}.`
    });

    toast.success(`${saved} vistoria(s) em lote cadastrada(s) e sincronizada(s)!`);

    // Se algum hidrante do lote foi cadastrado como removido ou não encontrado, encaminha para a confirmação de exclusão da base
    const isGestor = currentUser?.role === 'gestor' || currentUser?.role === 'admin';
    const removedInBatch = isGestor ? finals.filter(h => isHidranteRemovido(h)) : [];
    if (removedInBatch.length > 0) {
      enqueuePendingDeleteHydrants(removedInBatch);
    }

    return { saved, hydrants: finalByIdx.size, missionsUpdated: changedMissions.length, missionLines };
  };

  const handleDeleteInspection = (hidranteToRevert) => {
    if (!hidranteToRevert) return;
    const sanitized = { ...hidranteToRevert };
    const historico = Array.isArray(sanitized.HISTORICO_VISTORIAS) ? [...sanitized.HISTORICO_VISTORIAS] : [];
    
    // Remove a vistoria mais recente (suporta histórico ordenado do mais novo ao mais antigo ou vice-versa)
    if (historico.length > 0) {
      const targetDt = sanitized.datHoraUltimaVistoria || sanitized.datHoraVistoria || '';
      let removeIdx = -1;
      if (targetDt) {
        removeIdx = historico.findIndex(v => (v.datHoraVistoria || v.dataVistoria || v.datHoraUltimaVistoria) === targetDt);
      }
      if (removeIdx < 0) {
        let bestTime = -Infinity;
        historico.forEach((v, idx) => {
          const d = parseDate(v.datHoraVistoria || v.dataVistoria || v.datHoraUltimaVistoria || v.timestamp || v.data);
          const t = d ? d.getTime() : -1;
          if (t >= bestTime) {
            bestTime = t;
            removeIdx = idx;
          }
        });
      }
      if (removeIdx >= 0) {
        historico.splice(removeIdx, 1);
      } else {
        historico.pop();
      }
    }

    let previousVistoria = null;
    if (historico.length > 0) {
      let bestTime = -Infinity;
      historico.forEach(v => {
        const d = parseDate(v.datHoraVistoria || v.dataVistoria || v.datHoraUltimaVistoria || v.timestamp || v.data);
        const t = d ? d.getTime() : 0;
        if (t >= bestTime) {
          bestTime = t;
          previousVistoria = v;
        }
      });
      if (!previousVistoria) previousVistoria = historico[historico.length - 1];
    }

    const prevDate = previousVistoria ? (previousVistoria.datHoraVistoria || previousVistoria.dataVistoria || null) : null;
    const prevObs = previousVistoria ? (previousVistoria.dscObservacao || previousVistoria.observacoes || '') : '';

    const reverted = {
      ...sanitized,
      HISTORICO_VISTORIAS: historico,
      datHoraUltimaVistoria: prevDate,
      datHoraVistoria: prevDate,
      datUltimaVistoria: prevDate,
      dataUltimaVistoria: prevDate,
      dataVistoria: prevDate,
      datVistoria: prevDate,
      problemasHidrante: previousVistoria ? (previousVistoria.problemasHidrante || '') : '',
      flgAtivo: previousVistoria !== null ? previousVistoria.flgAtivo : true,
      fotoVistoria: previousVistoria ? (previousVistoria.fotoVistoria || null) : null,
      fotosVistoria: previousVistoria ? (previousVistoria.fotosVistoria || []) : [],
      vistoriadorNome: previousVistoria ? (previousVistoria.vistoriadorNome || null) : null,
      vistoriador: previousVistoria ? (previousVistoria.vistoriadorNome || null) : null,
      vistoriadorMatricula: previousVistoria ? (previousVistoria.vistoriadorMatricula || null) : null,
      dscObservacao: prevObs,
      observacoes: prevObs,
      obsVistoria: prevObs,
      flgRemovido: false,
      isInconsistent: false
    };

    // Se a única vistoria que promoveu/marcou o hidrante Atlas foi excluída, retorna ao estado Atlas original
    if (historico.length === 0 && sanitized._atlasOriginalSnapshot) {
      const snap = sanitized._atlasOriginalSnapshot;
      reverted.codHidrante = snap.codHidrante || sanitized._atlasOriginalCode || reverted.codHidrante;
      reverted.nomHidrante = snap.nomHidrante || snap.codHidrante || sanitized._atlasOriginalCode || reverted.nomHidrante;
      reverted.classificacao = snap.classificacao || 'nao_cadastrado';
      reverted.status = snap.status || 'Não Cadastrado';
      reverted.origem = snap.origem || 'ATLAS_CAESB';
      reverted.flgAtivo = false;
      reverted.dscObservacao = snap.dscObservacao || '';
      reverted.observacoes = snap.dscObservacao || '';
      reverted.obsVistoria = '';
      if (snap.dscEndereco !== undefined) reverted.dscEndereco = snap.dscEndereco;
      if (snap.pontoReferencia !== undefined) reverted.pontoReferencia = snap.pontoReferencia;
      if (snap.dscPontoReferencia !== undefined) reverted.dscPontoReferencia = snap.dscPontoReferencia;
      if (snap.diametro !== undefined) reverted.diametro = snap.diametro;
      delete reverted._atlasOriginalSnapshot;
      delete reverted._atlasOriginalCode;
    }

    const newHidrantes = hidrantes.map(h => {
      if ((reverted._internalId && h._internalId === reverted._internalId) || 
         (h.nomHidrante === sanitized.nomHidrante && h.codHidrante === sanitized.codHidrante)) {
        return reverted;
      }
      return h;
    });
    setHidrantes(newHidrantes);

    const changes = loadHydrantChanges();
    getHydrantAllIds(sanitized).forEach(k => {
      if (changes.updated[k]) delete changes.updated[k];
    });
    const idKey = reverted._internalId || reverted.codHidrante || reverted.nomHidrante;
    if (Array.isArray(reverted.fotosVistoria) && reverted.fotosVistoria.length > 0) {
      savePhotosToIndexedDB(idKey, reverted.fotosVistoria);
    } else if (reverted.fotoVistoria) {
      savePhotosToIndexedDB(idKey, [reverted.fotoVistoria]);
    } else {
      savePhotosToIndexedDB(idKey, []);
    }
    changes.updated[idKey] = reverted;
    saveHydrantChanges(changes);

    deleteInspectionFromCloud(sanitized);
    syncHydrantMutationToCloud('update', reverted);

    // Reverte o status de hidrante concluído na rota de missões ativas e salvas
    const targetAllIds = new Set(getHydrantAllIds(sanitized).map(x => String(x).trim().toUpperCase()));
    if (sanitized._internalId) targetAllIds.add(String(sanitized._internalId).trim().toUpperCase());
    if (sanitized.codHidrante !== undefined && sanitized.codHidrante !== null) targetAllIds.add(String(sanitized.codHidrante).trim().toUpperCase());
    if (sanitized.nomHidrante) targetAllIds.add(String(sanitized.nomHidrante).trim().toUpperCase());

    const isMatchHydrantId = (id) => {
      if (!id) return false;
      const s = String(id).trim().toUpperCase();
      if (targetAllIds.has(s)) return true;
      return areIdsEquivalent(id, sanitized.codHidrante || sanitized.nomHidrante || sanitized._internalId);
    };

    let missionsChanged = false;
    const newMissions = missions.map(m => {
      const curComp = m.completedIds || [];
      const curSel = m.selectedIds || [];
      const isCompletedInMission = curComp.some(id => isMatchHydrantId(id));
      const isSelectedInMission = curSel.some(id => isMatchHydrantId(id));
      const curOrdered = Array.isArray(m.orderedIds) ? [...m.orderedIds] : [];
      const isMissingFromOrdered = isSelectedInMission && curOrdered.length > 0 && !curOrdered.some(id => isMatchHydrantId(id));

      if (isCompletedInMission || isMissingFromOrdered) {
        missionsChanged = true;
        const newCompleted = curComp.filter(id => !isMatchHydrantId(id));
        
        // Reinsere o hidrante na lista ordenada da rota caso tenha sido removido, colocando-o no topo para guiar o militar
        const newOrdered = [...curOrdered];
        const primaryKey = String(sanitized.codHidrante || sanitized._internalId || sanitized.nomHidrante);
        if (!newOrdered.some(id => isMatchHydrantId(id))) {
          newOrdered.unshift(primaryKey);
        }

        const updatedM = {
          ...m,
          completedIds: newCompleted,
          orderedIds: newOrdered,
          updatedAt: new Date().toISOString()
        };

        try {
          localStorage.setItem(`netuno_mission_ordered_${m.id}`, JSON.stringify(newOrdered));
        } catch (e) {}

        syncMissionToCloud(updatedM);
        return updatedM;
      }
      return m;
    });

    if (missionsChanged) {
      setMissions(newMissions);
      saveMissions(newMissions);
    }

    logAuditEvent({
      entityType: 'vistoria',
      action: 'delete',
      title: `Vistoria Excluída/Revertida: ${reverted.nomHidrante || reverted.codHidrante || 'Hidrante'}`,
      entityId: String(reverted.codHidrante || reverted._internalId || reverted.nomHidrante || ''),
      entityName: `${reverted.nomHidrante || reverted.codHidrante || 'Hidrante'} - ${reverted.dscEndereco || ''}`.trim(),
      location: reverted.dscLocalidade || '',
      author: currentUser,
      details: `Registro de vistoria revertido e excluído do histórico por ${currentUser?.nome || currentUser?.matricula || 'usuário'}.`,
      coords: (reverted.numLatitude && reverted.numLongitude) ? { lat: Number(reverted.numLatitude), lng: Number(reverted.numLongitude) } : null
    });

    setInspectingHidrante(null);
    toast.success('Vistoria revertida com sucesso! O hidrante voltou a ser pendente na rota.');
  };

  const handleSaveEdit = (updatedHidrante) => {
    const sanitized = {
      ...updatedHidrante,
      dscLocalidade: normalizeRAName(updatedHidrante.dscLocalidade)
    };
    
    const changes = loadHydrantChanges();
    const isExplicitCreate = updatedHidrante._mode === 'create' || updatedHidrante.isExplicitCreate === true;

    // Coleta todas as chaves de identificação conhecidas do hidrante a ser salvo
    const targetKeys = new Set(
      [
        updatedHidrante._originalInternalId,
        updatedHidrante._originalCode,
        updatedHidrante._originalNom,
        sanitized._internalId,
        sanitized.nomHidrante,
        sanitized.codHidrante
      ].filter(Boolean).map(x => String(x).trim().toUpperCase())
    );

    // Se NÃO for criação explícita, busca com máxima resiliência o hidrante correspondente na base
    let matchedIndex = -1;
    if (!isExplicitCreate) {
      matchedIndex = hidrantes.findIndex(h => {
        // 1. Correspondência direta por _internalId
        if (sanitized._internalId && h._internalId && h._internalId === sanitized._internalId) return true;
        if (updatedHidrante._originalInternalId && h._internalId && h._internalId === updatedHidrante._originalInternalId) return true;

        // 2. Correspondência por conjunto de IDs e aliases conhecidos
        const hKeys = getHydrantAllIds(h).map(x => String(x).trim().toUpperCase());
        if (hKeys.some(k => targetKeys.has(k))) return true;

        // 3. Correspondência canônica com tradução de IDs legados/oficiais
        const targetNomOrCod = updatedHidrante._originalNom || updatedHidrante._originalCode || sanitized.nomHidrante || sanitized.codHidrante;
        if (targetNomOrCod && (areIdsEquivalent(h.codHidrante, targetNomOrCod) || areIdsEquivalent(h.nomHidrante, targetNomOrCod))) {
          return true;
        }

        return false;
      });
    }

    const exists = matchedIndex >= 0;
    let finalSavedEntity;
    let newHidrantes = [];

    if (exists) {
      const original = hidrantes[matchedIndex];
      const mergedEntity = {
        ...original,
        ...sanitized,
        // Garante a preservação incondicional dos identificadores e dados estruturais/históricos
        _internalId: original._internalId || sanitized._internalId || `hid_${matchedIndex}`,
        codHidrante: sanitized.nomHidrante || sanitized.codHidrante || original.nomHidrante || original.codHidrante,
        nomHidrante: sanitized.nomHidrante || original.nomHidrante || sanitized.codHidrante || original.codHidrante,
        HISTORICO_VISTORIAS: original.HISTORICO_VISTORIAS || sanitized.HISTORICO_VISTORIAS || [],
        datHoraUltimaVistoria: original.datHoraUltimaVistoria || sanitized.datHoraUltimaVistoria || '',
        flgAtivo: sanitized.flgAtivo !== undefined ? sanitized.flgAtivo : original.flgAtivo,
        status: sanitized.status || original.status || (original.flgAtivo ? 'Operante' : 'Inoperante'),
        problemasHidrante: sanitized.problemasHidrante !== undefined ? sanitized.problemasHidrante : (original.problemasHidrante || ''),
        dscObservacao: sanitized.dscObservacao !== undefined ? sanitized.dscObservacao : (original.dscObservacao || '')
      };
      delete mergedEntity.codLegado;
      delete mergedEntity._mode;
      delete mergedEntity._originalInternalId;
      delete mergedEntity._originalCode;
      delete mergedEntity._originalNom;
      delete mergedEntity.isExplicitCreate;

      finalSavedEntity = mergedEntity;
      newHidrantes = [...hidrantes];
      newHidrantes[matchedIndex] = mergedEntity;

      const saveKey = mergedEntity._internalId || mergedEntity.codHidrante || mergedEntity.nomHidrante;
      changes.updated[saveKey] = mergedEntity;

      // Se estava na lista de adicionados locais, atualiza lá também
      if (changes.added && changes.added.length > 0) {
        changes.added = changes.added.map(a => {
          const aKeys = getHydrantAllIds(a).map(x => String(x).trim().toUpperCase());
          return aKeys.some(k => targetKeys.has(k)) ? mergedEntity : a;
        });
      }
    } else {
      // Criação de novo hidrante
      const newEntity = {
        ...sanitized,
        _internalId: sanitized._internalId && sanitized._internalId.startsWith('hid_new_') 
          ? sanitized._internalId 
          : `hid_new_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`
      };
      delete newEntity._mode;
      delete newEntity._originalInternalId;
      delete newEntity._originalCode;
      delete newEntity._originalNom;
      delete newEntity.isExplicitCreate;
      delete newEntity._skipActiveMissionAttach;

      finalSavedEntity = newEntity;
      newHidrantes = [...hidrantes, newEntity];
      changes.added.push(newEntity);

      // Se houver missão ativa ao cadastrar novo hidrante, inclui na rota de missão e recalcula
      if (activeMissionId && !updatedHidrante._skipActiveMissionAttach) {
        const currentM = missions.find(m => m.id === activeMissionId);
        if (currentM) {
          const curSel = (currentM.selectedIds || []).map(x => String(x));
          const newKey = String(newEntity._internalId || newEntity.codHidrante || newEntity.nomHidrante);
          if (newKey && !curSel.includes(newKey)) {
            const updatedMission = {
              ...currentM,
              selectedIds: [...curSel, newKey],
              updatedAt: new Date().toISOString()
            };
            setMissions(prev => {
              const updated = prev.map(m => m.id === updatedMission.id ? updatedMission : m);
              saveMissions(updated);
              return updated;
            });
            syncMissionToCloud(updatedMission);
          }
        }
      }
    }
    
    saveHydrantChanges(changes);
    setHidrantes(suppressDuplicateAtlasHydrants(newHidrantes, 75));
    handleCloseEditHydrant();
    syncHydrantMutationToCloud(exists ? 'update' : 'add', finalSavedEntity);

    // Registra ação de hidrante no Histórico de Auditoria
    logAuditEvent({
      entityType: 'hidrante',
      action: exists ? 'edit' : 'create',
      title: exists 
        ? `Hidrante Atualizado: ${finalSavedEntity.nomHidrante || finalSavedEntity.codHidrante || 'Hidrante'}`
        : `Novo Hidrante Cadastrado: ${finalSavedEntity.nomHidrante || finalSavedEntity.codHidrante || 'Hidrante'}`,
      entityId: String(finalSavedEntity.codHidrante || finalSavedEntity._internalId || finalSavedEntity.nomHidrante || ''),
      entityName: `${finalSavedEntity.nomHidrante || finalSavedEntity.codHidrante || 'Hidrante'} - ${finalSavedEntity.dscEndereco || ''}`.trim(),
      location: finalSavedEntity.dscLocalidade || '',
      author: currentUser,
      details: `Status: ${finalSavedEntity.flgAtivo ? 'Operante' : 'Inoperante'} | Vazão: ${finalSavedEntity.numVazao || 'N/I'} | Pressão: ${finalSavedEntity.numPressao || 'N/I'}`,
      coords: (finalSavedEntity.numLatitude && finalSavedEntity.numLongitude) ? { lat: Number(finalSavedEntity.numLatitude), lng: Number(finalSavedEntity.numLongitude) } : null
    });

    toast.success(exists ? 'Hidrante atualizado com sucesso e sincronizado!' : 'Novo hidrante cadastrado com sucesso!');
  };

  const handleDeleteHydrant = (hydrantToDelete) => {
    if (!hydrantToDelete) return;
    const delId = hydrantToDelete._internalId || hydrantToDelete.codHidrante || hydrantToDelete.nomHidrante;
    const candidateKeys = getHydrantAllIds(hydrantToDelete);
    if (delId && !candidateKeys.includes(String(delId))) {
      candidateKeys.push(String(delId));
    }

    const newHidrantes = hidrantes.filter(h => {
      if (hydrantToDelete._internalId && h._internalId) {
        return h._internalId !== hydrantToDelete._internalId;
      }
      const idA = hydrantToDelete.codHidrante || hydrantToDelete.nomHidrante;
      const idB = h.codHidrante || h.nomHidrante;
      if (idA && idB && idA === idB) return false;
      return !candidateKeys.some(ck => areIdsEquivalent(h.codHidrante || h._internalId || h.nomHidrante, ck));
    });
    
    const changes = loadHydrantChanges();
    if (!changes.deleted.includes(delId)) {
      changes.deleted.push(delId);
    }
    candidateKeys.forEach(k => {
      if (!changes.deleted.includes(k)) changes.deleted.push(k);
      delete changes.updated[k];
    });
    changes.added = changes.added.filter(h => !candidateKeys.some(ck => areIdsEquivalent(h._internalId || h.codHidrante || h.nomHidrante, ck)));
    saveHydrantChanges(changes);

    setHidrantes(newHidrantes);
    syncHydrantMutationToCloud('delete', delId);

    // 1. Atualiza e desvincula imediatamente de TODAS as rotas e missões ativas e salvas (selectedIds, orderedIds, completedIds)
    let anyMissionChanged = false;
    setMissions(prevMissions => {
      const nextMissions = prevMissions.map(m => {
        const prevSel = m.selectedIds || [];
        const prevOrd = m.orderedIds || [];
        const prevComp = m.completedIds || [];

        const newSel = prevSel.filter(id => !candidateKeys.some(ck => areIdsEquivalent(id, ck)));
        const newOrd = prevOrd.filter(id => !candidateKeys.some(ck => areIdsEquivalent(id, ck)));
        const newComp = prevComp.filter(id => !candidateKeys.some(ck => areIdsEquivalent(id, ck)));

        const changed = (newSel.length !== prevSel.length) || 
                        (newOrd.length !== prevOrd.length) || 
                        (newComp.length !== prevComp.length);

        if (changed) {
          anyMissionChanged = true;
          const updatedM = {
            ...m,
            selectedIds: newSel,
            orderedIds: newOrd,
            completedIds: newComp,
            updatedAt: new Date().toISOString()
          };
          try {
            localStorage.setItem(`netuno_mission_ordered_${m.id}`, JSON.stringify(newOrd));
          } catch (e) {}
          syncMissionToCloud(updatedM);
          return updatedM;
        }
        return m;
      });

      if (anyMissionChanged) {
        saveMissions(nextMissions);
        return nextMissions;
      }
      return prevMissions;
    });

    // 2. Remove do carrinho de seleção caso presente
    setCartSelectionIds(prev => prev.filter(id => !candidateKeys.some(ck => areIdsEquivalent(id, ck))));

    // 3. Limpa referências ativas se for o hidrante excluído
    if (selectedHydrant && candidateKeys.some(ck => areIdsEquivalent(selectedHydrant.codHidrante || selectedHydrant._internalId || selectedHydrant.nomHidrante, ck))) {
      setSelectedHydrant(null);
    }
    if (inspectingHidrante && candidateKeys.some(ck => areIdsEquivalent(inspectingHidrante.codHidrante || inspectingHidrante._internalId || inspectingHidrante.nomHidrante, ck))) {
      setInspectingHidrante(null);
    }
    if (editingHydrante && candidateKeys.some(ck => areIdsEquivalent(editingHydrante.codHidrante || editingHydrante._internalId || editingHydrante.nomHidrante, ck))) {
      setEditingHydrante(null);
    }

    // Registra ação de exclusão no Histórico de Auditoria
    logAuditEvent({
      entityType: 'hidrante',
      action: 'delete',
      title: `Hidrante Removido da Base: ${hydrantToDelete.nomHidrante || hydrantToDelete.codHidrante || 'Hidrante'}`,
      entityId: String(hydrantToDelete.codHidrante || hydrantToDelete._internalId || hydrantToDelete.nomHidrante || ''),
      entityName: `${hydrantToDelete.nomHidrante || hydrantToDelete.codHidrante || 'Hidrante'} - ${hydrantToDelete.dscEndereco || ''}`.trim(),
      location: hydrantToDelete.dscLocalidade || '',
      author: currentUser,
      details: 'Hidrante removido permanentemente da base ativa de dados pelo gestor.',
      coords: (hydrantToDelete.numLatitude && hydrantToDelete.numLongitude) ? { lat: Number(hydrantToDelete.numLatitude), lng: Number(hydrantToDelete.numLongitude) } : null
    });

    toast.success('Hidrante excluído da base e removido das rotas com sucesso!');
  };

  // ---- Controle de Missões ----
  const handleNewMission = (parentFolderId = null) => {
    const defaultFolderKey = currentUser?.matricula ? `netuno_default_folder_${currentUser.matricula}` : 'netuno_default_folder';
    const defaultFolder = localStorage.getItem(defaultFolderKey) || null;
    const targetFolderId = parentFolderId !== null ? parentFolderId : defaultFolder;
    const folder = folders.find(f => f.id === targetFolderId);
    let cityName = 'Brasília';
    if (folder?.name) {
      cityName = normalizeRAName(folder.name) || folder.name.replace(/^\d+º\s*GBM\s*-\s*/i, '').trim();
    } else if (activeFilters?.ra) {
      cityName = normalizeRAName(activeFilters.ra) || activeFilters.ra;
    }
    const year = new Date().getFullYear();
    const defaultName = `${cityName} ${year}`;
    const newMission = createNewMission(defaultName, targetFolderId, currentUser);
    newMission.createdBy = currentUser?.matricula;
    newMission.createdByName = currentUser?.nome;
    setMissions(prev => [...prev, newMission]);
    setOpenMissionIds([newMission.id]);
    setActiveMissionId(newMission.id);
    syncMissionToCloud(newMission);
  };

  const handleOpenMission = (id) => {
    setMapCenterPosition(null);
    setOpenMissionIds([id]);
    setActiveMissionId(id);
    setIsRouteActiveOnMap(true);
    setRouteFitTrigger(Date.now());
    setActiveView('route');
  };

  const handleCloseActiveMission = () => {
    setActiveMissionId(null);
    setOpenMissionIds([]);
    setIsRouteActiveOnMap(false);
    saveActiveMissionState({ openMissionIds: [], activeMissionId: null });
    toast.info('Rota de missão fechada com sucesso.');
    if (activeView === 'route') {
      setActiveView(currentUser?.role === 'vistoriador' ? 'missions' : 'map');
    }
  };

  const handleCloseTab = (id) => {
    if (!id || activeMissionId === id) {
      handleCloseActiveMission();
    }
  };

  const handleDeleteMission = (id) => {
    setMissions(prev => {
      const updated = prev.filter(m => m.id !== id);
      saveMissions(updated);
      return updated;
    });
    handleCloseTab(id);
    deleteMissionFromCloud(id);
  };

  const handleFoldersChange = (newFolders) => {
    setFolders(newFolders);
    saveFolders(newFolders);
    if (Array.isArray(newFolders)) {
      newFolders.forEach(f => syncFolderToCloud(f));
    }
  };

    const handleLogout = () => {
    localStorage.removeItem('netuno_user');
    // Clear state
    setActiveFilters({});
    _setActiveView('map');
    setCurrentUser(null);
    setOpenMissionIds([]);
    setActiveMissionId(null);
    setCartSelectionIds([]);
  };

  // Sessão de 8h e renovação silenciosa
  useEffect(() => {
    if (!currentUser) return;

    const checkSession = () => {
      const saved = localStorage.getItem('netuno_user');
      if (saved) {
        const user = JSON.parse(saved);
        if (user.expiresAt && Date.now() > user.expiresAt) {
          handleLogout();
          toast.error('Sua sessão expirou por inatividade. Faça login novamente.');
        }
      }
    };

    // Estende a sessão em 8 horas
    const extendSession = () => {
      const saved = localStorage.getItem('netuno_user');
      if (saved) {
        const user = JSON.parse(saved);
        user.expiresAt = Date.now() + 8 * 60 * 60 * 1000;
        localStorage.setItem('netuno_user', JSON.stringify(user));
        setCurrentUser(user);
      }
    };

    // Checa a cada 5 minutos
    const interval = setInterval(checkSession, 5 * 60 * 1000);

    // Renova na interação, com "throttle" rudimentar para não inundar o localStorage
    let throttleTimer;
    const handleActivity = () => {
      if (!throttleTimer) {
        extendSession();
        throttleTimer = setTimeout(() => { throttleTimer = null; }, 60000); // 1 min throttle
      }
    };

    window.addEventListener('click', handleActivity);
    window.addEventListener('keydown', handleActivity);
    window.addEventListener('scroll', handleActivity);

    // Checa na montagem inicial se já estava expirado
    checkSession();

    const handleOffline = () => setIsOffline(true);
    const handleOnline = () => setIsOffline(false);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      clearInterval(interval);
      clearTimeout(throttleTimer);
      window.removeEventListener('click', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.removeEventListener('scroll', handleActivity);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [currentUser?.matricula]); // Depende apenas da matrícula para não refazer os listeners atoa

  const handleLogin = async (e) => {
    e.preventDefault();
    const mat = (e.target.matricula.value || '').trim();
    const senha = (e.target.senha.value || '').trim();
    
    // Validação de acesso
    const validPasswords = ['123456', '123', 'senha123', 'admin'];
    if (!validPasswords.includes(senha)) {
      toast.error('Matrícula ou senha incorretos.');
      return;
    }

    if (!mat) {
      toast.error('Informe a matrícula militar para acessar.');
      return;
    }

    setIsLoggingIn(true);

    try {
      let user = null;
      let rbacUsers = loadRbacUsers();

      // Sincroniza RBAC da nuvem com timeout rápido para não reter a entrada
      if (isCloudConfigured()) {
        try {
          const cloudRBAC = await Promise.race([
            fetchRbacUsersFromCloud(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2500))
          ]);
          if (cloudRBAC && Array.isArray(cloudRBAC) && cloudRBAC.length > 0) {
            rbacUsers = mergeRbacUsers(rbacUsers, cloudRBAC);
          }
        } catch (e) {
          console.warn('Falha ao obter RBAC da nuvem no login (prosseguindo local):', e);
        }
      }

      const foundRbac = rbacUsers.find(u => String(u.matricula).toLowerCase() === mat.toLowerCase());

      if (foundRbac) {
        user = { ...foundRbac };
      } else if (mat.toLowerCase() === '1997400') {
        user = { matricula: '1997400', nome: 'Sgt Roméro', role: 'admin' };
      } else if (mat.toLowerCase() === '1306198') {
        user = { matricula: '1306198', nome: '1º Sgt Ribeiro', role: 'vistoriador' };
      } else if (mat.toLowerCase() === '1406228') {
        user = { matricula: '1406228', nome: '1º Sgt Barreira', role: 'vistoriador' };
      } else {
        // Regra de Negócio CBMDF: A princípio todos os militares entram automaticamente como vistoriador
        user = { matricula: mat, nome: `Militar ${mat}`, role: 'vistoriador' };
      }
      
      if (user) {
        user.expiresAt = Date.now() + 8 * 60 * 60 * 1000;
        localStorage.setItem('netuno_user', JSON.stringify(user));

        // Pré-carregamento agressivo dos banners e assets de entrada pós-login
        try {
          const activeState = loadActiveMissionState();
          const savedMissions = loadMissions();
          const currentActive = savedMissions.find(m => m.id === activeState?.activeMissionId);
          if (currentActive && currentActive.selectedIds?.length > 0) {
            const firstTarget = hidrantes.find(h => isHydrantInSet(h, [currentActive.selectedIds[0]]));
            if (firstTarget) {
              preloadHydrantPhoto(getHydrantPhoto(firstTarget));
            }
          } else if (hidrantes.length > 0) {
            preloadHydrantsList(hidrantes, 3);
          }
        } catch (e) {}

        setCurrentUser(user);

        // PUXAR DA NUVEM
        fetchUserPreferencesFromCloud(user.matricula).then(prefs => {
          if (prefs) {
            if (prefs.activeView) {
              _setActiveView(prefs.activeView);
              localStorage.setItem(`netuno_active_view_${user.matricula}`, prefs.activeView);
            }
            if (prefs.filters) {
              setActiveFilters(prefs.filters);
              localStorage.setItem(`netuno_saved_filters_${user.matricula}`, JSON.stringify(prefs.filters));
            }
            if (prefs.mapState) {
              localStorage.setItem(`netuno_map_state_${user.matricula}`, JSON.stringify(prefs.mapState));
            }
            if (prefs.showPinCodes !== undefined) {
              localStorage.setItem(`netuno_show_pin_codes_${user.matricula}`, String(prefs.showPinCodes));
            }
          }
        }).catch(err => console.warn('Falha sync prefs login', err));
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  if (!currentUser) {
    return (
      <div className="flex flex-col h-screen bg-slate-900 text-slate-100 font-sans items-center justify-center p-4">
        <div className="bg-slate-800 p-8 rounded-xl shadow-2xl border border-slate-700 w-full max-w-sm">
          <h1 className="text-3xl font-black tracking-tight text-emerald-400 drop-shadow-md text-center mb-2">NETUNO</h1>
          <p className="text-slate-400 text-center text-xs sm:text-sm mb-6 leading-relaxed">Sistema de mapeamento de hidrantes urbanos e estudos das edificações para operações de incêndio</p>
          <form onSubmit={handleLogin} className="flex flex-col gap-4">
            <div>
              <label className="text-slate-400 text-sm font-bold mb-2 block">Matrícula Militar</label>
              <input 
                name="matricula" 
                type="text" 
                maxLength={20}
                autoComplete="username"
                className="w-full p-3 rounded bg-slate-900 border border-slate-600 text-white focus:outline-none focus:border-emerald-500 font-mono text-center text-lg tracking-widest placeholder:text-slate-600 placeholder:text-base placeholder:tracking-normal" 
                placeholder="Sua matrícula" 
                required 
              />
            </div>
            <div>
              <label className="text-slate-400 text-sm font-bold mb-2 block">Senha</label>
              <div className="relative">
                <input 
                  name="senha" 
                  type={showPassword ? "text" : "password"} 
                  maxLength={50}
                  autoComplete="current-password"
                  className="w-full p-3 pr-10 rounded bg-slate-900 border border-slate-600 text-white focus:outline-none focus:border-emerald-500 font-mono text-center text-lg tracking-widest placeholder:text-slate-600 placeholder:text-base placeholder:tracking-normal" 
                  placeholder="Sua senha" 
                  required 
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(prev => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 transition-colors p-1"
                  title={showPassword ? "Ocultar senha" : "Ver senha"}
                  tabIndex="-1"
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>
            <button 
              type="submit" 
              disabled={isLoggingIn}
              className={`w-full py-3 bg-emerald-600 text-white font-bold rounded shadow-lg shadow-emerald-900/50 hover:bg-emerald-500 active:scale-95 transition-all mt-2 flex items-center justify-center gap-2 ${isLoggingIn ? 'opacity-80 cursor-wait' : ''}`}
            >
              {isLoggingIn ? (
                <>
                  <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                  <span>Autenticando...</span>
                </>
              ) : (
                'Acessar Sistema'
              )}
            </button>
          </form>
          <div className="flex flex-col items-center gap-0.5 mt-5 select-none text-center">
            <span className="text-[10px] text-emerald-400/80 font-semibold">
              Netuno {typeof __APP_VERSION__ !== 'undefined' ? `v${__APP_VERSION__}` : 'v2.1.2'} • Build {typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : ''}
            </span>
            <span className="text-[10px] text-slate-500 font-medium tracking-wide">
              Desenvolvido por Sgt Roméro
            </span>
          </div>
          <ToastContainer theme="dark" position="top-center" autoClose={2500} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[100dvh] bg-slate-900 text-slate-100 font-sans overflow-hidden w-full max-w-full">
      {/* Banner Offline */}
      {isOffline && (
        <div className="bg-red-500 text-white text-center py-1 px-4 text-xs font-bold z-50 flex items-center justify-center relative w-full shadow-md animate-pulse">
          ⚠️ VOCÊ ESTÁ OFFLINE. Algumas funcionalidades, como o mapa, podem falhar.
        </div>
      )}

      {/* HEADER / FILTER BAR */}
      {inspectingHidrante && (
        <Suspense fallback={null}>
          <InspectionModal 
            key={`${inspectingHidrante._internalId || inspectingHidrante.codHidrante || inspectingHidrante.nomHidrante || 'insp'}_${Boolean(inspectingHidrante._isEditing)}`}
            hidrante={inspectingHidrante}
            isEditing={Boolean(inspectingHidrante._isEditing)}
            onClose={() => setInspectingHidrante(null)}
            onSave={(updated, isEditing) => handleSaveInspection(updated, isEditing)}
            currentUser={currentUser}
            onDeleteHydrant={handleDeleteHydrant}
            onDeleteInspection={handleDeleteInspection}
          />
        </Suspense>
      )}

      {historyHidrante && (
        <Suspense fallback={null}>
          <InspectionHistoryModal 
            hidrante={historyHidrante}
            onClose={() => setHistoryHidrante(null)}
            currentUser={currentUser}
          />
        </Suspense>
      )}
      
      {editingHydrante && (
        <Suspense fallback={null}>
          <EditHydrantModal 
            hidrante={editingHydrante}
            onClose={() => setEditingHydrante(null)}
            onSave={handleSaveEdit}
            onDeleteHydrant={handleDeleteHydrant}
            currentUser={currentUser}
            allHidrantes={hidrantes}
          />
        </Suspense>
      )}

      {isUserManagerOpen && (
        <Suspense fallback={null}>
          <UserManagerModal onClose={() => setIsUserManagerOpen(false)} />
        </Suspense>
      )}

      {isInconsistentModalOpen && (
        <Suspense fallback={null}>
          <InconsistentHydrantsModal
            isOpen={isInconsistentModalOpen}
            onClose={() => setIsInconsistentModalOpen(false)}
            hidrantes={hidrantes}
            onEditHydrant={(h) => setEditingHydrante({ ...h, _mode: 'edit' })}
            onDeleteHydrant={handleDeleteHydrant}
            currentUser={currentUser}
          />
        </Suspense>
      )}

      {isSystemHistoryOpen && (
        <Suspense fallback={
          <div className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm">
            <div className="flex flex-col items-center gap-3 text-slate-300">
              <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
              <span className="text-sm font-semibold">Carregando histórico...</span>
            </div>
          </div>
        }>
          <SystemHistoryModal
            isOpen={isSystemHistoryOpen}
            onClose={() => setIsSystemHistoryOpen(false)}
            onFocusLocation={(hydrant) => handleFocusHydrantOnMap(hydrant)}
            currentUser={currentUser}
            hidrantes={hidrantes}
            onEditInspection={handleEditInspection}
          />
        </Suspense>
      )}

      {isBatchInspectionOpen && currentUser?.role === 'admin' && (
        <Suspense fallback={null}>
          <BatchInspectionModal
            isOpen={isBatchInspectionOpen}
            onClose={() => setIsBatchInspectionOpen(false)}
            hidrantes={hidrantes}
            currentUser={currentUser}
            onCommit={handleBatchInspectionsCommit}
          />
        </Suspense>
      )}

      {/* Confirmação pós-vistoria de remoção de hidrante para Gestor */}
      {pendingDeleteHydrant && (
        <div className="fixed inset-0 z-[10050] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-fadeIn">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl p-5 max-w-sm w-full shadow-2xl text-slate-100 flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center font-bold text-lg shrink-0">
                ⚠️
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold text-white text-base">Remover da Base de Dados?</h3>
                  {pendingDeleteQueue.length > 1 && (
                    <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0">
                      +{pendingDeleteQueue.length - 1} pendente{pendingDeleteQueue.length - 1 > 1 ? 's' : ''}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-400 truncate">
                  Hidrante: <span className="font-semibold text-emerald-400">{pendingDeleteHydrant.nomHidrante || pendingDeleteHydrant.codHidrante}</span>
                  {pendingDeleteHydrant.dscLocalidade ? ` • ${pendingDeleteHydrant.dscLocalidade}` : ''}
                </p>
              </div>
            </div>

            <p className="text-sm text-slate-300 leading-relaxed">
              Este hidrante foi cadastrado como <strong className="text-amber-300">removido ou não encontrado</strong>. Deseja remover o hidrante da base de dados?
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setPendingDeleteQueue(prev => prev.slice(1))}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-semibold cursor-pointer transition-colors"
              >
                Não
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingDeleteHydrant;
                  setPendingDeleteQueue(prev => prev.slice(1));
                  handleDeleteHydrant(target);
                }}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-bold shadow-md cursor-pointer transition-colors"
              >
                Sim
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <header className={isMapFullscreen ? "hidden" : "flex justify-between items-center p-3 bg-slate-900 border-b border-slate-700 z-50"}>
        <div className="flex items-center gap-3 min-w-0 pr-2">
          <h1 className="text-xl font-bold tracking-tight text-emerald-400 drop-shadow-md shrink-0">NETUNO</h1>
          <span className="hidden sm:inline-block text-[11px] lg:text-xs text-slate-400 font-medium border-l border-slate-700 pl-3 leading-tight line-clamp-2 max-w-xl">
            Sistema de mapeamento de hidrantes urbanos e estudos das edificações para operações de incêndio
          </span>
        </div>
        
        <div className="relative z-50 flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="flex flex-col items-end mr-1 sm:mr-2 text-right min-w-0 max-w-[95px] xs:max-w-[130px] sm:max-w-[180px] md:max-w-none">
            <span className="text-[10px] uppercase tracking-wider text-slate-300 font-bold truncate max-w-full" title={currentUser.nome}>
              {currentUser.nome}
            </span>
            <span className="text-[9px] text-emerald-500 font-medium leading-tight truncate max-w-full">
              {currentUser.role === 'gestor' ? 'Gestor' : currentUser.role === 'admin' ? 'Admin' : 'Vistoriador'}
            </span>
          </div>

          {/* Botão de Histórico e Notificações de Auditoria (Apenas Gestor e Admin) */}
          {(currentUser?.role === 'gestor' || currentUser?.role === 'admin') && (
            <button
              type="button"
              onClick={() => setIsSystemHistoryOpen(true)}
              className="relative flex items-center justify-center p-1.5 sm:p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-emerald-400 border border-slate-700 rounded shadow-sm transition-all"
              title="Histórico e Notificações de Ações do Sistema"
            >
              <Bell size={19} />
              {unreadAuditCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-black text-slate-950 shadow-md animate-pulse">
                  {unreadAuditCount > 99 ? '99+' : unreadAuditCount}
                </span>
              )}
            </button>
          )}

          <button 
            onClick={handleLogout} 
            className="flex items-center justify-center p-1.5 sm:p-2 bg-slate-800 hover:bg-red-900/50 hover:text-red-400 text-slate-400 border border-slate-700 rounded shadow-sm transition-all"
            title="Sair do sistema"
          >
            <LogOut size={19} />
          </button>

          {/* Vistoriador visualiza apenas a Central de Missões diretamente */}
          {currentUser.role === 'vistoriador' ? (
            <a 
              href="?modal=central-missoes"
              onClick={(e) => {
                if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                  e.preventDefault();
                  setIsMissionManagerOpen(true);
                }
              }}
              className="flex items-center gap-2 px-3 py-2 bg-slate-800 border border-slate-700 text-emerald-400 font-semibold rounded shadow-sm hover:bg-slate-700 transition-all text-sm"
              title="Central de Missões"
            >
              <FolderOpen size={18} />
              <span className="hidden sm:inline">Central de Missões</span>
            </a>
          ) : (
            /* Gestores e Admins visualizam o Menu dropdown com todas as opções */
            <div className="relative" ref={menuRef}>
              <button 
                type="button"
                onClick={() => setIsMenuOpen((prev) => {
                  const nextState = !prev;
                  if (nextState) setIsCartOpen(false);
                  return nextState;
                })}
                className="flex items-center gap-2 px-4 py-2 bg-slate-800 border border-slate-700 text-emerald-400 font-semibold rounded shadow-sm cursor-pointer hover:bg-slate-700 active:scale-95 transition-all relative select-none"
              >
                <span className="hidden sm:inline">Menu</span>
                {(inconsistentCount > 0 || unreadAuditCount > 0) && (
                  <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping absolute top-2 right-2"></span>
                )}
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M3 5a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM3 10a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM3 15a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1z" clipRule="evenodd" />
                </svg>
              </button>

              {isMenuOpen && (
                <>
                  {/* Backdrop para fechar ao clicar em qualquer lugar da tela */}
                  <div 
                    className="fixed inset-0 z-[110]" 
                    onClick={() => setIsMenuOpen(false)}
                  />
                  <div className="absolute right-0 mt-2 w-72 sm:w-84 max-h-[calc(100dvh-75px)] sm:max-h-[calc(100vh-80px)] bg-slate-900/95 backdrop-blur-md border border-slate-700/80 rounded-2xl shadow-2xl flex flex-col z-[120] animate-scaleUp overflow-hidden">
                    {/* Lista com scroll para os itens de navegação */}
                    <div className="flex-1 overflow-y-auto overscroll-contain p-2 flex flex-col gap-1.5 touch-pan-y pr-1.5">
                      <a 
                        href="?modal=central-missoes"
                        onClick={(e) => {
                          if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                            e.preventDefault();
                            setIsMissionManagerOpen(true);
                            setIsMenuOpen(false);
                          }
                        }}
                        className="flex items-start gap-3 w-full px-3 py-2.5 text-left bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-xl transition-all group"
                      >
                        <div className="w-8 h-8 rounded-lg bg-emerald-950/40 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0 mt-0.5 group-hover:border-emerald-500/60 transition-colors">
                          <FolderOpen size={17} />
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                            Central de Missões
                          </span>
                          <span className="text-[11px] text-slate-400 font-normal leading-tight mt-0.5 group-hover:text-slate-300 transition-colors">
                            Ordens de vistoria e roteirização por quartel
                          </span>
                        </div>
                      </a>

                      <button 
                        type="button"
                        onClick={() => {
                          setIsMenuOpen(false);
                          setIsDevFeedbackModalOpen(true);
                        }}
                        className="flex items-start gap-3 w-full px-3 py-2.5 text-left bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-xl transition-all group cursor-pointer"
                      >
                        <div className="w-8 h-8 rounded-lg bg-indigo-950/50 border border-indigo-500/30 flex items-center justify-center text-indigo-400 shrink-0 mt-0.5 group-hover:border-indigo-500/60 transition-colors relative">
                          <MessageSquarePlus size={17} />
                          {devFeedbackResolvedCount > 0 && (
                            <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-emerald-500 text-[10px] font-bold text-white flex items-center justify-center">
                              {devFeedbackResolvedCount}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                            Mensagem ao Desenvolvedor
                          </span>
                          <span className="text-[11px] text-slate-400 font-normal leading-tight mt-0.5 group-hover:text-slate-300 transition-colors">
                            Reportar erros, prints ou áudio direto de campo
                          </span>
                        </div>
                      </button>

                      {(currentUser.role === 'admin' || currentUser.role === 'gestor') && (
                        <a 
                          href="?modal=cobertura-df"
                          onClick={(e) => {
                            if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                              e.preventDefault();
                              setIsCoverageDiagnosisOpen(true);
                              setIsMenuOpen(false);
                            }
                          }}
                          className="flex items-start gap-3 w-full px-3 py-2.5 text-left bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-xl transition-all group"
                        >
                          <div className="w-8 h-8 rounded-lg bg-cyan-950/40 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0 mt-0.5 group-hover:border-cyan-500/60 transition-colors">
                            <Layers size={17} />
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                              Diagnóstico de Áreas Descobertas
                            </span>
                            <span className="text-[11px] text-slate-400 font-normal leading-tight mt-0.5 group-hover:text-slate-300 transition-colors">
                              Mapa exclusivo de cobertura NBR 12.218 e déficit por RA/bairro
                            </span>
                          </div>
                        </a>
                      )}

                      {currentUser.role === 'admin' && (
                        <a 
                          href="?modal=admin"
                          onClick={(e) => {
                            if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                              e.preventDefault();
                              setIsUserManagerOpen(true);
                              setIsMenuOpen(false);
                            }
                          }}
                          className="flex items-start gap-3 w-full px-3 py-2.5 text-left bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-xl transition-all group"
                        >
                          <div className="w-8 h-8 rounded-lg bg-red-950/40 border border-red-500/30 flex items-center justify-center text-red-400 shrink-0 mt-0.5 group-hover:border-red-500/60 transition-colors">
                            <ShieldAlert size={17} />
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                              Níveis de Acesso dos Militares
                            </span>
                            <span className="text-[11px] text-slate-400 font-normal leading-tight mt-0.5 group-hover:text-slate-300 transition-colors">
                              Definir quem é Administrador, Gestor ou Vistoriador
                            </span>
                          </div>
                        </a>
                      )}

                      {(currentUser.role === 'admin' || currentUser.role === 'gestor') && (
                        <a 
                          href="?modal=historico"
                          onClick={(e) => {
                            if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                              e.preventDefault();
                              setIsSystemHistoryOpen(true);
                              setIsMenuOpen(false);
                            }
                          }}
                          className="flex items-start gap-3 w-full px-3 py-2.5 text-left bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-xl transition-all group"
                        >
                          <div className="w-8 h-8 rounded-lg bg-emerald-950/40 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0 mt-0.5 group-hover:border-emerald-500/60 transition-colors">
                            <History size={17} />
                          </div>
                          <div className="flex flex-col min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                                Histórico de Ações
                              </span>
                              {unreadAuditCount > 0 && (
                                <span className="bg-amber-500/20 text-amber-300 text-[10px] px-2 py-0.5 rounded-full border border-amber-500/40 font-bold">
                                  {unreadAuditCount}
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-slate-400 font-normal leading-tight mt-0.5 group-hover:text-slate-300 transition-colors">
                              Auditoria de vistorias, hidrantes e PREPOP
                            </span>
                          </div>
                        </a>
                      )}

                      {(currentUser.role === 'admin' || currentUser.role === 'gestor') && (
                        <a 
                          href="?modal=novo-hidrante"
                          onClick={(e) => {
                            if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                              e.preventDefault();
                              setEditingHydrante({ _mode: 'create' });
                              setIsMenuOpen(false);
                            }
                          }}
                          className="flex items-start gap-3 w-full px-3 py-2.5 text-left bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-xl transition-all group"
                        >
                          <div className="w-8 h-8 rounded-lg bg-emerald-950/40 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0 mt-0.5 group-hover:border-emerald-500/60 transition-colors">
                            <PlusCircle size={17} />
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                              Cadastrar Novo Hidrante
                            </span>
                            <span className="text-[11px] text-slate-400 font-normal leading-tight mt-0.5 group-hover:text-slate-300 transition-colors">
                              Cadastro rápido georreferenciado no mapa
                            </span>
                          </div>
                        </a>
                      )}

                      {(currentUser.role === 'admin' || currentUser.role === 'gestor') && (
                        <a 
                          href="?modal=estudo-edificacoes"
                          onClick={(e) => {
                            if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                              e.preventDefault();
                              setIsBuildingStudiesOpen(true);
                              setIsMenuOpen(false);
                            }
                          }}
                          className="flex items-start gap-3 w-full px-3 py-2.5 text-left bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-xl transition-all group"
                        >
                          <div className="w-8 h-8 rounded-lg bg-emerald-950/40 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0 mt-0.5 group-hover:border-emerald-500/60 transition-colors">
                            <Building2 size={17} />
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                              Estudos PREPOP das Edificações
                            </span>
                            <span className="text-[11px] text-slate-400 font-normal leading-tight mt-0.5 group-hover:text-slate-300 transition-colors">
                              Fichas operacionais para combate a incêndio
                            </span>
                          </div>
                        </a>
                      )}

                      {(currentUser.role === 'admin' || currentUser.role === 'gestor') && (
                        <a 
                          href="?modal=estudo-tecnico"
                          onClick={(e) => {
                            if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                              e.preventDefault();
                              setIsTechnicalStudyOpen(true);
                              setIsMenuOpen(false);
                            }
                          }}
                          className="flex items-start gap-3 w-full px-3 py-2.5 text-left bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-xl transition-all group"
                        >
                          <div className="w-8 h-8 rounded-lg bg-emerald-950/40 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0 mt-0.5 group-hover:border-emerald-500/60 transition-colors">
                            <Calculator size={17} />
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                              Parecer Técnico de Hidrante
                            </span>
                            <span className="text-[11px] text-slate-400 font-normal leading-tight mt-0.5 group-hover:text-slate-300 transition-colors">
                              Dimensionamento e viabilidade espacial NBR 12.218
                            </span>
                          </div>
                        </a>
                      )}

                      {(currentUser.role === 'admin' || currentUser.role === 'gestor') && (
                        <a 
                          href="?modal=inconsistentes"
                          onClick={(e) => {
                            if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                              e.preventDefault();
                              setIsInconsistentModalOpen(true);
                              setIsMenuOpen(false);
                            }
                          }}
                          className="flex items-start gap-3 w-full px-3 py-2.5 text-left bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-xl transition-all group"
                        >
                          <div className="w-8 h-8 rounded-lg bg-amber-950/40 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0 mt-0.5 group-hover:border-amber-500/60 transition-colors">
                            <ShieldAlert size={17} />
                          </div>
                          <div className="flex flex-col min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                                Hidrantes Inconsistentes
                              </span>
                              {inconsistentCount > 0 && (
                                <span className="bg-amber-500/20 text-amber-300 text-[10px] px-2 py-0.5 rounded-full border border-amber-500/40 font-bold">
                                  {inconsistentCount}
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-slate-400 font-normal leading-tight mt-0.5 group-hover:text-slate-300 transition-colors">
                              Ajuste de coordenadas anômalas ou fora do DF
                            </span>
                          </div>
                        </a>
                      )}

                      {(currentUser.role === 'admin' || currentUser.role === 'gestor') && (
                        <a 
                          href="?modal=planejamento-cidades"
                          onClick={(e) => {
                            if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                              e.preventDefault();
                              setIsCityPlanningOpen(true);
                              setIsMenuOpen(false);
                            }
                          }}
                          className="flex items-start gap-3 w-full px-3 py-2.5 text-left bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-xl transition-all group"
                        >
                          <div className="w-8 h-8 rounded-lg bg-teal-950/40 border border-teal-500/30 flex items-center justify-center text-teal-400 shrink-0 mt-0.5 group-hover:border-teal-500/60 transition-colors">
                            <CalendarRange size={17} />
                          </div>
                          <div className="flex flex-col min-w-0 flex-1">
                            <span className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                              Planejamento de Vistoria de Cidades
                            </span>
                            <span className="text-[11px] text-slate-400 font-normal leading-tight mt-0.5 group-hover:text-slate-300 transition-colors">
                              Sequência anual por Data Média (da mais antiga para a mais recente)
                            </span>
                          </div>
                        </a>
                      )}

                      {currentUser.role === 'admin' && (
                        <a 
                          href="?modal=lote-ia"
                          onClick={(e) => {
                            if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                              e.preventDefault();
                              setIsBatchInspectionOpen(true);
                              setIsMenuOpen(false);
                            }
                          }}
                          className="flex items-start gap-3 w-full px-3 py-2.5 text-left bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-xl transition-all group"
                        >
                          <div className="w-8 h-8 rounded-lg bg-violet-950/40 border border-violet-500/30 flex items-center justify-center text-violet-400 shrink-0 mt-0.5 group-hover:border-violet-500/60 transition-colors">
                            <Sparkles size={17} />
                          </div>
                          <div className="flex flex-col min-w-0 flex-1">
                            <span className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                              Vistorias em Lote (IA)
                            </span>
                            <span className="text-[11px] text-slate-400 font-normal leading-tight mt-0.5 group-hover:text-slate-300 transition-colors">
                              Cole texto ou prints do WhatsApp, revise e cadastre
                            </span>
                          </div>
                        </a>
                      )}

                      <button 
                        type="button"
                        onClick={() => {
                          setIsMenuOpen(false);
                          setIsDownloadDbModalOpen(true);
                        }}
                        className="flex items-start gap-3 w-full px-3 py-2.5 text-left bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-xl transition-all group cursor-pointer"
                      >
                        <div className="w-8 h-8 rounded-lg bg-blue-950/40 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0 mt-0.5 group-hover:border-blue-500/60 transition-colors">
                          <FileSpreadsheet size={17} />
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                            Baixar Base de Dados
                          </span>
                          <span className="text-[11px] text-slate-400 font-normal leading-tight mt-0.5 group-hover:text-slate-300 transition-colors">
                            Exportar CSV dos hidrantes ou XLSX completo
                          </span>
                        </div>
                      </button>

                      <button 
                        type="button"
                        onClick={() => {
                          setIsMenuOpen(false);
                          setIsShareAppModalOpen(true);
                        }}
                        className="flex items-start gap-3 w-full px-3 py-2.5 text-left bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-xl transition-all group cursor-pointer"
                      >
                        <div className="w-8 h-8 rounded-lg bg-cyan-950/40 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0 mt-0.5 group-hover:border-cyan-500/60 transition-colors">
                          <Share2 size={17} />
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                            Compartilhar / Baixar App
                          </span>
                          <span className="text-[11px] text-slate-400 font-normal leading-tight mt-0.5 group-hover:text-slate-300 transition-colors">
                            Links do Netuno Web/PWA e APK Android Netuno-SEI (v2.9.3)
                          </span>
                        </div>
                      </button>
                    </div>

                    {/* Rodapé fixo com o botão de atualizar versão e créditos */}
                    <div className="p-2 border-t border-slate-700/60 bg-slate-900/98 shrink-0 flex flex-col gap-1.5 items-center select-none shadow-inner">
                      <button
                        type="button"
                        onClick={async () => {
                          setIsMenuOpen(false);
                          toast.info('Sincronizando dados pendentes e atualizando...');
                          try {
                            if (typeof reconcileLocalChangesToCloud === 'function') {
                              await reconcileLocalChangesToCloud();
                            }
                            if (typeof window.__netuno_update_sw === 'function') {
                              await window.__netuno_update_sw();
                            }
                            if ('serviceWorker' in navigator) {
                              const regs = await navigator.serviceWorker.getRegistrations();
                              for (const r of regs) await r.unregister();
                            }
                            if ('caches' in window) {
                              const keys = await caches.keys();
                              for (const k of keys) await caches.delete(k);
                            }
                            if (typeof purgeExcessLocalStorage === 'function') {
                              purgeExcessLocalStorage();
                            }
                          } catch (e) {
                            console.warn(e);
                          }
                          setTimeout(() => {
                            window.location.href = window.location.origin + window.location.pathname + '?v=' + Date.now();
                          }, 500);
                        }}
                        className="flex items-center justify-center gap-2 w-full py-2 px-3 text-xs font-semibold text-cyan-400 hover:text-cyan-300 bg-cyan-950/40 hover:bg-cyan-900/50 border border-cyan-500/30 hover:border-cyan-500/50 rounded-xl transition-all cursor-pointer active:scale-95 shadow-sm"
                        title="Força recarregamento limpo, reconcilia dados offline e atualiza versão"
                      >
                        <RefreshCw size={13} className="text-cyan-400 shrink-0" />
                        <span>Atualizar versão / limpar cache</span>
                      </button>
                      <div className="flex flex-col items-center gap-0.5 text-center mt-0.5 select-none">
                        <span className="text-[10px] font-bold text-emerald-400 tracking-wide">
                          Netuno {typeof __APP_VERSION__ !== 'undefined' ? `v${__APP_VERSION__}` : 'v2.1.2'} • Build {typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : ''}
                        </span>
                        <span className="text-[9px] text-slate-500 font-medium">
                          Desenvolvido por Sgt Roméro
                        </span>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </header>



      {/* MÓDULO 1: BARRA DE FILTROS OU PAINEL TÁTICO DE ROTA NO TOPO */}
      {!isMapFullscreen && !isPhotoFullscreen && activeView !== 'route' && (
        isRouteActiveOnMap && currentMission && activeView === 'map' ? (
          <div className="flex-shrink-0 px-2 pt-1.5 z-20 w-full">
            {/* VERSÃO MOBILE: Ultra-compacta (2 linhas finas, economizando espaço no mapa) */}
            <div className="sm:hidden bg-slate-900/98 border border-cyan-500/80 shadow-lg rounded-xl p-2 flex flex-col gap-1.5 backdrop-blur-md">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="relative flex h-2.5 w-2.5 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-cyan-500"></span>
                  </span>
                  <span className="text-xs font-black text-white truncate max-w-[140px]">
                    {currentMission.name || 'Missão Ativa'}
                  </span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <span className="bg-emerald-950/90 border border-emerald-500/60 text-emerald-300 text-[10px] font-mono px-1.5 py-0.5 rounded-full font-bold">
                    ✓ {completedMissionIds.filter(id => (currentMission?.selectedIds || []).map(String).includes(String(id))).length}
                  </span>
                  <span className="bg-cyan-950/90 border border-cyan-500/60 text-cyan-300 text-[10px] font-mono px-1.5 py-0.5 rounded-full font-bold">
                    {pendingRouteHydrants.length} rest.
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsRouteActiveOnMap(false)}
                    className="p-1 bg-rose-950/90 hover:bg-rose-900 border border-rose-500/80 text-rose-300 rounded-lg text-xs font-bold transition-all active:scale-95 ml-0.5"
                    title="Sair do modo rota"
                  >
                    <X size={13} className="text-rose-300" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5 w-full">
                {pendingRouteHydrants.length > 0 && pendingRouteHydrants[0]?.numLatitude && pendingRouteHydrants[0]?.numLongitude && (
                  <a
                    href={`https://waze.com/ul?ll=${pendingRouteHydrants[0].numLatitude},${pendingRouteHydrants[0].numLongitude}&navigate=yes`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 h-7.5 bg-blue-600 hover:bg-blue-500 active:scale-95 text-white rounded-lg text-[11px] font-extrabold flex items-center justify-center gap-1 shadow-sm transition-all truncate px-2"
                    title={`Navegar no Waze para o próximo hidrante (#1: ${pendingRouteHydrants[0].nomHidrante || pendingRouteHydrants[0].codHidrante || ''})`}
                  >
                    <Navigation size={12} className="text-white fill-white shrink-0" />
                    <span className="truncate">Próximo (Waze)</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMapCenterPosition(null);
                    setRouteFitTrigger(Date.now());
                  }}
                  className="h-7.5 px-2 bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-500/60 text-cyan-300 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-all active:scale-95 shrink-0"
                  title="Centralizar no seu GPS e nos hidrantes mais próximos da rota"
                >
                  <Navigation size={12} className="text-cyan-400 shrink-0" />
                  <span>Focar</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveView('route')}
                  className="h-7.5 px-2 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-all active:scale-95 shrink-0"
                  title="Abrir lista completa da missão"
                >
                  <RouteIcon size={12} className="text-cyan-300 shrink-0" />
                  <span>Lista</span>
                </button>
              </div>
            </div>

            {/* VERSÃO DESKTOP / TABLET (sm:flex): Completa e espaçosa */}
            <div className="hidden sm:flex bg-slate-900/98 border border-cyan-500/80 shadow-xl rounded-xl sm:px-4 sm:py-2.5 items-center justify-between gap-2.5 backdrop-blur-md">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="relative flex h-3.5 w-3.5 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-cyan-500"></span>
                </span>
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-black uppercase tracking-wider text-cyan-400">Modo Rota de Missão</span>
                    <span className="text-slate-600">•</span>
                    <span className="text-sm font-extrabold text-white truncate max-w-[280px]">
                      {currentMission.name || 'Missão Ativa'}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-300 font-medium truncate">
                    Exibindo exclusivamente os {allMissionRouteHydrants?.length || 0} hidrantes desta rota no mapa
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 justify-end">
                <div className="flex items-center gap-1.5">
                  <span className="bg-emerald-950/90 border border-emerald-500/60 text-emerald-300 text-[11px] font-mono px-2 py-0.5 rounded-full font-bold shadow-sm whitespace-nowrap">
                    ✓ {completedMissionIds.filter(id => (currentMission?.selectedIds || []).map(String).includes(String(id))).length} concluídos
                  </span>
                  <span className="bg-cyan-950/90 border border-cyan-500/60 text-cyan-300 text-[11px] font-mono px-2 py-0.5 rounded-full font-bold shadow-sm whitespace-nowrap">
                    {pendingRouteHydrants.length} faltantes
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {pendingRouteHydrants.length > 0 && pendingRouteHydrants[0]?.numLatitude && pendingRouteHydrants[0]?.numLongitude && (
                    <a
                      href={`https://waze.com/ul?ll=${pendingRouteHydrants[0].numLatitude},${pendingRouteHydrants[0].numLongitude}&navigate=yes`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-500 active:scale-95 text-white px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-md shadow-blue-950/50 cursor-pointer"
                      title={`Navegar no Waze para o próximo hidrante (Pino 1: ${pendingRouteHydrants[0].nomHidrante || pendingRouteHydrants[0].codHidrante || ''})`}
                    >
                      <Navigation size={13} className="text-white fill-white shrink-0" />
                      <span>Navegar para o Próximo (Waze)</span>
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setMapCenterPosition(null);
                      setRouteFitTrigger(Date.now());
                    }}
                    className="flex items-center gap-1 bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-500/60 text-cyan-300 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer active:scale-95 shadow-sm"
                    title="Centralizar no seu GPS e nos hidrantes mais próximos da rota"
                  >
                    <Navigation size={13} className="text-cyan-400" />
                    <span>Focar Próximos</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveView('route')}
                    className="flex items-center gap-1 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer active:scale-95 shadow-sm"
                    title="Abrir lista completa da missão"
                  >
                    <RouteIcon size={13} className="text-cyan-300" />
                    <span>Lista da Rota</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsRouteActiveOnMap(false)}
                    className="flex items-center gap-1 bg-rose-950/90 hover:bg-rose-900 border border-rose-500/80 hover:border-rose-400 text-rose-200 px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer shadow-md active:scale-95 shrink-0"
                    title="Sair do modo rota e reativar a navegação por filtros de cidades"
                  >
                    <X size={14} className="text-rose-300 shrink-0" />
                    <span>Sair da Rota / Ver Cidades</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-shrink-0 px-2 pt-1.5 z-20 w-full flex flex-col gap-1.5">
            {activeMissionId && currentMission && activeView === 'map' && (
              <div className="bg-slate-900/98 border border-emerald-500/60 shadow-md rounded-xl px-3 py-1.5 flex items-center justify-between gap-2 backdrop-blur-md">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0 animate-pulse"></span>
                  <span className="text-xs text-slate-200 truncate">
                    Rota aberta em 2º plano: <strong className="text-emerald-300">{currentMission.name}</strong> ({activeMissionMetrics.total} hidrantes)
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setMapCenterPosition(null);
                      setIsRouteActiveOnMap(true);
                      setRouteFitTrigger(Date.now());
                    }}
                    className="bg-cyan-900/90 hover:bg-cyan-800 border border-cyan-500/60 text-cyan-200 text-[11px] font-bold px-2 py-1 sm:px-2.5 rounded-lg transition-all cursor-pointer flex items-center gap-1 shadow-sm active:scale-95"
                    title="Plota e foca exclusivamente nos hidrantes desta rota"
                  >
                    <Navigation size={12} className="text-cyan-400" />
                    <span className="hidden sm:inline">Focar Rota no Mapa</span>
                    <span className="sm:hidden">Focar</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCloseActiveMission}
                    className="bg-slate-800 hover:bg-rose-950/80 border border-slate-700 hover:border-rose-500/60 text-slate-400 hover:text-rose-300 text-[11px] font-semibold px-2 py-1 rounded-lg transition-all cursor-pointer active:scale-95"
                    title="Fechar e descarregar esta rota"
                  >
                    Fechar
                  </button>
                </div>
              </div>
            )}
            <FilterBar
                onDrawerOpen={() => setIsFilterDrawerOpen(true)}
                onDrawerClose={() => setIsFilterDrawerOpen(false)}
                activeFilters={activeFilters}
              onFilterChange={handleFilterChange} 
              regions={regions} 
              anos={anosVistoria} 
              problemasAtivos={problemasVistoria} 
              isVisible={!isMapFullscreen && !isPhotoFullscreen} 
              currentUser={currentUser} 
              onLogout={handleLogout}
              filteredCount={filteredList.length}
            />
          </div>
        )
      )}

      {/* CONTROLES DE VISUALIZAÇÃO NO DESKTOP (LOGO ABAIXO DOS FILTROS) */}
      {!isMapFullscreen && !isPhotoFullscreen && (
        <div className="hidden md:block flex-shrink-0 px-2 py-1 z-10 w-full">
          <div className={`grid ${currentUser?.role === 'gestor' || currentUser?.role === 'admin' ? 'grid-cols-4' : 'grid-cols-3'} gap-1.5 sm:gap-2 px-0.5 max-w-4xl mx-auto`}>
            <button 
              onClick={() => setActiveView('map')}
              className={`min-h-[38px] sm:min-h-[40px] py-1.5 px-2 border rounded-lg text-xs sm:text-sm font-bold active:scale-95 transition-all shadow-sm flex items-center justify-center truncate ${
                activeView === 'map' ? 'bg-emerald-600 border-emerald-500 text-white ring-2 ring-emerald-400/30' : 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
              }`}
            >
              Mapa
            </button>

            {currentUser?.role !== 'vistoriador' ? (
              <button 
                onClick={() => setActiveView('table')}
                className={`min-h-[38px] sm:min-h-[40px] py-1.5 px-2 border rounded-lg text-xs sm:text-sm font-bold active:scale-95 transition-all shadow-sm flex items-center justify-center truncate ${
                  activeView === 'table' ? 'bg-emerald-600 border-emerald-500 text-white ring-2 ring-emerald-400/30' : 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
                }`}
              >
                Lista
              </button>
            ) : (
              <button 
                onClick={() => setActiveView('missions')}
                className={`min-h-[38px] sm:min-h-[40px] py-1.5 px-2 border rounded-lg text-xs sm:text-sm font-bold active:scale-95 transition-all shadow-sm flex items-center justify-center gap-1.5 truncate cursor-pointer ${
                  activeView === 'missions' ? 'bg-emerald-600 border-emerald-500 text-white ring-2 ring-emerald-400/30' : 'bg-slate-800 border-slate-700 text-cyan-300 hover:bg-slate-700 hover:text-cyan-200'
                }`}
              >
                <FolderOpen size={16} />
                <span>Central de Missões</span>
              </button>
            )}

            <button 
              onClick={() => setActiveView('route')}
              className={`min-h-[38px] sm:min-h-[40px] py-1.5 px-2 border rounded-lg text-xs sm:text-sm font-bold active:scale-95 transition-all shadow-sm flex items-center justify-center truncate ${
                activeView === 'route' 
                  ? 'bg-emerald-600 border-emerald-500 text-white ring-2 ring-emerald-400/30' 
                  : (activeMissionMetrics.total === 0 
                     ? 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700 hover:text-slate-200' 
                     : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700 hover:text-slate-200')
              }`}
            >
              Rota de Missão ({activeMissionMetrics.total})
            </button>
            {(currentUser?.role === 'gestor' || currentUser?.role === 'admin') && (
              <button 
                onClick={() => setActiveView('report')}
                className={`min-h-[38px] sm:min-h-[40px] py-1.5 px-2 border rounded-lg text-xs sm:text-sm font-bold active:scale-95 transition-all shadow-sm flex items-center justify-center truncate ${
                  activeView === 'report' ? 'bg-emerald-600 border-emerald-500 text-white ring-2 ring-emerald-400/30' : 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
                }`}
              >
                Relatórios
              </button>
            )}
          </div>
        </div>
      )}

      {/* ÁREA PRINCIPAL DE CONTEÚDO */}
      <main 
        className={isMapFullscreen ? "h-full w-full p-0 m-0 relative" : "flex-1 min-h-0 w-full relative p-2 pt-0 flex flex-col select-none overflow-hidden"}
      >
        {/* MÓDULO 2: MAPA TÁTICO INTEGRADO */}
        <div className={`w-full h-full relative z-0 flex-1 min-h-0 ${activeView === 'map' ? 'block' : 'hidden'}`}>
          <ErrorBoundary>
            <MapComponent
                isFilterDrawerOpen={isFilterDrawerOpen}
                isMenuOpen={isMenuOpen}
              hidrantes={mapHidrantes} 
              userLocation={userLocation}
              onInspect={handleInspect}
              onEdit={(h) => setEditingHydrante({ ...h, _mode: 'edit' })}
              onEditInspection={handleEditInspection}
              centerPosition={mapCenterPosition}
              onDeselectHydrant={() => setMapCenterPosition(null)}
              selectedMissionIds={cartSelectionIds}
              onToggleMission={toggleCartSelection}
              isCartOpen={isCartOpen}
              currentUser={currentUser}
              isMapFullscreen={isMapFullscreen}
              onMapClick={() => setIsMapFullscreen(prev => !prev)}
              onOpenFilters={() => {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              activeView={activeView}
              isCitySelected={isCitySelected || canPlotAllCities}
              selectedCity={activeFilters.ra || ''}
              hasFilter={Boolean(isCitySelected || hasSecondaryFilter)}
              isRouteActiveOnMap={isRouteActiveOnMap}
              activeMission={isRouteActiveOnMap ? currentMission : null}
              activeMissionHydrants={isRouteActiveOnMap ? allMissionRouteHydrants : []}
              pendingRouteHydrants={isRouteActiveOnMap ? pendingRouteHydrants : []}
              completedMissionIds={completedMissionIds}
              routeFitTrigger={routeFitTrigger}
              onTriggerRouteFit={() => setRouteFitTrigger(Date.now())}
              onCloseRouteOnMap={() => setIsRouteActiveOnMap(false)}
              onOpenInspectionHistory={(h) => setHistoryHidrante(h)}
              onBackToRoute={() => setActiveView('route')}
              onFullscreenPhotoChange={setIsPhotoFullscreen}
            />
          </ErrorBoundary>
        </div>

        {/* MÓDULO 4: TABELA */}
        {activeView === 'table' && (
          <div className="w-full h-full flex-1 min-h-0 bg-slate-800 rounded-xl overflow-hidden border border-slate-700 flex flex-col">
            <DataTable 
              data={filteredList} 
              selectedCity={activeFilters.ra || ''}
              onInspect={handleInspect}
              onEdit={(h) => setEditingHydrante({ ...h, _mode: 'edit' })}
              onEditInspection={handleEditInspection}
              onCenterMap={handleFocusHydrantOnMap} 
              selectedMissionIds={cartSelectionIds}
              onToggleMission={toggleCartSelection}
              onSelectAllMission={selectAllCart}
              currentUser={currentUser}
              onOpenInspectionHistory={(h) => setHistoryHidrante(h)}
            />
          </div>
        )}

        {/* MÓDULO CENTRAL DE MISSÕES (BLOCO DE TELA) */}
        {activeView === 'missions' && (
          <div className="w-full h-full max-w-5xl mx-auto flex-1 min-h-0 border border-slate-700 rounded-xl overflow-hidden flex flex-col">
            <Suspense fallback={
              <div className="flex flex-col items-center justify-center h-full bg-slate-900 text-slate-400 gap-3">
                <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                <span className="text-sm font-semibold">Carregando Central de Missões...</span>
              </div>
            }>
              <MissionManagerModal 
                missions={missions}
                folders={folders}
                openMissionIds={openMissionIds}
                activeMissionId={activeMissionId}
                hidrantes={hidrantes}
                onClose={() => setActiveView('map')}
                onOpenMission={(id) => {
                  handleOpenMission(id);
                }}
                onCloseMission={(id) => {
                  handleCloseActiveMission();
                }}
                onNewMission={handleNewMission}
                onDeleteMission={handleDeleteMission}
                onFoldersChange={handleFoldersChange}
                onMissionsChange={setMissions}
                currentUser={currentUser}
                isEmbedded={true}
              />
            </Suspense>
          </div>
        )}

        {/* MÓDULO ROTA DE MISSÃO */}
        {activeView === 'route' && (
          <div id="modulo-rota" className="w-full h-full max-w-5xl mx-auto flex-1 min-h-0 border border-slate-700 rounded-xl overflow-hidden flex flex-col">
            <MissionRoutePanel 
              hidrantes={hidrantes}
              userLocation={userLocation}
              selectedMissionIds={selectedMissionIds}
              completedMissionIds={completedMissionIds}
              currentMission={currentMission}
              onUpdateMission={(updates, targetId) => updateCurrentMission(updates, targetId)}
              onViewOnMap={() => {
                setMapCenterPosition(null);
                setIsRouteActiveOnMap(true);
                setRouteFitTrigger(Date.now());
                setActiveView('map');
              }}
              onClose={() => {
                handleCloseActiveMission();
              }}
              onBackToManager={() => {
                if (currentUser?.role === 'vistoriador') {
                  setActiveView('missions');
                } else {
                  setActiveView('map');
                  setIsMissionManagerOpen(true);
                }
              }}
              onClearMission={() => updateCurrentMission({ selectedIds: [], completedIds: [] })}
              onRemoveFromMission={removeHydrantFromMission}
              lastInspectedCoords={lastInspectedCoords} 
              onInspect={handleInspect}
              onEditInspection={handleEditInspection}
              onEdit={(h) => setEditingHydrante({ ...h, _mode: 'edit' })}
              onCenterMap={handleFocusHydrantOnMap}
              currentUser={currentUser}
              folders={folders}
              onGenerateReport={() => {
                const currentM = missions.find(m => m.id === activeMissionId);
                const selSet = new Set((currentM?.selectedIds || selectedMissionIds || []).map(id => String(id).trim().toUpperCase()));
                const compSet = new Set((currentM?.completedIds || completedMissionIds || []).map(id => String(id).trim().toUpperCase()));
                
                // Mapeia hidrantes da rota da missão
                const missionHydrantsList = hidrantes.filter(h => {
                  const k1 = h.codHidrante !== undefined && h.codHidrante !== null ? String(h.codHidrante).trim().toUpperCase() : null;
                  const k2 = h.nomHidrante ? String(h.nomHidrante).trim().toUpperCase() : null;
                  const k3 = h._internalId ? String(h._internalId).trim().toUpperCase() : null;
                  return (k1 && selSet.has(k1)) || (k2 && selSet.has(k2)) || (k3 && selSet.has(k3));
                });

                // Mapeia hidrantes efetivamente vistoriados na missão
                const compHydrantsList = missionHydrantsList.filter(h => {
                  const k1 = h.codHidrante !== undefined && h.codHidrante !== null ? String(h.codHidrante).trim().toUpperCase() : null;
                  const k2 = h.nomHidrante ? String(h.nomHidrante).trim().toUpperCase() : null;
                  const k3 = h._internalId ? String(h._internalId).trim().toUpperCase() : null;
                  return (k1 && compSet.has(k1)) || (k2 && compSet.has(k2)) || (k3 && compSet.has(k3));
                });

                const totalCount = missionHydrantsList.length || selSet.size;
                const compCount = compHydrantsList.length;

                if (compCount === 0) {
                  toast.warn('Esta missão ainda não foi iniciada. Realize ao menos uma vistoria para gerar o relatório.');
                  return;
                }
                if (compCount < totalCount) {
                  const confirmPartial = window.confirm(
                    `Missão não concluída (${compCount}/${totalCount}). Deseja gerar o relatório parcial dos ${compCount} hidrantes vistoriados?`
                  );
                  if (!confirmPartial) {
                    return;
                  }
                }
                setReportMode('mission');
                setActiveView('report');
              }}
              onSaveRouteToFolder={(folderId, newName) => {
                let targetMission = missions.find(m => m.id === activeMissionId);
                const finalName = (newName && newName.trim()) ? newName.trim() : (targetMission?.name || 'Nova Rota');
                
                const isDuplicate = missions.some(m => 
                  m.id !== activeMissionId && 
                  (m.parentFolderId || null) === (folderId || null) && 
                  (m.name || '').trim().toLowerCase() === finalName.toLowerCase()
                );
                if (isDuplicate) {
                  if (!window.confirm(`Já existe uma missão com o nome "${finalName}" nesta pasta. Deseja salvar assim mesmo e duplicar?`)) {
                    return;
                  }
                }

                if (!targetMission) {
                  const created = createNewMission(finalName, folderId, currentUser);
                  created.selectedIds = [...selectedMissionIds];
                  created.completedIds = [...completedMissionIds];
                  created.isDraft = false;
                  created.createdBy = currentUser?.matricula;
                  created.createdByName = currentUser?.nome;
                  created.updatedAt = new Date().toISOString();

                  setMissions(prev => {
                    const updated = [...prev.filter(m => m.id !== created.id), created];
                    saveMissions(updated);
                    return updated;
                  });
                  setOpenMissionIds([created.id]);
                  setActiveMissionId(created.id);
                  syncMissionToCloud(created);
                } else {
                  const updatedMission = {
                    ...targetMission,
                    parentFolderId: folderId,
                    name: finalName,
                    isDraft: false,
                    updatedAt: new Date().toISOString()
                  };

                  setMissions(prev => {
                    const updated = prev.map(m => m.id === targetMission.id ? updatedMission : m);
                    saveMissions(updated);
                    return updated;
                  });
                  syncMissionToCloud(updatedMission);
                }

                toast.success(`Rota "${finalName}" salva com sucesso na Central de Missões!`);
              }}
            />
          </div>
        )}

        {/* MÓDULO RELATÓRIO TÁTICO */}
        {activeView === 'report' && (
          <div id="modulo-relatorio" className="w-full h-full max-w-5xl mx-auto flex-1 min-h-0 border border-slate-700 rounded-xl overflow-y-auto bg-slate-800/90 flex flex-col">
            <MissionReportPanel 
              hidrantes={reportMode === 'mission' ? (() => {
                if (!currentMission) return [];
                const selSet = new Set((currentMission.selectedIds || []).map(id => String(id).trim().toUpperCase()));
                const compSet = new Set((currentMission.completedIds || []).map(id => String(id).trim().toUpperCase()));
                
                // Em relatório de missão (parcial ou concluído), inclui ESTRITAMENTE os hidrantes
                // que foram vistoriados na missão atual, evitando poluir o relatório com hidrantes pendentes
                return hidrantes.filter(h => {
                  const k1 = h.codHidrante !== undefined && h.codHidrante !== null ? String(h.codHidrante).trim().toUpperCase() : null;
                  const k2 = h.nomHidrante ? String(h.nomHidrante).trim().toUpperCase() : null;
                  const k3 = h._internalId ? String(h._internalId).trim().toUpperCase() : null;
                  const isInMission = (k1 && selSet.has(k1)) || (k2 && selSet.has(k2)) || (k3 && selSet.has(k3));
                  const isCompleted = (k1 && compSet.has(k1)) || (k2 && compSet.has(k2)) || (k3 && compSet.has(k3));
                  return isInMission && isCompleted;
                });
              })() : filteredList}
              currentMission={reportMode === 'mission' ? currentMission : null}
              onClose={() => { setActiveView('map'); setReportMode('global'); }}
              currentUser={currentUser}
              isMissionReport={reportMode === 'mission'}
              activeFilters={activeFilters}
              onBatchUpdateSeiProcess={handleBatchUpdateSeiProcess}
            />
          </div>
        )}
      </main>

      {/* BARRA DE NAVEGAÇÃO INFERIOR ERGONÔMICA NO MOBILE (BOTTOM NAV FIXA) */}
      {!isMapFullscreen && !isPhotoFullscreen && (
        <nav className="md:hidden flex-shrink-0 bg-slate-900/98 border-t border-slate-700/90 backdrop-blur-md px-2 py-1 z-40 flex items-center justify-around shadow-[0_-4px_20px_rgba(0,0,0,0.5)] min-h-[52px]">
          <button
            onClick={() => setActiveView('map')}
            className={`flex flex-col items-center justify-center flex-1 py-1 px-1 rounded-xl transition-all ${
              activeView === 'map' ? 'bg-emerald-950/70 border border-emerald-500/40 text-emerald-400 font-bold' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MapIcon size={20} className={activeView === 'map' ? 'text-emerald-400' : ''} />
            <span className="text-[10px] font-semibold mt-0.5">Mapa</span>
          </button>

          {currentUser?.role !== 'vistoriador' ? (
            <button
              onClick={() => setActiveView('table')}
              className={`flex flex-col items-center justify-center flex-1 py-1 px-1 rounded-xl transition-all ${
                activeView === 'table' ? 'bg-emerald-950/70 border border-emerald-500/40 text-emerald-400 font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <List size={20} className={activeView === 'table' ? 'text-emerald-400' : ''} />
              <span className="text-[10px] font-semibold mt-0.5">Lista</span>
            </button>
          ) : (
            <button
              onClick={() => setActiveView('missions')}
              className={`flex flex-col items-center justify-center flex-1 py-1 px-1 rounded-xl transition-all ${
                activeView === 'missions' ? 'bg-emerald-950/70 border border-emerald-500/40 text-emerald-400 font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <FolderOpen size={20} className={activeView === 'missions' ? 'text-emerald-400' : 'text-cyan-400'} />
              <span className="text-[10px] font-semibold mt-0.5">Central Missões</span>
            </button>
          )}

          <button
            onClick={() => setActiveView('route')}
            className={`flex flex-col items-center justify-center flex-1 py-1 px-1 rounded-xl transition-all relative ${
              activeView === 'route' 
                ? 'bg-emerald-950/70 border border-emerald-500/40 text-emerald-400 font-bold' 
                : (!activeMissionId || activeMissionMetrics.total === 0 ? 'text-slate-400 hover:text-slate-200' : 'text-slate-300 hover:text-slate-200')
            }`}
          >
            <Navigation size={20} className={activeView === 'route' ? 'text-emerald-400' : ''} />
            <span className="text-[10px] font-semibold mt-0.5">Rota de Missão</span>
            {activeMissionId && activeMissionMetrics.total > 0 && (
              <span className="absolute top-0.5 right-3 bg-emerald-500 text-slate-950 font-black text-[9px] px-1.5 py-0.2 rounded-full min-w-[16px] text-center shadow">
                {activeMissionMetrics.total}
              </span>
            )}
          </button>

          {(currentUser?.role === 'gestor' || currentUser?.role === 'admin') && (
            <button
              onClick={() => setActiveView('report')}
              className={`flex flex-col items-center justify-center flex-1 py-1 px-1 rounded-xl transition-all ${
                activeView === 'report' ? 'bg-emerald-950/70 border border-emerald-500/40 text-emerald-400 font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BarChart3 size={20} className={activeView === 'report' ? 'text-emerald-400' : ''} />
              <span className="text-[10px] font-semibold mt-0.5">Relatórios</span>
            </button>
          )}
        </nav>
      )}

      {/* Barramento de Seleção Inferior (Desktop apenas) */}
      <footer className={isMapFullscreen || isPhotoFullscreen ? "hidden" : "hidden md:flex bg-slate-900 border-t border-slate-700 p-3 justify-between items-center z-20"}>
        <div className="flex flex-col">
          {activeMissionId && currentMission && (
            <div className="text-sm font-semibold text-slate-400">
              <span className="text-emerald-400 font-bold">{activeMissionMetrics.total}</span> hidrantes na {currentMission?.name} 
              {activeMissionMetrics.completed > 0 && ` (${activeMissionMetrics.completed} concluídos)`}
            </div>
          )}
          <div className="flex items-center gap-2 text-[10px] text-slate-500 mt-0.5 tracking-wide">
            <span className="text-emerald-400/80 font-semibold">
              Netuno {typeof __APP_VERSION__ !== 'undefined' ? `v${__APP_VERSION__}` : 'v2.1.2'} • Build {typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : ''}
            </span>
            <span>•</span>
            <span className="opacity-70">Desenvolvido por Sgt Roméro</span>
          </div>
        </div>
      </footer>

      {isMissionManagerOpen && (
        <Suspense fallback={null}>
          <MissionManagerModal 
            missions={missions}
            folders={folders}
            openMissionIds={openMissionIds}
            activeMissionId={activeMissionId}
            hidrantes={hidrantes}
            onClose={() => setIsMissionManagerOpen(false)}
            onOpenMission={handleOpenMission}
            onCloseMission={handleCloseActiveMission}
            onNewMission={handleNewMission}
            onDeleteMission={handleDeleteMission}
            onFoldersChange={handleFoldersChange}
            onMissionsChange={setMissions}
            currentUser={currentUser}
          />
        </Suspense>
      )}

      {isCloudModalOpen && (
        <Suspense fallback={null}>
          <CloudConfigModal 
            onClose={() => setIsCloudModalOpen(false)}
            onSyncNow={async () => {
              toast.info('Sincronizando dados com o Supabase...');
              try {
                if (Array.isArray(missions)) {
                  for (const m of missions) await syncMissionToCloud(m);
                }
                if (Array.isArray(folders)) {
                  for (const f of folders) await syncFolderToCloud(f);
                }
                toast.success('Banco de Dados em Nuvem sincronizado com sucesso!');
              } catch (err) {
                toast.error('Falha ao sincronizar: ' + err.message);
              }
            }}
          />
        </Suspense>
      )}

      {/* Carrinho / Balão Flutuante de Seleção Desacoplado */}
      <SelectionCart 
        currentUser={currentUser}
        selectedIds={cartSelectionIds}
        hidrantes={hidrantes}
        isOpen={isCartOpen}
        onToggleOpen={setIsCartOpen}
        onRemoveItem={toggleCartSelection}
        onClearAll={() => {
          setCartSelectionIds([]);
          setIsCartOpen(false);
          toast.info('Seleção temporária limpa.');
        }}
        onFocusHydrant={handleFocusHydrantOnMap}
        onCreateMission={handleCreateMissionFromCart}
        onAddToMission={handleAddToMissionFromCart}
        activeMission={currentMission}
        folders={folders}
        missions={missions}
        isMapFullscreen={isMapFullscreen}
      />

      {/* Toasts (Top-center para nunca sobrepor o menu de navegação inferior) */}
      <ToastContainer 
        theme="dark" 
        position="top-center" 
        autoClose={2500} 
        hideProgressBar={false} 
        newestOnTop 
        closeOnClick 
        pauseOnHover 
        limit={3} 
      />

      {isTechnicalStudyOpen && (
        <Suspense fallback={null}>
          <TechnicalStudyModal
            isOpen={isTechnicalStudyOpen}
            onClose={handleCloseTechnicalStudy}
            hidrantes={hidrantes}
            currentUser={currentUser}
          />
        </Suspense>
      )}

      {isCoverageDiagnosisOpen && (
        <Suspense fallback={null}>
          <CoverageDiagnosisModal
            isOpen={isCoverageDiagnosisOpen}
            onClose={handleCloseCoverageDiagnosis}
            hidrantes={hidrantes}
            currentUser={currentUser}
            onConvertProjectionToRealHydrant={(realHydrantEntity) =>
              handleSaveEdit({ ...realHydrantEntity, isExplicitCreate: true, _skipActiveMissionAttach: true })
            }
          />
        </Suspense>
      )}

      {isBuildingStudiesOpen && (
        <Suspense fallback={null}>
          <BuildingStudiesModal
            isOpen={isBuildingStudiesOpen}
            onClose={handleCloseBuildingStudies}
            allHydrantes={hidrantes}
            currentUser={currentUser}
          />
        </Suspense>
      )}

      {isDownloadDbModalOpen && (
        <Suspense fallback={null}>
          <DownloadDatabaseModal
            isOpen={isDownloadDbModalOpen}
            onClose={() => setIsDownloadDbModalOpen(false)}
            hidrantes={hidrantes}
            selectedCity={activeFilters.ra || ''}
          />
        </Suspense>
      )}

      {isShareAppModalOpen && (
        <Suspense fallback={null}>
          <ShareAppModal
            isOpen={isShareAppModalOpen}
            onClose={() => setIsShareAppModalOpen(false)}
          />
        </Suspense>
      )}

      {isDevFeedbackModalOpen && (
        <Suspense fallback={null}>
          <DevFeedbackModal
            isOpen={isDevFeedbackModalOpen}
            onClose={() => setIsDevFeedbackModalOpen(false)}
            currentUser={currentUser}
            selectedRA={activeFilters.ra || ''}
            activeMissionName={(missions || []).find((m) => m.id === activeMissionId)?.name || ''}
            onResolvedCountChange={setDevFeedbackResolvedCount}
          />
        </Suspense>
      )}

      {isCityPlanningOpen && (
        <Suspense fallback={null}>
          <CityInspectionPlanningModal
            isOpen={isCityPlanningOpen}
            onClose={handleCloseCityPlanning}
            hidrantes={hidrantes}
            currentUser={currentUser}
            seiProcesses={seiProcesses}
            cycleConfig={cityCycleConfig}
            onStartNewCycle={handleStartNewCycle}
            onToggleManualComplete={handleToggleManualCityComplete}
            onSaveManualSeiProcess={handleSaveManualSeiProcess}
            onCheckSeiSignatures={handleCheckSeiSignatures}
            onSendSeiToCoespSeaad={handleSendSeiToCoespSeaad}
            onSelectRA={(raName) => {
              setActiveFilters(prev => ({ ...prev, ra: raName }));
              setActiveView('map');
            }}
            onOpenMissions={() => setIsMissionManagerOpen(true)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;
