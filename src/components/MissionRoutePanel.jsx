import React, { useState, useEffect, useMemo, useRef } from 'react';
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch';
import { X, Navigation, LocateFixed, GitMerge, Share2, MapPin, Map as MapIcon, RotateCcw, Plus, Save, Edit, CheckCircle, FolderOpen, CheckCircle2, ClipboardCheck, AlertTriangle, Maximize2 } from 'lucide-react';
import { toast } from 'react-toastify';
import { sanitizeProblem, extractProblemsList } from '../utils/problemUtils';
import { fixEncoding } from '../utils/textUtils';
import { normalizeRAName } from '../utils/raList';
import { 
  calculateDistanceMeters, 
  optimizeRouteEuclidean, 
  fetchOSRMAndOptimizeRoute,
  selectNearbyCluster,
  MAX_ROUTE_CALC_ITEMS,
  ROUTE_CHUNK_SIZE 
} from '../utils/routeOptimization';
import { 
  getLastKnownLocation, 
  getFreshLocation, 
  subscribeLocation, 
  setCachedLocation 
} from '../utils/geoTracker';
import { isHydrantInSet, getHydrantAllIds, translateId, areIdsEquivalent, isHydrantCompletedInMission, getMissionProgressMetrics, buildExpandedIdSet } from '../utils/idMapping';
import { getHydrantPhoto, getHydrantHdPhoto, preloadHydrantsList } from '../utils/hydrantPhotoUtils';
import { parseDateToTimestamp, formatDateOnly, getHydrantVistoriaDate } from '../utils/dateUtils';
import { isUnregisteredHydrant } from '../utils/hydrantStatusUtils';

// Fórmula de Haversine em km para compatibilidade interna
const calculateDistance = (lat1, lon1, lat2, lon2) => {
  return calculateDistanceMeters(lat1, lon1, lat2, lon2) / 1000;
};

// Helper para obter nome curto da RA evitando quebra de layout
const getShortRaName = (localidade) => {
  if (!localidade) return '';
  const clean = fixEncoding(localidade).trim();
  if (clean.toUpperCase().includes('SCIA') || clean.toUpperCase().includes('ESTRUTURAL')) return 'Estrutural';
  if (clean.includes('(')) {
    const main = clean.split('(')[0].trim();
    if (main.length > 0) return main;
  }
  return clean;
};

const ProgressiveFullscreenPhoto = ({ photoUrl, placeholderContent }) => {
  const [hdSrc, setHdSrc] = React.useState(null);

  React.useEffect(() => {
    if (photoUrl === 'placeholder' || !photoUrl) return;

    let hdUrl = photoUrl;
    if (photoUrl.includes('.jpeg')) hdUrl = photoUrl.replace('.jpeg', '_hd.jpeg');
    else if (photoUrl.includes('.jpg')) hdUrl = photoUrl.replace('.jpg', '_hd.jpg');
    else if (photoUrl.includes('.webp')) hdUrl = photoUrl.replace('.webp', '_hd.webp');
    else hdUrl = photoUrl + '_hd';

    const img = new Image();
    img.src = hdUrl;
    img.onload = () => setHdSrc(hdUrl);
    img.onerror = () => setHdSrc(null);
  }, [photoUrl]);

  if (photoUrl === 'placeholder') return placeholderContent;

  return (
    <TransformWrapper initialScale={1} minScale={0.5} maxScale={5} centerOnInit wheel={{ step: 0.1 }}>
      <TransformComponent wrapperStyle={{ width: '100%', height: '100%' }} contentStyle={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <img src={hdSrc || photoUrl} alt="Foto Ampliada" className="max-w-full max-h-full object-contain rounded-xl shadow-2xl border border-slate-800" onClick={(e) => e.stopPropagation()} />
      </TransformComponent>
    </TransformWrapper>
  );
};

const MissionRoutePanel = ({ 
  hidrantes = [], 
  selectedMissionIds = [], 
  completedMissionIds = [], 
  currentMission = null, 
  userLocation: propUserLocation = null,
  onUpdateMission, 
  onViewOnMap,
  onClose, 
  onBackToManager, 
  onClearMission, 
  onRemoveFromMission, 
  lastInspectedCoords, 
  onInspect, 
  onEditInspection,
  onEdit, 
  onCenterMap, 
  currentUser, 
  folders = [], 
  onSaveRouteToFolder, 
  onGenerateReport 
}) => {
  const [fullscreenPhoto, setFullscreenPhoto] = useState(null);

  // Conjunto de IDs selecionados normalizados em string
  const selectedIdsSet = useMemo(() => {
    return new Set((selectedMissionIds || []).map(id => String(id)));
  }, [selectedMissionIds]);

  // Conjunto de IDs concluídos normalizados em string
  const completedIdsSet = useMemo(() => {
    return new Set((completedMissionIds || []).map(id => String(id)));
  }, [completedMissionIds]);

  // Hidrantes que pertencem à missão
  const missionHydrants = useMemo(() => {
    if (!selectedMissionIds || selectedMissionIds.length === 0) return [];
    return hidrantes.filter(h => isHydrantInSet(h, selectedIdsSet));
  }, [hidrantes, selectedIdsSet]);

  // Hidrantes concluídos na missão em ordem cronológica inversa (mais recente no topo)
  const completedHydrants = useMemo(() => {
    const raw = missionHydrants.filter(h => isHydrantInSet(h, completedIdsSet) || (currentMission && isHydrantCompletedInMission(h, currentMission)));
    const compList = (currentMission?.completedIds || completedMissionIds || []).map(id => String(id));
    
    return [...raw].sort((a, b) => {
      // 1. Prioriza data e hora de vistoria se disponível
      const dateA = a.datHoraUltimaVistoria || a.datUltimaVistoria || a.dataVistoria || a.timestamp || a.updatedAt;
      const dateB = b.datHoraUltimaVistoria || b.datUltimaVistoria || b.dataVistoria || b.timestamp || b.updatedAt;
      if (dateA || dateB) {
        const timeA = parseDateToTimestamp(dateA);
        const timeB = parseDateToTimestamp(dateB);
        if (timeA !== -Infinity && timeB !== -Infinity && timeA !== timeB) {
          return timeB - timeA; // mais recente no topo
        }
      }

      // 2. Fallback: posição no array completedIds (último inserido é o mais recente)
      const allA = getHydrantAllIds(a);
      const allB = getHydrantAllIds(b);
      let idxA = -1;
      let idxB = -1;
      compList.forEach((id, idx) => {
        if (allA.includes(id)) idxA = idx;
        if (allB.includes(id)) idxB = idx;
      });
      return idxB - idxA; // maior índice primeiro
    });
  }, [missionHydrants, completedIdsSet, currentMission, completedMissionIds]);

  // Hidrantes faltantes / pendentes
  const pendingHydrants = useMemo(() => {
    return missionHydrants.filter(h => !isHydrantInSet(h, completedIdsSet) && !(currentMission && isHydrantCompletedInMission(h, currentMission)));
  }, [missionHydrants, completedIdsSet, currentMission]);

  // Inicializa a rota respeitando a ordenação prévia salva na missão, se houver
  const [pendingRoute, setPendingRoute] = useState(() => {
    if (!currentMission?.orderedIds || currentMission.orderedIds.length === 0) return pendingHydrants;
    const orderedMap = new Map();
    currentMission.orderedIds.forEach((id, idx) => {
      const s = String(id).trim();
      orderedMap.set(s, idx);
      const trans = translateId(s);
      if (trans) orderedMap.set(trans, idx);
    });
    return [...pendingHydrants].sort((a, b) => {
      const allA = getHydrantAllIds(a);
      const allB = getHydrantAllIds(b);
      let idxA = 999;
      for (const id of allA) {
        if (orderedMap.has(id)) { idxA = Math.min(idxA, orderedMap.get(id)); }
      }
      let idxB = 999;
      for (const id of allB) {
        if (orderedMap.has(id)) { idxB = Math.min(idxB, orderedMap.get(id)); }
      }
      return idxA - idxB;
    });
  });
  const [drivingMetrics, setDrivingMetrics] = useState({});
  const [isTrafficOptimized, setIsTrafficOptimized] = useState(false);
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [userLocation, setUserLocation] = useState(() => propUserLocation || getLastKnownLocation());
  const hasRealGpsAnchorRef = useRef(Boolean(propUserLocation || getLastKnownLocation()));
  const lastOptimizedIdsRef = useRef('');
  const lastAnchorLocationRef = useRef(null);
  const isInitialMountRef = useRef(true);
  const currentMissionIdRef = useRef(currentMission?.id);

  useEffect(() => {
    currentMissionIdRef.current = currentMission?.id;
  }, [currentMission?.id]);

  // Sincronização GPS com prop e rastreador global
  useEffect(() => {
    if (propUserLocation && typeof propUserLocation.lat === 'number' && typeof propUserLocation.lng === 'number') {
      setUserLocation(propUserLocation);
      hasRealGpsAnchorRef.current = true;
    }
  }, [propUserLocation]);

  useEffect(() => {
    const unsub = subscribeLocation((loc) => {
      if (loc && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
        setUserLocation(loc);
        hasRealGpsAnchorRef.current = true;
      }
    });
    return () => unsub();
  }, []);

  // Pré-carregamento agressivo das fotos dos primeiros hidrantes da rota (0ms delay)
  useEffect(() => {
    if (pendingRoute && pendingRoute.length > 0) {
      preloadHydrantsList(pendingRoute, 4);
    }
  }, [pendingRoute]);

  // Motor Central de Otimização Tática (0ms Instantâneo Euclidiano + Refinamento OSRM ATSP)
  const runRouteOptimization = async (overrideLat = null, overrideLng = null, isSilent = true) => {
    const targetMissionId = currentMission?.id;
    if (!targetMissionId || pendingHydrants.length === 0) {
      setPendingRoute([]);
      setIsOptimizing(false);
      return;
    }
    setIsOptimizing(true);

    let anchorLat = overrideLat;
    let anchorLng = overrideLng;

    // 1. Prioriza coordenadas passadas expressamente ou do GPS atual / cache síncrono
    if (anchorLat === null || anchorLng === null) {
      const loc = userLocation || propUserLocation || getLastKnownLocation();
      if (loc && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
        anchorLat = loc.lat;
        anchorLng = loc.lng;
        hasRealGpsAnchorRef.current = true;
      }
    }

    // 2. Se ainda não possui GPS confiável, busca fix rápido com timeout curto
    if (anchorLat === null || anchorLng === null) {
      const fresh = await getFreshLocation(2500);
      if (currentMissionIdRef.current !== targetMissionId) return;
      if (fresh && typeof fresh.lat === 'number' && typeof fresh.lng === 'number') {
        anchorLat = fresh.lat;
        anchorLng = fresh.lng;
        setUserLocation(fresh);
        hasRealGpsAnchorRef.current = true;
      }
    }

    // 3. Fallback seguro somente se o GPS estiver estritamente desligado ou negado
    if (anchorLat === null || anchorLng === null) {
      anchorLat = lastInspectedCoords?.lat || pendingHydrants[0]?.numLatitude;
      anchorLng = lastInspectedCoords?.lng || pendingHydrants[0]?.numLongitude;
    }

    if (anchorLat === null || anchorLng === null || currentMissionIdRef.current !== targetMissionId) {
      setIsOptimizing(false);
      return;
    }

    lastAnchorLocationRef.current = { lat: anchorLat, lng: anchorLng };

    // 1. Clusterização Espacial Contígua: se houver mais de 30 hidrantes pendentes,
    // isola prioritariamente os 30 mais próximos e contíguos ao redor do GPS atual do vistoriador.
    // Os excedentes são preservados no final da lista para recálculos futuros.
    const clusterTarget = (pendingHydrants.length > MAX_ROUTE_CALC_ITEMS)
      ? selectNearbyCluster(pendingHydrants, anchorLat, anchorLng, MAX_ROUTE_CALC_ITEMS)
      : pendingHydrants;

    const clusterKeys = new Set(clusterTarget.map(h => String(h.nomHidrante || h.codHidrante || h._internalId)));
    const outsideHydrants = pendingHydrants.filter(h => !clusterKeys.has(String(h.nomHidrante || h.codHidrante || h._internalId)));

    // 2. Ordenação Instantânea Euclidiana com 2-Opt Global (0ms) a partir da localização REAL
    const fastOrderedChunk = optimizeRouteEuclidean(clusterTarget, anchorLat, anchorLng);
    if (currentMissionIdRef.current !== targetMissionId) return;

    const fastFullOrdered = [...fastOrderedChunk, ...outsideHydrants];
    setPendingRoute(fastFullOrdered);
    const sig = pendingHydrants.map(h => h.nomHidrante || h.codHidrante || h._internalId).join(',');
    lastOptimizedIdsRef.current = sig;

    const fastOrderedIds = fastFullOrdered.map(h => String(h.nomHidrante || h.codHidrante || h._internalId));
    if (onUpdateMission) {
      onUpdateMission({ orderedIds: fastOrderedIds }, targetMissionId);
    }
    try {
      localStorage.setItem(`netuno_mission_ordered_${targetMissionId}`, JSON.stringify(fastOrderedIds));
    } catch (e) {}

    // 3. Refinamento OSRM ATSP com 2-Opt direcionado apenas no cluster ativo (até 30 hidrantes)
    try {
      const osrmResult = await fetchOSRMAndOptimizeRoute(fastOrderedChunk, anchorLat, anchorLng, 4500, MAX_ROUTE_CALC_ITEMS);
      // Se a rota foi fechada ou a missão foi trocada durante a requisição OSRM, descarta o resultado
      if (!targetMissionId || currentMissionIdRef.current !== targetMissionId) {
        return;
      }
      if (osrmResult.route && osrmResult.route.length > 0) {
        const fullFinalRoute = [...osrmResult.route, ...outsideHydrants];
        setPendingRoute(fullFinalRoute);
        setDrivingMetrics(osrmResult.drivingMetrics);
        setIsTrafficOptimized(osrmResult.isTrafficMode);
        const updatedIds = fullFinalRoute.map(h => String(h.nomHidrante || h.codHidrante || h._internalId));
        if (onUpdateMission) {
          onUpdateMission({ orderedIds: updatedIds }, targetMissionId);
        }
        try {
          localStorage.setItem(`netuno_mission_ordered_${targetMissionId}`, JSON.stringify(updatedIds));
        } catch (e) {}
      }
    } catch (err) {
      console.warn('Erro ao otimizar rota com OSRM:', err);
    } finally {
      if (currentMissionIdRef.current === targetMissionId) {
        setIsOptimizing(false);
      }
    }
  };

  const currentMissionId = currentMission?.id;
  const prevMissionIdRef = useRef(currentMissionId);

  // Limpa imediatamente o estado em memória ao alternar de missão para prevenir vazamentos de dados
  useEffect(() => {
    if (prevMissionIdRef.current !== currentMissionId) {
      prevMissionIdRef.current = currentMissionId;
      setPendingRoute([]);
      setDrivingMetrics({});
      setIsTrafficOptimized(false);
      lastOptimizedIdsRef.current = '';
      isInitialMountRef.current = true;
    }
  }, [currentMissionId]);

  // Auto-otimização instantânea na abertura da rota ou troca de missão
  useEffect(() => {
    if (pendingHydrants.length === 0) {
      setPendingRoute([]);
      setDrivingMetrics({});
      setIsTrafficOptimized(false);
      setIsOptimizing(false);
      lastOptimizedIdsRef.current = '';
      lastAnchorLocationRef.current = null;
      return;
    }

    const currentPendingExpanded = buildExpandedIdSet(
      pendingHydrants.flatMap(h => getHydrantAllIds(h))
    );

    // 1. Preservação de Rota em Andamento:
    // Se o vistoriador estiver realizando vistorias na mesma sessão ou hidrantes forem excluídos/removidos, mantém rigorosamente a ordem dos restantes
    if (pendingRoute.length > 0) {
      const remainingRoute = pendingRoute.filter(h => isHydrantInSet(h, currentPendingExpanded));

      if (remainingRoute.length === pendingHydrants.length) {
        if (remainingRoute.length !== pendingRoute.length) {
          setPendingRoute(remainingRoute);
          const remIds = remainingRoute.map(h => String(h.nomHidrante || h.codHidrante || h._internalId));
          if (onUpdateMission) {
            onUpdateMission({ orderedIds: remIds });
          }
          if (currentMission?.id) {
            try {
              localStorage.setItem(`netuno_mission_ordered_${currentMission.id}`, JSON.stringify(remIds));
            } catch (e) {}
          }
        }
        return;
      }
    }

    // 2. Abertura da Rota / Troca de Missão / Novos Hidrantes Adicionados:
    // Se a missão já possui ordenação prévia salva, prioriza ela
    const sig = pendingHydrants.map(h => String(h.nomHidrante || h.codHidrante || h._internalId)).join(',');
    const cachedOrderedIds = (() => {
      if (currentMission?.orderedIds && Array.isArray(currentMission.orderedIds) && currentMission.orderedIds.length > 0) {
        return currentMission.orderedIds;
      }
      if (currentMission?.id) {
        try {
          const cached = localStorage.getItem(`netuno_mission_ordered_${currentMission.id}`);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) return parsed;
          }
        } catch (e) {}
      }
      return null;
    })();

    if (cachedOrderedIds && cachedOrderedIds.length > 0) {
      const orderedMap = new Map();
      cachedOrderedIds.forEach((id, idx) => {
        const s = String(id).trim();
        orderedMap.set(s, idx);
        const trans = translateId(s);
        if (trans) orderedMap.set(trans, idx);
      });
      const hasAllInCache = pendingHydrants.every(h => 
        getHydrantAllIds(h).some(id => orderedMap.has(id))
      );

      if (hasAllInCache) {
        const sortedByMission = [...pendingHydrants].sort((a, b) => {
          const allA = getHydrantAllIds(a);
          const allB = getHydrantAllIds(b);
          let idxA = 999;
          for (const id of allA) {
            if (orderedMap.has(id)) { idxA = Math.min(idxA, orderedMap.get(id)); }
          }
          let idxB = 999;
          for (const id of allB) {
            if (orderedMap.has(id)) { idxB = Math.min(idxB, orderedMap.get(id)); }
          }
          return idxA - idxB;
        });
        setPendingRoute(sortedByMission);
        lastOptimizedIdsRef.current = sig;
        isInitialMountRef.current = false;
        return;
      }
    }

    // Executa automaticamente o cálculo mais otimizado a partir do GPS real do vistoriador
    if (lastOptimizedIdsRef.current !== sig || isInitialMountRef.current) {
      isInitialMountRef.current = false;
      runRouteOptimization(null, null, true);
    }
  }, [pendingHydrants, currentMissionId]);

  // Se a rota inicial foi traçada antes da fixação do GPS (cold start),
  // recalcula automaticamente assim que o primeiro sinal de GPS real chegar
  useEffect(() => {
    if (!hasRealGpsAnchorRef.current && userLocation && typeof userLocation.lat === 'number' && typeof userLocation.lng === 'number') {
      if (pendingHydrants.length > 0) {
        hasRealGpsAnchorRef.current = true;
        runRouteOptimization(userLocation.lat, userLocation.lng, true);
      }
    }
  }, [userLocation]);

  // Função para forçar recálculo tático manual (Lógica Blindada de 3 Níveis)
  const handleRecalculateRoute = async () => {
    if (pendingHydrants.length === 0) return;
    setIsOptimizing(true);
    lastOptimizedIdsRef.current = '';

    const toastId = toast.loading('Obtendo sinal de GPS atual para recálculo...');
    
    let anchorLat = null;
    let anchorLng = null;
    let anchorSource = '';

    // NÍVEL 1: Busca GPS atual com alta precisão e timeout estendido (6 segundos)
    try {
      const fresh = await getFreshLocation(6000);
      if (fresh && typeof fresh.lat === 'number' && typeof fresh.lng === 'number') {
        anchorLat = fresh.lat;
        anchorLng = fresh.lng;
        anchorSource = 'GPS em tempo real';
        setUserLocation(fresh);
        hasRealGpsAnchorRef.current = true;
      }
    } catch (e) {
      console.warn('Falha ao obter fresh GPS:', e);
    }

    // NÍVEL 2: Fallback no último hidrante vistoriado SE concluído há menos de 2 MINUTOS
    if (anchorLat === null || anchorLng === null) {
      if (completedHydrants.length > 0) {
        const lastCompleted = completedHydrants[0];
        const lastDate = lastCompleted?.datUltimaVistoria || lastCompleted?.dataVistoria || lastCompleted?.timestamp || lastCompleted?.updatedAt;
        const now = Date.now();
        let isRecent = false;
        
        if (lastDate) {
          const vistoriaTime = parseDateToTimestamp(lastDate);
          if (vistoriaTime !== -Infinity && (now - vistoriaTime <= 2 * 60 * 1000)) {
            isRecent = true;
          }
        } else if (lastInspectedCoords?.timestamp && (now - lastInspectedCoords.timestamp <= 2 * 60 * 1000)) {
          isRecent = true;
        }

        if (isRecent && lastCompleted?.numLatitude && lastCompleted?.numLongitude) {
          anchorLat = lastCompleted.numLatitude;
          anchorLng = lastCompleted.numLongitude;
          anchorSource = `Último hidrante vistoriado (${lastCompleted.nomHidrante || lastCompleted.codHidrante})`;
        } else if (isRecent && lastInspectedCoords?.lat && lastInspectedCoords?.lng) {
          anchorLat = lastInspectedCoords.lat;
          anchorLng = lastInspectedCoords.lng;
          anchorSource = 'Última vistoria recente';
        }
      }
    }

    // NÍVEL 3: Fallback em cache recente (< 5 min) ou aviso seguro sem quebrar a rota
    if (anchorLat === null || anchorLng === null) {
      const cached = getLastKnownLocation();
      const now = Date.now();
      if (cached && typeof cached.lat === 'number' && typeof cached.lng === 'number' && cached.timestamp && (now - cached.timestamp <= 5 * 60 * 1000)) {
        anchorLat = cached.lat;
        anchorLng = cached.lng;
        anchorSource = 'GPS em cache recente';
      }
    }

    if (anchorLat === null || anchorLng === null) {
      toast.dismiss(toastId);
      toast.warn('Sinal de GPS indisponível no momento. A rota atual foi mantida para evitar embaralhamento.');
      setIsOptimizing(false);
      return;
    }

    toast.update(toastId, {
      render: `Recalculando rota a partir de: ${anchorSource}...`,
      type: 'info',
      isLoading: true
    });

    try {
      await runRouteOptimization(anchorLat, anchorLng, false);
      toast.dismiss(toastId);
      toast.success(`Rota recalculada com sucesso (${anchorSource})!`);
    } catch (err) {
      toast.dismiss(toastId);
      toast.error('Erro ao recalcular rota. A rota anterior foi mantida.');
    } finally {
      setIsOptimizing(false);
    }
  };

  // Métricas oficiais unificadas da missão (100% idênticas à Central de Missões)
  const { total: totalCount, completed: completedCount, percent: progressPercent, isCompleted: isMissionFullyCompleted } = useMemo(() => {
    return getMissionProgressMetrics(currentMission, hidrantes);
  }, [currentMission, hidrantes]);

  // Lista de hidrantes pendentes ordenada: utiliza pendingRoute se válida e sincronizada; fallback em pendingHydrants
  const displayedPendingRoute = useMemo(() => {
    if (pendingHydrants.length === 0) return [];
    const pendingExpanded = buildExpandedIdSet(pendingHydrants.flatMap(h => getHydrantAllIds(h)));
    const validPendingRoute = pendingRoute.filter(h => isHydrantInSet(h, pendingExpanded));
    if (validPendingRoute.length === pendingHydrants.length) {
      return validPendingRoute;
    }
    return pendingHydrants;
  }, [pendingRoute, pendingHydrants]);

  const handleShareWhatsApp = () => {
    if (totalCount === 0) return;
    
    const baseUrl = window.location.origin;
    const missionId = currentMission?.id;
    let magicLink = '';
    if (missionId) {
      magicLink = `${baseUrl}/?m=${encodeURIComponent(missionId)}`;
    } else {
      const allIds = [...displayedPendingRoute, ...completedHydrants].map(h => h.nomHidrante || h.codHidrante).filter(Boolean);
      magicLink = `${baseUrl}/?ds=${allIds.slice(0, 20).join(',')}`;
    }
    
    const defaultCity = missionHydrants[0]?.dscLocalidade ? (normalizeRAName(missionHydrants[0].dscLocalidade) || missionHydrants[0].dscLocalidade) : 'Brasília';
    const missionName = currentMission?.name || `${defaultCity} ${new Date().getFullYear()}`;
    const vistoriadoresUnicos = Array.from(
      new Set(completedHydrants.map(h => h.vistoriadorNome || h.nomVistoriador).filter(Boolean))
    );
    
    let vistoriadorText = 'Pendente de início';
    if (completedHydrants.length > 0) {
      vistoriadorText = vistoriadoresUnicos.length > 0 
        ? vistoriadoresUnicos.join(', ') 
        : (currentUser?.nome || 'Equipe CBMDF');
    }
    
    let text = `🚒 *NETUNO - STATUS DE MISSÃO*\n\n`;
    text += `📋 *Missão:* ${missionName}\n`;
    text += `👤 *Vistoriador:* ${vistoriadorText}\n`;
    text += `📊 *Progresso:* ${completedCount}/${totalCount} Concluídos (${progressPercent}%)\n\n`;
    
    if (completedHydrants.length > 0) {
      text += `✅ *CONCLUÍDOS (${completedHydrants.length}):*\n`;
      completedHydrants.forEach(h => {
        const id = h.nomHidrante || h.codHidrante;
        const probs = extractProblemsList(h.problemasHidrante);
        const probText = probs.length > 0 ? ` - ${probs.join(', ')}` : '';
        const status = h.flgAtivo ? '🟢 Operante' : `🔴 Inoperante${probText}`;
        text += `• ${id} (${status})\n`;
      });
      text += `\n`;
    }
    
    if (displayedPendingRoute.length > 0) {
      text += `⏳ *FALTANTES (${displayedPendingRoute.length}):*\n`;
      displayedPendingRoute.forEach(h => {
        const id = h.nomHidrante || h.codHidrante;
        const end = h.dscEndereco ? ` - ${h.dscEndereco}` : (h.dscLocalidade ? ` - ${h.dscLocalidade}` : '');
        text += `• ${id}${end}\n`;
      });
      text += `\n`;
    }
    
    text += `📲 *Abrir Missão no App Netuno:*\n${magicLink}\n`;
    
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    const url = isMobile
      ? `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`
      : `https://web.whatsapp.com/send?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
  };

  const handleWazeRoute = () => {
    if (!pendingRoute || pendingRoute.length === 0 || !pendingRoute[0]) return;
    const nextTarget = pendingRoute[0];
    const url = `https://waze.com/ul?ll=${nextTarget.numLatitude},${nextTarget.numLongitude}&navigate=yes`;
    window.open(url, '_blank');
  };

  const handleRemoveItem = (h) => {
    const name = fixEncoding(h.nomHidrante) || h.codHidrante || 'Hidrante';
    if (window.confirm(`Deseja realmente remover "${name}" da rota de missão?`)) {
      const hKeys = getHydrantAllIds(h);
      setPendingRoute(prev => prev.filter(item => 
        !hKeys.some(k => areIdsEquivalent(item.nomHidrante || item.codHidrante || item._internalId, k))
      ));
      if (onRemoveFromMission) {
        onRemoveFromMission(h);
      }
    }
  };

  const currentTarget = displayedPendingRoute.length > 0 ? displayedPendingRoute[0] : null;

  const renderHydrantItem = (h, index, isCompleted) => {
    const id = h.nomHidrante || h.codHidrante;
    const canEditRoute = !currentMission?.createdBy || currentMission.createdBy === currentUser?.matricula;
    
    let distText = '';
    const key = String(h.nomHidrante || h.codHidrante || h._internalId || '');
    const metric = drivingMetrics[key];

    if (!isCompleted && index === 0) {
      // 1º LUGAR (ALVO ATUAL): Distância em tempo real em relação à posição do militar
      if (userLocation && typeof userLocation.lat === 'number' && typeof userLocation.lng === 'number') {
        const liveMeters = calculateDistanceMeters(userLocation.lat, userLocation.lng, h.numLatitude, h.numLongitude);
        const dText = liveMeters < 1000 ? `${liveMeters}m` : `${(liveMeters / 1000).toFixed(1)}km`;
        const durMin = metric?.durationSeconds ? `~${Math.max(1, Math.ceil(metric.durationSeconds / 60))}min` : '';
        distText = durMin ? `${dText} • ${durMin}` : dText;
      } else if (metric && metric.distanceMeters !== null && metric.distanceMeters !== undefined) {
        const dMeters = metric.distanceMeters;
        const dText = dMeters < 1000 ? `${Math.round(dMeters)}m` : `${(dMeters / 1000).toFixed(1)}km`;
        const durMin = metric.durationSeconds ? `~${Math.max(1, Math.ceil(metric.durationSeconds / 60))}min` : '';
        distText = durMin ? `${dText} • ${durMin}` : dText;
      }
    } else if (!isCompleted && index > 0) {
      // DEMAIS LUGARES (2º, 3º, etc.): Distância do TRECHO a partir do hidrante anterior na rota
      // NUNCA calcula a partir do usuário para prevenir oscilações absurdas de 80m para 3km!
      if (metric && metric.distanceMeters !== null && metric.distanceMeters !== undefined) {
        const dMeters = metric.distanceMeters;
        const dText = dMeters < 1000 ? `${Math.round(dMeters)}m` : `${(dMeters / 1000).toFixed(1)}km`;
        const durMin = metric.durationSeconds ? `~${Math.max(1, Math.ceil(metric.durationSeconds / 60))}min` : '';
        distText = durMin ? `${dText} • ${durMin}` : dText;
      } else {
        const prevH = pendingRoute[index - 1];
        if (prevH && prevH.numLatitude !== undefined && prevH.numLongitude !== undefined) {
          const legMeters = calculateDistanceMeters(prevH.numLatitude, prevH.numLongitude, h.numLatitude, h.numLongitude);
          distText = legMeters < 1000 ? `${legMeters}m` : `${(legMeters / 1000).toFixed(1)}km`;
        }
      }
    }

    // ========================================================
    // 1º LUGAR (ALVO ATUAL): SUPER CARD TÁTICO DESTACADO
    // ========================================================
    if (!isCompleted && index === 0) {
      const bannerPhoto = getHydrantPhoto(h);
      return (
        <div 
          key={h._internalId || h.codHidrante || h.nomHidrante || index}
          className="w-full rounded-xl p-2.5 sm:p-3 bg-gradient-to-b from-slate-800/98 via-slate-850/95 to-slate-900 border-2 border-emerald-400 shadow-[0_0_18px_rgba(52,211,153,0.25)] flex flex-col gap-2 transition-all overflow-hidden relative"
        >
          {bannerPhoto && (
            <div 
              className="relative w-full h-[120px] shrink-0 bg-slate-900 overflow-hidden cursor-pointer active:opacity-90 rounded-lg border border-slate-700/50 mb-1"
              onClick={() => setFullscreenPhoto(bannerPhoto)}
            >
              {/* Skeleton placeholder suave de fundo durante carregamento inicial */}
              <div className="absolute inset-0 bg-slate-800/90 animate-pulse flex items-center justify-center pointer-events-none">
                <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">Carregando visualização...</span>
              </div>
              <img 
                src={bannerPhoto} 
                alt="Foto do Hidrante" 
                loading="eager"
                fetchPriority="high"
                decoding="async"
                className="relative z-10 w-full h-full object-cover hover:scale-105 transition-transform duration-500"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-900/80 via-transparent to-transparent pointer-events-none z-20"></div>
              <div className="absolute bottom-2 right-2 p-1.5 bg-black/60 border border-slate-600/50 rounded-md backdrop-blur-md flex items-center gap-1 shadow-lg z-20">
                <Maximize2 size={12} className="text-white" />
                <span className="text-[9px] font-bold text-white uppercase tracking-wider">Ampliar</span>
              </div>
            </div>
          )}

          {/* LINHA 1: IDENTIFICAÇÃO E AÇÕES RÁPIDAS DE TOPO */}
          <div className="flex items-center justify-between gap-1.5 w-full">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="w-7 h-7 rounded-full bg-emerald-500 text-slate-950 font-black text-xs flex items-center justify-center shadow-md shrink-0 ring-2 ring-emerald-300/60">
                1
              </div>

              {!bannerPhoto && h.fotoPerfil && (
                <img src={h.fotoPerfil} alt="Perfil" className="w-8 h-8 object-cover rounded-lg border border-slate-600 shrink-0 cursor-pointer hover:scale-105 transition-transform shadow-sm" onClick={() => setFullscreenPhoto(h.fotoPerfil)} />
              )}

              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                <span className="font-extrabold text-slate-100 text-sm sm:text-base tracking-wide truncate">
                  {fixEncoding(h.nomHidrante) || h.codHidrante}
                </span>
                {h.dscLocalidade && (
                  <span 
                    className="bg-slate-700/90 border border-slate-600/70 text-cyan-300 text-[10px] font-bold px-1.5 py-0.5 rounded shadow-sm shrink-0 truncate max-w-[120px]"
                    title={fixEncoding(h.dscLocalidade)}
                  >
                    {getShortRaName(h.dscLocalidade)}
                  </span>
                )}
              </div>
            </div>

            {/* Ações de Topo: Localizar no Mapa, Editar (Gestor) e X (Remover) */}
            <div className="flex items-center gap-1 shrink-0">
              <button 
                type="button"
                onClick={() => { onCenterMap && onCenterMap(h); }} 
                title="Localizar no Mapa" 
                className="h-7 w-7 flex items-center justify-center bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-lg text-[11px] active:scale-95 transition-all font-semibold border border-slate-600/60 shadow-sm cursor-pointer"
              >
                <LocateFixed size={14} className="text-cyan-400" />
              </button>

              {(!isCompleted && (currentUser?.role === 'gestor' || currentUser?.role === 'admin')) && (
                <button 
                  onClick={() => onEdit && onEdit(h)} 
                  title="Editar Hidrante" 
                  className="h-7 w-7 flex items-center justify-center bg-amber-700 hover:bg-amber-600 text-white rounded-lg active:scale-95 transition-all shadow-sm cursor-pointer"
                >
                  <Edit size={13}/>
                </button>
              )}

              {canEditRoute && (
                <button 
                  onClick={() => handleRemoveItem(h)} 
                  title="Remover da Missão" 
                  className="h-7 w-7 flex items-center justify-center bg-rose-950/80 text-rose-400 hover:bg-rose-800 hover:text-white border border-rose-800/40 rounded-lg active:scale-95 transition-all cursor-pointer"
                >
                  <X size={13}/>
                </button>
              )}
            </div>
          </div>

          {/* LINHA 2: TELEMETRIA TÁTICA DE PRÓXIMO ALVO (DISTÂNCIA E TEMPO INTEGRAL) */}
          <div className="flex items-center justify-between gap-1.5 bg-emerald-950/40 border border-emerald-500/40 px-2.5 py-1 rounded-lg">
            <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/50 text-[10px] font-black px-1.5 py-0.5 rounded-full shrink-0 flex items-center gap-1">
              <span>🎯</span> Próximo Alvo
            </span>
            {distText && (
              <span className="text-[11px] font-mono font-bold text-emerald-300 flex items-center gap-1 shrink-0">
                <span>📍</span> {distText}
              </span>
            )}
          </div>

          {/* LINHA 3: ENDEREÇO, REFERÊNCIA E ALERTAS */}
          <div className="flex flex-col gap-1 bg-slate-950/70 p-2 rounded-lg border border-slate-700/80 text-[11px] sm:text-xs">
            <div className="text-slate-300 break-words leading-tight">
              <strong className="text-slate-400">Endereço: </strong>
              <span className="text-slate-100 font-medium">{fixEncoding(h.dscEndereco) || 'Endereço não informado'}</span>
              {h.dscPontoReferencia && (
                <span className="text-slate-400 italic block mt-0.5 text-[10px]">Ref: {fixEncoding(h.dscPontoReferencia)}</span>
              )}
            </div>

            {h.problemasHidrante && h.problemasHidrante.trim() !== '' && (
              <div className="p-1.5 rounded-md bg-red-950/70 border border-red-500/50 text-red-200 font-bold text-[10px] sm:text-[11px] flex items-center gap-1.5">
                <AlertTriangle size={14} className="text-red-400 shrink-0" />
                <span className="leading-tight break-words">{fixEncoding(sanitizeProblem(h.problemasHidrante))}</span>
              </div>
            )}
          </div>

          {/* LINHA 4: BOTÕES DE AÇÃO TÁTICA */}
          <div className="flex items-center gap-1.5 pt-0.5">
            <button 
              onClick={() => window.open(`https://waze.com/ul?ll=${h.numLatitude},${h.numLongitude}&navigate=yes`, '_blank')} 
              className="flex-[1.6] min-w-0 flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-500 text-white font-extrabold py-2 px-2 rounded-xl shadow-[0_0_12px_rgba(37,99,235,0.35)] active:scale-[0.98] transition-all text-xs cursor-pointer truncate"
              title="Navegar no Waze para o Próximo Alvo"
            >
              <Navigation size={15} className="shrink-0 text-cyan-300 animate-bounce" />
              <span className="truncate tracking-tight">Navegar para o próximo</span>
            </button>

            <button 
              onClick={() => onInspect && onInspect(h)} 
              title={isUnregisteredHydrant(h) ? "Constatar Existência e Cadastrar no Netuno" : "Cadastrar Vistoria Técnica"} 
              className={`flex-1 min-w-0 py-2 px-2 text-white font-black text-xs rounded-xl shadow-md flex items-center justify-center gap-1 transition-all active:scale-[0.98] cursor-pointer ring-1 truncate ${
                isUnregisteredHydrant(h)
                  ? 'bg-amber-600 hover:bg-amber-500 shadow-amber-950/60 ring-amber-400/40'
                  : 'bg-emerald-600 hover:bg-emerald-500 shadow-emerald-950/60 ring-emerald-400/40'
              }`}
            >
              <ClipboardCheck size={16} strokeWidth={2.5} className="shrink-0" />
              <span className="truncate">{isUnregisteredHydrant(h) ? '+ CONSTATAR' : '+ VISTORIA'}</span>
            </button>
          </div>
        </div>
      );
    }

    // ========================================================
    // DEMAIS LUGARES (2º, 3º, etc. e Concluídos): ESTRUTURA TÁTICA DE 2 LINHAS
    // ========================================================
    let itemClasses = "w-full rounded-xl p-2 sm:p-2.5 flex flex-col gap-1.5 transition-all overflow-hidden border-l-4 ";
    if (isCompleted) {
      itemClasses += "bg-slate-900/60 border-slate-700 opacity-70 grayscale";
    } else {
      if (index > 0 && index <= 3) {
        itemClasses += "bg-slate-800/90 border-emerald-600/60";
      } else {
        itemClasses += "bg-slate-800/60 border-slate-600 shadow-sm";
      }
    }

    return (
      <div key={h._internalId || h.codHidrante || h.nomHidrante || index} className={itemClasses}>
        {/* LINHA 1: IDENTIFICAÇÃO (ESQUERDA) + TELEMETRIA/DISTÂNCIA INTEGRAL (DIREITA) */}
        <div className="flex items-center justify-between gap-1.5 w-full">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {/* Sequência / Número */}
            <div className={
              isCompleted 
                ? "bg-slate-700 text-slate-400 font-bold text-[11px] rounded-full w-5 h-5 sm:w-6 sm:h-6 flex items-center justify-center shrink-0" 
                : "bg-emerald-950 text-emerald-400 border border-emerald-500/30 font-bold text-[11px] rounded-full w-5 h-5 sm:w-6 sm:h-6 flex items-center justify-center shrink-0"
            }>
              {isCompleted ? "✓" : index + 1}
            </div>
            
            {/* Thumbnail */}
            {!isCompleted && h.fotoPerfil && (
              <img src={h.fotoPerfil} alt="Perfil" className="w-6 h-6 object-cover rounded-md border border-slate-600 shrink-0 cursor-pointer hover:scale-105 transition-transform" />
            )}
            
            <span className="font-bold text-slate-100 text-xs sm:text-sm tracking-wide shrink-0">
              {fixEncoding(h.nomHidrante) || h.codHidrante}
            </span>

            {h.dscLocalidade && (
              <span 
                className="bg-slate-700/80 border border-slate-600/60 text-cyan-300 text-[9px] font-bold px-1 py-0.5 rounded shrink-0 truncate max-w-[90px]"
                title={fixEncoding(h.dscLocalidade)}
              >
                {getShortRaName(h.dscLocalidade)}
              </span>
            )}
          </div>

          {/* Distância e Tempo Sem Truncamento na Direita */}
          {distText && (
            <span className="text-[9.5px] sm:text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border flex items-center gap-1 shrink-0 bg-slate-850 border-slate-700 text-emerald-300 shadow-sm whitespace-nowrap">
              <span>📍</span> {distText}
            </span>
          )}
        </div>

        {/* LINHA 2: ENDEREÇO (ESQUERDA) + BOTÕES DE AÇÃO (DIREITA) */}
        <div className="flex items-center justify-between gap-1.5 w-full pt-0.5">
          <div className="flex flex-col min-w-0 flex-1">
            <span className="text-slate-400 text-[10px] sm:text-[11px] truncate leading-tight" title={h.dscEndereco || ''}>
              {fixEncoding(h.dscEndereco) || 'Endereço não informado'}
            </span>
            {h.dscPontoReferencia && (
              <span className="text-slate-500 italic text-[9px] truncate" title={h.dscPontoReferencia}>
                Ref: {fixEncoding(h.dscPontoReferencia)}
              </span>
            )}
          </div>

          {/* Botões de Ação Dinâmicos por Perfil */}
          <div className="flex items-center gap-1 shrink-0">
            {/* Localizar no Mapa */}
            <button 
              type="button"
              onClick={() => { onCenterMap && onCenterMap(h); }} 
              title="Localizar no Mapa" 
              className="h-6 w-6 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-md active:scale-95 transition-all flex items-center justify-center font-semibold border border-slate-600/60 shadow-sm cursor-pointer"
            >
              <LocateFixed size={12} className="text-cyan-400" />
            </button>

            {/* Botão Waze */}
            {!isCompleted && (
              <button 
                onClick={() => window.open(`https://waze.com/ul?ll=${h.numLatitude},${h.numLongitude}&navigate=yes`, '_blank')} 
                title="Navegar no Waze" 
                className="h-6 px-1.5 sm:px-2 bg-blue-600/90 hover:bg-blue-600 text-white rounded-md text-[10px] active:scale-95 transition-all flex items-center gap-1 font-semibold shadow-sm cursor-pointer"
              >
                <Navigation size={11} />
                <span className="hidden sm:inline text-[9px]">Waze</span>
              </button>
            )}

            {/* Botão Editar (Apenas Gestor/Admin) */}
            {(!isCompleted && (currentUser?.role === 'gestor' || currentUser?.role === 'admin')) && (
              <button 
                onClick={() => onEdit && onEdit(h)} 
                title="Editar Hidrante" 
                className="h-6 w-6 flex items-center justify-center bg-amber-700/90 hover:bg-amber-600 text-white rounded-md active:scale-95 transition-all shadow-sm cursor-pointer"
              >
                <Edit size={11}/>
              </button>
            )}

            {/* Botão Vistoria */}
            {!isCompleted && (
              <button 
                onClick={() => onInspect && onInspect(h)} 
                title="Cadastrar Vistoria Técnica" 
                className="h-6 px-2 text-white rounded-md active:scale-95 transition-all font-bold text-[10px] flex items-center gap-1 shadow-md cursor-pointer bg-emerald-600 hover:bg-emerald-500 shrink-0"
              >
                <Plus size={11} strokeWidth={3}/>
                <span>VISTORIA</span>
              </button>
            )}

            {/* Botão Editar Vistoria (para hidrantes já concluídos) */}
            {isCompleted && (
              <button 
                type="button"
                onClick={() => onEditInspection ? onEditInspection(h) : (onInspect && onInspect(h))} 
                title="Editar Vistoria Realizada" 
                className="h-6 px-2 text-amber-200 bg-amber-900/80 hover:bg-amber-800 border border-amber-600/50 rounded-md active:scale-95 transition-all font-bold text-[10px] flex items-center gap-1 shadow-xs cursor-pointer shrink-0"
              >
                <Edit size={11} strokeWidth={2.5}/>
                <span>Editar</span>
              </button>
            )}
            
            {/* Botão Excluir / Remover da Missão (Se Gestor/Criador) */}
            {canEditRoute && (
              <button 
                onClick={() => handleRemoveItem(h)} 
                title="Remover da Missão" 
                className="h-6 w-6 flex items-center justify-center bg-rose-950/80 text-rose-400 hover:bg-rose-800 hover:text-white border border-rose-800/40 rounded-md active:scale-95 transition-all cursor-pointer"
              >
                <X size={11}/>
              </button>
            )}
          </div>
        </div>

        {/* ALERTA DE DEFEITO (Se existir) */}
        {h.problemasHidrante && h.problemasHidrante.trim() !== '' && (
          <div className="inline-flex items-center gap-1 bg-amber-950/60 border border-amber-600/40 text-amber-300 text-[9px] font-bold px-1.5 py-0.5 rounded truncate w-fit mt-0.5">
            <AlertTriangle size={11} className="shrink-0 text-amber-400" />
            <span>{fixEncoding(sanitizeProblem(h.problemasHidrante))}</span>
          </div>
        )}
      </div>
    );
  };

  // Se nenhuma missão estiver aberta, exibe a tela de rota limpa (em branco) com indicação para a Central de Missões
  if (!currentMission) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-full bg-slate-900 p-6 text-center select-none">
        <div className="w-16 h-16 rounded-2xl bg-emerald-950/60 border border-emerald-500/40 flex items-center justify-center mb-4 shadow-xl">
          <GitMerge size={32} className="text-emerald-400" />
        </div>
        <h2 className="text-lg sm:text-xl font-extrabold text-slate-100 mb-2">
          Nenhuma Rota de Missão Aberta
        </h2>
        <p className="text-xs sm:text-sm text-slate-400 max-w-md mb-6 leading-relaxed">
          Nenhuma rota está carregada no momento. Para iniciar as vistorias em campo ou traçar o trajeto tático, acesse a <strong>Central de Missões</strong> e abra a missão desejada.
        </p>
        {onBackToManager && (
          <button
            type="button"
            onClick={onBackToManager}
            className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold rounded-xl shadow-lg shadow-emerald-950/50 transition-all active:scale-95 cursor-pointer flex items-center gap-2"
          >
            <FolderOpen size={16} />
            <span>Acessar Central de Missões</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col p-2 sm:p-3 w-full h-full bg-slate-900 relative overflow-hidden">

      {/* CABEÇALHO DA ROTA: LINHA 1 - NOME COMPLETO DA ROTA E CONTROLES */}
      <div className="flex items-center justify-between gap-2 pb-1 relative shrink-0">
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          {onBackToManager && (
            <button 
              type="button" 
              onClick={onBackToManager}
              className="text-xs px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 rounded-lg font-semibold transition-colors flex items-center gap-1 shrink-0 shadow-sm cursor-pointer"
              title="Voltar para a Central de Missões"
            >
              <span>←</span>
              <span className="hidden sm:inline">Voltar</span>
            </button>
          )}
          
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <GitMerge size={18} className="text-emerald-400 shrink-0" />
            <h2 
              className="font-extrabold text-sm sm:text-base text-slate-100 drop-shadow-sm truncate leading-tight" 
              title={currentMission?.name || "Rota de Missão"}
            >
              {currentMission?.name || "Rota de Missão"}
            </h2>
          </div>
        </div>

        {/* Controles da Rota: Ver no Mapa, Recalcular e Fechar */}
        <div className="flex items-center gap-1 shrink-0">
          {/* Botão Ver no Mapa */}
          <button 
            type="button" 
            onClick={onViewOnMap} 
            title="Ver Hidrantes da Rota no Mapa" 
            className="h-7.5 px-2.5 sm:h-8 flex items-center gap-1.5 bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-500/70 hover:border-cyan-400 text-cyan-300 text-[11px] sm:text-xs font-bold rounded-lg shadow-sm transition-all shrink-0 cursor-pointer active:scale-95"
          >
            <MapIcon size={14} className="text-cyan-400 shrink-0" />
            <span>Ver no Mapa</span>
          </button>

          {/* Botão Ergonômico de Atualização de Rota */}
          <button 
            type="button" 
            onClick={handleRecalculateRoute} 
            title="Recalcular Rota com base no GPS Atual" 
            className="h-7.5 w-7.5 sm:h-8 sm:w-8 flex items-center justify-center bg-slate-800 hover:bg-slate-700 active:scale-90 text-slate-200 hover:text-emerald-300 border border-slate-600/90 rounded-lg shadow-sm transition-all shrink-0 cursor-pointer"
          >
            <RotateCcw size={15} className={isOptimizing ? "animate-spin text-amber-400" : ""} />
          </button>

          {/* Divisor Visual de Segurança */}
          <div className="h-4.5 w-[1px] bg-slate-700/90 mx-0.5 shrink-0" />

          {/* Botão Fechar Isolado */}
          <button 
            type="button" 
            onClick={() => {
              if (window.confirm(`Deseja fechar a rota "${currentMission?.name || 'da missão'}"? Ela continuará salva na Central de Missões.`)) {
                onClose();
              }
            }} 
            className="h-7.5 w-7.5 sm:h-8 sm:w-8 flex items-center justify-center bg-slate-800/80 hover:bg-rose-950/60 border border-slate-700/70 hover:border-rose-500/50 text-slate-400 hover:text-rose-300 rounded-lg transition-all shrink-0 cursor-pointer active:scale-90" 
            title="Fechar e descarregar rota de missão"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* CABEÇALHO DA ROTA: LINHA 2 - BADGES DE EXECUÇÃO E STATUS DO TRÂNSITO/CÁLCULO */}
      <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-slate-700/80 shrink-0">
        {/* BADGE DE EXECUÇÃO */}
        <span className="bg-emerald-950/90 border border-emerald-500/80 text-emerald-300 font-mono font-bold text-[11px] sm:text-xs px-2.5 py-0.5 rounded-full shadow-md flex items-center gap-1 shrink-0" title="Hidrantes concluídos / Total">
          <span>{completedCount}/{totalCount} hidrantes</span>
          <span className="text-[10px] text-emerald-400 font-normal">({progressPercent}%)</span>
        </span>

        {/* STATUS DE CÁLCULO / TRÂNSITO */}
        {isOptimizing ? (
          <span className="flex items-center gap-1 bg-amber-950/80 border border-amber-500/60 text-amber-300 text-[10px] sm:text-xs font-bold px-2 py-0.5 rounded-full shadow animate-pulse shrink-0" title="Calculando trânsito e rotas viárias">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-ping shrink-0" />
            <span>Calculando...</span>
          </span>
        ) : (
          <span 
            className={`flex items-center gap-1 text-[10px] sm:text-xs font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
              isTrafficOptimized 
                ? 'bg-blue-950/80 border-blue-500/60 text-blue-300' 
                : 'bg-emerald-950/80 border-emerald-500/60 text-emerald-300'
            }`}
            title={isTrafficOptimized ? "Rota calculada com estimativa de trânsito viário" : "Rota pronta por proximidade instantânea"}
          >
            <span>{isTrafficOptimized ? '🚗 Sentido e Trânsito' : '⚡ Rota Pronta'}</span>
          </span>
        )}
      </div>

      {/* BARRA DE PROGRESSO VISUAL DA MISSÃO */}
      {totalCount > 0 && (
        <div className="w-full bg-slate-950 h-1.5 sm:h-2 rounded-full mb-1.5 overflow-hidden border border-slate-700/80 relative shrink-0">
          <div 
            className={`h-full transition-all duration-500 ${
              progressPercent === 100 ? 'bg-emerald-500' : 'bg-gradient-to-r from-emerald-600 to-cyan-500'
            }`}
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      )}

      {/* LISTA SCROLLÁVEL DE HIDRANTES DA ROTA (SEM TÍTULO REDUNDANTE DE FALTANTES) */}
      <div className="flex-1 overflow-y-auto mb-1.5 bg-slate-800/40 rounded-xl p-1.5 sm:p-2 border border-slate-700/80 scroll-pt-2 custom-scrollbar">
        {missionHydrants.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-3 p-6 text-center">
            <MapPin size={48} className="text-emerald-400/40 animate-pulse" />
            <p className="text-sm font-semibold text-slate-300 max-w-sm">
              {currentUser?.role === 'vistoriador'
                ? "Para cumprir a missão de vistoria do seu quartel, clique na Central de Missões"
                : "Para criar uma nova rota de missão, selecione os hidrantes no mapa ou na lista."}
            </p>
            {currentUser?.role === 'vistoriador' && onBackToManager && (
              <button
                type="button"
                onClick={onBackToManager}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl shadow-lg transition-all active:scale-95 cursor-pointer mt-1"
              >
                Ir para a Central de Missões
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {displayedPendingRoute.length > 0 && (
              <div className="flex flex-col gap-1.5">
                {displayedPendingRoute.map((h, index) => renderHydrantItem(h, index, false))}
              </div>
            )}

            {completedHydrants.length > 0 && (
              <div className="flex flex-col gap-1.5 mt-2">
                <h3 className="text-slate-400 font-bold uppercase tracking-wider text-[11px] sm:text-xs flex items-center gap-1.5 border-b border-slate-700/80 pb-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                  Concluídos na Missão ({completedHydrants.length})
                </h3>
                {completedHydrants.map((h, index) => renderHydrantItem(h, index, true))}
              </div>
            )}
            
            {pendingHydrants.length === 0 && completedHydrants.length > 0 && (
               <div className="p-4 text-center text-emerald-300 font-black bg-emerald-950/60 rounded-xl border border-emerald-500/60 mt-2 text-sm shadow-lg flex flex-col items-center gap-1 animate-fadeIn">
                 <CheckCircle2 size={32} className="text-emerald-400 animate-bounce" />
                 <span>🎉 Missão 100% Concluída!</span>
                 <span className="text-xs font-normal text-slate-300">Todos os {completedHydrants.length} hidrantes foram vistoriados com sucesso.</span>
               </div>
            )}
          </div>
        )}
      </div>

      {/* AÇÕES DO RODAPÉ (WhatsApp e Relatório) */}
      <div className={`grid ${onGenerateReport ? 'grid-cols-2' : 'grid-cols-1'} gap-2 pb-0.5 pt-1.5 border-t border-slate-700/80 relative flex-shrink-0`}>
        <button 
          onClick={handleShareWhatsApp}
          disabled={missionHydrants.length === 0}
          className="h-9 flex items-center justify-center gap-1.5 bg-[#25D366] hover:bg-[#20bd5a] disabled:opacity-50 text-white font-bold px-3 rounded-xl shadow-md active:scale-95 transition-all text-xs truncate cursor-pointer"
          title="Compartilhar Rota no WhatsApp"
        >
          <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" className="shrink-0"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a5.8 5.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/></svg>
          <span className="truncate">Compartilhar WhatsApp</span>
        </button>

        {onGenerateReport && (
          <button 
            onClick={onGenerateReport}
            disabled={missionHydrants.length === 0}
            className="h-9 flex items-center justify-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold px-3 rounded-xl shadow-md active:scale-95 transition-all text-xs truncate cursor-pointer"
            title="Gerar Relatório da Missão"
          >
            <FolderOpen size={15} className="shrink-0" />
            <span className="truncate">Relatório da Missão</span>
          </button>
        )}
      </div>

      {fullscreenPhoto && (
        <div 
          className="fixed inset-0 z-[9999] bg-black/95 flex items-center justify-center backdrop-blur-sm animate-fadeIn"
          onClick={() => setFullscreenPhoto(null)}
        >
          {/* Botão de Fechar */}
          <button 
            className="absolute top-4 right-4 z-[10000] p-2 bg-slate-900/80 hover:bg-rose-600 border border-slate-700 hover:border-rose-500 text-white rounded-full shadow-2xl transition-all"
            onClick={(e) => {
              e.stopPropagation();
              setFullscreenPhoto(null);
            }}
          >
            <X size={24} />
          </button>
          
          <div className="w-full h-full max-w-5xl max-h-screen p-2 sm:p-6" onClick={(e) => e.stopPropagation()}>
            <ProgressiveFullscreenPhoto 
              photoUrl={fullscreenPhoto} 
              placeholderContent={
                <div className="w-full h-full flex flex-col items-center justify-center text-slate-500" onClick={() => setFullscreenPhoto(null)}>
                  <MapPin size={48} className="mb-4 opacity-20" />
                  <p className="font-bold">Foto não disponível</p>
                </div>
              } 
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default MissionRoutePanel;


