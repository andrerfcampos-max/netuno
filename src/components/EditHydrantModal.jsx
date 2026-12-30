import React, { useState, useRef, useEffect, useMemo } from 'react';
import { X, ImagePlus, Save, MapPin, LocateFixed, Loader2, Sparkles, Navigation, Check, Camera, Image as ImageIcon, Trash2, Crosshair, FileText } from 'lucide-react';
import { MapContainer, TileLayer, Marker, useMapEvents, useMap } from 'react-leaflet';
import L from 'leaflet';
import { RA_LIST, normalizeRAName, generateNextHydrantCode } from '../utils/raList';
import { isValidDFCoordinate } from '../utils/geoUtils';
import { fixEncoding } from '../utils/textUtils';
import { getHydrantCurrentProblemSnapshot } from '../utils/problemUtils';
import { isUnregisteredHydrant, sanitizeAtlasPontoReferencia } from '../utils/hydrantStatusUtils';
import { reverseGeocodeCoords } from '../utils/geocodingUtils';

const redPinIcon = L.divIcon({
  className: 'custom-red-marker-icon bg-transparent border-0',
  html: `
    <div style="display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; transform: translate(0, 0);">
      <svg viewBox="0 0 24 24" width="40" height="40" fill="#dc2626" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="filter: drop-shadow(0 4px 8px rgba(0,0,0,0.8));">
        <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
        <circle cx="12" cy="10" r="3.8" fill="#ffffff"></circle>
        <circle cx="12" cy="2" fill="#dc2626"></circle>
      </svg>
    </div>
  `,
  iconSize: [40, 40],
  iconAnchor: [20, 40],
  popupAnchor: [0, -40]
});

// Componente estável para o pino do hidrante no mapa:
// - Permite arrastar o pino diretamente para o ponto exato (draggable)
// - Permite clicar em qualquer lugar do mapa para mover o pino
// - Não reseta a visão nem faz flyTo invasivo ao navegar pelo mapa
const HydrantMapPin = ({ position, onLocationChange }) => {
  useMapEvents({
    click(e) {
      if (e && e.latlng) {
        onLocationChange(e.latlng.lat, e.latlng.lng);
      }
    },
  });

  return (
    <Marker 
      position={position} 
      icon={redPinIcon} 
      draggable={true}
      eventHandlers={{
        dragend(e) {
          const marker = e.target;
          if (marker) {
            const pos = marker.getLatLng();
            onLocationChange(pos.lat, pos.lng);
          }
        }
      }}
    />
  );
};

// Ponte para obter a instância do Leaflet Map e controlar a câmera imperativamente
const MapInstanceBridge = ({ onMapReady }) => {
  const map = useMap();
  useEffect(() => {
    if (onMapReady && map) {
      onMapReady(map);
    }
  }, [map, onMapReady]);
  return null;
};

const normalizeStr = (s) => {
  if (!s) return '';
  return String(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
};

const EditHydrantModal = ({ hidrante, onClose, onSave, onDeleteHydrant, currentUser, allHidrantes = [] }) => {
  const isNew = hidrante?._mode === 'create' || (!hidrante._internalId && !hidrante.codHidrante && !hidrante.nomHidrante && hidrante?._mode !== 'edit');
  const initialCode = fixEncoding(hidrante.nomHidrante || hidrante.codHidrante || '');
  const initialRA = normalizeRAName(hidrante.dscLocalidade) || '';
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);
  
  // Lista de RAs rigorosamente em ordem alfabética
  const sortedRAList = useMemo(() => {
    return [...RA_LIST].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, []);

  const defaultRAObj = sortedRAList.find(r => r.name === initialRA) || sortedRAList[0];

  // Sanitização rigorosa das coordenadas iniciais
  let parsedLat = parseFloat(String(hidrante.numLatitude || '').replace(/,/g, '.'));
  let parsedLng = parseFloat(String(hidrante.numLongitude || '').replace(/,/g, '.'));

  // Se a longitude estiver positiva (ex: 47.88 ou 48.05), ajusta para negativa no DF
  if (!isNaN(parsedLng) && parsedLng > 0) {
    parsedLng = -parsedLng;
  }

  // Se as coordenadas forem inválidas ou fora do DF, utiliza o centro da RA correspondente
  if (isNaN(parsedLat) || isNaN(parsedLng) || !isValidDFCoordinate(parsedLat, parsedLng)) {
    parsedLat = defaultRAObj.lat;
    parsedLng = defaultRAObj.lng;
  }

  const [formData, setFormData] = useState({
    codHidrante: isNew ? '' : initialCode,
    dscLocalidade: initialRA,
    dscEndereco: fixEncoding(hidrante.dscEndereco || ''),
    dscPontoReferencia: (isUnregisteredHydrant(hidrante) || hidrante.origem === 'ATLAS_CAESB')
      ? sanitizeAtlasPontoReferencia(fixEncoding(hidrante.dscPontoReferencia || ''))
      : fixEncoding(hidrante.dscPontoReferencia || ''),
    numLatitude: parsedLat.toFixed(6),
    numLongitude: parsedLng.toFixed(6),
    fotoPerfil: hidrante.fotoPerfil || '',
    processoSei: fixEncoding(hidrante.processoSei || ''),
    processoSeiProblema: fixEncoding(hidrante.processoSeiProblema || '')
  });

  const [isLocatingGPS, setIsLocatingGPS] = useState(false);
  const [gpsObtained, setGpsObtained] = useState(false);
  const [showAddressDropdown, setShowAddressDropdown] = useState(false);
  const [apiSuggestions, setApiSuggestions] = useState([]);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const [mapSuggestedAddress, setMapSuggestedAddress] = useState(null);

  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);
  const addressInputRef = useRef(null);
  const searchTimeoutRef = useRef(null);
  const mapRef = useRef(null);

  // 1. OBTENÇÃO AUTOMÁTICA DE LOCALIZAÇÃO DO USUÁRIO AO ABRIR TELA DE NOVO HIDRANTE
  const handleFetchCurrentGPS = (isInitialAuto = false) => {
    if ('geolocation' in navigator) {
      setIsLocatingGPS(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setIsLocatingGPS(false);
          if (pos && pos.coords) {
            const userLat = pos.coords.latitude;
            const userLng = pos.coords.longitude;
            
            if (isValidDFCoordinate(userLat, userLng)) {
              setGpsObtained(true);

              // Detecta a RA mais próxima caso nenhuma tenha sido escolhida
              let closestRA = null;
              let minDistance = Infinity;
              sortedRAList.forEach(ra => {
                const dist = Math.hypot(ra.lat - userLat, ra.lng - userLng);
                if (dist < minDistance) {
                  minDistance = dist;
                  closestRA = ra;
                }
              });

              setFormData(prev => {
                const nextRA = prev.dscLocalidade || (closestRA ? closestRA.name : '');
                const nextCode = prev.codHidrante || (isNew && nextRA ? generateNextHydrantCode(nextRA, allHidrantes) : prev.codHidrante);
                return {
                  ...prev,
                  dscLocalidade: nextRA,
                  codHidrante: nextCode,
                  numLatitude: userLat.toFixed(6),
                  numLongitude: userLng.toFixed(6)
                };
              });

              if (mapRef.current) {
                mapRef.current.flyTo([userLat, userLng], 17);
              }

              // Sugere endereço por proximidade da coordenada obtida
              findNearestAddressSuggestion(userLat, userLng);
            } else {
              // Usuário está cadastrando remotamente de outra cidade fora do DF
              if (!isInitialAuto) {
                alert("Sua localização GPS atual está fora do Distrito Federal. Para cadastrar remotamente, selecione a RA desejada no formulário ou navegue livremente pelo mapa.");
              }
            }
          }
        },
        (err) => {
          setIsLocatingGPS(false);
          if (!isInitialAuto) {
            console.warn('GPS não obtido:', err);
            alert("Não foi possível obter a sua localização GPS atual. Verifique as permissões de localização do seu navegador.");
          }
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 10000 }
      );
    } else {
      if (!isInitialAuto) {
        alert("Geolocalização não é suportada pelo seu navegador.");
      }
    }
  };

  useEffect(() => {
    if (isNew) {
      handleFetchCurrentGPS(true);
    }
  }, [isNew]);

  // 2. SUGESTÕES INTELIGENTES DE ENDEREÇO (ESTILO IFOOD)
  // Busca em tempo real na base de hidrantes + OpenStreetMap Nominatim
  const localAddressSuggestions = useMemo(() => {
    const text = normalizeStr(formData.dscEndereco);
    if (!text || text.length < 2) return [];

    const currentRA = normalizeStr(formData.dscLocalidade);
    const seen = new Set();
    const suggestions = [];

    // Prioriza hidrantes da mesma RA, depois DF completo
    allHidrantes.forEach(h => {
      const addr = fixEncoding(h.dscEndereco || '').trim();
      const ref = fixEncoding(h.dscPontoReferencia || '').trim();
      const ra = normalizeRAName(h.dscLocalidade);
      if (!addr) return;

      const normAddr = normalizeStr(addr);
      const normRef = normalizeStr(ref);

      if (normAddr.includes(text) || normRef.includes(text)) {
        const key = `${normAddr}|${normalizeStr(ra)}`;
        if (!seen.has(key)) {
          seen.add(key);
          suggestions.push({
            type: 'local',
            address: addr,
            reference: ref,
            ra: ra,
            lat: h.numLatitude,
            lng: h.numLongitude
          });
        }
      }
    });

    // Ordena colocando a RA selecionada primeiro
    return suggestions.sort((a, b) => {
      if (currentRA) {
        if (normalizeStr(a.ra) === currentRA && normalizeStr(b.ra) !== currentRA) return -1;
        if (normalizeStr(b.ra) === currentRA && normalizeStr(a.ra) !== currentRA) return 1;
      }
      return a.address.localeCompare(b.address, 'pt-BR');
    }).slice(0, 8);
  }, [formData.dscEndereco, formData.dscLocalidade, allHidrantes]);

  // Consulta API de Geocoding com debounce quando usuário digita
  useEffect(() => {
    if (!formData.dscEndereco || formData.dscEndereco.length < 3) {
      setApiSuggestions([]);
      return;
    }

    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);

    searchTimeoutRef.current = setTimeout(async () => {
      try {
        setIsLoadingSuggestions(true);
        const query = `${formData.dscEndereco}, ${formData.dscLocalidade || 'Distrito Federal'}, DF, Brasil`;
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&addressdetails=1&limit=4&countrycodes=br&viewbox=-48.3,-16.1,-47.3,-15.5&bounded=1`,
          { headers: { 'Accept-Language': 'pt-BR,pt;q=0.9' } }
        );
        if (res.ok) {
          const data = await res.json();
          const parsed = data.map(item => ({
            type: 'osm',
            address: item.display_name.split(',')[0],
            fullTitle: item.display_name,
            ra: item.address?.city_district || item.address?.suburb || item.address?.city || '',
            lat: parseFloat(item.lat),
            lng: parseFloat(item.lon)
          }));
          setApiSuggestions(parsed);
        }
      } catch (e) {
        // Silencioso em caso de falha de rede
      } finally {
        setIsLoadingSuggestions(false);
      }
    }, 400);

    return () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    };
  }, [formData.dscEndereco, formData.dscLocalidade]);

  // Busca sugestão de endereço mais próximo com base em coordenadas do mapa
  const findNearestAddressSuggestion = (lat, lng) => {
    if (!lat || !lng || !allHidrantes.length) return;
    let closest = null;
    let minDist = Infinity;

    allHidrantes.forEach(h => {
      if (isUnregisteredHydrant(h)) return;
      if (h.numLatitude && h.numLongitude && h.dscEndereco && !/Verificar logradouro/i.test(h.dscEndereco)) {
        const d = Math.hypot(h.numLatitude - lat, h.numLongitude - lng);
        if (d < minDist) {
          minDist = d;
          closest = h;
        }
      }
    });

    if (closest && minDist < 0.0025) { // ~250 metros
      setMapSuggestedAddress({
        address: fixEncoding(closest.dscEndereco),
        reference: fixEncoding(closest.dscPontoReferencia),
        ra: normalizeRAName(closest.dscLocalidade)
      });
    } else {
      setMapSuggestedAddress(null);
    }
  };

  const handleAutoFillFromCoords = async () => {
    if (!formData.numLatitude || !formData.numLongitude) return;
    setIsLoadingSuggestions(true);
    try {
      const geo = await reverseGeocodeCoords(formData.numLatitude, formData.numLongitude, formData.dscLocalidade);
      if (geo?.address) {
        setFormData(prev => ({
          ...prev,
          dscEndereco: geo.address,
          dscPontoReferencia: geo.reference || prev.dscPontoReferencia
        }));
      }
    } catch {
      // silencioso
    } finally {
      setIsLoadingSuggestions(false);
    }
  };

  const handleSelectSuggestion = (sug) => {
    const nextRA = sug.ra ? normalizeRAName(sug.ra) : formData.dscLocalidade;
    const nextCode = (isNew && nextRA && !formData.codHidrante) 
      ? generateNextHydrantCode(nextRA, allHidrantes) 
      : formData.codHidrante;

    const newLat = sug.lat ? Number(sug.lat).toFixed(6) : formData.numLatitude;
    const newLng = sug.lng ? Number(sug.lng).toFixed(6) : formData.numLongitude;

    setFormData(prev => ({
      ...prev,
      dscEndereco: sug.address,
      dscPontoReferencia: sug.reference ? sug.reference : prev.dscPontoReferencia,
      dscLocalidade: nextRA || prev.dscLocalidade,
      codHidrante: nextCode || prev.codHidrante,
      numLatitude: newLat,
      numLongitude: newLng
    }));

    if (sug.lat && sug.lng && mapRef.current) {
      mapRef.current.flyTo([parseFloat(sug.lat), parseFloat(sug.lng)], 17);
    }

    setShowAddressDropdown(false);
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
    if (name === 'dscEndereco') {
      setShowAddressDropdown(true);
    }
  };

  const handleCoordinateBlur = (name) => {
    setFormData(prev => {
      let valStr = String(prev[name] || '').trim().replace(/,/g, '.');
      let num = parseFloat(valStr);
      if (isNaN(num)) return prev;

      // Para longitude no Brasil/DF, deve ser sempre negativa
      if (name === 'numLongitude' && num > 0) {
        num = -num;
      }

      return {
        ...prev,
        [name]: num.toFixed(6)
      };
    });
  };

  const handleRAChange = (e) => {
    const raName = e.target.value;
    const ra = sortedRAList.find(r => r.name === raName);
    
    let nextCode = formData.codHidrante;
    if (isNew && raName) {
      nextCode = generateNextHydrantCode(raName, allHidrantes);
    }

    setFormData(prev => ({
      ...prev,
      dscLocalidade: raName,
      codHidrante: isNew ? nextCode : prev.codHidrante,
      numLatitude: ra ? ra.lat.toFixed(6) : prev.numLatitude,
      numLongitude: ra ? ra.lng.toFixed(6) : prev.numLongitude
    }));

    if (ra) {
      if (mapRef.current) {
        mapRef.current.flyTo([ra.lat, ra.lng], 16);
      }
      findNearestAddressSuggestion(ra.lat, ra.lng);
    }
  };

  const handleImageUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 600;
        const MAX_HEIGHT = 600;
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > MAX_WIDTH) {
            height *= MAX_WIDTH / width;
            width = MAX_WIDTH;
          }
        } else {
          if (height > MAX_HEIGHT) {
            width *= MAX_HEIGHT / height;
            height = MAX_HEIGHT;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        
        const compressedBase64 = canvas.toDataURL('image/jpeg', 0.5);
        setFormData(prev => ({ ...prev, fotoPerfil: compressedBase64 }));
      };
      img.src = event.target.result;
    };
    reader.readAsDataURL(file);
  };

  const [showConfirmSave, setShowConfirmSave] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (isNew && !formData.dscLocalidade) {
      alert("Por favor, selecione a Região Administrativa (RA).");
      return;
    }
    if (isNew && (!formData.dscEndereco || !formData.dscEndereco.trim())) {
      alert("Por favor, preencha o campo Endereço para cadastrar o novo hidrante.");
      return;
    }
    if (isNew && (!formData.dscPontoReferencia || !formData.dscPontoReferencia.trim())) {
      alert("Por favor, preencha o campo Ponto de Referência para cadastrar o novo hidrante.");
      return;
    }
    if (isNew && !formData.codHidrante) {
      const generated = generateNextHydrantCode(formData.dscLocalidade, allHidrantes);
      formData.codHidrante = generated;
    }

    let lat = parseFloat(String(formData.numLatitude).replace(/,/g, '.'));
    let lng = parseFloat(String(formData.numLongitude).replace(/,/g, '.'));

    if (isNaN(lat) || isNaN(lng)) {
      alert("Por favor, informe coordenadas geográficas válidas.");
      return;
    }

    setShowConfirmSave(true);
  };

  const executeSave = () => {
    let lat = parseFloat(String(formData.numLatitude).replace(/,/g, '.'));
    let lng = parseFloat(String(formData.numLongitude).replace(/,/g, '.'));
    if (lng > 0) lng = -lng;

    const cleanSei = String(formData.processoSei || '').trim();
    const prevSei = String(hidrante.processoSei || '').trim();
    const currentProblemSnap = getHydrantCurrentProblemSnapshot(hidrante);
    let finalSeiProblem = '';
    if (cleanSei) {
      if (cleanSei !== prevSei || !String(formData.processoSeiProblema || '').trim()) {
        finalSeiProblem = currentProblemSnap || String(formData.processoSeiProblema || '').trim();
      } else {
        finalSeiProblem = String(formData.processoSeiProblema || '').trim();
      }
    }

    onSave({
      ...hidrante,
      ...formData,
      processoSei: cleanSei,
      processoSeiProblema: finalSeiProblem,
      _originalInternalId: hidrante._internalId,
      _originalCode: hidrante.codHidrante,
      _originalNom: hidrante.nomHidrante,
      _mode: isNew ? 'create' : 'edit',
      isExplicitCreate: isNew,
      nomHidrante: formData.codHidrante || hidrante.nomHidrante,
      codHidrante: formData.codHidrante || hidrante.codHidrante,
      dscLocalidade: normalizeRAName(formData.dscLocalidade),
      numLatitude: parseFloat(lat.toFixed(6)),
      numLongitude: parseFloat(lng.toFixed(6))
    });
    setShowConfirmSave(false);
  };

  const currentNumericLat = parseFloat(String(formData.numLatitude).replace(/,/g, '.'));
  const currentNumericLng = parseFloat(String(formData.numLongitude).replace(/,/g, '.'));

  const validLat = !isNaN(currentNumericLat) ? currentNumericLat : defaultRAObj.lat;
  const validLng = !isNaN(currentNumericLng) ? (currentNumericLng > 0 ? -currentNumericLng : currentNumericLng) : defaultRAObj.lng;

  const handleMapReady = (mapInstance) => {
    mapRef.current = mapInstance;
  };

  const handleLocationChange = (newLat, newLng) => {
    if (isNaN(newLat) || isNaN(newLng)) return;
    setFormData(prev => ({
      ...prev,
      numLatitude: Number(newLat).toFixed(6),
      numLongitude: Number(newLng).toFixed(6)
    }));
    findNearestAddressSuggestion(newLat, newLng);
  };

  const handleCenterOnPin = () => {
    if (mapRef.current && !isNaN(validLat) && !isNaN(validLng)) {
      mapRef.current.flyTo([validLat, validLng], Math.max(mapRef.current.getZoom(), 16));
    }
  };

  return (
    <div className="fixed inset-0 z-[200] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-0 sm:p-4 animate-fadeIn">
      <div className="bg-slate-900 w-full max-w-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden border-0 sm:border border-slate-700/80 h-[100dvh] sm:h-auto sm:max-h-[92dvh] text-slate-100">
        
        {/* CABEÇALHO PADRONIZADO */}
        <div className="px-3 py-2 sm:px-6 sm:py-3.5 bg-slate-900 border-b border-slate-700/80 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button 
              type="button"
              onClick={onClose} 
              className="text-[11px] sm:text-xs px-2 py-1 sm:px-2.5 sm:py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-lg font-semibold transition-colors flex items-center gap-1 shrink-0 cursor-pointer"
            >
              ← Voltar
            </button>
            <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 flex items-center justify-center text-white shadow-md shadow-emerald-950/50 shrink-0">
              <MapPin size={16} className="sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-lg font-bold text-white tracking-tight truncate">
                {isNew ? 'Cadastrar Novo Hidrante' : `Editar Hidrante: ${formData.codHidrante || initialCode}`}
              </h2>
              <p className="text-[10px] sm:text-xs text-slate-400 truncate">
                {isNew ? 'Georreferenciamento e dados cadastrais no DF' : 'Atualização de dados cadastrais e posição no mapa'}
              </p>
            </div>
          </div>
          <button 
            type="button"
            onClick={onClose} 
            className="p-1 sm:p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
            title="Fechar"
          >
            <X size={18} className="sm:w-5 sm:h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          
          <div className="p-2.5 sm:p-4 flex-1 overflow-y-auto flex flex-col gap-2.5 sm:gap-4">
            <div className="flex flex-col md:flex-row gap-2.5 sm:gap-4">
              
              <div className="w-full md:w-1/2 flex flex-col gap-2 sm:gap-3">
                
                {/* Foto de Perfil */}
                <div className="flex flex-col gap-1.5 bg-slate-900/50 p-2 sm:p-3 rounded-lg border border-slate-700">
                  <div className="flex flex-col">
                    <label className="font-bold text-slate-300 text-[11px] sm:text-sm flex items-center justify-between">
                      <span>Foto de Perfil do Hidrante</span>
                    </label>
                    <p className="text-[10px] sm:text-[11px] text-amber-300/90 font-medium leading-tight">
                      Registre uma foto vertical de perfil do hidrante.
                    </p>
                  </div>
                  {!formData.fotoPerfil ? (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => cameraInputRef.current?.click()}
                        className="py-1.5 sm:py-2.5 px-2 rounded-lg bg-emerald-700/80 hover:bg-emerald-600 border border-emerald-500/60 text-white font-bold text-[11px] sm:text-sm active:scale-95 transition-all flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        <Camera size={15} />
                        <span className="truncate">Tirar Foto</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => galleryInputRef.current?.click()}
                        className="py-1.5 sm:py-2.5 px-2 rounded-lg bg-slate-750 hover:bg-slate-700 border border-slate-600 text-slate-200 font-bold text-[11px] sm:text-sm active:scale-95 transition-all flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        <ImageIcon size={15} className="text-cyan-400" />
                        <span className="truncate">Galeria</span>
                      </button>
                    </div>
                  ) : (
                    <div className="relative">
                      <img src={formData.fotoPerfil} alt="Preview do Hidrante" className="w-full h-24 sm:h-36 object-cover rounded border border-slate-600" />
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, fotoPerfil: '' }))}
                        className="absolute top-1.5 right-1.5 bg-red-600 text-white py-0.5 px-2 rounded-full font-bold text-[10px] sm:text-xs shadow hover:bg-red-700 transition-colors flex items-center gap-1"
                      >
                        <Trash2 size={11} />
                        Remover Foto
                      </button>
                    </div>
                  )}
                  <input 
                    type="file" 
                    accept="image/*" 
                    capture="environment" 
                    className="hidden" 
                    ref={cameraInputRef}
                    onChange={handleImageUpload}
                  />
                  <input 
                    type="file" 
                    accept="image/*" 
                    className="hidden" 
                    ref={galleryInputRef}
                    onChange={handleImageUpload}
                  />
                </div>

                {/* Linha dupla compacta: RA e Código do Hidrante */}
                <div className="grid grid-cols-12 gap-2">
                  {/* Região Administrativa (RA) */}
                  <div className="col-span-7 flex flex-col gap-0.5">
                    <div className="flex justify-between items-center">
                      <label className="text-[10px] sm:text-xs text-slate-400 font-bold uppercase truncate">
                        RA {isNew && <span className="text-red-400">*</span>}
                      </label>
                      <span className="text-[9px] text-slate-500 font-semibold hidden sm:inline">Ordem Alfabética</span>
                    </div>
                    <select 
                      name="dscLocalidade" 
                      value={formData.dscLocalidade} 
                      onChange={handleRAChange} 
                      required={isNew}
                      className="bg-slate-900 border border-slate-700 rounded py-1.5 px-2 text-xs sm:text-sm text-white focus:outline-none focus:border-amber-500 truncate"
                    >
                      <option value="">Selecione a RA...</option>
                      {sortedRAList.map(ra => (
                        <option key={ra.name} value={ra.name}>{ra.name}</option>
                      ))}
                    </select>
                  </div>

                  {/* Código do Hidrante */}
                  <div className="col-span-5 flex flex-col gap-0.5">
                    <div className="flex justify-between items-center">
                      <label className="text-[10px] sm:text-xs text-slate-400 font-bold uppercase truncate">Código</label>
                      {isNew && (
                        <span className="text-[9px] text-emerald-400 font-bold bg-emerald-950/60 px-1 rounded border border-emerald-800 truncate hidden sm:inline">
                          Automático
                        </span>
                      )}
                    </div>
                    <input 
                      name="codHidrante" 
                      value={formData.codHidrante} 
                      readOnly
                      placeholder={isNew ? "Auto..." : ""}
                      className="border border-slate-700 rounded py-1.5 px-2 text-xs sm:text-sm font-mono bg-slate-900/70 text-emerald-400 font-bold cursor-not-allowed" 
                    />
                  </div>
                </div>

                {/* Endereço com Sugestões Inteligentes (estilo iFood) */}
                <div className="flex flex-col gap-0.5 relative" ref={addressInputRef}>
                  <div className="flex justify-between items-center gap-2">
                    <label className="text-[10px] sm:text-xs text-slate-400 font-bold uppercase flex items-center gap-1">
                      Endereço {isNew && <span className="text-red-400">*</span>}
                    </label>
                    <div className="flex items-center gap-2">
                      {formData.numLatitude && formData.numLongitude && (
                        <button
                          type="button"
                          onClick={handleAutoFillFromCoords}
                          className="text-[9px] sm:text-[10px] text-cyan-400 hover:text-cyan-300 flex items-center gap-1 font-bold cursor-pointer"
                          title="Buscar endereço e condomínio/bairro pelas coordenadas no OSM"
                        >
                          <LocateFixed size={10} />
                          Preencher pelo GPS
                        </button>
                      )}
                      <span className="text-[9px] sm:text-[10px] text-amber-400 hidden sm:flex items-center gap-1 font-semibold">
                        <Sparkles size={10} />
                        Sugestões ao digitar
                      </span>
                    </div>
                  </div>
                  <div className="relative">
                    <input 
                      name="dscEndereco" 
                      value={formData.dscEndereco} 
                      onChange={handleChange} 
                      onFocus={() => setShowAddressDropdown(true)}
                      required={isNew}
                      placeholder="Ex: Quadra 02 Conjunto A Lote 15, Av. Central..."
                      autoComplete="off"
                      className="w-full bg-slate-900 border border-slate-700 rounded py-1.5 px-2 pr-7 text-xs sm:text-sm text-white focus:outline-none focus:border-amber-500" 
                    />
                    {isLoadingSuggestions && (
                      <Loader2 size={13} className="absolute right-2 top-2.5 text-amber-400 animate-spin" />
                    )}
                  </div>

                  {/* Chip de Endereço Sugerido a partir do Pino do Mapa */}
                  {mapSuggestedAddress && mapSuggestedAddress.address !== formData.dscEndereco && (
                    <div 
                      onClick={() => {
                        setFormData(prev => ({
                          ...prev,
                          dscEndereco: mapSuggestedAddress.address,
                          dscPontoReferencia: mapSuggestedAddress.reference || prev.dscPontoReferencia,
                          dscLocalidade: mapSuggestedAddress.ra || prev.dscLocalidade
                        }));
                      }}
                      className="mt-0.5 p-1 bg-amber-950/40 border border-amber-500/40 rounded-lg text-[10px] sm:text-xs text-amber-300 flex items-center justify-between cursor-pointer hover:bg-amber-900/50 transition-all"
                    >
                      <div className="flex items-center gap-1 truncate">
                        <MapPin size={11} className="text-amber-400 shrink-0" />
                        <span className="truncate"><strong>No mapa:</strong> {mapSuggestedAddress.address}</span>
                      </div>
                      <span className="text-[9px] font-bold text-amber-400 underline shrink-0 ml-1.5">Usar este</span>
                    </div>
                  )}

                  {/* Dropdown de Sugestões de Endereço (iFood Style) */}
                  {showAddressDropdown && (localAddressSuggestions.length > 0 || apiSuggestions.length > 0) && (
                    <div className="absolute left-0 right-0 top-full mt-1 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl z-[300] max-h-56 overflow-y-auto divide-y divide-slate-800">
                      <div className="p-1.5 bg-slate-850 text-[10px] font-bold uppercase text-slate-400 flex items-center justify-between">
                        <span>Sugestões de Endereço</span>
                        <button 
                          type="button" 
                          onClick={() => setShowAddressDropdown(false)}
                          className="text-slate-400 hover:text-white"
                        >
                          ✕
                        </button>
                      </div>

                      {/* Sugestões da Base de Dados de Hidrantes */}
                      {localAddressSuggestions.map((sug, idx) => (
                        <div
                          key={`loc_${idx}`}
                          onClick={() => handleSelectSuggestion(sug)}
                          className="p-2.5 hover:bg-slate-800 cursor-pointer transition-colors flex items-start gap-2 text-left"
                        >
                          <MapPin size={15} className="text-emerald-400 shrink-0 mt-0.5" />
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-bold text-white truncate">{sug.address}</div>
                            {sug.reference && (
                              <div className="text-[10px] text-slate-400 truncate">Ref: {sug.reference}</div>
                            )}
                            <div className="text-[10px] text-emerald-400 font-semibold">
                              {sug.ra || 'Distrito Federal'} • Base Netuno
                            </div>
                          </div>
                        </div>
                      ))}

                      {/* Sugestões OSM / Mapa */}
                      {apiSuggestions.map((sug, idx) => (
                        <div
                          key={`osm_${idx}`}
                          onClick={() => handleSelectSuggestion(sug)}
                          className="p-2.5 hover:bg-slate-800 cursor-pointer transition-colors flex items-start gap-2 text-left"
                        >
                          <Navigation size={14} className="text-cyan-400 shrink-0 mt-0.5" />
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-bold text-white truncate">{sug.address}</div>
                            <div className="text-[10px] text-slate-400 truncate">{sug.fullTitle}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Ponto de Referência */}
                <div className="flex flex-col gap-0.5">
                  <label className="text-[10px] sm:text-xs text-slate-400 font-bold uppercase">
                    Ponto de Referência {isNew && <span className="text-red-400">*</span>}
                  </label>
                  <input 
                    name="dscPontoReferencia" 
                    value={formData.dscPontoReferencia} 
                    onChange={handleChange} 
                    required={isNew}
                    placeholder="Ex: Em frente à farmácia / esquina / portaria"
                    className="bg-slate-900 border border-slate-700 rounded py-1.5 px-2 text-xs sm:text-sm text-white focus:outline-none focus:border-amber-500" 
                  />
                </div>
                
                {/* Coordenadas */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[10px] sm:text-xs text-slate-400 font-bold uppercase">Latitude (Lat)</label>
                    <input 
                      type="text" 
                      name="numLatitude" 
                      value={formData.numLatitude} 
                      onChange={handleChange} 
                      onBlur={() => handleCoordinateBlur('numLatitude')}
                      placeholder="-15.820000"
                      className="bg-slate-900 border border-slate-700 rounded py-1 px-2 text-xs text-white font-mono focus:border-amber-500 outline-none" 
                    />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[10px] sm:text-xs text-slate-400 font-bold uppercase">Longitude (Lng)</label>
                    <input 
                      type="text" 
                      name="numLongitude" 
                      value={formData.numLongitude} 
                      onChange={handleChange} 
                      onBlur={() => handleCoordinateBlur('numLongitude')}
                      placeholder="-47.980000"
                      className="bg-slate-900 border border-slate-700 rounded py-1 px-2 text-xs text-white font-mono focus:border-amber-500 outline-none" 
                    />
                  </div>
                </div>
                <span className="text-[10px] sm:text-[11px] text-slate-400 italic leading-tight">
                  Dica: Arraste o mapa livremente. Toque em qualquer ponto ou arraste o pino vermelho para ajustar a posição exata.
                </span>

                {/* Campo Processo SEI (exibido para hidrantes com problema ou com processo já vinculado) */}
                {!isNew && (getHydrantCurrentProblemSnapshot(hidrante) || formData.processoSei) && (
                  <div className="mt-1 p-2.5 rounded-lg bg-amber-950/30 border border-amber-500/40 flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[10px] sm:text-xs text-amber-300 font-bold uppercase flex items-center gap-1.5">
                        <FileText size={13} className="text-amber-400 shrink-0" />
                        <span>Processo SEI (Manutenção CAESB)</span>
                      </label>
                      {formData.processoSei && (
                        <button
                          type="button"
                          onClick={() => setFormData(prev => ({ ...prev, processoSei: '', processoSeiProblema: '' }))}
                          className="text-[10px] text-slate-400 hover:text-red-300 underline cursor-pointer"
                        >
                          Limpar
                        </button>
                      )}
                    </div>
                    {getHydrantCurrentProblemSnapshot(hidrante) && (
                      <div className="text-[10px] text-amber-200/90 bg-amber-950/50 px-2 py-1 rounded border border-amber-500/20 truncate" title={getHydrantCurrentProblemSnapshot(hidrante)}>
                        <strong>Problema atual:</strong> {getHydrantCurrentProblemSnapshot(hidrante)}
                      </div>
                    )}
                    <input
                      type="text"
                      name="processoSei"
                      value={formData.processoSei}
                      onChange={handleChange}
                      placeholder="Ex: 00053-00012345/2026-10"
                      className="bg-slate-900 border border-amber-500/40 rounded py-1.5 px-2 text-xs sm:text-sm text-white font-mono focus:outline-none focus:border-amber-400"
                    />
                    <span className="text-[10px] text-slate-400 leading-tight">
                      No próximo Relatório CAESB, será enfatizado se este hidrante já foi registrado neste processo pelo mesmo problema.
                    </span>
                  </div>
                )}
              </div>

              {/* Container do Mapa com Satélite, Navegação Livre e Botões de Controle */}
              <div className="w-full md:w-1/2 min-h-[260px] h-[300px] sm:h-[340px] md:h-auto md:min-h-[420px] border border-slate-600 rounded-lg overflow-hidden relative shadow-inner z-0">
                 
                 {/* Botões de Ação sobre o Mapa */}
                 <div className="absolute top-2 right-2 z-[1000] flex flex-col items-end gap-1.5 pointer-events-auto">
                   {/* Botão para Centralizar a Câmera no Pino */}
                   <button
                     type="button"
                     onClick={handleCenterOnPin}
                     className="px-2.5 py-1 rounded-full text-[10px] sm:text-xs font-bold shadow-xl border bg-slate-900/90 hover:bg-slate-800 text-slate-200 border-slate-600 backdrop-blur-md flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                     title="Centralizar o mapa no pino vermelho"
                   >
                     <Crosshair size={12} className="text-red-400" />
                     <span>Focar no Pino</span>
                   </button>

                   {/* Botão de Localização GPS do Usuário */}
                   <button
                     type="button"
                     onClick={() => handleFetchCurrentGPS(false)}
                     disabled={isLocatingGPS}
                     className={`px-2.5 py-1 rounded-full text-[10px] sm:text-xs font-bold shadow-xl border backdrop-blur-md flex items-center gap-1.5 transition-all active:scale-95 ${
                       isLocatingGPS
                         ? 'bg-slate-900/90 text-amber-300 border-amber-500/50 cursor-wait'
                         : (gpsObtained
                             ? 'bg-emerald-950/90 hover:bg-emerald-900 text-emerald-300 border-emerald-500 shadow-emerald-950/50'
                             : 'bg-slate-900/90 hover:bg-slate-800 text-slate-200 border-slate-600')
                     }`}
                     title="Centralizar e mover o pino para a sua localização atual via GPS"
                   >
                     {isLocatingGPS ? (
                       <Loader2 size={12} className="animate-spin text-amber-400" />
                     ) : (
                       <LocateFixed size={12} className={gpsObtained ? 'text-emerald-400' : 'text-slate-300'} />
                     )}
                     <span>{isLocatingGPS ? 'Obtendo GPS...' : (gpsObtained ? 'GPS Localizado' : 'Minha Localização')}</span>
                   </button>
                 </div>

                 {/* Dica flutuante no rodapé do mapa */}
                 <div className="absolute bottom-2 left-2 right-2 z-[1000] pointer-events-none flex justify-center">
                   <span className="bg-slate-950/85 backdrop-blur-md border border-slate-700/80 px-2.5 py-0.5 rounded-full text-[10px] text-slate-300 shadow-lg text-center truncate">
                     Toque no mapa ou arraste o pino para reposicionar
                   </span>
                 </div>

                 <MapContainer 
                   center={[validLat, validLng]} 
                   zoom={16} 
                   scrollWheelZoom={true}
                   style={{ height: '100%', width: '100%' }}
                 >
                    {/* Camada Google Satélite Híbrido idêntica à tela principal */}
                    <TileLayer
                      attribution='&copy; Google Maps'
                      url="https://mt0.google.com/vt/lyrs=y&hl=pt-BR&x={x}&y={y}&z={z}"
                      maxZoom={20}
                    />
                    <MapInstanceBridge onMapReady={handleMapReady} />
                    <HydrantMapPin 
                      position={[validLat, validLng]} 
                      onLocationChange={handleLocationChange} 
                    />
                 </MapContainer>
              </div>
            </div>
          </div>

          {/* Footer Fixo sempre visível e nunca sobreposto */}
          <div className="px-3 py-2 sm:px-4 sm:py-3 bg-slate-900 border-t border-slate-700/80 flex items-center justify-between gap-2 sm:gap-3 shrink-0 z-30 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
            {!isNew && (currentUser?.role === 'gestor' || currentUser?.role === 'admin') && onDeleteHydrant ? (
              <button 
                type="button" 
                onClick={() => setShowConfirmDelete(true)} 
                className="py-1.5 px-2.5 sm:py-2.5 sm:px-3 bg-red-950/80 hover:bg-red-900 text-red-300 border border-red-800/80 font-bold rounded-lg transition-colors active:scale-95 text-xs sm:text-sm flex items-center gap-1.5 cursor-pointer shrink-0"
                title="Excluir hidrante permanentemente da base"
              >
                <Trash2 size={15} className="text-red-400" />
                <span className="hidden sm:inline">Excluir Hidrante</span>
                <span className="sm:hidden">Excluir</span>
              </button>
            ) : null}

            <div className="flex items-center gap-2 sm:gap-3 flex-1 justify-end">
              <button 
                type="button" 
                onClick={onClose} 
                className="py-1.5 px-3 sm:py-2 sm:px-4 bg-slate-800 text-slate-300 border border-slate-700 font-bold rounded-lg hover:bg-slate-700 hover:text-white transition-colors active:scale-95 text-xs sm:text-sm cursor-pointer"
              >
                Cancelar
              </button>
              <button 
                type="submit" 
                className="py-1.5 px-3.5 sm:py-2 sm:px-4 bg-emerald-600 text-white font-bold rounded-lg shadow-lg shadow-emerald-950/50 hover:bg-emerald-500 transition-colors flex items-center justify-center gap-1.5 active:scale-95 text-xs sm:text-sm cursor-pointer"
              >
                <Save size={16} />
                {isNew ? 'Salvar Hidrante' : 'Salvar Alterações'}
              </button>
            </div>
          </div>
        </form>

        {/* Modal de Confirmação: Salvar ou Descartar */}
        {showConfirmSave && (
          <div className="fixed inset-0 z-[9999] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-emerald-500/40 rounded-2xl p-5 max-w-md w-full shadow-2xl flex flex-col gap-4 animate-scaleUp">
              <div className="flex items-center gap-2.5 text-emerald-400 border-b border-slate-800 pb-3">
                <Save size={22} />
                <h3 className="text-base font-bold text-white">Salvar Alterações do Hidrante</h3>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed">
                Deseja <strong className="text-white">salvar</strong> ou <strong className="text-white">descartar</strong> as alterações cadastrais deste hidrante ({formData.codHidrante || 'Novo Hidrante'})?
              </p>
              <div className="flex flex-col sm:flex-row gap-2 justify-end mt-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 bg-slate-800 hover:bg-red-950/60 text-red-400 hover:text-red-300 font-semibold rounded-lg text-xs transition-colors border border-slate-700 hover:border-red-850 cursor-pointer"
                >
                  Descartar Alterações
                </button>
                <button
                  type="button"
                  onClick={() => setShowConfirmSave(false)}
                  className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold rounded-lg text-xs transition-colors border border-slate-700 cursor-pointer"
                >
                  Continuar Editando
                </button>
                <button
                  type="button"
                  onClick={executeSave}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg text-xs transition-colors shadow-lg shadow-emerald-950/50 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Save size={14} /> Salvar Alterações
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal de Confirmação: Excluir Hidrante */}
        {showConfirmDelete && (
          <div className="fixed inset-0 z-[9999] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-red-500/50 rounded-2xl p-5 max-w-md w-full shadow-2xl flex flex-col gap-4 animate-scaleUp">
              <div className="flex items-center gap-2.5 text-red-400 border-b border-slate-800 pb-3">
                <Trash2 size={22} />
                <h3 className="text-base font-bold text-white">Excluir Hidrante da Base</h3>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed">
                Tem certeza que deseja <strong className="text-red-400">EXCLUIR PERMANENTEMENTE</strong> o hidrante <strong className="text-white font-mono">{formData.codHidrante || initialCode}</strong> ({formData.dscLocalidade || 'DF'}) da base de dados? Esta ação não pode ser desfeita.
              </p>
              <div className="flex flex-col sm:flex-row gap-2 justify-end mt-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowConfirmDelete(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold rounded-lg text-xs transition-colors border border-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      if (onDeleteHydrant) {
                        onDeleteHydrant(hidrante);
                      }
                    } catch (err) {
                      console.error('Erro ao excluir hidrante:', err);
                    } finally {
                      setShowConfirmDelete(false);
                      onClose();
                    }
                  }}
                  className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white font-bold rounded-lg text-xs transition-colors shadow-lg shadow-red-950/50 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 size={14} /> Confirmar Exclusão
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
};

export default EditHydrantModal;
