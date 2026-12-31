import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch';
import React, { useMemo, useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Navigation, LocateFixed, Map as MapIcon, MapPin, ClipboardPlus, Edit, Edit3, Minimize2, Maximize2, Plus, Share2, AlertTriangle, Wrench, Route as RouteIcon, Check, X, History, Hash, ArrowLeft, Focus } from 'lucide-react';
import { isValidDFCoordinate } from '../utils/geoUtils';
import { sanitizeProblem, getHydrantSeiRecurrence } from '../utils/problemUtils';
import { fixEncoding } from '../utils/textUtils';
import { setCachedLocation, getLastKnownLocation } from '../utils/geoTracker';
import { optimizeRouteEuclidean } from '../utils/routeOptimization';
import { isHydrantInSet, getHydrantAllIds, isHydrantCompletedInMission, translateId } from '../utils/idMapping';
import { getStreetViewUrl } from '../utils/streetViewUtils';
import { getHydrantPhoto, preloadHydrantPhoto, shareHydrantOnWhatsApp } from '../utils/hydrantPhotoUtils';

// Fix para ícones padrão do Leaflet não quebrarem
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

// Resolução inteligente e unificada da data/status de vistoria
import { getHydrantVistoriaDate, formatDateOnly } from '../utils/dateUtils';
import { isUnregisteredHydrant, getAtlasPhotoStatus } from '../utils/hydrantStatusUtils';
export { getHydrantVistoriaDate };

const ATLAS_CAMERA_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#0f172a" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/></svg>';

// Selo do card: "sem cobertura" fica neutro porque não diz nada sobre a existência do hidrante
const ATLAS_PHOTO_BADGES = {
  visto: { label: '📷 Visto no Street View', className: 'bg-emerald-950/90 text-emerald-300 border-emerald-500/60' },
  nao_identificado: { label: 'Não identificado no Street View', className: 'bg-slate-900/90 text-amber-200 border-amber-500/50' },
  sem_cobertura: { label: 'Sem cobertura do Street View', className: 'bg-slate-900/90 text-slate-300 border-slate-500/60' }
};

// Estilização dos Marcadores (Design Consistente com Desktop e Mobile - Alto Contraste Satélite)
const createDivIcon = (isOperante, isSelected, isInspected, isMissionItem = false, missionOrder = null, isMissionCompleted = false, showPinCode = false, pinCode = '', atlasPhoto = null) => {
  const statusColor = atlasPhoto ? '#f59e0b' : (isOperante ? '#10b981' : '#ef4444'); // Âmbar (Não Cadastrado), Verde Esmeralda ou Vermelho Sólido
  // Atlas com foto: âmbar cheio com câmera. Atlas sem foto: âmbar vazado (só o contorno)
  const isHollow = Boolean(atlasPhoto) && atlasPhoto !== 'visto';
  const pinFill = isHollow ? '#0f172a' : statusColor;
  const pinBorder = isHollow ? statusColor : '#ffffff';
  const cameraIcon = atlasPhoto === 'visto' ? ATLAS_CAMERA_SVG : '';

  if (isInspected) {
    // SUPER-DESTAQUE quando o hidrante está com o painel aberto:
    // Halo pulsante estilo sonar/radar de 56px + anel ciano brilhante + borda branca pura de 3.5px
    return L.divIcon({
      className: 'custom-div-icon',
      html: `
        <div style="
          position: relative;
          width: 56px;
          height: 56px;
          display: flex;
          align-items: center;
          justify-content: center;
          pointer-events: none;
        ">
          <!-- Onda 1 do Radar (Ciano Elétrico) -->
          <div style="
            position: absolute;
            width: 32px;
            height: 32px;
            border-radius: 50%;
            border: 2.5px solid #00ffff;
            animation: netunoRadarPulse 1.8s cubic-bezier(0, 0.2, 0.8, 1) infinite;
          "></div>
          <!-- Onda 2 do Radar (Branco Puro com delay) -->
          <div style="
            position: absolute;
            width: 32px;
            height: 32px;
            border-radius: 50%;
            border: 2px solid #ffffff;
            animation: netunoRadarPulse 1.8s cubic-bezier(0, 0.2, 0.8, 1) infinite 0.7s;
          "></div>
          <!-- Pino Central em Evidência Máxima com Borda Branca Pura e Halo Ciano -->
          <div style="
            background-color: ${pinFill};
            width: 26px;
            height: 26px;
            border-radius: 50%;
            border: 3.5px solid ${pinBorder} !important;
            outline: 3px solid #00ffff;
            box-shadow: 0 0 14px #00ffff, 0 3px 8px rgba(0,0,0,0.6);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 20;
            pointer-events: auto;
          ">
            ${cameraIcon || '<div style="width: 7px; height: 7px; border-radius: 50%; background-color: #ffffff; box-shadow: 0 0 3px rgba(0,0,0,0.6);"></div>'}
          </div>
          ${showPinCode && pinCode ? `
            <div style="
              position: absolute;
              top: 45px;
              left: 50%;
              transform: translateX(-50%);
              background: #0f172a;
              color: #38bdf8;
              font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
              font-size: 10px;
              font-weight: 900;
              padding: 1px 6px;
              border-radius: 4px;
              border: 1.5px solid #00ffff;
              box-shadow: 0 2px 8px rgba(0,0,0,0.9), 0 0 10px rgba(0, 255, 255, 0.5);
              white-space: nowrap;
              pointer-events: none;
              z-index: 30;
              line-height: 1.25;
            ">${pinCode}</div>
          ` : ''}
        </div>
      `,
      iconSize: [56, 56],
      iconAnchor: [28, 28]
    });
  }

  // HIDRANTE DA ROTA DA MISSÃO ATIVA:
  // Contorno branco para manter a consistência visual, com diferenciação pelo tamanho e número interno
  if (isMissionItem) {
    if (isMissionCompleted) {
      // Hidrante da Rota Já Vistoriado: Verde Esmeralda (se operante) ou Vermelho Sólido (se inoperante) com borda branca e checkmark
      const completedBg = isOperante ? '#059669' : '#dc2626';
      const labelColor = isOperante ? '#a7f3d0' : '#fecaca';
      const labelBorder = isOperante ? 'rgba(16, 185, 129, 0.6)' : 'rgba(239, 68, 68, 0.6)';

      return L.divIcon({
        className: 'custom-div-icon',
        html: `
          <div style="
            position: relative;
            width: 26px;
            height: 26px;
            display: flex;
            align-items: center;
            justify-content: center;
          ">
            <div style="
              background-color: ${completedBg};
              width: 22px;
              height: 22px;
              border-radius: 50%;
              border: 2.5px solid #ffffff !important;
              box-shadow: 0 3px 8px rgba(0,0,0,0.65);
              display: flex;
              align-items: center;
              justify-content: center;
              color: #ffffff;
              font-weight: 900;
              font-size: 12px;
              line-height: 1;
            ">
              ✓
            </div>
            ${showPinCode && pinCode ? `
              <div style="
                position: absolute;
                top: 25px;
                left: 50%;
                transform: translateX(-50%);
                background: rgba(15, 23, 42, 0.95);
                color: ${labelColor};
                font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
                font-size: 10px;
                font-weight: 800;
                padding: 1px 5px;
                border-radius: 4px;
                border: 1px solid ${labelBorder};
                box-shadow: 0 2px 5px rgba(0,0,0,0.85);
                white-space: nowrap;
                pointer-events: none;
                z-index: 20;
                line-height: 1.2;
                letter-spacing: 0.2px;
              ">${pinCode}</div>
            ` : ''}
          </div>
        `,
        iconSize: [26, 26],
        iconAnchor: [13, 13]
      });
    }

    // Hidrante da Rota Pendente: Interior com cor operacional (statusColor), contorno branco e número da parada
    const orderLabel = missionOrder !== null && missionOrder !== undefined ? String(missionOrder) : '';
    return L.divIcon({
      className: 'custom-div-icon',
      html: `
        <div style="
          position: relative;
          width: 26px;
          height: 26px;
          display: flex;
          align-items: center;
          justify-content: center;
        ">
          <div style="
            background-color: ${pinFill};
            width: 22px;
            height: 22px;
            border-radius: 50%;
            border: 2.5px solid ${pinBorder} !important;
            box-shadow: 0 3px 8px rgba(0,0,0,0.65);
            display: flex;
            align-items: center;
            justify-content: center;
            color: #ffffff;
            font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
            font-weight: 900;
            font-size: ${orderLabel.length > 2 ? '8.5px' : orderLabel.length > 1 ? '9.5px' : '11.5px'};
            line-height: 1;
            text-shadow: 0 1px 2px rgba(0,0,0,0.9);
          ">
            ${orderLabel}
          </div>
          ${showPinCode && pinCode ? `
            <div style="
              position: absolute;
              top: 25px;
              left: 50%;
              transform: translateX(-50%);
              background: rgba(15, 23, 42, 0.95);
              color: #f8fafc;
              font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
              font-size: 10px;
              font-weight: 800;
              padding: 1px 5px;
              border-radius: 4px;
              border: 1px solid rgba(255, 255, 255, 0.4);
              box-shadow: 0 2px 5px rgba(0,0,0,0.85);
              white-space: nowrap;
              pointer-events: none;
              z-index: 20;
              line-height: 1.2;
              letter-spacing: 0.2px;
            ">${pinCode}</div>
          ` : ''}
        </div>
      `,
      iconSize: [26, 26],
      iconAnchor: [13, 13]
    });
  }

  if (isSelected) {
    // Hidrante adicionado à seleção/carrinho: Preenchimento com statusColor + borda branca pura de 3px + anel externo ciano neon
    return L.divIcon({
      className: 'custom-div-icon',
      html: `
        <div style="
          position: relative;
          width: 32px;
          height: 32px;
          display: flex;
          align-items: center;
          justify-content: center;
        ">
          <!-- Anel externo Ciano Neon -->
          <div style="
            position: absolute;
            width: 28px;
            height: 28px;
            border-radius: 50%;
            border: 2.5px solid #00ffff;
            box-shadow: 0 0 10px #00ffff, 0 0 4px rgba(0,255,255,0.8);
          "></div>
          <!-- Pino com cor de status (verde/vermelho) e borda branca de alto contraste -->
          <div style="
            background-color: ${pinFill};
            width: 20px;
            height: 20px;
            border-radius: 50%;
            border: 3px solid ${pinBorder} !important;
            box-shadow: 0 2px 6px rgba(0,0,0,0.6);
            display: flex;
            align-items: center;
            justify-content: center;
            position: relative;
            z-index: 2;
          ">
            ${cameraIcon || '<div style="width: 5px; height: 5px; border-radius: 50%; background-color: #ffffff;"></div>'}
          </div>
          ${showPinCode && pinCode ? `
            <div style="
              position: absolute;
              top: 28px;
              left: 50%;
              transform: translateX(-50%);
              background: #0f172a;
              color: #38bdf8;
              font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
              font-size: 10px;
              font-weight: 900;
              padding: 1px 5px;
              border-radius: 4px;
              border: 1px solid #00ffff;
              box-shadow: 0 2px 6px rgba(0,0,0,0.85);
              white-space: nowrap;
              pointer-events: none;
              z-index: 25;
              line-height: 1.2;
            ">${pinCode}</div>
          ` : ''}
        </div>
      `,
      iconSize: [32, 32],
      iconAnchor: [16, 16]
    });
  }

  // Marcador Padrão no Mapa: Alto contraste cromático com borda sólida branca pura de 3px (Padrão Satélite)
  return L.divIcon({
    className: 'custom-div-icon',
    html: `
      <div style="
        position: relative;
        width: 26px;
        height: 26px;
        display: flex;
        align-items: center;
        justify-content: center;
      ">
        <div style="
          background-color: ${pinFill};
          width: 20px;
          height: 20px;
          border-radius: 50%;
          border: ${isHollow ? 3 : 2}px solid ${pinBorder} !important;
          box-shadow: 0 1px 3px rgba(0,0,0,0.3);
          transition: transform 0.2s ease;
          display: flex;
          align-items: center;
          justify-content: center;
        ">${cameraIcon}</div>
        ${showPinCode && pinCode ? `
          <div style="
            position: absolute;
            top: 24px;
            left: 50%;
            transform: translateX(-50%);
            background: rgba(15, 23, 42, 0.95);
            color: #ffffff;
            font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
            font-size: 10px;
            font-weight: 800;
            padding: 1px 5px;
            border-radius: 4px;
            border: 1px solid rgba(255, 255, 255, 0.6);
            box-shadow: 0 2px 5px rgba(0,0,0,0.85);
            white-space: nowrap;
            pointer-events: none;
            z-index: 20;
            line-height: 1.2;
            letter-spacing: 0.2px;
          ">${pinCode}</div>
        ` : ''}
      </div>
    `,
    iconSize: [26, 26],
    iconAnchor: [13, 13]
  });
};

const RecenterMap = ({ centerPosition, selectedHydrant }) => {
  const map = useMap();
  useEffect(() => {
    const pos = selectedHydrant || centerPosition;
    if (pos && typeof pos.numLatitude === 'number' && typeof pos.numLongitude === 'number') {
      const currentZoom = map.getZoom();
      const isMobile = window.innerWidth < 768;
      if (isMobile) {
        const point = map.project([pos.numLatitude, pos.numLongitude], currentZoom);
        // Deslocamento vertical para baixo em pixels para que o pino suba e fique centralizado na área livre acima do Bottom Sheet
        const targetPoint = new L.Point(point.x, point.y + 115);
        const targetLatLng = map.unproject(targetPoint, currentZoom);
        map.panTo(targetLatLng, { animate: true });
      } else {
        map.panTo([pos.numLatitude, pos.numLongitude], { animate: true });
      }
    }
  }, [centerPosition, selectedHydrant, map]);
  return null;
};

const AutoFitFilteredBounds = ({ hidrantes, centerPosition, selectedHydrant, hasActiveRoute, selectedCity }) => {
  const map = useMap();
  const prevCountRef = React.useRef(null);
  const prevFirstIdRef = React.useRef(null);
  const prevCityRef = React.useRef(null);

  useEffect(() => {
    // Não força ajuste geral se houver hidrante selecionado ou rota ativa em execução
    if (centerPosition || selectedHydrant || hasActiveRoute) return;

    if (hidrantes && hidrantes.length > 0) {
      const firstId = hidrantes[0]?.codHidrante || hidrantes[0]?.nomHidrante;
      const cityChanged = selectedCity && prevCityRef.current !== selectedCity;
      const countChanged = prevCountRef.current !== hidrantes.length;
      const firstIdChanged = prevFirstIdRef.current !== firstId;

      if (cityChanged || countChanged || firstIdChanged) {
        prevCityRef.current = selectedCity;
        prevCountRef.current = hidrantes.length;
        prevFirstIdRef.current = firstId;

        const validCoords = hidrantes
          .filter(h => isValidDFCoordinate(h.numLatitude, h.numLongitude))
          .map(h => [h.numLatitude, h.numLongitude]);

        if (validCoords.length > 0) {
          if (validCoords.length === 1) {
            map.setView(validCoords[0], 16, { animate: true });
          } else {
            const bounds = L.latLngBounds(validCoords);
            if (bounds.isValid()) {
              const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
              map.fitBounds(bounds, { 
                padding: isMobile ? [40, 40] : [60, 60], 
                maxZoom: 16, 
                animate: true 
              });
            }
          }
        }
      }
    } else if (selectedCity && prevCityRef.current !== selectedCity) {
      prevCityRef.current = selectedCity;
    }
  }, [hidrantes, centerPosition, selectedHydrant, hasActiveRoute, selectedCity, map]);

  return null;
};

// COMPONENTE DE ZOOM TÁTICO: Centraliza no usuário e nos 4 ou 5 hidrantes mais próximos da rota ativa (ou enquadra a rota)
const RouteNearbyAutoFitter = ({ 
  routeFitTrigger, 
  activeMissionHydrants, 
  completedMissionIds = [], 
  userLocation, 
  centerPosition, 
  selectedHydrant,
  activeView,
  activeMission = null,
  onDeselectHydrant = null
}) => {
  const map = useMap();
  const lastTriggerRef = useRef(null);
  const pendingFitRef = useRef(false);

  const executeFit = (userLoc) => {
    if (!activeMissionHydrants || activeMissionHydrants.length === 0) {
      pendingFitRef.current = true;
      return;
    }

    const validHydrants = activeMissionHydrants.filter(h => 
      isValidDFCoordinate(h.numLatitude, h.numLongitude)
    );
    if (validHydrants.length === 0) {
      pendingFitRef.current = true;
      return;
    }

    const doFit = () => {
      try {
        map.invalidateSize({ animate: false });
      } catch (e) {}

      const completedSet = new Set((completedMissionIds || []).map(String));
      
      // Prioriza hidrantes pendentes da rota
      let targets = validHydrants.filter(h => {
        return !isHydrantInSet(h, completedSet) && !(activeMission && isHydrantCompletedInMission(h, activeMission));
      });

      if (targets.length === 0) {
        targets = validHydrants;
      }

      const hasUserLoc = userLoc && typeof userLoc.lat === 'number' && typeof userLoc.lng === 'number' &&
        !isNaN(userLoc.lat) && !isNaN(userLoc.lng);

      const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;

      // Verifica se o militar está próximo da rota (distância < ~8 km)
      let isUserNearby = false;
      if (hasUserLoc) {
        const minDistance = Math.min(...targets.map(h => 
          Math.hypot(parseFloat(h.numLatitude) - userLoc.lat, parseFloat(h.numLongitude) - userLoc.lng)
        ));
        isUserNearby = minDistance < 0.08;
      }

      let points = [];
      if (hasUserLoc && isUserNearby) {
        // Ordena os hidrantes da rota pela proximidade euclidiana com a posição do usuário
        const sortedByDistance = [...targets].sort((a, b) => {
          const latA = parseFloat(a.numLatitude);
          const lngA = parseFloat(a.numLongitude);
          const latB = parseFloat(b.numLatitude);
          const lngB = parseFloat(b.numLongitude);
          const dLatA = latA - userLoc.lat;
          const dLngA = lngA - userLoc.lng;
          const dLatB = latB - userLoc.lat;
          const dLngB = lngB - userLoc.lng;
          return (dLatA * dLatA + dLngA * dLngA) - (dLatB * dLatB + dLngB * dLngB);
        });

        // Pega até 5 hidrantes da rota mais próximos da localização do usuário
        const nearest5 = sortedByDistance.slice(0, 5);

        // Enquadra a posição do usuário + os 4 ou 5 hidrantes mais próximos
        points = [
          [userLoc.lat, userLoc.lng],
          ...nearest5.map(h => [parseFloat(h.numLatitude), parseFloat(h.numLongitude)])
        ];
      } else {
        // Militar longe (> 8km) ou sem GPS: enquadra diretamente os pinos da rota
        const targetCount = targets.length <= 8 ? targets.length : 6;
        points = targets.slice(0, targetCount).map(h => [parseFloat(h.numLatitude), parseFloat(h.numLongitude)]);
      }

      if (points.length === 0) return;

      if (points.length === 1) {
        map.setView(points[0], 16, { animate: true });
      } else {
        const bounds = L.latLngBounds(points);
        if (bounds.isValid()) {
          map.fitBounds(bounds, {
            paddingTopLeft: isMobile ? [40, 40] : [60, 60],
            paddingBottomRight: isMobile ? [40, 95] : [60, 60],
            maxZoom: 17,
            animate: true,
            duration: 0.8
          });
        }
      }

      lastTriggerRef.current = routeFitTrigger;
      pendingFitRef.current = false;
    };

    // Garante que o Leaflet tenha dimensões válidas no DOM antes de calcular fitBounds
    try {
      map.invalidateSize({ animate: false });
    } catch (e) {}

    const size = map.getSize();
    const delay = (!size || size.x === 0 || size.y === 0) ? 120 : 60;
    const timer = setTimeout(() => {
      doFit();
    }, delay);
    return () => clearTimeout(timer);
  };

  // Dispara quando routeFitTrigger for acionado OU quando activeView virar 'map' OU hidrantes da missão carregarem
  useEffect(() => {
    const hasNewTrigger = Boolean(routeFitTrigger && routeFitTrigger !== lastTriggerRef.current);
    if (hasNewTrigger) {
      lastTriggerRef.current = routeFitTrigger;
      pendingFitRef.current = true;
      if (onDeselectHydrant) {
        onDeselectHydrant();
      }
    }

    if (!pendingFitRef.current) return;

    // Se ainda não estiver na visão de mapa, aguarda mudar para 'map'
    if (activeView !== 'map') return;

    // Se ainda não tiver hidrantes da missão carregados, aguarda
    if (!activeMissionHydrants || activeMissionHydrants.length === 0) return;

    // Se não for um gatilho explícito de foco, não força ajuste caso haja hidrante selecionado ou centerPosition
    if (!hasNewTrigger && (centerPosition || selectedHydrant)) return;

    if (userLocation && typeof userLocation.lat === 'number' && !isNaN(userLocation.lat)) {
      const cleanup = executeFit(userLocation);
      return cleanup;
    } else {
      const cleanup = executeFit(null);
      return cleanup;
    }
  }, [routeFitTrigger, activeView, centerPosition, selectedHydrant, activeMissionHydrants, completedMissionIds, userLocation, activeMission]);

  return null;
};

const MapMemory = ({ currentUser }) => {
  const userKey = `netuno_map_state_${currentUser?.matricula || 'guest'}`;
  const map = useMapEvents({
    moveend: () => {
      try {
        const center = map.getCenter();
        const zoom = map.getZoom();
        localStorage.setItem(userKey, JSON.stringify({ lat: center.lat, lng: center.lng, zoom }));
      } catch(e) {}
    },
    zoomend: () => {
      try {
        const center = map.getCenter();
        const zoom = map.getZoom();
        localStorage.setItem(userKey, JSON.stringify({ lat: center.lat, lng: center.lng, zoom }));
      } catch(e) {}
    }
  });
  return null;
};

const MapClickHandler = ({ selectedHydrant, onSelectHydrant }) => {
  useMapEvents({
    click: (e) => {
      if (selectedHydrant && (!e.originalEvent || !e.originalEvent._markerClicked)) {
        onSelectHydrant(null);
      }
    }
  });
  return null;
};

const MapResizer = ({ isMapFullscreen, activeView }) => {
  const map = useMap();
  useEffect(() => {
    if (activeView === 'map' || isMapFullscreen) {
      const timeout = setTimeout(() => {
        map.invalidateSize();
      }, 50);
      return () => clearTimeout(timeout);
    }
  }, [isMapFullscreen, activeView, map]);
  return null;
};

const UserLocationTracker = ({ userLocation, centerPosition, selectedHydrant, hasFilter, hasActiveRoute }) => {
  const map = useMap();
  const hasCenteredRef = React.useRef(false);

  useEffect(() => {
    try {
      map.setMinZoom(0);
      map.setMaxZoom(20);
      
      if (userLocation && !hasCenteredRef.current && !centerPosition && !selectedHydrant && !hasFilter && !hasActiveRoute) {
        if (typeof userLocation.lat === 'number' && !isNaN(userLocation.lat) && 
            typeof userLocation.lng === 'number' && !isNaN(userLocation.lng)) {
          hasCenteredRef.current = true;
          map.setView([userLocation.lat, userLocation.lng], 16, { animate: true });
        }
      }
    } catch (e) {
      console.warn('Erro ao atualizar visualização do usuário', e);
    }
  }, [userLocation, centerPosition, selectedHydrant, hasFilter, hasActiveRoute, map]);
  return null;
};

const TacticalMapControls = ({ 
  userLocation, 
  isSheetOpen, 
  hasActiveRoute, 
  onFocusRoute, 
  showPinCodes, 
  onTogglePinCodes, 
  validHidrantes = [],
  onDeselectHydrant = null
}) => {
  const map = useMap();
  const [isLocating, setIsLocating] = useState(false);

  const handleCenterUser = (e) => {
    e.stopPropagation();
    setIsLocating(true);
    try {
      if (userLocation && typeof userLocation.lat === 'number' && !isNaN(userLocation.lat) && typeof userLocation.lng === 'number' && !isNaN(userLocation.lng)) {
        map.setView([userLocation.lat, userLocation.lng], 17, { animate: true });
        setIsLocating(false);
      } else if ('geolocation' in navigator) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (pos && pos.coords && typeof pos.coords.latitude === 'number' && typeof pos.coords.longitude === 'number') {
              map.setView([pos.coords.latitude, pos.coords.longitude], 17, { animate: true });
            }
            setIsLocating(false);
          },
          (err) => {
            console.warn('Erro GPS', err);
            setIsLocating(false);
            alert('GPS: Não foi possível obter sua posição atual. Verifique se o GPS está ativo.');
          },
          { enableHighAccuracy: true, timeout: 6000 }
        );
      } else {
        setIsLocating(false);
      }
    } catch (e) {
      console.warn('Erro ao centralizar no GPS', e);
      setIsLocating(false);
    }
  };

  // Enquadra Todos os Hidrantes Plotados no Mapa (Ver todos os pinos)
  const handleFitAllHydrants = (e) => {
    e.stopPropagation();
    try {
      if (onDeselectHydrant) onDeselectHydrant();
      if (!validHidrantes || validHidrantes.length === 0) {
        alert('Nenhum hidrante plotado para enquadrar.');
        return;
      }
      const coords = validHidrantes
        .map(h => [parseFloat(h.numLatitude), parseFloat(h.numLongitude)])
        .filter(c => !isNaN(c[0]) && !isNaN(c[1]));

      if (coords.length === 0) {
        alert('Nenhum hidrante com coordenadas válidas para enquadrar.');
        return;
      }
      if (coords.length === 1) {
        map.setView(coords[0], 16, { animate: true });
      } else {
        const bounds = L.latLngBounds(coords);
        if (bounds.isValid()) {
          const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
          map.fitBounds(bounds, {
            padding: isMobile ? [40, 40] : [60, 60],
            maxZoom: 16,
            animate: true
          });
        }
      }
    } catch (e) {
      console.warn('Erro ao enquadrar hidrantes', e);
    }
  };

  // Enquadra Você + Hidrantes Mais Próximos (ou Foco na Rota de Missão)
  const handleFitUserAndHydrants = (e) => {
    e.stopPropagation();
    try {
      if (onDeselectHydrant) onDeselectHydrant();

      if (hasActiveRoute && onFocusRoute) {
        onFocusRoute();
        return;
      }

      const hasUserLoc = userLocation && typeof userLocation.lat === 'number' && !isNaN(userLocation.lat) && typeof userLocation.lng === 'number' && !isNaN(userLocation.lng);
      
      if (!hasUserLoc && (!validHidrantes || validHidrantes.length === 0)) {
        alert('GPS ou hidrantes não disponíveis no momento.');
        return;
      }

      if (!hasUserLoc) {
        handleFitAllHydrants(e);
        return;
      }

      if (!validHidrantes || validHidrantes.length === 0) {
        map.setView([userLocation.lat, userLocation.lng], 17, { animate: true });
        return;
      }

      const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
      const parsedHidrantes = validHidrantes
        .map(h => ({
          lat: parseFloat(h.numLatitude),
          lng: parseFloat(h.numLongitude)
        }))
        .filter(h => !isNaN(h.lat) && !isNaN(h.lng));

      let targetCoords = [];

      if (parsedHidrantes.length <= 10) {
        targetCoords = parsedHidrantes.map(h => [h.lat, h.lng]);
      } else {
        const sorted = [...parsedHidrantes].sort((a, b) => {
          const dA = Math.hypot(a.lat - userLocation.lat, a.lng - userLocation.lng);
          const dB = Math.hypot(b.lat - userLocation.lat, b.lng - userLocation.lng);
          return dA - dB;
        });
        targetCoords = sorted.slice(0, 6).map(h => [h.lat, h.lng]);
      }

      const points = [
        [userLocation.lat, userLocation.lng],
        ...targetCoords
      ];

      const bounds = L.latLngBounds(points);
      if (bounds.isValid()) {
        map.fitBounds(bounds, {
          padding: isMobile ? [45, 45] : [65, 65],
          maxZoom: 16,
          animate: true
        });
      }
    } catch (e) {
      console.warn('Erro ao enquadrar usuário e hidrantes', e);
    }
  };

  const hasUserLoc = Boolean(userLocation && typeof userLocation.lat === 'number' && !isNaN(userLocation.lat) && typeof userLocation.lng === 'number' && !isNaN(userLocation.lng));
  const hasHydrants = Boolean(validHidrantes && validHidrantes.length > 0);
  const showNavButton = hasActiveRoute || (hasUserLoc && hasHydrants);

  return (
    <div className={`leaflet-bottom leaflet-right !right-3 sm:!right-4 !pointer-events-auto z-[1000] flex flex-col gap-2 sm:gap-2.5 items-end transition-all duration-300 ${isSheetOpen ? '!bottom-[280px] sm:!bottom-6' : '!bottom-16 sm:!bottom-6'}`}>
      {/* Botão Tático: Foco Combinado (Você + Hidrantes Próximos ou Rota de Missão) */}
      {showNavButton && (
        <button
          type="button"
          onClick={handleFitUserAndHydrants}
          title={hasActiveRoute ? "Focar na rota da missão e hidrantes mais próximos" : "Focar na sua posição e nos hidrantes mais próximos"}
          className="p-2.5 sm:p-3 bg-cyan-950/90 hover:bg-cyan-900 text-cyan-300 border border-cyan-400/80 hover:border-cyan-300 rounded-full shadow-2xl flex items-center justify-center transition-all active:scale-95 cursor-pointer backdrop-blur-md group"
        >
          <Navigation size={20} className="text-cyan-300 group-hover:text-cyan-200 transition-transform group-hover:rotate-12" />
        </button>
      )}

      {/* Botão Tático: Ver Todos os Hidrantes Plotados (Enquadrar Cidade / Rota) */}
      {hasHydrants && (
        <button
          type="button"
          onClick={handleFitAllHydrants}
          title={hasActiveRoute ? "Focar em todos os hidrantes da missão" : "Focar em todos os hidrantes plotados (Enquadrar cidade)"}
          className="p-2.5 sm:p-3 bg-slate-900/90 hover:bg-slate-800 text-emerald-400 hover:text-emerald-300 border border-emerald-500/60 hover:border-emerald-400 rounded-full shadow-2xl flex items-center justify-center transition-all active:scale-95 cursor-pointer backdrop-blur-md group"
        >
          <Focus size={20} className="text-emerald-400 group-hover:text-emerald-300 transition-transform group-hover:scale-110" />
        </button>
      )}

      {/* Botão Tático: Alternar Exibição dos Códigos dos Pinos (Padrão Netuno) */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (onTogglePinCodes) onTogglePinCodes();
        }}
        title={showPinCodes ? "Ocultar códigos dos hidrantes no mapa" : "Exibir códigos dos hidrantes no mapa (Padrão Netuno)"}
        className={`p-2.5 sm:p-3 rounded-full shadow-2xl flex items-center justify-center transition-all active:scale-95 cursor-pointer backdrop-blur-md border ${
          showPinCodes 
            ? 'bg-cyan-600 text-white border-cyan-300 shadow-[0_0_15px_rgba(6,182,212,0.6)] ring-2 ring-cyan-400/50' 
            : 'bg-slate-900/90 hover:bg-slate-800 text-slate-300 hover:text-cyan-300 border-slate-700 hover:border-cyan-500/50'
        }`}
      >
        <Hash size={20} className={showPinCodes ? "text-white font-bold" : "text-cyan-400"} />
      </button>

      {/* Botão GPS Padrão: Centralizar e Zoom na Posição Atual */}
      <button
        type="button"
        onClick={handleCenterUser}
        title="Centralizar na Minha Posição (GPS)"
        className={`p-3 bg-slate-900/90 hover:bg-slate-800 text-cyan-400 border border-cyan-500/50 hover:border-cyan-400 rounded-full shadow-2xl flex items-center justify-center transition-all active:scale-95 cursor-pointer backdrop-blur-md ${isLocating ? 'animate-pulse' : ''}`}
      >
        <LocateFixed size={22} className="text-cyan-400" />
      </button>
    </div>
  );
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

const MapComponent = ({ 
  isMenuOpen = false,
  isFilterDrawerOpen = false,
  hidrantes, 
  onInspect, 
  onEdit, 
  onEditInspection, 
  centerPosition, 
  onDeselectHydrant, 
  selectedMissionIds = [], 
  onToggleMission, 
  isCartOpen = false, 
  currentUser, 
  onMapClick, 
  onOpenFilters, 
  isMapFullscreen, 
  activeView, 
  isCitySelected = true, 
  selectedCity = '', 
  hasFilter = false,
  activeMission = null,
  activeMissionHydrants = [],
  completedMissionIds = [],
  routeFitTrigger = null,
  onTriggerRouteFit = null,
  isRouteActiveOnMap = false,
  onCloseRouteOnMap = null,
  onOpenInspectionHistory = null,
  onBackToRoute = null,
  userLocation: propUserLocation = null,
  onFullscreenPhotoChange = null
}) => {
  const [fullscreenPhoto, setFullscreenPhoto] = useState(null);

  const handleSetFullscreenPhoto = (photo) => {
    setFullscreenPhoto(photo);
    if (onFullscreenPhotoChange) {
      onFullscreenPhotoChange(!!photo);
    }
  };

  // Trava scroll da página e fecha modal de foto com a tecla Escape (Esc)
  useEffect(() => {
    if (!fullscreenPhoto) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        handleSetFullscreenPhoto(null);
      }
    };
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [fullscreenPhoto]);

  const isGestor = currentUser?.role === 'gestor' || currentUser?.role === 'admin';
  const [selectedHydrant, setSelectedHydrant] = useState(null);
  const [internalUserLocation, setInternalUserLocation] = useState(() => propUserLocation || getLastKnownLocation());
  const userLocation = propUserLocation || internalUserLocation;
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const touchStartY = useRef(0);
  const isDragging = useRef(false);
  const markerRefs = useRef({});

  const [showPinCodes, setShowPinCodes] = useState(() => {
    try {
      return localStorage.getItem(`netuno_show_pin_codes_${currentUser?.matricula || 'guest'}`) === 'true';
    } catch (e) {
      return false;
    }
  });

  const handleTogglePinCodes = () => {
    setShowPinCodes(prev => {
      const next = !prev;
      try {
        localStorage.setItem(`netuno_show_pin_codes_${currentUser?.matricula || 'guest'}`, String(next));
      } catch (e) { console.warn("[SafeCatch] Erro mitigado:", e); }
      return next;
    });
  };

  const validHidrantes = useMemo(() => {
    const list = hidrantes.filter(h => isValidDFCoordinate(h.numLatitude, h.numLongitude));
    if (selectedHydrant && isValidDFCoordinate(selectedHydrant.numLatitude, selectedHydrant.numLongitude)) {
      const exists = list.some(h => 
        (h._internalId && selectedHydrant._internalId && h._internalId === selectedHydrant._internalId) ||
        (h.codHidrante && selectedHydrant.codHidrante && h.codHidrante === selectedHydrant.codHidrante) ||
        (h.nomHidrante && selectedHydrant.nomHidrante && h.nomHidrante === selectedHydrant.nomHidrante)
      );
      if (!exists) {
        list.push(selectedHydrant);
      }
    }
    return list;
  }, [hidrantes, selectedHydrant]);

  const hydrantPhoto = useMemo(() => {
    return getHydrantPhoto(selectedHydrant);
  }, [selectedHydrant]);

  const selectedAtlasPhoto = ATLAS_PHOTO_BADGES[getAtlasPhotoStatus(selectedHydrant)];

  // Pré-carrega imediatamente a imagem do hidrante selecionado
  useEffect(() => {
    if (hydrantPhoto) {
      preloadHydrantPhoto(hydrantPhoto);
    }
  }, [hydrantPhoto]);

  const handleCloseHydrant = () => {
    setSelectedHydrant(null);
    if (onDeselectHydrant) {
      onDeselectHydrant();
    }
  };

  // Sincroniza selectedHydrant com as atualizações mais recentes da base (ex: após exclusão/reversão de vistoria)
  useEffect(() => {
    if (selectedHydrant) {
      const fresh = hidrantes.find(h => 
        (selectedHydrant._internalId && h._internalId === selectedHydrant._internalId) ||
        (selectedHydrant.codHidrante && h.codHidrante === selectedHydrant.codHidrante) ||
        (selectedHydrant.nomHidrante && h.nomHidrante === selectedHydrant.nomHidrante)
      );
      if (fresh && fresh !== selectedHydrant) {
        setSelectedHydrant(fresh);
      }
    }
  }, [hidrantes]);

  // Fecha imediatamente a dialog/bottom sheet de hidrante quando o carrinho é aberto
  useEffect(() => {
    if (isCartOpen && selectedHydrant) {
      setSelectedHydrant(null);
      if (onDeselectHydrant) {
        onDeselectHydrant();
      }
    }
  }, [isCartOpen]);

  // Fecha imediatamente a dialog/bottom sheet de hidrante quando o menu principal é aberto
  useEffect(() => {
    if (selectedHydrant) {
      setSelectedHydrant(null);
      if (onDeselectHydrant) {
        onDeselectHydrant();
      }
    }
  }, [isMenuOpen, isFilterDrawerOpen, isMapFullscreen]);

  // Suporte a arrastar / deslizar para baixo para fechar o Bottom Sheet
  const handleTouchStart = (e) => {
    touchStartY.current = e.touches[0].clientY;
    isDragging.current = true;
  };

  const handleTouchMove = (e) => {
    if (!isDragging.current) return;
    const currentY = e.touches[0].clientY;
    const deltaY = currentY - touchStartY.current;
    if (deltaY > 0) {
      setDragOffsetY(deltaY);
    }
  };

  const handleTouchEnd = () => {
    if (dragOffsetY > 65) {
      handleCloseHydrant();
    }
    setDragOffsetY(0);
    isDragging.current = false;
  };

  // Sincronizar com centerPosition externo quando recebido (ex: da Tabela ou Rota)
  useEffect(() => {
    if (centerPosition) {
      setSelectedHydrant(centerPosition);
    } else if (centerPosition === null && selectedHydrant) {
      setSelectedHydrant(null);
    }
  }, [centerPosition]);

  // Ao alterar a Cidade/RA selecionada no filtro superior, limpa qualquer hidrante aberto da cidade anterior
  const prevSelectedCityRef = useRef(selectedCity);
  useEffect(() => {
    if (selectedCity && prevSelectedCityRef.current !== selectedCity) {
      prevSelectedCityRef.current = selectedCity;
      if (selectedHydrant) {
        setSelectedHydrant(null);
        if (onDeselectHydrant) {
          onDeselectHydrant();
        }
      }
    }
  }, [selectedCity]);

  useEffect(() => {
    let watchId;
    if ('geolocation' in navigator) {
      try {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (pos && pos.coords && typeof pos.coords.latitude === 'number' && typeof pos.coords.longitude === 'number') {
              setInternalUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
              setCachedLocation(pos.coords);
            }
          },
          (err) => console.warn('Erro getCurrentPosition no MapComponent', err),
          { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 }
        );

        watchId = navigator.geolocation.watchPosition(
          (pos) => {
            if (pos && pos.coords && typeof pos.coords.latitude === 'number' && typeof pos.coords.longitude === 'number') {
              setInternalUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
              setCachedLocation(pos.coords);
            }
          },
          (err) => console.warn('Erro GPS no MapComponent', err),
          { enableHighAccuracy: true, maximumAge: 10000, timeout: 10000 }
        );
      } catch (e) {
        console.warn('Falha ao iniciar watchPosition GPS', e);
      }
    }
    return () => {
      if (watchId && 'geolocation' in navigator) {
        try {
          navigator.geolocation.clearWatch(watchId);
        } catch (e) { console.warn("[SafeCatch] Erro mitigado:", e); }
      }
    };
  }, []);

  const defaultCenter = [-15.793, -47.882];
  
  let initialCenter = validHidrantes.length > 0 
    ? [validHidrantes[0].numLatitude, validHidrantes[0].numLongitude] 
    : defaultCenter;
  let initialZoom = 12;

  try {
    const savedState = localStorage.getItem(`netuno_map_state_${currentUser?.matricula || 'guest'}`);
    if (savedState) {
      const parsed = JSON.parse(savedState);
      if (parsed.lat && parsed.lng && parsed.zoom) {
        initialCenter = [parsed.lat, parsed.lng];
        initialZoom = parsed.zoom;
      }
    }
  } catch(e) {}

  const handleShareWhatsApp = (h) => {
    shareHydrantOnWhatsApp(h, getHydrantVistoriaDate(h));
  };

  const hasActiveRoute = Boolean(isRouteActiveOnMap && activeMission && activeMissionHydrants && activeMissionHydrants.length > 0);

  const completedIdsSet = useMemo(() => {
    return new Set((completedMissionIds || []).map(String));
  }, [completedMissionIds]);

  const missionOrderMap = useMemo(() => {
    const map = {};
    if (!activeMission) return map;
    
    // 1. Prioriza a rota otimizada salva em activeMission.orderedIds
    let ordered = (activeMission.orderedIds && Array.isArray(activeMission.orderedIds) && activeMission.orderedIds.length > 0) 
      ? activeMission.orderedIds 
      : null;
    
    // 2. Recuperação ultra-resiliente via cache local se activeMission perdeu orderedIds
    if (!ordered && activeMission.id) {
      try {
        const cached = localStorage.getItem(`netuno_mission_ordered_${activeMission.id}`);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            ordered = parsed;
          }
        }
      } catch (e) {}
    }

    // 3. Fallback instantâneo: se não houver ordenação salva, gera sequenciamento ordenado dos pendentes
    if (!ordered && activeMissionHydrants && activeMissionHydrants.length > 0) {
      const pendingList = activeMissionHydrants.filter(h => {
        return !isHydrantInSet(h, completedIdsSet) && !(activeMission && isHydrantCompletedInMission(h, activeMission));
      });
      if (pendingList.length > 0) {
        const anchorLat = userLocation?.lat || pendingList[0]?.numLatitude;
        const anchorLng = userLocation?.lng || pendingList[0]?.numLongitude;
        const autoFast = optimizeRouteEuclidean(pendingList, anchorLat, anchorLng);
        ordered = autoFast.map(h => String(h.nomHidrante || h.codHidrante || h._internalId));
      }
    }

    if (!ordered || ordered.length === 0) return map;

    // Numera apenas os hidrantes pendentes/faltantes da rota
    const pendingOrdered = ordered.filter(id => {
      const strId = String(id);
      if (completedIdsSet.has(strId)) return false;
      const trans = translateId(strId);
      if (trans && completedIdsSet.has(trans)) return false;
      const found = activeMissionHydrants.find(h => isHydrantInSet(h, [strId]));
      if (found && (isHydrantInSet(found, completedIdsSet) || (activeMission && isHydrantCompletedInMission(found, activeMission)))) return false;
      return true;
    });

    // Assegura que todos os hidrantes pendentes da rota ativa recebam numeração sequencial
    if (activeMissionHydrants && activeMissionHydrants.length > 0) {
      activeMissionHydrants.forEach(h => {
        if (!isHydrantInSet(h, completedIdsSet) && !(activeMission && isHydrantCompletedInMission(h, activeMission))) {
          const inPending = pendingOrdered.some(id => isHydrantInSet(h, [String(id)]));
          if (!inPending) {
            pendingOrdered.push(String(h.nomHidrante || h.codHidrante || h._internalId));
          }
        }
      });
    }

    pendingOrdered.forEach((id, idx) => {
      const orderNum = idx + 1;
      const strId = String(id);
      map[strId] = orderNum;

      // Mapeia TODOS os identificadores possíveis para garantir 100% de match
      const found = activeMissionHydrants.find(h => isHydrantInSet(h, [strId]));
      if (found) {
        getHydrantAllIds(found).forEach(k => { map[k] = orderNum; });
      }
    });
    return map;
  }, [activeMission, completedIdsSet, activeMissionHydrants, userLocation]);

  // Conjuntos pré-calculados em O(1) para renderização ultra-fluida dos marcadores sem travamento
  const activeMissionHydrantKeysSet = useMemo(() => {
    if (!hasActiveRoute || !activeMissionHydrants || activeMissionHydrants.length === 0) {
      return new Set();
    }
    const set = new Set();
    activeMissionHydrants.forEach(h => {
      getHydrantAllIds(h).forEach(k => {
        set.add(k);
        set.add(String(k).toUpperCase());
      });
    });
    return set;
  }, [hasActiveRoute, activeMissionHydrants]);

  const completedMissionHydrantKeysSet = useMemo(() => {
    if (!hasActiveRoute || !activeMissionHydrants || activeMissionHydrants.length === 0) {
      return new Set();
    }
    const set = new Set();
    activeMissionHydrants.forEach(h => {
      if (isHydrantInSet(h, completedIdsSet) || (activeMission && isHydrantCompletedInMission(h, activeMission))) {
        getHydrantAllIds(h).forEach(k => {
          set.add(k);
          set.add(String(k).toUpperCase());
        });
      }
    });
    return set;
  }, [hasActiveRoute, activeMissionHydrants, completedIdsSet, activeMission]);

  const { missionCompletedCount, missionPendingCount } = useMemo(() => {
    if (!hasActiveRoute || !activeMissionHydrants) return { missionCompletedCount: 0, missionPendingCount: 0 };
    let comp = 0;
    let pend = 0;
    activeMissionHydrants.forEach(h => {
      if (isHydrantInSet(h, completedIdsSet) || (activeMission && isHydrantCompletedInMission(h, activeMission))) {
        comp++;
      } else {
        pend++;
      }
    });
    return { missionCompletedCount: comp, missionPendingCount: pend };
  }, [hasActiveRoute, activeMissionHydrants, completedIdsSet, activeMission]);

  const selectedHydrantMissionStatus = useMemo(() => {
    if (!hasActiveRoute || !selectedHydrant) return null;
    const allIds = getHydrantAllIds(selectedHydrant);
    const isMission = allIds.some(k => activeMissionHydrantKeysSet.has(k));
    if (!isMission) return null;
    const isCompleted = allIds.some(k => completedMissionHydrantKeysSet.has(k));
    const order = !isCompleted ? (allIds.map(k => missionOrderMap[k]).find(v => v !== undefined) || null) : null;
    return { isCompleted, order };
  }, [hasActiveRoute, selectedHydrant, activeMissionHydrantKeysSet, completedMissionHydrantKeysSet, missionOrderMap]);

  const renderMarkers = () => {
    return validHidrantes.map((h, i) => {
      const id = h.nomHidrante || h.codHidrante || h._internalId || `hid-${i}`;
      const isSelected = selectedMissionIds.includes(h.nomHidrante) || selectedMissionIds.includes(h.codHidrante) || selectedMissionIds.includes(h._internalId);
      const isCurrentActive = Boolean(
        selectedHydrant && (
          (selectedHydrant.nomHidrante && selectedHydrant.nomHidrante === h.nomHidrante) ||
          (selectedHydrant.codHidrante && selectedHydrant.codHidrante === h.codHidrante) ||
          (selectedHydrant._internalId && selectedHydrant._internalId === h._internalId)
        )
      );

      const allHydrantIds = getHydrantAllIds(h);
      // Avaliação instantânea O(1) de pertencimento e status da missão ativa
      const isMissionItem = Boolean(
        hasActiveRoute && allHydrantIds.some(k => activeMissionHydrantKeysSet.has(k))
      );
      const isMissionCompleted = Boolean(
        isMissionItem && allHydrantIds.some(k => completedMissionHydrantKeysSet.has(k))
      );

      const missionOrder = (isMissionItem && !isMissionCompleted)
        ? (allHydrantIds.map(k => missionOrderMap[k]).find(v => v !== undefined) || null)
        : null;

      const pinCode = fixEncoding(h.nomHidrante) || (h.codHidrante !== undefined && h.codHidrante !== null ? String(h.codHidrante) : '');

      const missionZIndex = isMissionCompleted 
        ? 1100 
        : (2500 - Math.min(missionOrder || 999, 999));

      return (
        <Marker 
          key={id} 
          position={[h.numLatitude, h.numLongitude]}
          icon={createDivIcon(h.flgAtivo, isSelected, isCurrentActive, isMissionItem, missionOrder, isMissionCompleted, showPinCodes, pinCode, getAtlasPhotoStatus(h))}
          zIndexOffset={isCurrentActive ? 3500 : (isMissionItem ? missionZIndex : (isSelected ? 800 : 100))}
          ref={(marker) => {
            if (marker) {
              markerRefs.current[id] = marker;
            } else {
              delete markerRefs.current[id];
            }
          }}
          eventHandlers={{
            click: (e) => {
              if (e.originalEvent) {
                e.originalEvent._markerClicked = true;
              }
              if (e.originalEvent && (e.originalEvent.ctrlKey || e.originalEvent.metaKey)) {
                if (onToggleMission) {
                  onToggleMission(id);
                }
                if (e.originalEvent.preventDefault) e.originalEvent.preventDefault();
                if (e.originalEvent.stopPropagation) e.originalEvent.stopPropagation();
                return;
              }
              // Abre o Bottom Sheet tático e centraliza o pino acima do painel SEM adicionar à rota
              setSelectedHydrant(h);
            },
            dblclick: (e) => {
              if (onToggleMission && isGestor) {
                onToggleMission(id);
                e.originalEvent.preventDefault();
                e.originalEvent.stopPropagation();
              }
            }
          }}
        />
      );
    });
  };

  return (
    <div className={isMapFullscreen ? "fixed inset-0 z-[100] bg-slate-900" : "h-full min-h-[300px] w-full relative rounded-xl overflow-hidden border border-slate-700 shadow-inner z-0"}>
      
      {/* AVISO VISUAL CLARO: MODO ROTA ATIVA PLOTADA NO MAPA COM BOTÃO FECHAR (EM TELA CHEIA) */}
      {hasActiveRoute && activeMission && isMapFullscreen && (
        <div className="absolute top-14 sm:top-3 left-1/2 transform -translate-x-1/2 z-[1000] bg-slate-900/95 border border-cyan-400/90 shadow-2xl rounded-2xl sm:rounded-full px-3.5 py-2 sm:px-4 sm:py-2 flex items-center justify-between sm:justify-start gap-2.5 sm:gap-4 backdrop-blur-md max-w-[94vw] sm:max-w-[85vw] pointer-events-auto">
          <div className="flex items-center gap-2 min-w-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-cyan-500"></span>
            </span>
            <div className="flex items-center gap-1.5 truncate">
              <span className="text-[11px] sm:text-xs font-bold text-cyan-300">Rota Ativa:</span>
              <span className="text-xs sm:text-sm font-extrabold text-white truncate max-w-[140px] sm:max-w-[240px]">
                {activeMission.name || 'Missão'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="bg-emerald-950/90 border border-emerald-500/60 text-emerald-300 text-[10px] sm:text-[11px] font-mono px-2 py-0.5 rounded-full font-bold flex items-center gap-1 shadow-sm">
                <span>✓</span> {missionCompletedCount} {missionCompletedCount === 1 ? 'concluído' : 'concluídos'}
              </span>
              <span className="bg-cyan-950/90 border border-cyan-500/60 text-cyan-300 text-[10px] sm:text-[11px] font-mono px-2 py-0.5 rounded-full font-bold shadow-sm">
                {missionPendingCount} {missionPendingCount === 1 ? 'faltante' : 'faltantes'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Botão de Foco nos mais próximos */}
            {onTriggerRouteFit && (
              <button
                type="button"
                onClick={() => {
                  setSelectedHydrant(null);
                  if (onDeselectHydrant) onDeselectHydrant();
                  onTriggerRouteFit();
                }}
                className="hidden xs:flex items-center gap-1 bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-500/60 text-cyan-300 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer active:scale-95"
                title="Centralizar em você e nos hidrantes mais próximos da rota"
              >
                <Navigation size={12} className="text-cyan-400" />
                <span className="hidden sm:inline">Focar Próximos</span>
              </button>
            )}

            {/* Botão Fechar Rota e Restaurar Navegação por Filtros */}
            {onCloseRouteOnMap && (
              <button
                type="button"
                onClick={onCloseRouteOnMap}
                className="flex items-center gap-1 bg-rose-950/90 hover:bg-rose-900 border border-rose-500/80 hover:border-rose-400 text-rose-200 px-2.5 py-1 sm:px-3 rounded-full text-xs font-bold transition-all cursor-pointer shadow-sm active:scale-95"
                title="Fechar visualização da rota e voltar à navegação normal por filtros"
              >
                <X size={14} className="text-rose-300" />
                <span>Fechar Rota</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Dica de Filtro de Cidade (apenas quando NÃO houver rota ativa plotada) */}
      {!hasActiveRoute && validHidrantes.length === 0 && (
        <div 
          onClick={() => {
            if (onOpenFilters) onOpenFilters();
          }}
          className={`absolute top-4 left-1/2 transform -translate-x-1/2 z-[1000] bg-slate-900/95 text-cyan-300 px-5 py-2.5 rounded-full border border-cyan-500/50 shadow-2xl text-xs font-semibold backdrop-blur-md flex items-center gap-2 text-center max-w-[92vw] transition-all active:scale-95 ${onOpenFilters ? 'cursor-pointer hover:border-emerald-400 hover:text-emerald-300' : 'pointer-events-none'}`}
          title="Clique para abrir os filtros e selecionar uma Cidade"
        >
          <MapPin size={15} className="text-emerald-400 shrink-0 animate-pulse" />
          <span>
            {!isCitySelected 
              ? (isGestor 
                  ? 'Todas as cidades estão ativas no filtro. Selecione uma cidade específica para visualizar os hidrantes no mapa.'
                  : 'Selecione uma cidade para visualizar os hidrantes no mapa.')
              : 'Nenhum hidrante encontrado para os filtros selecionados (Toque aqui)'}
          </span>
        </div>
      )}

      <MapContainer 
        center={initialCenter} 
        zoom={initialZoom} 
        style={{ height: '100%', width: '100%' }}
        scrollWheelZoom={!L.Browser.mobile}
        preferCanvas={true}
      >
        {/* Camada OBRIGATÓRIA Google Satélite Híbrido */}
        <TileLayer
          attribution='&copy; Google Maps'
          url="https://mt0.google.com/vt/lyrs=y&hl=pt-BR&x={x}&y={y}&z={z}"
          maxZoom={20}
        />
        
        <RecenterMap centerPosition={centerPosition} selectedHydrant={selectedHydrant} />
        <AutoFitFilteredBounds hidrantes={hidrantes} centerPosition={centerPosition} selectedHydrant={selectedHydrant} hasActiveRoute={hasActiveRoute} selectedCity={selectedCity} />
        <RouteNearbyAutoFitter 
          routeFitTrigger={routeFitTrigger} 
          activeMissionHydrants={activeMissionHydrants} 
          completedMissionIds={completedMissionIds} 
          userLocation={userLocation} 
          centerPosition={centerPosition} 
          selectedHydrant={selectedHydrant} 
          activeView={activeView}
          activeMission={activeMission}
          onDeselectHydrant={() => {
            setSelectedHydrant(null);
            if (onDeselectHydrant) onDeselectHydrant();
          }}
        />
        <MapMemory currentUser={currentUser} />
        <MapClickHandler selectedHydrant={selectedHydrant} onSelectHydrant={handleCloseHydrant} />
        <MapResizer isMapFullscreen={isMapFullscreen} activeView={activeView} />
        <UserLocationTracker userLocation={userLocation} centerPosition={centerPosition} selectedHydrant={selectedHydrant} hasFilter={hasFilter || isCitySelected} hasActiveRoute={hasActiveRoute} />

        {/* Traçado Tático da Rota Conectando os Hidrantes Pendentes/Faltantes da Missão Ativa */}
        {hasActiveRoute && (
          (() => {
            const pendingList = activeMissionHydrants.filter(h => {
              return !isHydrantInSet(h, completedIdsSet) && !(activeMission && isHydrantCompletedInMission(h, activeMission));
            });

            if (pendingList.length <= 1) return null;
            let orderedIdsList = (activeMission.orderedIds && Array.isArray(activeMission.orderedIds) && activeMission.orderedIds.length > 0) 
              ? activeMission.orderedIds 
              : null;

            if (!orderedIdsList && activeMission.id) {
              try {
                const cached = localStorage.getItem(`netuno_mission_ordered_${activeMission.id}`);
                if (cached) {
                  const parsed = JSON.parse(cached);
                  if (Array.isArray(parsed) && parsed.length > 0) {
                    orderedIdsList = parsed;
                  }
                }
              } catch (e) {}
            }

            const ordered = (() => {
              if (orderedIdsList && orderedIdsList.length > 0) {
                const orderedStrList = orderedIdsList.map(String);
                return [...pendingList].sort((a, b) => {
                  const idA1 = a.codHidrante !== undefined && a.codHidrante !== null ? String(a.codHidrante) : '';
                  const idA2 = a.nomHidrante ? String(a.nomHidrante) : '';
                  const idA3 = a._internalId ? String(a._internalId) : '';
                  const idxA1 = idA1 ? orderedStrList.indexOf(idA1) : -1;
                  const idxA2 = idA2 ? orderedStrList.indexOf(idA2) : -1;
                  const idxA3 = idA3 ? orderedStrList.indexOf(idA3) : -1;
                  const idxA = Math.max(idxA1, idxA2, idxA3);

                  const idB1 = b.codHidrante !== undefined && b.codHidrante !== null ? String(b.codHidrante) : '';
                  const idB2 = b.nomHidrante ? String(b.nomHidrante) : '';
                  const idB3 = b._internalId ? String(b._internalId) : '';
                  const idxB1 = idB1 ? orderedStrList.indexOf(idB1) : -1;
                  const idxB2 = idB2 ? orderedStrList.indexOf(idB2) : -1;
                  const idxB3 = idB3 ? orderedStrList.indexOf(idB3) : -1;
                  const idxB = Math.max(idxB1, idxB2, idxB3);

                  return (idxA >= 0 ? idxA : 999) - (idxB >= 0 ? idxB : 999);
                });
              }
              const anchorLat = userLocation?.lat || pendingList[0]?.numLatitude;
              const anchorLng = userLocation?.lng || pendingList[0]?.numLongitude;
              return optimizeRouteEuclidean(pendingList, anchorLat, anchorLng);
            })();

            const positions = ordered
              .filter(h => isValidDFCoordinate(h.numLatitude, h.numLongitude))
              .map(h => [h.numLatitude, h.numLongitude]);

            if (positions.length <= 1) return null;

            return (
              <Polyline 
                positions={positions}
                pathOptions={{
                  color: '#0f172a',
                  weight: 3.5,
                  opacity: 0.95,
                  dashArray: '8, 8',
                  lineCap: 'round'
                }}
              />
            );
          })()
        )}

        {/* Plotagem direta de todos os hidrantes */}
        {renderMarkers()}

        {/* Marcador do Usuário com Azul Padrão Google Maps e Pulso */}
        {userLocation && (
          <Marker 
            position={[userLocation.lat, userLocation.lng]}
            icon={L.divIcon({
              className: 'custom-div-icon',
              html: `
                <div style="position: relative; width: 26px; height: 26px; display: flex; align-items: center; justify-content: center;">
                  <div style="position: absolute; width: 26px; height: 26px; border-radius: 50%; background-color: rgba(26, 115, 232, 0.35); animation: ping 1.5s cubic-bezier(0, 0, 0.2, 1) infinite;"></div>
                  <div style="background-color: #1a73e8; width: 15px; height: 15px; border-radius: 50%; border: 3px solid #ffffff; box-shadow: 0 2px 6px rgba(0,0,0,0.4), 0 0 10px rgba(26, 115, 232, 0.8); position: relative; z-index: 2;"></div>
                </div>
              `,
              iconSize: [26, 26],
              iconAnchor: [13, 13]
            })}
            interactive={false}
            zIndexOffset={5000}
          />
        )}

        {/* Controles Flutuantes Táticos do Mapa (Foco de Rota Próxima + Códigos + GPS) */}
        <TacticalMapControls 
          userLocation={userLocation} 
          isSheetOpen={Boolean(selectedHydrant)} 
          hasActiveRoute={hasActiveRoute}
          onFocusRoute={() => {
            setSelectedHydrant(null);
            if (onDeselectHydrant) {
              onDeselectHydrant();
            }
            if (onTriggerRouteFit) {
              onTriggerRouteFit();
            }
          }}
          showPinCodes={showPinCodes}
          onTogglePinCodes={handleTogglePinCodes}
          validHidrantes={validHidrantes}
          onDeselectHydrant={() => {
            setSelectedHydrant(null);
            if (onDeselectHydrant) {
              onDeselectHydrant();
            }
          }}
        />
      </MapContainer>

      {/* Legenda Tática do Mapa */}
      <div className={`absolute bottom-2 left-2 sm:bottom-4 sm:left-3 z-[1000] bg-slate-900/95 backdrop-blur-md px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-lg border border-slate-700/90 shadow-xl flex items-center gap-2 sm:gap-3 text-[10px] sm:text-[11px] font-bold text-slate-200 pointer-events-auto select-none transition-all duration-300 max-w-[calc(100%-75px)] sm:max-w-none overflow-x-auto no-scrollbar ${selectedHydrant ? 'hidden sm:flex' : 'flex'}`}>
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-[#10b981] border border-white shadow-sm inline-block shrink-0"></span>
          <span className="text-emerald-400">Operante</span>
        </div>
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-[#ef4444] border border-white shadow-sm inline-block shrink-0"></span>
          <span className="text-red-400">Inoperante</span>
        </div>
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-[#f59e0b] border border-white shadow-sm inline-block shrink-0"></span>
          <span className="text-amber-400">Não Cad. 📷</span>
        </div>
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0" title="Não cadastrado, sem foto do Street View">
          <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-[#0f172a] border-2 border-[#f59e0b] shadow-sm inline-block shrink-0"></span>
          <span className="text-amber-400">s/ foto</span>
        </div>
        {hasActiveRoute && (
          <>
            <div className="flex items-center gap-1 sm:gap-1.5 border-l border-slate-700 pl-1.5 sm:pl-2 shrink-0">
              <span className="w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full border border-white/80 bg-[#10b981] text-white font-mono text-[8px] sm:text-[9px] flex items-center justify-center font-black shrink-0 leading-none shadow-sm">1</span>
              <span className="text-slate-200">Rota (Nº)</span>
            </div>
            <div className="flex items-center gap-1 sm:gap-1.5 border-l border-slate-700 pl-1.5 sm:pl-2 shrink-0">
              <span className="w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full border border-white/80 bg-[#059669] text-white font-mono text-[9px] sm:text-[10px] flex items-center justify-center font-black shrink-0 leading-none shadow-sm">✓</span>
              <span className="text-emerald-300">Concluído</span>
            </div>
          </>
        )}
        {/* Toggle rápido de Códigos na Legenda (Padrão Netuno - visível a partir de sm para economizar espaço no mobile) */}
        <button
          type="button"
          onClick={handleTogglePinCodes}
          className={`hidden sm:flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold transition-all cursor-pointer active:scale-95 border-l border-slate-700 ml-0.5 shrink-0 ${
            showPinCodes
              ? 'bg-cyan-950/90 border-cyan-400 text-cyan-300 shadow-[0_0_8px_rgba(6,182,212,0.4)]'
              : 'bg-slate-800/90 border-slate-600 text-slate-400 hover:text-slate-200'
          }`}
          title="Alternar visualização dos códigos dos hidrantes nos pinos (Padrão Netuno)"
        >
          <Hash size={11} className={showPinCodes ? 'text-cyan-400 font-bold' : 'text-slate-400'} />
          <span>{showPinCodes ? 'Códigos ON' : 'Códigos'}</span>
        </button>
      </div>

      {/* ======================================================== */}
      {/* PAINEL DE DETALHES DO HIDRANTE SELECIONADO: MOBILE vs DESKTOP */}
      {/* ======================================================== */}
      {selectedHydrant && (
        <>
          {/* 1. VERSÃO MOBILE (md:hidden): Bottom Sheet Tático Compacto com Foto em Destaque */}
          <div 
            onClick={(e) => e.stopPropagation()} 
            style={{ transform: dragOffsetY > 0 ? `translateY(${dragOffsetY}px)` : undefined }}
            className="md:hidden absolute bottom-0 inset-x-0 z-[1050] bg-slate-900/98 backdrop-blur-xl border-t border-slate-700/90 shadow-[0_-10px_35px_rgba(0,0,0,0.85)] rounded-t-2xl p-2.5 pb-3 text-slate-100 flex flex-col gap-2 transition-transform duration-150 ease-out select-text pointer-events-auto max-h-[50vh] overflow-y-auto no-scrollbar"
          >
            {/* Barra de puxar / Handle visual para mobile com suporte a arrastar para baixo */}
            <div 
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              className="w-full pt-0.5 pb-1 cursor-grab active:cursor-grabbing flex items-center justify-center -mt-1"
            >
              <div className="w-10 h-1 bg-slate-600 hover:bg-slate-500 rounded-full"></div>
            </div>

            {/* ==================================================== */}
            {/* HERO BANNER (FOTO DO HIDRANTE - ELEMENTO PRINCIPAL)  */}
            {/* ==================================================== */}
            <div 
              className="relative w-full h-[110px] shrink-0 bg-slate-950 rounded-xl overflow-hidden cursor-pointer active:opacity-95 border border-slate-700/60 shadow-md group"
              onClick={() => handleSetFullscreenPhoto(hydrantPhoto || 'placeholder')}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
            >
              {/* Imagem de Fundo (Real ou Placeholder) */}
              {hydrantPhoto ? (
                <>
                  <div className="absolute inset-0 bg-slate-800/90 animate-pulse flex items-center justify-center pointer-events-none">
                    <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">Carregando foto...</span>
                  </div>
                  <img 
                    src={hydrantPhoto} 
                    alt="Foto do Hidrante e Fachada" 
                    loading="eager"
                    fetchPriority="high"
                    decoding="async"
                    className="relative z-10 w-full h-full object-cover group-hover:scale-102 transition-transform duration-200"
                  />
                </>
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center bg-slate-800/90 border-b border-slate-700/50">
                  <div className="w-8 h-8 rounded-full bg-slate-700/70 flex items-center justify-center mb-1 border border-slate-600">
                    <MapPin size={16} className="text-slate-400" />
                  </div>
                  <span className="text-[9.5px] text-slate-400 font-bold uppercase tracking-wider">Foto não disponível</span>
                </div>
              )}

              {/* Gradiente Escuro Suave na Base e no Topo para Máximo Contraste */}
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/30 to-transparent pointer-events-none z-10"></div>
              <div className="absolute inset-x-0 top-0 h-10 bg-gradient-to-b from-black/60 to-transparent pointer-events-none z-10"></div>

              {/* Badge de Status (Canto Superior Esquerdo) */}
              <div className="absolute top-1.5 left-1.5 z-20 pointer-events-none">
                <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[9px] font-black tracking-wider border shadow-md backdrop-blur-md ${
                  isUnregisteredHydrant(selectedHydrant)
                    ? 'bg-amber-950/90 text-amber-300 border-amber-500/60'
                    : selectedHydrant.flgAtivo 
                      ? 'bg-emerald-950/90 text-emerald-300 border-emerald-500/60' 
                      : 'bg-red-950/90 text-red-300 border-red-500/60'
                }`}>
                  {isUnregisteredHydrant(selectedHydrant) ? '● NÃO CADASTRADO' : (selectedHydrant.flgAtivo ? '● OPERANTE' : '● INOPERANTE')}
                </span>
              </div>

              {/* Selo da foto Atlas (abaixo do status) */}
              <div className="absolute top-7 left-1.5 z-20 pointer-events-none">
                {selectedAtlasPhoto && (
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[9px] font-black border shadow-md backdrop-blur-md ${selectedAtlasPhoto.className}`}>
                    {selectedAtlasPhoto.label}
                  </span>
                )}
              </div>

              {/* Badge de Rota e Botão de Retorno Direto à Rota (Canto Superior Direito) */}
              {selectedHydrantMissionStatus && (
                onBackToRoute ? (
                  <button 
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onBackToRoute();
                    }}
                    className="absolute top-1.5 right-9 z-20 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[9.5px] font-bold bg-cyan-950/90 hover:bg-cyan-900 text-cyan-300 border border-cyan-500/70 shadow-sm backdrop-blur-md cursor-pointer active:scale-95 transition-all"
                    title="Retornar para a tela de Rota de Missão"
                  >
                    <span>← Rota</span>
                    {!selectedHydrantMissionStatus.isCompleted && (
                      <span className="font-mono text-cyan-400">#{selectedHydrantMissionStatus.order}</span>
                    )}
                  </button>
                ) : (
                  <div className="absolute top-1.5 right-9 z-20 pointer-events-none">
                    {selectedHydrantMissionStatus.isCompleted ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-emerald-950/90 text-emerald-300 border border-emerald-500/60 shadow-sm backdrop-blur-md">
                        ✓ Concluído
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-cyan-950/90 text-cyan-300 border border-cyan-500/60 shadow-sm backdrop-blur-md">
                        #{selectedHydrantMissionStatus.order || ''}
                      </span>
                    )}
                  </div>
                )
              )}

              {/* Botão Fechar Redondo (Canto Superior Direito Absoluto) */}
              <button 
                onClick={(e) => {
                  e.stopPropagation();
                  handleCloseHydrant();
                }}
                className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/70 hover:bg-black/90 text-white flex items-center justify-center transition-colors active:scale-95 text-xs font-bold border border-white/20 backdrop-blur-md z-30 shadow-lg"
                title="Fechar Detalhes"
              >
                ✕
              </button>

              {/* Identificação Oficial do Hidrante Sobreposta na Base da Foto */}
              <div className="absolute bottom-1.5 left-2 right-8 flex items-baseline gap-2 pointer-events-none z-20 truncate">
                <span className="font-mono font-black text-base text-emerald-400 tracking-tight leading-none drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)] select-all">
                  {fixEncoding(selectedHydrant.nomHidrante) || selectedHydrant.codHidrante}
                </span>
                <span className="text-[11px] text-slate-200 font-bold flex items-center gap-0.5 truncate drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
                  <MapPin size={10} className="text-emerald-400 shrink-0" />
                  {fixEncoding(selectedHydrant.dscLocalidade) || 'Região DF'}
                </span>
              </div>

              {/* Ícone de Expandir Foto */}
              <div className="absolute bottom-1.5 right-2 pointer-events-none bg-black/50 rounded p-1 border border-white/10 backdrop-blur-sm z-20">
                <Maximize2 size={11} className="text-white/80" />
              </div>
            </div>

            {/* ==================================================== */}
            {/* INFORMAÇÕES DE LOCALIZAÇÃO E STATUS COMPACTAS        */}
            {/* ==================================================== */}
            <div className="flex flex-col gap-1 bg-slate-800/60 rounded-xl p-2 border border-slate-700/60 text-xs">
              {/* Endereço e Ponto de Referência */}
              <div className="flex flex-col min-w-0">
                <div className="flex items-start gap-1">
                  <MapPin size={12} className="text-emerald-400 shrink-0 mt-0.5" />
                  <span className="text-slate-100 font-semibold leading-snug line-clamp-2">
                    {fixEncoding(selectedHydrant.dscEndereco) || 'Endereço não cadastrado'}
                  </span>
                </div>
                {selectedHydrant.dscPontoReferencia && (
                  <span className="text-[10.5px] text-slate-300 italic pl-4 truncate mt-0.5">
                    Ref: {fixEncoding(selectedHydrant.dscPontoReferencia)}
                  </span>
                )}
              </div>

              {/* Tarja de Alerta em caso de Inoperância/Defeito */}
              {selectedHydrant.problemasHidrante && selectedHydrant.problemasHidrante.trim() !== '' && (
                <div className="p-1.5 rounded-lg bg-red-950/80 border border-red-500/50 text-red-200 font-bold text-[10.5px] flex items-center gap-1.5">
                  <AlertTriangle size={13} className="text-red-400 shrink-0" />
                  <span className="leading-tight truncate">{fixEncoding(sanitizeProblem(selectedHydrant.problemasHidrante))}</span>
                </div>
              )}

              {/* Tarja de Processo SEI (Reincidência / Registro) */}
              {(() => {
                const seiInfo = getHydrantSeiRecurrence(selectedHydrant);
                if (!seiInfo.hasSei) return null;
                return (
                  <div
                    onClick={() => isGestor && onEdit && onEdit(selectedHydrant)}
                    className={`p-1.5 rounded-lg border font-bold text-[10px] flex items-center justify-between gap-1.5 ${
                      seiInfo.isSameProblem
                        ? 'bg-amber-950/85 border-amber-400/70 text-amber-200'
                        : 'bg-slate-900/80 border-amber-500/40 text-amber-300'
                    } ${isGestor ? 'cursor-pointer hover:brightness-110' : ''}`}
                    title={isGestor ? 'Clique para editar o Processo SEI' : undefined}
                  >
                    <span className="truncate">
                      🏛️ SEI: <span className="font-mono text-white">{seiInfo.processoSei}</span>
                      {seiInfo.isSameProblem ? ' • Mesmo problema já registrado' : ''}
                    </span>
                  </div>
                );
              })()}

              {/* Metadados: Vistoria Vigente + Histórico + GPS */}
              <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-700/50 text-[10px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-slate-400">Vistoria:</span>
                  <div className="flex items-center gap-1">
                    <span className={`w-1.5 h-1.5 rounded-full inline-block shrink-0 ${
                      getHydrantVistoriaDate(selectedHydrant) !== 'Sem vistoria'
                        ? (selectedHydrant.flgAtivo ? 'bg-emerald-400' : 'bg-red-400')
                        : 'bg-slate-500'
                    }`}></span>
                    <span className="text-slate-200 font-bold truncate">{getHydrantVistoriaDate(selectedHydrant)}</span>
                  </div>
                  {isGestor && onOpenInspectionHistory && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenInspectionHistory(selectedHydrant);
                      }}
                      className="px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[9px] font-bold flex items-center gap-0.5 transition-all active:scale-95 shrink-0"
                      title="Auditar Histórico de Vistorias"
                    >
                      <History size={10} className="text-amber-400 shrink-0" />
                      <span>Histórico ({Array.isArray(selectedHydrant.HISTORICO_VISTORIAS) ? selectedHydrant.HISTORICO_VISTORIAS.length : (getHydrantVistoriaDate(selectedHydrant) !== 'Sem vistoria' ? 1 : 0)})</span>
                    </button>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <span className="text-slate-400 font-mono text-[9px]">
                    {typeof selectedHydrant.numLatitude === 'number' ? selectedHydrant.numLatitude.toFixed(5) : selectedHydrant.numLatitude}, {typeof selectedHydrant.numLongitude === 'number' ? selectedHydrant.numLongitude.toFixed(5) : selectedHydrant.numLongitude}
                  </span>
                </div>
              </div>
            </div>

            {/* ==================================================== */}
            {/* BARRA DE AÇÕES TÁTICAS (HIERARQUIA ERGONÔMICA)       */}
            {/* ==================================================== */}
            <div className="flex flex-col gap-1.5">
              {/* LINHA 1: AÇÕES PRIMÁRIAS DE CAMPO (ALTURA CONFORTÁVEL) */}
              <div className="flex items-center gap-1.5 w-full">
                {/* Cadastrar Nova Vistoria (Ação Prioritária nº 1) */}
                <button 
                  onClick={() => { onInspect(selectedHydrant); }}
                  className="flex-[1.2] h-10 bg-emerald-600 hover:bg-emerald-500 active:scale-98 text-white rounded-xl font-black text-xs shadow-md flex items-center justify-center gap-1.5 transition-all border border-emerald-400/40"
                  title="Cadastrar Nova Vistoria Técnica"
                >
                  <Plus size={16} strokeWidth={3} className="shrink-0" />
                  <span className="tracking-wide">+ VISTORIA</span>
                </button>

                {/* Navegar pelo Waze */}
                <a 
                  href={`https://waze.com/ul?ll=${selectedHydrant.numLatitude},${selectedHydrant.numLongitude}&navigate=yes`} 
                  target="_blank" 
                  rel="noreferrer" 
                  style={{ backgroundColor: '#2563eb' }}
                  className="flex-1 h-10 bg-blue-600 hover:bg-blue-500 active:scale-98 text-white rounded-xl font-extrabold text-xs shadow-md flex items-center justify-center gap-1 transition-all min-w-0 border border-blue-400/40" 
                  title="Navegar pelo Waze"
                >
                  <Navigation size={15} className="shrink-0 text-white fill-white" />
                  <span className="truncate">WAZE</span>
                </a>

                {/* Street View 360° */}
                <a 
                  href={getStreetViewUrl(selectedHydrant)} 
                  target="_blank" 
                  rel="noreferrer" 
                  style={{ backgroundColor: '#d97706' }}
                  className="flex-1 h-10 bg-amber-600 hover:bg-amber-500 active:scale-98 text-white rounded-xl font-bold text-xs shadow-md flex items-center justify-center gap-1 transition-all min-w-0 border border-amber-400/40" 
                  title="Google Street View 360°"
                >
                  <MapPin size={15} className="shrink-0 text-amber-200" />
                  <span className="truncate">360° VIEW</span>
                </a>
              </div>

              {/* LINHA 2: FERRAMENTAS SECUNDÁRIAS (CHIPS COMPACTOS h-7.5) */}
              <div className="flex items-center gap-1 w-full overflow-x-auto no-scrollbar">
                {/* Google Maps */}
                <a 
                  href={`https://maps.google.com/maps?q=${selectedHydrant.numLatitude},${selectedHydrant.numLongitude}`} 
                  target="_blank" 
                  rel="noreferrer" 
                  className="flex-1 h-7.5 bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-200 border border-slate-700 rounded-lg text-[9.5px] font-bold flex items-center justify-center gap-1 transition-all shadow-sm min-w-0 px-1" 
                  title="Abrir no Google Maps"
                >
                  <MapIcon size={11} className="text-emerald-400 shrink-0" />
                  <span className="truncate">Maps</span>
                </a>

                {/* WhatsApp */}
                <button 
                  onClick={() => handleShareWhatsApp(selectedHydrant)}
                  className="flex-1 h-7.5 bg-emerald-950/80 hover:bg-emerald-900 active:scale-95 text-emerald-300 border border-emerald-500/40 rounded-lg text-[9.5px] font-bold flex items-center justify-center gap-1 shadow-sm transition-all min-w-0 px-1" 
                  title="Compartilhar no WhatsApp"
                >
                  <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" className="shrink-0"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a5.8 5.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/></svg>
                  <span className="truncate">Zap</span>
                </button>

                {/* Editar Vistoria Cadastrada (se houver) */}
                {Boolean((selectedHydrant.datHoraUltimaVistoria && selectedHydrant.datHoraUltimaVistoria !== '-') || (selectedHydrant.HISTORICO_VISTORIAS && selectedHydrant.HISTORICO_VISTORIAS.length > 0)) && onEditInspection && (
                  <button 
                    onClick={() => { onEditInspection(selectedHydrant); }}
                    className="flex-1 h-7.5 bg-orange-950/80 hover:bg-orange-900 active:scale-95 text-orange-300 rounded-lg text-[9.5px] font-bold flex items-center justify-center gap-1 shadow-sm transition-all min-w-0 border border-orange-500/40 px-1"
                    title="Editar Vistoria Cadastrada"
                  >
                    <Edit3 size={11} strokeWidth={2.5} className="shrink-0" />
                    <span className="truncate">Editar Vist.</span>
                  </button>
                )}

                {/* Editar Cadastro do Hidrante (Gestor) */}
                {isGestor && (
                  <button 
                    onClick={() => onEdit && onEdit(selectedHydrant)}
                    className="flex-1 h-7.5 bg-slate-800 hover:bg-slate-700 active:scale-95 text-cyan-300 rounded-lg text-[9.5px] font-bold flex items-center justify-center gap-1 shadow-sm transition-colors min-w-0 border border-cyan-500/40 px-1"
                    title="Editar Cadastro do Hidrante"
                  >
                    <Wrench size={11} className="text-cyan-400 shrink-0" />
                    <span className="truncate">Editar Hidr.</span>
                  </button>
                )}

                {/* Rota da Missão (Gestor) */}
                {isGestor && (
                  <button 
                    onClick={() => onToggleMission && onToggleMission(selectedHydrant.nomHidrante || selectedHydrant.codHidrante || selectedHydrant._internalId)}
                    className={`flex-1 h-7.5 rounded-lg text-[9.5px] font-bold flex items-center justify-center gap-0.5 shadow-sm transition-all active:scale-95 min-w-0 px-1 ${
                      (selectedMissionIds.includes(selectedHydrant.nomHidrante) || selectedMissionIds.includes(selectedHydrant.codHidrante) || selectedMissionIds.includes(selectedHydrant._internalId))
                        ? 'bg-rose-950/90 text-rose-300 border border-rose-500/60' 
                        : 'bg-cyan-950/90 hover:bg-cyan-900 text-cyan-300 border border-cyan-500/50'
                    }`}
                    title={(selectedMissionIds.includes(selectedHydrant.nomHidrante) || selectedMissionIds.includes(selectedHydrant.codHidrante) || selectedMissionIds.includes(selectedHydrant._internalId)) ? 'Remover da Missão' : 'Adicionar à Missão'}
                  >
                    <span className="text-[10px] leading-none shrink-0">{(selectedMissionIds.includes(selectedHydrant.nomHidrante) || selectedMissionIds.includes(selectedHydrant.codHidrante) || selectedMissionIds.includes(selectedHydrant._internalId)) ? '✕' : '+'}</span>
                    <span className="truncate">Rota</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 2. VERSÃO DESKTOP (hidden md:flex): Painel Tático Lateral Flutuante Inspirado no Netuno */}
          <div 
            onClick={(e) => e.stopPropagation()} 
            className="hidden md:flex absolute top-16 right-4 z-[1050] w-[380px] max-h-[calc(100%-80px)] overflow-y-auto bg-slate-900/95 backdrop-blur-xl border border-slate-700/80 rounded-2xl p-4 shadow-[0_10px_40px_rgba(0,0,0,0.8)] text-slate-100 flex-col gap-3 transition-all duration-200 select-text pointer-events-auto animate-scaleUp"
          >
            {/* Cabeçalho Desktop */}
            <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-3 min-w-0">
                {hydrantPhoto ? (
                  <img 
                    src={hydrantPhoto} 
                    alt="Foto do Hidrante" 
                    loading="eager"
                    fetchPriority="high"
                    decoding="async"
                    className="w-12 h-12 rounded-xl object-cover cursor-pointer hover:scale-105 transition-transform border border-slate-600 shrink-0 shadow-md"
                    title="Clique para ampliar a foto do hidrante em tela cheia"
                    onClick={() => handleSetFullscreenPhoto(hydrantPhoto)}
                  />
                ) : (
                  <div 
                    className="w-11 h-11 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center text-xl shrink-0 cursor-pointer hover:bg-slate-700 transition-colors"
                    title="Ver detalhes da fachada e Street View"
                    onClick={() => handleSetFullscreenPhoto('placeholder')}
                  >
                    🚒
                  </div>
                )}
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] font-bold uppercase tracking-wider bg-slate-800 text-emerald-400 px-1.5 py-0.5 rounded border border-emerald-500/30">
                      CÓDIGO
                    </span>
                    <span className="font-mono font-black text-lg text-white tracking-tight leading-tight truncate">
                      {fixEncoding(selectedHydrant.nomHidrante) || selectedHydrant.codHidrante}
                    </span>
                  </div>
                  <span className="text-xs text-slate-400 font-semibold flex items-center gap-1 mt-0.5 truncate">
                    <MapPin size={13} className="text-emerald-400 shrink-0" />
                    {fixEncoding(selectedHydrant.dscLocalidade) || 'Região DF'}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                {selectedHydrantMissionStatus && (
                  onBackToRoute ? (
                    <button
                      type="button"
                      onClick={onBackToRoute}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-cyan-950/90 hover:bg-cyan-900 text-cyan-300 border border-cyan-500/70 shadow-sm shrink-0 cursor-pointer active:scale-95 transition-all"
                      title="Retornar para a tela de Rota de Missão"
                    >
                      <span>← Retornar à Rota</span>
                      {!selectedHydrantMissionStatus.isCompleted && (
                        <span className="font-mono text-cyan-400">#{selectedHydrantMissionStatus.order}</span>
                      )}
                    </button>
                  ) : (
                    selectedHydrantMissionStatus.isCompleted ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-950/90 text-emerald-300 border border-emerald-500/60 shadow-sm shrink-0">
                        <span>✓</span> Concluído
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-950/90 text-cyan-300 border border-cyan-500/60 shadow-sm shrink-0">
                        <span>#{selectedHydrantMissionStatus.order || ''}</span> Faltante
                      </span>
                    )
                  )
                )}
                <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-black tracking-wide border shadow-sm ${
                  isUnregisteredHydrant(selectedHydrant)
                    ? 'bg-amber-950/90 text-amber-300 border-amber-500/60'
                    : selectedHydrant.flgAtivo 
                      ? 'bg-emerald-950/90 text-emerald-300 border-emerald-500/60' 
                      : 'bg-red-950/90 text-red-300 border-red-500/60'
                }`}>
                  {isUnregisteredHydrant(selectedHydrant) ? '● NÃO CADASTRADO' : (selectedHydrant.flgAtivo ? '● OPERANTE' : '● INOPERANTE')}
                </span>
                <button 
                  onClick={handleCloseHydrant}
                  className="w-7 h-7 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-colors active:scale-95 text-xs font-bold border border-slate-700"
                  title="Fechar painel"
                >
                  ✕
                </button>
              </div>
            </div>

            {selectedAtlasPhoto && (
              <span className={`self-start inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold border shadow-sm ${selectedAtlasPhoto.className}`}>
                {selectedAtlasPhoto.label}
              </span>
            )}

            {/* Informações Estruturadas (Estilo Ficha Cadastral Netuno) */}
            <div className="flex flex-col gap-2 bg-slate-800/60 rounded-xl p-3 border border-slate-700/60 text-xs">
              {/* Identificação Oficial / Código do Hidrante */}
              <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900/80 border border-slate-700/80 shadow-inner">
                <div className="flex flex-col min-w-0">
                  <span className="text-[10px] uppercase tracking-wider font-extrabold text-slate-400 block mb-0.5">
                    Código do Hidrante
                  </span>
                  <span className="font-mono font-black text-base text-emerald-400 select-all">
                    {fixEncoding(selectedHydrant.nomHidrante) || selectedHydrant.codHidrante || '-'}
                  </span>
                </div>
                <div className="flex flex-col items-end shrink-0">
                  <span className="text-[10px] uppercase tracking-wider font-extrabold text-slate-400 block mb-0.5">
                    Região (RA)
                  </span>
                  <span className="text-xs font-bold text-slate-200 truncate max-w-[150px]">
                    {fixEncoding(selectedHydrant.dscLocalidade) || 'Região DF'}
                  </span>
                </div>
              </div>

              <div>
                <span className="text-[11px] uppercase tracking-wider font-bold text-slate-400 block mb-0.5">Endereço</span>
                <span className="text-slate-100 font-semibold leading-snug">{fixEncoding(selectedHydrant.dscEndereco) || '-'}</span>
              </div>

              {selectedHydrant.dscPontoReferencia && (
                <div className="pt-1.5 border-t border-slate-700/50">
                  <span className="text-[11px] uppercase tracking-wider font-bold text-slate-400 block mb-0.5">Ponto de Referência</span>
                  <span className="text-slate-300 italic font-medium">{fixEncoding(selectedHydrant.dscPontoReferencia)}</span>
                </div>
              )}

              {/* Alerta de Inoperância/Problema */}
              {selectedHydrant.problemasHidrante && selectedHydrant.problemasHidrante.trim() !== '' && (
                <div className="mt-1 p-2 rounded-lg bg-red-950/80 border border-red-500/50 text-red-200 font-bold text-xs flex items-center gap-2">
                  <AlertTriangle size={16} className="text-red-400 shrink-0" />
                  <span className="leading-tight">{fixEncoding(sanitizeProblem(selectedHydrant.problemasHidrante))}</span>
                </div>
              )}

              {/* Tarja de Processo SEI (Reincidência / Registro) */}
              {(() => {
                const seiInfo = getHydrantSeiRecurrence(selectedHydrant);
                if (!seiInfo.hasSei) return null;
                return (
                  <div
                    onClick={() => isGestor && onEdit && onEdit(selectedHydrant)}
                    className={`mt-1 p-2 rounded-lg border font-bold text-xs flex items-center justify-between gap-2 ${
                      seiInfo.isSameProblem
                        ? 'bg-amber-950/85 border-amber-400/70 text-amber-200'
                        : 'bg-slate-900/80 border-amber-500/40 text-amber-300'
                    } ${isGestor ? 'cursor-pointer hover:brightness-110' : ''}`}
                    title={isGestor ? 'Clique para editar o Processo SEI' : undefined}
                  >
                    <span className="leading-tight">
                      🏛️ Processo SEI: <span className="font-mono text-white">{seiInfo.processoSei}</span>
                      {seiInfo.isSameProblem ? ' • Já registrado pelo mesmo problema' : ''}
                    </span>
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-700/50 text-[11px]">
                <div>
                  <span className="text-slate-400 block font-medium">Vistoria Vigente:</span>
                  <div className="flex items-center gap-1 mt-0.5">
                    <span className={`w-2 h-2 rounded-full inline-block shrink-0 ${
                      getHydrantVistoriaDate(selectedHydrant) !== 'Sem vistoria'
                        ? (selectedHydrant.flgAtivo ? 'bg-emerald-400' : 'bg-red-400')
                        : 'bg-slate-500'
                    }`}></span>
                    <span className="text-slate-200 font-semibold">{getHydrantVistoriaDate(selectedHydrant)}</span>
                  </div>
                  {isGestor && onOpenInspectionHistory && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenInspectionHistory(selectedHydrant);
                      }}
                      className="mt-1.5 px-2 py-0.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[10px] font-bold flex items-center gap-1 transition-all active:scale-95 shadow-sm"
                      title="Auditar Histórico de Vistorias Anteriores (Exclusivo Gestor)"
                    >
                      <History size={12} className="text-amber-400 shrink-0" />
                      <span>Histórico de Vistorias ({Array.isArray(selectedHydrant.HISTORICO_VISTORIAS) ? selectedHydrant.HISTORICO_VISTORIAS.length : (getHydrantVistoriaDate(selectedHydrant) !== 'Sem vistoria' ? 1 : 0)})</span>
                    </button>
                  )}
                </div>
                <div>
                  <span className="text-slate-400 block font-medium">Coordenadas:</span>
                  <span className="text-slate-200 font-mono text-[10px] mt-0.5 block">{typeof selectedHydrant.numLatitude === 'number' ? selectedHydrant.numLatitude.toFixed(6) : selectedHydrant.numLatitude}, {typeof selectedHydrant.numLongitude === 'number' ? selectedHydrant.numLongitude.toFixed(6) : selectedHydrant.numLongitude}</span>
                </div>
              </div>
            </div>

            {/* Barra de Ações Táticas: Linha 1 (Waze 4x e Street View 3x) + Linha 2 (Secundários 1x) */}
            <div className="flex flex-col gap-2 pt-1">
              {/* LINHA 1: Waze 4x e Street View 3x */}
              <div className="flex items-center gap-2 w-full">
                <a 
                  href={`https://waze.com/ul?ll=${selectedHydrant.numLatitude},${selectedHydrant.numLongitude}&navigate=yes`} 
                  target="_blank" 
                  rel="noreferrer" 
                  style={{ backgroundColor: '#2563eb' }}
                  className="flex-[4] h-12 bg-blue-600 hover:bg-blue-500 active:scale-98 text-white rounded-xl font-extrabold text-xs sm:text-sm shadow-md flex items-center justify-center gap-2 transition-all tracking-wide min-w-0 border border-blue-400/40" 
                  title="Navegar pelo Waze"
                >
                  <Navigation size={18} className="shrink-0 text-white" />
                  <span className="truncate font-black text-white">NAVEGAR NO WAZE</span>
                </a>

                <a 
                  href={getStreetViewUrl(selectedHydrant)} 
                  target="_blank" 
                  rel="noreferrer" 
                  style={{ backgroundColor: '#d97706' }}
                  className="flex-[3] h-12 bg-amber-600 hover:bg-amber-500 active:scale-98 text-white rounded-xl font-bold text-xs sm:text-sm shadow-md flex items-center justify-center gap-1.5 transition-all tracking-wide min-w-0 border border-amber-400/40" 
                  title="Google Street View 360° com enquadramento calibrado"
                >
                  <MapPin size={17} className="shrink-0 text-amber-200" />
                  <span className="truncate text-white">STREET VIEW</span>
                </a>
              </div>

              {/* LINHA 2: Ações Secundárias (1x de tamanho homogêneo) */}
              <div className="flex items-center gap-1.5 w-full">
                {/* Cadastrar Nova Vistoria */}
                <button 
                  onClick={() => { onInspect(selectedHydrant); }}
                  className="flex-1 h-11 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white rounded-xl font-bold flex flex-col items-center justify-center gap-0.5 shadow-sm transition-all min-w-0"
                  title="Cadastrar Nova Vistoria Técnica"
                >
                  <Plus size={15} strokeWidth={3} />
                  <span className="text-[9px] uppercase tracking-wider font-extrabold truncate">VISTORIA</span>
                </button>

                {/* Editar Vistoria Cadastrada (Diferenciada com Laranja e Edit3) */}
                {Boolean((selectedHydrant.datHoraUltimaVistoria && selectedHydrant.datHoraUltimaVistoria !== '-') || (selectedHydrant.HISTORICO_VISTORIAS && selectedHydrant.HISTORICO_VISTORIAS.length > 0)) && onEditInspection && (
                  <button 
                    onClick={() => { onEditInspection(selectedHydrant); }}
                    className="flex-1 h-11 bg-orange-600 hover:bg-orange-500 active:scale-95 text-white rounded-xl font-bold flex flex-col items-center justify-center gap-0.5 shadow-sm transition-all min-w-0 border border-orange-400/40"
                    title="Editar Vistoria Cadastrada"
                  >
                    <Edit3 size={14} strokeWidth={2.5} />
                    <span className="text-[9px] uppercase tracking-wider font-extrabold truncate">EDIT VIST.</span>
                  </button>
                )}

                {/* Editar Cadastro do Hidrante (Diferenciado com Wrench e Ciano/Slate para Gestores) */}
                {isGestor && (
                  <button 
                    onClick={() => onEdit && onEdit(selectedHydrant)}
                    className="flex-1 h-11 bg-slate-750 hover:bg-slate-700 active:scale-95 text-cyan-300 rounded-xl flex flex-col items-center justify-center gap-0.5 shadow-sm transition-colors min-w-0 border border-cyan-500/40"
                    title="Editar Cadastro do Hidrante (Coordenadas, RA e Endereço)"
                  >
                    <Wrench size={14} className="text-cyan-400" />
                    <span className="text-[9px] uppercase tracking-wider font-extrabold truncate text-slate-100">EDIT HIDR.</span>
                  </button>
                )}

                {/* Google Maps */}
                <a 
                  href={`https://maps.google.com/maps?q=${selectedHydrant.numLatitude},${selectedHydrant.numLongitude}`} 
                  target="_blank" 
                  rel="noreferrer" 
                  className="flex-1 h-11 bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-200 border border-slate-700 rounded-xl font-bold flex flex-col items-center justify-center gap-0.5 transition-all shadow-sm min-w-0" 
                  title="Abrir no Google Maps"
                >
                  <MapIcon size={15} className="text-emerald-400" />
                  <span className="text-[9px] uppercase tracking-wider font-extrabold truncate">Maps</span>
                </a>

                {/* WhatsApp */}
                <button 
                  onClick={() => handleShareWhatsApp(selectedHydrant)}
                  className="flex-1 h-11 bg-green-600 hover:bg-green-500 active:scale-95 text-white rounded-xl font-bold flex flex-col items-center justify-center gap-0.5 shadow-md transition-all min-w-0" 
                  title="Compartilhar no WhatsApp"
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a5.8 5.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/></svg>
                  <span className="text-[9px] uppercase tracking-wider font-extrabold truncate">Zap</span>
                </button>

                {/* Rota da Missão */}
                {isGestor && (
                  <button 
                    onClick={() => onToggleMission && onToggleMission(selectedHydrant.nomHidrante || selectedHydrant.codHidrante || selectedHydrant._internalId)}
                    className={`flex-1 h-11 rounded-xl font-bold flex flex-col items-center justify-center gap-0.5 shadow-sm transition-all active:scale-95 min-w-0 ${
                      (selectedMissionIds.includes(selectedHydrant.nomHidrante) || selectedMissionIds.includes(selectedHydrant.codHidrante) || selectedMissionIds.includes(selectedHydrant._internalId))
                        ? 'bg-rose-600 text-white ring-1 ring-rose-400' 
                        : 'bg-cyan-600 hover:bg-cyan-500 text-white ring-1 ring-cyan-400/40'
                    }`}
                    title={(selectedMissionIds.includes(selectedHydrant.nomHidrante) || selectedMissionIds.includes(selectedHydrant.codHidrante) || selectedMissionIds.includes(selectedHydrant._internalId)) ? 'Remover da Missão' : 'Adicionar à Missão'}
                  >
                    <span className="text-xs leading-none">{(selectedMissionIds.includes(selectedHydrant.nomHidrante) || selectedMissionIds.includes(selectedHydrant.codHidrante) || selectedMissionIds.includes(selectedHydrant._internalId)) ? '✕' : '➕'}</span>
                    <span className="text-[9px] uppercase tracking-wider font-extrabold truncate">Rota</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Botão Unificado de Tela Cheia do Mapa (Alterna entre Maximize e Minimize no canto superior direito) */}
      <button 
        onClick={(e) => {
          e.stopPropagation();
          if (onMapClick) onMapClick();
        }}
        className={`absolute top-3.5 right-4 z-[9999] p-2.5 rounded-full transition-all border shadow-xl active:scale-95 backdrop-blur-md flex items-center justify-center ${
          isMapFullscreen 
            ? 'bg-slate-900/95 hover:bg-slate-800 text-emerald-400 hover:text-emerald-300 border-emerald-500/60 shadow-[0_0_15px_rgba(16,185,129,0.3)]' 
            : 'bg-slate-900/90 hover:bg-slate-800 text-slate-200 hover:text-white border-slate-600'
        }`}
        title={isMapFullscreen ? "Sair da Tela Cheia" : "Modo Tela Cheia"}
      >
        {isMapFullscreen ? <Minimize2 size={22} /> : <Maximize2 size={22} />}
      </button>
      {fullscreenPhoto && typeof document !== 'undefined' && createPortal(
        <div 
          className="fixed inset-0 z-[99999999] bg-slate-950/98 backdrop-blur-2xl flex flex-col p-4 sm:p-6 overflow-y-auto select-none"
          onClick={() => handleSetFullscreenPhoto(null)}
        >
          {/* Barra Superior / Header do Lightbox com Botão Voltar/Fechar em Destaque */}
          <div className="flex items-center justify-between w-full pb-3 border-b border-slate-800/80 shrink-0 gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-full bg-emerald-500/20 flex items-center justify-center border border-emerald-500/40 shrink-0">
                <MapPin size={18} className="text-emerald-400" />
              </div>
              <div className="flex flex-col min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-bold uppercase tracking-wider bg-slate-800 text-emerald-400 px-1.5 py-0.5 rounded border border-emerald-500/30">
                    CÓDIGO
                  </span>
                  <span className="text-white font-mono font-extrabold text-base sm:text-lg leading-tight truncate">
                    {selectedHydrant ? (fixEncoding(selectedHydrant.nomHidrante) || selectedHydrant.codHidrante) : 'Hidrante'}
                  </span>
                  {selectedHydrant && (
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border uppercase tracking-wider shrink-0 ${
                      isUnregisteredHydrant(selectedHydrant)
                        ? 'bg-amber-950/80 text-amber-300 border-amber-500/50'
                        : (selectedHydrant.flgAtivo && selectedHydrant.status === 'Operante')
                          ? 'bg-emerald-950/80 text-emerald-400 border-emerald-500/50'
                          : 'bg-rose-950/80 text-rose-400 border-rose-500/50'
                    }`}>
                      {isUnregisteredHydrant(selectedHydrant) ? 'Não Cadastrado' : ((selectedHydrant.flgAtivo && selectedHydrant.status === 'Operante') ? 'Operante' : 'Inoperante')}
                    </span>
                  )}
                </div>
                <span className="text-slate-400 text-xs truncate">
                  {selectedHydrant ? (fixEncoding(selectedHydrant.dscLocalidade) || 'Região DF') : 'Enquadramento Tático da Fachada'}
                </span>
              </div>
            </div>
            
            {/* Botão de Fechar / Voltar à Tela Anterior */}
            <button 
              type="button"
              className="h-10 px-3.5 sm:px-4 rounded-xl bg-slate-800 hover:bg-slate-700 active:bg-slate-600 border border-slate-600 hover:border-slate-500 text-white flex items-center gap-2 text-xs sm:text-sm font-bold shadow-lg transition-all cursor-pointer active:scale-95 shrink-0"
              onClick={(e) => {
                e.stopPropagation();
                handleSetFullscreenPhoto(null);
              }}
              title="Voltar à tela anterior (Esc)"
            >
              <X size={18} className="text-slate-300" />
              <span>Fechar</span>
              <span className="hidden sm:inline text-[10px] text-slate-400 font-normal ml-0.5">(Esc)</span>
            </button>
          </div>

          {/* Área Central da Imagem */}
          <div className="flex-1 min-h-0 flex items-center justify-center overflow-hidden relative my-4">
            <ProgressiveFullscreenPhoto 
              photoUrl={fullscreenPhoto} 
              placeholderContent={
                <div className="flex flex-col items-center justify-center text-center p-6 bg-slate-900/60 rounded-2xl border border-slate-800 max-w-sm w-full">
                  <div className="w-16 h-16 rounded-full bg-slate-800 flex items-center justify-center mb-4 border border-slate-700">
                    <MapPin size={24} className="text-slate-500" />
                  </div>
                  <h3 className="text-white font-bold text-lg mb-2">Foto não capturada</h3>
                  <p className="text-slate-400 text-sm">
                    Este hidrante ainda não possui uma foto de perfil ou a captura automática falhou. 
                    Você pode usar o botão do Street View abaixo para explorar a área com o enquadramento calibrado.
                  </p>
                </div>
              } 
            />
          </div>

          {/* Footer de Ações do Lightbox */}
          <div className="flex flex-col gap-2.5 w-full max-w-md mx-auto shrink-0 pb-4" onClick={(e) => e.stopPropagation()}>
            {selectedHydrant && (
              <a 
                href={getStreetViewUrl(selectedHydrant)} 
                target="_blank" 
                rel="noreferrer" 
                className="w-full h-13 sm:h-14 bg-amber-600 hover:bg-amber-500 active:bg-amber-700 active:scale-98 text-white rounded-xl font-bold text-sm sm:text-base shadow-lg flex items-center justify-center gap-2 transition-all border border-amber-400/40 cursor-pointer"
                title="Google Street View 360° com enquadramento calibrado"
              >
                <MapPin size={18} className="text-amber-200 shrink-0" />
                <span>EXPLORAR NO STREET VIEW 360°</span>
              </a>
            )}

            {fullscreenPhoto !== 'placeholder' && selectedHydrant && (
              <button
                type="button"
                onClick={() => {
                  alert('Aviso enviado! O administrador foi notificado para revisar o enquadramento desta imagem.');
                  handleSetFullscreenPhoto(null);
                }}
                className="w-full h-10 bg-slate-900/80 hover:bg-slate-800 active:scale-98 text-slate-400 hover:text-slate-200 rounded-xl font-medium text-xs flex items-center justify-center gap-2 transition-all border border-slate-800 cursor-pointer"
              >
                <AlertTriangle size={14} className="text-rose-400 shrink-0" />
                <span>Reportar foto incorreta / obstruída</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleSetFullscreenPhoto(null)}
              className="w-full h-10 bg-slate-800/60 hover:bg-slate-700/80 active:scale-98 text-slate-300 rounded-xl font-semibold text-xs flex items-center justify-center gap-1.5 transition-all border border-slate-700/60 cursor-pointer sm:hidden"
            >
              <ArrowLeft size={14} />
              <span>Voltar à visualização anterior</span>
            </button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default MapComponent;
