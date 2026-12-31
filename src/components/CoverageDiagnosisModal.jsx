import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  X,
  Search,
  Map as MapIcon,
  List,
  Printer,
  Layers,
  Droplets,
  AlertTriangle,
  ChevronRight,
  ChevronLeft,
  RotateCcw,
  FileText
} from 'lucide-react';
import { MapContainer, TileLayer, Polygon, Polyline, Marker, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { isValidDFCoordinate, calculateDistanceMeters } from '../utils/geoUtils';
import { isUnregisteredHydrant } from '../utils/hydrantStatusUtils';
import { executePrintHtml, generateDocHash } from '../utils/officialPrintUtils';
import { toast } from 'react-toastify';
import { isHidranteRemovido } from '../utils/problemUtils';
import { analyzeCoverage, priorityOf, PRIORITY_LEVELS, RULE_RADIUS } from '../utils/projectionCoverage';
import { printProjectionReport } from '../utils/projectionReport';
import {
  buildRealHydrantFromProjection,
  deleteHydrantProjection,
  loadProjectionOverrides,
  markProjectionConverted,
  mergeProjectionsWithOverrides,
  upsertHydrantProjection
} from '../utils/hydrantProjectionsStorage';
import ProjectionFormModal from './ProjectionFormModal';
import { ProjectionLayer, ProjectionsTab } from './HydrantProjections';
import { RedeCaesbLayer } from './RedeCaesbLayer';
import { REDE_CLASSES, checkNetwork } from '../utils/redeCaesb';
import { PIN_RADIUS, PIN_TYPES, PIN_POPUP, PinCodeLabels, buildPinCard } from './mapPins';
import { openStreetView } from '../utils/streetViewUtils';

function buildHydrantCard(h, type, noteText) {
  return buildPinCard(h.code, type, [
    [h.ra && `RA: ${h.ra}`],
    [h.address],
    [h.reference, 'color:#475569;font-size:11px'],
    [h.problems && `Defeitos: ${h.problems}`, 'color:#b91c1c'],
    [noteText, 'margin-top:4px;font-size:10px;color:#475569']
  ], [
    ['Street View', '#0e7490', () => openStreetView(h.raw)],
    ['Como chegar', '#4338ca', () => window.open(`https://www.google.com/maps/dir/?api=1&destination=${h.lat},${h.lng}`, '_blank', 'noopener,noreferrer')]
  ]);
}

function isPointInRing(lat, lng, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = ((yi > lng) !== (yj > lng)) &&
      (lat < (xj - xi) * (lng - yi) / (yj - yi + 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

const MapClickSelector = ({ onMapClick }) => {
  useMapEvents({
    click(e) {
      if (onMapClick) onMapClick(e.latlng);
    }
  });
  return null;
};

const DF_DEFAULT_BOUNDS = [
  [-16.06, -48.29],
  [-15.50, -47.31]
];

function isHydrantActive(h) {
  return h.flgAtivo === true || h.flgAtivo === 'SIM' || h.flgAtivo === 'S' || h.flgAtivo === 1 || h.flgAtivo === '1';
}

function formatNum(n) {
  return Number(n || 0).toLocaleString('pt-BR');
}

function formatDist(meters) {
  const m = Math.round(Number(meters) || 0);
  if (m >= 1500) {
    return `${(m / 1000).toFixed(2).replace('.', ',')} km (${formatNum(m)} m)`;
  }
  return `${formatNum(m)} m`;
}

function formatDistShort(meters) {
  const m = Math.round(Number(meters) || 0);
  if (m >= 2000) {
    return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
  }
  return `${formatNum(m)} m`;
}

/**
 * Camada imperativa em HTML5 Canvas para plotar/ocultar instantaneamente
 * ~3.000 raios de cobertura de hidrantes operantes e marcadores de inoperantes / Atlas CAESB
 * a 60 FPS sem sobrecarregar o React DOM.
 */
const CanvasCoverageLayer = ({
  activeHydrants,
  coverageHydrants,
  inoperativeHydrants = [],
  unregisteredHydrants = [],
  radiusMeters,
  ruleRadiusOf,
  showRadius,
  showPoints = true,
  showNonActiveHydrants = true
}) => {
  const map = useMap();
  const circlesGroupRef = useRef(null);
  const nonActiveGroupRef = useRef(null);
  const dotsGroupRef = useRef(null);
  const circleInstancesRef = useRef([]);
  const latestOptsRef = useRef({ radiusMeters, showRadius, showPoints, showNonActiveHydrants });
  latestOptsRef.current = { radiusMeters, showRadius, showPoints, showNonActiveHydrants };

  // Recria camadas de operantes apenas quando a lista muda
  useEffect(() => {
    if (!map) return;

    if (dotsGroupRef.current) {
      dotsGroupRef.current.remove();
    }

    const dGroup = L.layerGroup();

    for (let i = 0; i < activeHydrants.length; i++) {
      const h = activeHydrants[i];
      const dot = L.circleMarker([h.lat, h.lng], {
        radius: PIN_RADIUS,
        color: '#ffffff',
        weight: 2,
        fillColor: PIN_TYPES.operante.color,
        fillOpacity: 0.95,
        interactive: true
      });
      dot.bindPopup(() => buildHydrantCard(h, 'operante', 'Cobertura ativa conforme raio selecionado.'), PIN_POPUP);
      dot.on('click', (e) => L.DomEvent.stopPropagation(e));
      dGroup.addLayer(dot);
    }

    dotsGroupRef.current = dGroup;

    if (latestOptsRef.current.showPoints) dGroup.addTo(map);

    return () => {
      dGroup.remove();
    };
  }, [map, activeHydrants]);

  // Raios verdes de todos os hidrantes que contam na cobertura (operantes ou todos, conforme a chave)
  useEffect(() => {
    if (!map) return;
    const cGroup = L.layerGroup();
    const circles = coverageHydrants.map((h) => L.circle([h.lat, h.lng], {
      radius: latestOptsRef.current.radiusMeters,
      color: '#34d399',
      weight: 2,
      opacity: 0.9,
      fillColor: '#10b981',
      fillOpacity: 0.07,
      interactive: false
    }));
    circles.forEach((c) => cGroup.addLayer(c));
    circleInstancesRef.current = circles;
    circlesGroupRef.current = cGroup;
    if (latestOptsRef.current.showRadius) cGroup.addTo(map);
    return () => {
      cGroup.remove();
    };
  }, [map, coverageHydrants]);

  // Camada de referência visual para hidrantes Inoperantes e Não Cadastrados (Atlas CAESB)
  // Só contam na cobertura quando a chave "Todos" está ligada.
  useEffect(() => {
    if (!map) return;

    if (nonActiveGroupRef.current) {
      nonActiveGroupRef.current.remove();
    }

    const naGroup = L.layerGroup();

    for (let i = 0; i < inoperativeHydrants.length; i++) {
      const h = inoperativeHydrants[i];
      const dot = L.circleMarker([h.lat, h.lng], {
        radius: PIN_RADIUS,
        color: '#ffffff',
        weight: 2,
        fillColor: PIN_TYPES.inoperante.color,
        fillOpacity: 0.98,
        interactive: true
      });
      dot.bindPopup(() => buildHydrantCard(h, 'inoperante', 'Precisa de manutenção para voltar a operar. Conta na cobertura apenas com a chave "Todos".'), PIN_POPUP);
      dot.on('click', (e) => L.DomEvent.stopPropagation(e));
      naGroup.addLayer(dot);
    }

    for (let i = 0; i < unregisteredHydrants.length; i++) {
      const h = unregisteredHydrants[i];
      const dot = L.circleMarker([h.lat, h.lng], {
        radius: PIN_RADIUS,
        color: '#ffffff',
        weight: 2,
        fillColor: PIN_TYPES.atlas.color,
        fillOpacity: 0.98,
        interactive: true
      });
      dot.bindPopup(() => buildHydrantCard(h, 'atlas', 'Mapeado no Atlas CAESB, aguardando constatação em campo. Conta na cobertura apenas com a chave "Todos".'), PIN_POPUP);
      dot.on('click', (e) => L.DomEvent.stopPropagation(e));
      naGroup.addLayer(dot);
    }

    nonActiveGroupRef.current = naGroup;
    if (latestOptsRef.current.showNonActiveHydrants) {
      naGroup.addTo(map);
      if (dotsGroupRef.current && map.hasLayer(dotsGroupRef.current)) {
        dotsGroupRef.current.eachLayer((l) => l.bringToFront && l.bringToFront());
      }
    }

    return () => {
      naGroup.remove();
    };
  }, [map, inoperativeHydrants, unregisteredHydrants]);

  // Liga/desliga os raios instantaneamente (< 2ms)
  useEffect(() => {
    if (!map || !circlesGroupRef.current) return;
    if (showRadius) {
      if (!map.hasLayer(circlesGroupRef.current)) {
        circlesGroupRef.current.addTo(map);
      }
    } else if (map.hasLayer(circlesGroupRef.current)) {
      circlesGroupRef.current.removeFrom(map);
    }
  }, [map, showRadius]);

  // Liga/desliga os pontos centrais dos hidrantes operantes
  useEffect(() => {
    if (!map || !dotsGroupRef.current) return;
    if (showPoints) {
      if (!map.hasLayer(dotsGroupRef.current)) {
        dotsGroupRef.current.addTo(map);
      }
    } else if (map.hasLayer(dotsGroupRef.current)) {
      dotsGroupRef.current.removeFrom(map);
    }
  }, [map, showPoints]);

  // Liga/desliga os hidrantes inoperantes e não cadastrados (Atlas CAESB)
  useEffect(() => {
    if (!map || !nonActiveGroupRef.current) return;
    if (showNonActiveHydrants) {
      if (!map.hasLayer(nonActiveGroupRef.current)) {
        nonActiveGroupRef.current.addTo(map);
      }
    } else if (map.hasLayer(nonActiveGroupRef.current)) {
      nonActiveGroupRef.current.removeFrom(map);
    }
  }, [map, showNonActiveHydrants]);

  // Atualiza o raio em tempo real sem recriar os elementos
  useEffect(() => {
    const list = circleInstancesRef.current;
    for (let i = 0; i < list.length; i++) {
      list[i].setRadius(ruleRadiusOf ? ruleRadiusOf(coverageHydrants[i]) : radiusMeters);
    }
  }, [radiusMeters, ruleRadiusOf, coverageHydrants]);

  return null;
};

/**
 * Camada HTML5 Canvas de alta performance para renderizar a Malha Fina v2 (100m x 100m)
 * desenha apenas as células dentro do viewport atual com ctx.fillRect (< 4ms).
 */
const CanvasMeshV2Layer = ({ meshMeta, uncoveredCells, selectedRAIndex, visible }) => {
  const map = useMap();
  const layerRef = useRef(null);
  const propsRef = useRef({ meshMeta, uncoveredCells, selectedRAIndex, visible });
  propsRef.current = { meshMeta, uncoveredCells, selectedRAIndex, visible };

  useEffect(() => {
    if (!map) return;

    const MeshCanvasLayer = L.Layer.extend({
      onAdd(m) {
        this._map = m;
        const canvas = L.DomUtil.create('canvas', 'leaflet-mesh-v2-layer');
        canvas.style.position = 'absolute';
        canvas.style.pointerEvents = 'none';
        this._canvas = canvas;
        // Abaixo da rede de água (350) e dos pinos (400), para a mancha não tingir os dois
        const pane = m.getPane('malhaDescoberta') || m.createPane('malhaDescoberta');
        pane.style.zIndex = 340;
        pane.appendChild(canvas);
        m.on('moveend zoomend resize viewreset', this._redraw, this);
        this._redraw();
      },
      onRemove(m) {
        m.off('moveend zoomend resize viewreset', this._redraw, this);
        if (this._canvas && this._canvas.parentNode) {
          this._canvas.parentNode.removeChild(this._canvas);
        }
        this._canvas = null;
      },
      _redraw() {
        const m = this._map;
        const canvas = this._canvas;
        if (!m || !canvas) return;

        const size = m.getSize();
        const topLeft = m.containerPointToLayerPoint([0, 0]);
        L.DomUtil.setPosition(canvas, topLeft);

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (canvas.width !== size.x * dpr || canvas.height !== size.y * dpr) {
          canvas.width = size.x * dpr;
          canvas.height = size.y * dpr;
          canvas.style.width = `${size.x}px`;
          canvas.style.height = `${size.y}px`;
        }

        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, size.x, size.y);

        const { meshMeta: meta, uncoveredCells: cells, selectedRAIndex: selRa, visible: isVis } = propsRef.current;
        if (!isVis || !meta || !cells || !cells.length) return;

        const bounds = m.getBounds();
        const minLat = bounds.getSouth();
        const maxLat = bounds.getNorth();
        const minLng = bounds.getWest();
        const maxLng = bounds.getEast();

        const { originLat, originLng, latStep, lngStep } = meta;
        const minRow = Math.floor((minLat - originLat) / latStep) - 1;
        const maxRow = Math.ceil((maxLat - originLat) / latStep) + 1;
        const minCol = Math.floor((minLng - originLng) / lngStep) - 1;
        const maxCol = Math.ceil((maxLng - originLng) / lngStep) + 1;

        // Calcula tamanho em pixels de 1 célula usando o centro do mapa
        const cLat = (minLat + maxLat) / 2;
        const cLng = (minLng + maxLng) / 2;
        const p0 = m.latLngToContainerPoint([cLat, cLng]);
        const p1 = m.latLngToContainerPoint([cLat + latStep, cLng + lngStep]);
        const cellW = Math.max(2, Math.abs(p1.x - p0.x) + 0.6);
        const cellH = Math.max(2, Math.abs(p1.y - p0.y) + 0.6);

        for (let i = 0; i < cells.length; i += 5) {
          const r = cells[i];
          if (r < minRow || r > maxRow) continue;
          const c = cells[i + 1];
          if (c < minCol || c > maxCol) continue;

          const raIdx = cells[i + 2];
          const kind = cells[i + 3];
          const flags = cells[i + 4];

          const lat = originLat + (r + 1) * latStep;
          const lng = originLng + c * lngStep;
          const pt = m.latLngToContainerPoint([lat, lng]);

          const isDimmed = selRa >= 0 && raIdx !== selRa;
          const alpha = isDimmed ? 0.26 : selRa >= 0 ? 0.50 : 0.44;

          // Vermelho: área descoberta; roxo (bit 2, só no modo NBR): sem rede CAESB compatível
          ctx.fillStyle = flags & 2 ? `rgba(168, 85, 247, ${alpha})` : `rgba(239, 68, 68, ${alpha})`;

          ctx.fillRect(pt.x, pt.y, cellW, cellH);
        }
      }
    });

    const layer = new MeshCanvasLayer();
    layer.addTo(map);
    layerRef.current = layer;

    return () => {
      layer.remove();
      layerRef.current = null;
    };
  }, [map]);

  useEffect(() => {
    if (layerRef.current) {
      layerRef.current._redraw();
    }
  }, [meshMeta, uncoveredCells, selectedRAIndex, visible]);

  return null;
};

/**
 * Controlador de câmera e redimensionamento do mapa exclusivo
 */
const MapCameraController = ({ targetBounds, triggerKey, mobilePane }) => {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    const t = setTimeout(() => {
      map.invalidateSize();
    }, 80);
    return () => clearTimeout(t);
  }, [map, mobilePane]);

  useEffect(() => {
    if (!map || !targetBounds) return;
    const t = setTimeout(() => {
      map.invalidateSize();
      try {
        map.fitBounds(targetBounds, {
          padding: [38, 38],
          maxZoom: 16,
          animate: true,
          duration: 0.65
        });
      } catch (err) {
        console.warn('fitBounds warning:', err);
      }
    }, 60);
    return () => clearTimeout(t);
  }, [map, targetBounds, triggerKey]);

  return null;
};

function createNearestHydrantIcon(rank, code, distMeters) {
  const colors = ['#f59e0b', '#38bdf8', '#a78bfa'];
  const bg = colors[rank - 1] || '#f59e0b';
  return L.divIcon({
    className: 'coverage-nearest-hydrant-icon',
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);pointer-events:auto;">
        <div style="
          background:#0f172a;
          color:#f8fafc;
          border:1.5px solid ${bg};
          border-radius:6px;
          padding:2px 6px;
          font-size:10px;
          font-weight:800;
          white-space:nowrap;
          box-shadow:0 3px 10px rgba(0,0,0,0.65);
          margin-bottom:3px;
          line-height:1.2;
        ">
          <span style="color:${bg};">${rank}º</span> ${code} • <span style="color:#fde047;">${formatDistShort(distMeters)}</span>
        </div>
        <div style="
          width:20px;
          height:20px;
          border-radius:50%;
          background:#10b981;
          border:3px solid ${bg};
          box-shadow:0 0 0 3px rgba(15,23,42,0.85), 0 0 12px ${bg};
        "></div>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0]
  });
}

function createAreaLabelIcon(title, subtitle, hasWater) {
  const accent = hasWater ? '#22d3ee' : '#c084fc';
  return L.divIcon({
    className: 'coverage-area-label-icon',
    html: `
      <div style="
        transform:translate(-50%,-50%);
        background:rgba(2,6,23,0.97);
        border:2px solid ${accent};
        border-radius:10px;
        padding:6px 11px;
        color:#ffffff;
        text-align:center;
        white-space:nowrap;
        box-shadow:0 8px 24px rgba(0,0,0,0.92), 0 0 0 2px rgba(2,6,23,0.85);
        pointer-events:none;
      ">
        <div style="font-size:12px;font-weight:900;color:#ffffff;line-height:1.25;letter-spacing:0.01em;">${title}</div>
        <div style="font-size:10px;font-weight:700;color:#67e8f9;margin-top:2px;">${subtitle}</div>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0]
  });
}

const CoverageDiagnosisModal = ({ isOpen, onClose, hidrantes = [], currentUser, onConvertProjectionToRealHydrant }) => {
  const [dataset, setDataset] = useState(null);
  const [meshV2, setMeshV2] = useState(null);
  // Projeções NBR 12218: base calculada + edições dos gestores
  const [projectionData, setProjectionData] = useState(null);
  const [projectionOverrides, setProjectionOverrides] = useState(loadProjectionOverrides);
  const [nbrMode, setNbrMode] = useState(true);
  const [coverageScope, setCoverageScope] = useState('all'); // 'all' | 'active'
  const [showProjections, setShowProjections] = useState(true);
  const [levels, setLevels] = useState(() => PRIORITY_LEVELS.map((l) => l.id));
  const [simulateProjections, setSimulateProjections] = useState(false);
  const [projectionForm, setProjectionForm] = useState(null); // { mode, projection }
  const [pickTarget, setPickTarget] = useState(null); // { mode, projection } aguardando clique no mapa
  const [focusProjection, setFocusProjection] = useState(null); // { id }: objeto novo a cada clique reabre o popup
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);

  // Abas do relatório: 'ras' | 'localities' | 'methodology'
  const [activeTab, setActiveTab] = useState('localities');
  // Mobile view switcher: 'list' | 'map'
  const [mobilePane, setMobilePane] = useState('list');

  // Filtros da lista
  const [searchTerm, setSearchTerm] = useState('');
  const [raFilter, setRaFilter] = useState('');
  // Sugestão B: 'all' | 'with_water' | 'without_water'
  const [waterFilter, setWaterFilter] = useState('all');

  // Controles do Mapa Exclusivo
  const [showCoverageRadius, setShowCoverageRadius] = useState(true);
  const [showMapOptions, setShowMapOptions] = useState(false); // só no celular; no desktop o painel fica aberto
  const [radiusMeters, setRadiusMeters] = useState(300); // 150 | 300 | 500
  const [showUncoveredPolygons, setShowUncoveredPolygons] = useState(true);
  const [showNonActiveHydrants, setShowNonActiveHydrants] = useState(true);
  const [redeVisible, setRedeVisible] = useState(() => REDE_CLASSES.map(() => false)); // por faixa de diâmetro
  const redeHitRef = useRef(null);
  const engineMode = 'v2';
  const showNonResPoles = true;
  // Sugestão C: 'satellite' | 'clean' (padrão satélite, igual ao mapa principal)
  const [baseMap, setBaseMap] = useState('satellite');

  // Seleção sincronizada Lista <-> Mapa
  const [selectedRAName, setSelectedRAName] = useState(null);
  const [selectedLocalityId, setSelectedLocalityId] = useState(null);
  const [clickedArea, setClickedArea] = useState(null);
  const [cameraBounds, setCameraBounds] = useState(DF_DEFAULT_BOUNDS);
  const [cameraTrigger, setCameraTrigger] = useState(0);
  const listContainerRef = useRef(null);

  // Carrega os datasets estáticos sob demanda apenas quando o modal abre
  const fetchDataset = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [resBase, resMesh, resProj] = await Promise.all([
        fetch('/data/diagnostico_cobertura_df.json'),
        fetch('/data/diagnostico_malha_v2.json').catch(() => null),
        fetch('/data/projecoes_hidrantes_df.json').catch(() => null)
      ]);
      if (!resBase.ok) throw new Error(`Falha HTTP ${resBase.status}`);
      const json = await resBase.json();
      setDataset(json);
      if (resMesh && resMesh.ok) {
        const meshJson = await resMesh.json();
        setMeshV2(meshJson);
        const projJson = resProj && resProj.ok ? await resProj.json() : null;
        // Arquivos de versões diferentes (cache offline) não podem ser combinados
        if (projJson?.cellPop?.length === meshJson.cells.length / 5) {
          setProjectionData(projJson);
        } else {
          setNbrMode(false);
          toast.warn('Projeções de novos hidrantes indisponíveis. Feche e abra esta tela com internet.');
        }
      }
    } catch (err) {
      console.error('Erro ao carregar diagnostico_cobertura_df.json:', err);
      setLoadError('Não foi possível carregar os polígonos do diagnóstico de cobertura.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen && !dataset && !loading) {
      fetchDataset();
    }
  }, [isOpen, dataset, loading, fetchDataset]);

  // Fechar no ESC
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (projectionForm) setProjectionForm(null);
      else if (pickTarget) setPickTarget(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose, projectionForm, pickTarget]);

  // Edições locais e as que chegam da nuvem disparam o mesmo evento
  useEffect(() => {
    const refresh = () => setProjectionOverrides(loadProjectionOverrides());
    window.addEventListener('netuno:projections-updated', refresh);
    return () => window.removeEventListener('netuno:projections-updated', refresh);
  }, []);

  // Separa hidrantes válidos por situação: Operantes (cobrem área), Inoperantes e Atlas Não Cadastrados (apenas referência visual)
  const { activeHydrants, inoperativeHydrants, unregisteredHydrants, allCoverageHydrants } = useMemo(() => {
    const active = [];
    const all = [];
    const inop = [];
    const unreg = [];
    for (const h of hidrantes || []) {
      if (!isValidDFCoordinate(h.numLatitude, h.numLongitude)) continue;
      const item = {
        id: h._internalId || h.nomHidrante || h.codHidrante,
        code: String(h.nomHidrante || h.codHidrante || 'S/COD').trim(),
        ra: String(h.dscLocalidade || '').trim(),
        address: String(h.dscEndereco || '').trim(),
        reference: String(h.dscPontoReferencia || h.pontoReferencia || '').trim(),
        problems: String(h.problemasHidrante || '').trim(),
        lat: parseFloat(h.numLatitude),
        lng: parseFloat(h.numLongitude),
        raw: h
      };
      // Removido ou não encontrado não existe no local: aparece no mapa, mas nunca conta como cobertura
      if (!isHidranteRemovido(h) && h.classificacao !== 'nao_encontrado' && h.origem !== 'ATLAS_CAESB_NAO_ENCONTRADO') all.push(item);
      if (isUnregisteredHydrant(h)) {
        unreg.push(item);
      } else if (isHydrantActive(h)) {
        active.push(item);
      } else {
        inop.push(item);
      }
    }
    return { activeHydrants: active, inoperativeHydrants: inop, unregisteredHydrants: unreg, allCoverageHydrants: all };
  }, [hidrantes]);

  const coverageHydrants = coverageScope === 'all' ? allCoverageHydrants : activeHydrants;

  const mergedProjections = useMemo(
    () => (projectionData ? mergeProjectionsWithOverrides(projectionData.projections, projectionOverrides) : []),
    [projectionData, projectionOverrides]
  );

  // Relatório e projeções: sempre com todos os hidrantes do sistema, como definido para o estudo
  const analyzeProjections = useCallback(
    (list) => (projectionData && meshV2 ? analyzeCoverage({ mesh: meshV2, rules: projectionData, hydrants: allCoverageHydrants, projections: list }) : null),
    [projectionData, meshV2, allCoverageHydrants]
  );
  // O nível sai da análise com TODAS as projeções, então não muda ao marcar ou desmarcar níveis
  const levelAnalysis = useMemo(() => analyzeProjections(mergedProjections), [analyzeProjections, mergedProjections]);
  const allProjections = useMemo(
    () => mergedProjections
      .map((p) => ({ ...p, priority: priorityOf(levelAnalysis?.gainById.get(p.id)?.pop || 0) }))
      .sort((a, b) => String(a.ra).localeCompare(String(b.ra), 'pt-BR') || a.priority.localeCompare(b.priority) || String(a.code).localeCompare(String(b.code))),
    [mergedProjections, levelAnalysis]
  );
  const projections = useMemo(() => allProjections.filter((p) => levels.includes(p.priority)), [allProjections, levels]);
  // Totais de cobertura só com os níveis marcados; o ganho de cada projeção continua o que definiu o nível dela
  const projectionAnalysis = useMemo(() => {
    if (!levelAnalysis) return null;
    if (projections.length === allProjections.length) return levelAnalysis;
    return { ...analyzeProjections(projections), gainById: levelAnalysis.gainById };
  }, [levelAnalysis, analyzeProjections, projections, allProjections]);
  const mapAnalysis = useMemo(() => {
    if (!nbrMode || !projectionAnalysis || coverageScope === 'all') return projectionAnalysis;
    return analyzeCoverage({ mesh: meshV2, rules: projectionData, hydrants: activeHydrants, projections });
  }, [nbrMode, projectionAnalysis, coverageScope, meshV2, projectionData, activeHydrants, projections]);

  // RA e raio normativo da quadrícula em um ponto (ou da vizinha mais próxima até ~200 m)
  const cellInfoAt = useMemo(() => {
    if (!projectionData || !meshV2) return () => null;
    const { originLat, originLng, latStep, lngStep } = meshV2.meta;
    const index = new Map();
    for (let i = 0; i < meshV2.cells.length; i += 5) index.set(meshV2.cells[i] * 2000 + meshV2.cells[i + 1], i / 5);
    return (lat, lng) => {
      const r = Math.floor((lat - originLat) / latStep);
      const c = Math.floor((lng - originLng) / lngStep);
      for (let ring = 0; ring <= 2; ring++) {
        for (let dr = -ring; dr <= ring; dr++) {
          for (let dc = -ring; dc <= ring; dc++) {
            const i = index.get((r + dr) * 2000 + c + dc);
            if (i !== undefined) {
              return { ra: meshV2.raNames[meshV2.cells[i * 5 + 2]], radius: RULE_RADIUS[projectionData.cellRuleCodes[i]] };
            }
          }
        }
      }
      return null;
    };
  }, [projectionData, meshV2]);

  const ruleRadiusOf = useCallback((h) => cellInfoAt(h.lat, h.lng)?.radius || 600, [cellInfoAt]);

  const warnIfLocalOnly = useCallback((synced) => {
    if (!synced) toast.warn('Salvo só neste aparelho: não foi possível enviar à nuvem. Repita a edição quando houver internet.');
  }, []);

  const labelPins = useMemo(() => {
    const tag = (list, type) => list.map((p) => ({ code: p.code, lat: p.lat, lng: p.lng, type }));
    return [
      ...tag(activeHydrants, 'operante'),
      ...(showNonActiveHydrants ? [...tag(inoperativeHydrants, 'inoperante'), ...tag(unregisteredHydrants, 'atlas')] : []),
      ...(showProjections && projectionAnalysis ? tag(projections, 'projecao') : [])
    ];
  }, [activeHydrants, inoperativeHydrants, unregisteredHydrants, showNonActiveHydrants, showProjections, projectionAnalysis, projections]);

  const handleProjectionAction = useCallback((action, projection) => {
    setFocusProjection(null);
    if (action === 'move') {
      setPickTarget({ mode: 'edit', projection });
    } else if (action === 'delete') {
      if (window.confirm(`Excluir a projeção ${projection.code}? Ela sai do mapa e do relatório.`)) {
        deleteHydrantProjection(projection.id, currentUser).then(warnIfLocalOnly);
      }
    } else {
      setProjectionForm({ mode: action, projection });
    }
  }, [currentUser, warnIfLocalOnly]);

  const handleCreateProjection = () => {
    setPickTarget({ mode: 'create', projection: {} });
    setMobilePane('map');
  };

  const handlePickOnMap = useCallback((lat, lng) => {
    const { mode, projection } = pickTarget;
    const info = cellInfoAt(lat, lng);
    if (!info) {
      toast.error('Ponto fora da área urbana do diagnóstico. Escolha outro local.');
      return;
    }
    const warning = mode === 'create'
      ? 'Criada no mapa: confirmar diâmetro e material da rede com a CAESB.'
      : 'Reposicionada no mapa: confirmar endereço, diâmetro e material da rede com a CAESB.';
    const notes = String(projection.notes || '');
    setPickTarget(null);
    setProjectionForm({
      mode,
      projection: {
        ...projection,
        lat,
        lng,
        ra: info.ra,
        netunoRa: undefined,
        prefix: undefined,
        normativeRadius: info.radius,
        ruleCategory: undefined,
        nearVrp: false,
        notes: notes.includes(warning) ? notes : `${notes} ${warning}`.trim()
      }
    });
  }, [pickTarget, cellInfoAt]);

  const handleSaveProjection = (projection) => {
    setProjectionForm(null);
    upsertHydrantProjection(projection, currentUser).then(warnIfLocalOnly);
    toast.success(`Projeção ${projection.code} salva. O relatório já foi atualizado.`);
  };

  const handleConfirmConvert = (projection) => {
    const real = buildRealHydrantFromProjection(projection, hidrantes, currentUser);
    onConvertProjectionToRealHydrant(real);
    markProjectionConverted(projection.id, real.codHidrante, currentUser).then(warnIfLocalOnly);
    setProjectionForm(null);
  };

  // Índices rápidos do dataset
  const sectorsById = useMemo(() => {
    const map = new Map();
    if (!dataset?.sectors) return map;
    for (const s of dataset.sectors) map.set(s.id, s);
    return map;
  }, [dataset]);

  const localityBySectorId = useMemo(() => {
    const map = new Map();
    if (!dataset?.localities) return map;
    for (const loc of dataset.localities) {
      for (const sid of loc.sectorIds) {
        map.set(sid, loc);
      }
    }
    return map;
  }, [dataset]);

  const raByName = useMemo(() => {
    const map = new Map();
    if (!dataset?.ras) return map;
    for (const r of dataset.ras) map.set(r.name, r);
    return map;
  }, [dataset]);

  const isMacro500 = radiusMeters >= 500;

  // Lista filtrada de RAs
  const filteredRAs = useMemo(() => {
    if (!dataset?.ras) return [];
    const term = searchTerm.trim().toLowerCase();
    return dataset.ras
      .filter((r) => {
        if (term && !r.name.toLowerCase().includes(term)) return false;
        const popDesc = isMacro500 ? r.popDesc500 : r.popDesc300;
        const popWater = isMacro500 ? r.popDesc500ComAgua : r.popDesc300ComAgua;
        if (waterFilter === 'with_water' && popWater <= 0) return false;
        if (waterFilter === 'without_water' && popDesc - popWater <= 0) return false;
        return true;
      })
      .sort((a, b) => {
        const pa = isMacro500 ? a.popDesc500 : a.popDesc300;
        const pb = isMacro500 ? b.popDesc500 : b.popDesc300;
        return pb - pa || b.popUrbana - a.popUrbana;
      });
  }, [dataset, searchTerm, waterFilter, isMacro500]);

  // Lista filtrada de Bairros / Localidades Descobertas
  const filteredLocalities = useMemo(() => {
    if (!dataset?.localities) return [];
    const term = searchTerm.trim().toLowerCase();
    return dataset.localities
      .filter((loc) => {
        const pop = isMacro500 ? loc.pop500 : loc.pop300;
        if (pop <= 0) return false;
        if (raFilter && loc.ra !== raFilter) return false;
        if (waterFilter === 'with_water' && !loc.hasWaterNetwork) return false;
        if (waterFilter === 'without_water' && loc.hasWaterNetwork && loc.waterCoveragePct >= 50) return false;
        if (term) {
          const hay = `${loc.name} ${loc.ra}`.toLowerCase();
          if (!hay.includes(term)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const pa = isMacro500 ? a.pop500 : a.pop300;
        const pb = isMacro500 ? b.pop500 : b.pop300;
        return pb - pa || b.maxDist - a.maxDist;
      });
  }, [dataset, searchTerm, raFilter, waterFilter, isMacro500]);

  const selectedRA = selectedRAName ? raByName.get(selectedRAName) || null : null;
  const selectedLocality = useMemo(() => {
    if (!selectedLocalityId || !dataset?.localities) return null;
    return dataset.localities.find((l) => l.id === selectedLocalityId) || null;
  }, [dataset, selectedLocalityId]);

  // Motor v2: calcula em tempo real (< 25ms) quais células 100m x 100m estão fora do raio selecionado
  // usando spatial hash dos hidrantes operantes vivos do Netuno.
  const uncoveredMeshResult = useMemo(() => {
    if (!meshV2?.cells || !meshV2?.meta || !coverageHydrants.length) {
      return { cells: [], totalCount: 0, nonResCount: 0 };
    }
    if (nbrMode && mapAnalysis) {
      const src = meshV2.cells;
      const cells = [];
      let nonRes = 0;
      for (let i = 0; i < src.length; i += 5) {
        const st = mapAnalysis.state[i / 5];
        if (st === 0 || (st === 1 && simulateProjections)) continue;
        const net = projectionData.cellNet[i / 5] === '2';
        if ((waterFilter === 'with_water' && !net) || (waterFilter === 'without_water' && net)) continue;
        cells.push(src[i], src[i + 1], src[i + 2], src[i + 3], src[i + 4] | (net ? 0 : 2));
        if (src[i + 3] === 2) nonRes++;
      }
      return { cells, totalCount: cells.length / 5, nonResCount: nonRes };
    }
    const { originLat, originLng, latStep, lngStep } = meshV2.meta;
    const raw = meshV2.cells;

    // Spatial hash de hidrantes em buckets de ~600m (0.0055°)
    const B = 0.0055;
    const grid = new Map();
    for (let i = 0; i < coverageHydrants.length; i++) {
      const h = coverageHydrants[i];
      const br = Math.floor((h.lat - originLat) / B);
      const bc = Math.floor((h.lng - originLng) / B);
      const key = (br + 500) * 1000 + (bc + 500);
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(h);
    }

    const rSq = radiusMeters * radiusMeters;
    const cosLat = Math.cos((-15.79 * Math.PI) / 180);
    const mPerLat = 110600;
    const mPerLng = 111320 * cosLat;
    const searchBuckets = Math.max(1, Math.ceil(radiusMeters / 550));

    const out = [];
    let nonResCount = 0;

    for (let i = 0; i < raw.length; i += 5) {
      const kind = raw[i + 3];
      if (kind === 2 && !showNonResPoles) continue;

      const flags = raw[i + 4];
      if (waterFilter === 'with_water' && kind === 0 && (flags & 1) === 0) continue;
      if (waterFilter === 'without_water' && (kind !== 0 || (flags & 1) !== 0)) continue;

      const r = raw[i];
      const c = raw[i + 1];
      const clat = originLat + (r + 0.5) * latStep;
      const clng = originLng + (c + 0.5) * lngStep;

      const br = Math.floor((clat - originLat) / B);
      const bc = Math.floor((clng - originLng) / B);

      let covered = false;
      for (let dr = -searchBuckets; dr <= searchBuckets && !covered; dr++) {
        for (let dc = -searchBuckets; dc <= searchBuckets && !covered; dc++) {
          const bucket = grid.get((br + dr + 500) * 1000 + (bc + dc + 500));
          if (!bucket) continue;
          for (let j = 0; j < bucket.length; j++) {
            const h = bucket[j];
            const dy = (h.lat - clat) * mPerLat;
            const dx = (h.lng - clng) * mPerLng;
            if (dy * dy + dx * dx <= rSq) {
              covered = true;
              break;
            }
          }
        }
      }

      if (!covered) {
        out.push(r, c, raw[i + 2], kind, flags);
        if (kind === 2) nonResCount++;
      }
    }

    return { cells: out, totalCount: out.length / 5, nonResCount };
  }, [meshV2, coverageHydrants, radiusMeters, showNonResPoles, waterFilter, nbrMode, mapAnalysis, simulateProjections, projectionData]);

  const selectedRAIndex = useMemo(() => {
    if (!selectedRAName || !meshV2?.raNames) return -1;
    return meshV2.raNames.indexOf(selectedRAName);
  }, [selectedRAName, meshV2]);

  // Polígonos visíveis de setores descobertos conforme o corte ativo (300m vs 500m)
  const visibleUncoveredSectors = useMemo(() => {
    if (!dataset?.sectors) return [];
    const threshold = isMacro500 ? 500 : 300;
    return dataset.sectors.filter((s) => {
      // Sempre exibe setores pertencentes à localidade selecionada
      if (selectedLocality && selectedLocality.sectorIds.includes(s.id)) return true;
      if (s.baselineDist <= threshold) return false;
      if (waterFilter === 'with_water' && !s.hasWaterNetwork) return false;
      if (waterFilter === 'without_water' && s.hasWaterNetwork) return false;
      return true;
    });
  }, [dataset, isMacro500, waterFilter, selectedLocality]);

  // Calcula em tempo real os 3 hidrantes operantes mais próximos da borda real da área selecionada
  const nearestHydrantLinks = useMemo(() => {
    if (!activeHydrants.length) return [];

    let sampleVertices = [];
    if (selectedLocality) {
      for (const sid of selectedLocality.sectorIds) {
        const sec = sectorsById.get(sid);
        if (sec?.rings?.[0]) {
          const ring = sec.rings[0];
          const step = Math.max(1, Math.floor(ring.length / 18));
          for (let i = 0; i < ring.length; i += step) {
            sampleVertices.push(ring[i]);
          }
        }
      }
      if (!sampleVertices.length && selectedLocality.center) {
        sampleVertices.push(selectedLocality.center);
      }
    } else if (clickedArea) {
      sampleVertices.push([clickedArea.lat, clickedArea.lng]);
    } else if (selectedRA) {
      // Se selecionou uma RA inteira que quase não tem hidrantes (ex.: Água Quente, Arapoanga, 26 de Setembro)
      const raUncovered = visibleUncoveredSectors.filter((s) => s.ra === selectedRA.name);
      if (raUncovered.length > 0 && raUncovered.length <= 30) {
        for (const sec of raUncovered) {
          if (sec.center) sampleVertices.push(sec.center);
        }
      } else {
        return [];
      }
    } else {
      return [];
    }

    if (!sampleVertices.length) return [];

    // Avalia distância mínima de cada hidrante operante até a borda mais próxima da área selecionada
    const candidates = [];
    for (let i = 0; i < activeHydrants.length; i++) {
      const h = activeHydrants[i];
      let bestDist = Infinity;
      let bestVertex = sampleVertices[0];
      for (let j = 0; j < sampleVertices.length; j++) {
        const v = sampleVertices[j];
        const d = calculateDistanceMeters(v[0], v[1], h.lat, h.lng);
        if (d < bestDist) {
          bestDist = d;
          bestVertex = v;
        }
      }
      candidates.push({
        hydrant: h,
        distMeters: Math.round(bestDist),
        fromLatLng: bestVertex,
        toLatLng: [h.lat, h.lng]
      });
    }

    candidates.sort((a, b) => a.distMeters - b.distMeters);
    return candidates.slice(0, 3);
  }, [activeHydrants, selectedLocality, selectedRA, clickedArea, sectorsById, visibleUncoveredSectors]);

  // Ações de clique e enquadramento inteligente
  const handleResetOverview = useCallback(() => {
    setSelectedLocalityId(null);
    setSelectedRAName(null);
    setClickedArea(null);
    setRaFilter('');
    setCameraBounds(DF_DEFAULT_BOUNDS);
    setCameraTrigger((k) => k + 1);
  }, []);

  const handleSelectRA = useCallback((ra, switchMobileToMap = true) => {
    if (!ra) return;
    setSelectedLocalityId(null);
    setClickedArea(null);
    setSelectedRAName(ra.name);
    if (ra.bbox) {
      setCameraBounds([
        [ra.bbox[0], ra.bbox[1]],
        [ra.bbox[2], ra.bbox[3]]
      ]);
      setCameraTrigger((k) => k + 1);
    }
    if (switchMobileToMap) setMobilePane('map');
  }, []);

  const handleSelectLocality = useCallback(
    (loc, switchMobileToMap = true) => {
      if (!loc) return;
      setClickedArea(null);
      setSelectedLocalityId(loc.id);
      setSelectedRAName(loc.ra);

      // Enquadramento inteligente: se o hidrante mais próximo estiver a <= 2,8 km,
      // inclui tanto o polígono do bairro quanto o hidrante mais próximo no mesmo quadro!
      let minLat = loc.bbox[0];
      let minLng = loc.bbox[1];
      let maxLat = loc.bbox[2];
      let maxLng = loc.bbox[3];

      if (activeHydrants.length > 0 && loc.center) {
        let nearest = null;
        let minD = Infinity;
        for (let i = 0; i < activeHydrants.length; i++) {
          const h = activeHydrants[i];
          const d = calculateDistanceMeters(loc.center[0], loc.center[1], h.lat, h.lng);
          if (d < minD) {
            minD = d;
            nearest = h;
          }
        }
        if (nearest && minD <= 2800) {
          if (nearest.lat < minLat) minLat = nearest.lat;
          if (nearest.lng < minLng) minLng = nearest.lng;
          if (nearest.lat > maxLat) maxLat = nearest.lat;
          if (nearest.lng > maxLng) maxLng = nearest.lng;
        }
      }

      // Garante margem mínima para setores muito compactos
      const latPad = Math.max(0.0025, (maxLat - minLat) * 0.15);
      const lngPad = Math.max(0.0025, (maxLng - minLng) * 0.15);
      setCameraBounds([
        [minLat - latPad, minLng - lngPad],
        [maxLat + latPad, maxLng + lngPad]
      ]);
      setCameraTrigger((k) => k + 1);
      if (switchMobileToMap) setMobilePane('map');
    },
    [activeHydrants]
  );

  // Clique direto no mapa (Motor v2 e v1): seleciona localidade conhecida ou mancha v2 + 3 hidrantes mais próximos
  const handleMapClick = useCallback(
    (latlng) => {
      if (!latlng) return;
      const { lat, lng } = latlng;
      if (pickTarget) {
        handlePickOnMap(lat, lng);
        return;
      }
      if (redeHitRef.current?.(latlng)) return;

      // 1. Verifica se clicou dentro de algum setor censitário conhecido (localidade da lista)
      if (dataset?.sectors) {
        for (let i = 0; i < dataset.sectors.length; i++) {
          const sec = dataset.sectors[i];
          if (!sec.bbox || lat < sec.bbox[0] || lat > sec.bbox[2] || lng < sec.bbox[1] || lng > sec.bbox[3]) {
            continue;
          }
          if (sec.rings?.[0] && isPointInRing(lat, lng, sec.rings[0])) {
            const parentLoc = localityBySectorId.get(sec.id);
            if (parentLoc) {
              setActiveTab('localities');
              setSearchTerm('');
              setRaFilter('');
              handleSelectLocality(parentLoc, false);
              return;
            }
          }
        }
      }

      // 2. No modo v2, procura a célula descoberta mais próxima do clique (até ~220m)
      if (engineMode === 'v2' && meshV2?.meta && uncoveredMeshResult.cells.length > 0) {
        const { originLat, originLng, latStep, lngStep } = meshV2.meta;
        const cells = uncoveredMeshResult.cells;
        let bestDist = 220;
        let bestCell = null;

        for (let i = 0; i < cells.length; i += 5) {
          const clat = originLat + (cells[i] + 0.5) * latStep;
          const clng = originLng + (cells[i + 1] + 0.5) * lngStep;
          if (Math.abs(clat - lat) > 0.0025 || Math.abs(clng - lng) > 0.0025) continue;
          const d = calculateDistanceMeters(lat, lng, clat, clng);
          if (d < bestDist) {
            bestDist = d;
            bestCell = { lat: clat, lng: clng, raIdx: cells[i + 2], kind: cells[i + 3] };
          }
        }

        if (bestCell) {
          const raName = meshV2.raNames?.[bestCell.raIdx] || 'DF';
          const title =
            bestCell.kind === 2
              ? 'Área Descoberta (Comércio / Equipamento Público)'
              : 'Área Urbana Descoberta';
          setActiveTab('localities');
          setSelectedLocalityId(null);
          setSelectedRAName(raName);
          setClickedArea({ lat: bestCell.lat, lng: bestCell.lng, raName, kind: bestCell.kind, title });
          return;
        }
      }

      // 3. Clique em área vazia limpa a seleção pontual do mapa
      setClickedArea(null);
    },
    [dataset, localityBySectorId, handleSelectLocality, engineMode, meshV2, uncoveredMeshResult, pickTarget, handlePickOnMap]
  );

  const handleFrameWithNearestHydrants = useCallback(() => {
    const baseBBox = selectedLocality?.bbox || selectedRA?.bbox;
    if (!baseBBox) return;
    let [minLat, minLng, maxLat, maxLng] = baseBBox;
    for (const link of nearestHydrantLinks) {
      const [hLat, hLng] = link.toLatLng;
      if (hLat < minLat) minLat = hLat;
      if (hLng < minLng) minLng = hLng;
      if (hLat > maxLat) maxLat = hLat;
      if (hLng > maxLng) maxLng = hLng;
    }
    setCameraBounds([
      [minLat - 0.003, minLng - 0.003],
      [maxLat + 0.003, maxLng + 0.003]
    ]);
    setCameraTrigger((k) => k + 1);
  }, [selectedLocality, selectedRA, nearestHydrantLinks]);

  const handleFocusOnlyArea = useCallback(() => {
    const baseBBox = selectedLocality?.bbox || selectedRA?.bbox;
    if (!baseBBox) return;
    setCameraBounds([
      [baseBBox[0] - 0.0018, baseBBox[1] - 0.0018],
      [baseBBox[2] + 0.0018, baseBBox[3] + 0.0018]
    ]);
    setCameraTrigger((k) => k + 1);
  }, [selectedLocality, selectedRA]);

  // Sincroniza rolagem da lista lateral ao selecionar um bairro pelo mapa
  useEffect(() => {
    if (!selectedLocalityId || activeTab !== 'localities' || !listContainerRef.current) return;
    const t = setTimeout(() => {
      const el = listContainerRef.current?.querySelector(`[data-locality-id="${selectedLocalityId}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 60);
    return () => clearTimeout(t);
  }, [selectedLocalityId, activeTab, filteredLocalities.length]);

  useEffect(() => {
    if (!clickedArea || !listContainerRef.current) return;
    listContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
  }, [clickedArea]);

  // Navegação rápida Anterior / Próxima área descoberta
  const handleStepLocality = useCallback(
    (delta) => {
      if (!filteredLocalities.length) return;
      const idx = filteredLocalities.findIndex((l) => l.id === selectedLocalityId);
      const nextIdx =
        idx === -1
          ? 0
          : (idx + delta + filteredLocalities.length) % filteredLocalities.length;
      handleSelectLocality(filteredLocalities[nextIdx], true);
    },
    [filteredLocalities, selectedLocalityId, handleSelectLocality]
  );

  // Sugestão D: Impressão / Exportação PDF A4 Oficial
  const handlePrintReport = useCallback(() => {
    if (!dataset) return;
    const nowStr = new Date().toLocaleString('pt-BR');
    const docHash = generateDocHash(`COBERTURA-DF-${nowStr}-${activeHydrants.length}`);
    const corteLabel = isMacro500 ? '500 m (Diagnóstico Macro)' : '300 m (Padrão Urbano NBR 12.218)';
    const popDescTotal = isMacro500 ? dataset.meta.popUncovered500 : dataset.meta.popUncovered300;
    const popWaterTotal = isMacro500
      ? dataset.meta.popUncovered500WithWater
      : dataset.meta.popUncovered300WithWater;
    const pctDescTotal = ((popDescTotal / dataset.meta.totalUrbanPop) * 100).toFixed(1);
    const pctWater = popDescTotal > 0 ? ((popWaterTotal / popDescTotal) * 100).toFixed(1) : '0.0';

    const raRowsHtml = dataset.ras
      .filter((r) => (isMacro500 ? r.popDesc500 : r.popDesc300) > 0)
      .sort((a, b) => (isMacro500 ? b.popDesc500 - a.popDesc500 : b.popDesc300 - a.popDesc300))
      .map((r, idx) => {
        const pDesc = isMacro500 ? r.popDesc500 : r.popDesc300;
        const pPct = isMacro500 ? r.pctDesc500 : r.pctDesc300;
        const pAgua = isMacro500 ? r.popDesc500ComAgua : r.popDesc300ComAgua;
        const sDesc = isMacro500 ? r.setoresDesc500 : r.setoresDesc300;
        return `
          <tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td><strong>${r.name}</strong></td>
            <td style="text-align:right;">${formatNum(r.popUrbana)}</td>
            <td style="text-align:right;font-weight:700;color:#b91c1c;">${formatNum(pDesc)}</td>
            <td style="text-align:right;">${String(pPct).replace('.', ',')}%</td>
            <td style="text-align:right;">${formatNum(pAgua)}</td>
            <td style="text-align:center;">${sDesc} / ${r.setoresUrbanos}</td>
          </tr>
        `;
      })
      .join('');

    const locRowsHtml = filteredLocalities
      .slice(0, 45)
      .map((l, idx) => {
        const pDesc = isMacro500 ? l.pop500 : l.pop300;
        const sDesc = isMacro500 ? l.sectors500 : l.sectors300;
        return `
          <tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td><strong>${l.name}</strong></td>
            <td>${l.ra}</td>
            <td style="text-align:right;font-weight:700;">${formatNum(pDesc)}</td>
            <td style="text-align:center;">${sDesc}</td>
            <td style="text-align:right;">${formatNum(l.maxDist)} m</td>
            <td style="text-align:center;">${l.hasWaterNetwork ? `Sim (${l.waterCoveragePct}%)` : 'Não ident.'}</td>
          </tr>
        `;
      })
      .join('');

    const html = `
      <!DOCTYPE html>
      <html lang="pt-BR">
      <head>
        <meta charset="UTF-8" />
        <title>Diagnóstico Preliminar de Áreas Urbanas Descobertas - DF</title>
        <style>
          @page { size: A4 portrait; margin: 14mm 12mm; }
          body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 10.5px; line-height: 1.4; margin: 0; }
          .header { border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end; }
          .title { font-size: 14px; font-weight: 800; text-transform: uppercase; margin: 0; }
          .subtitle { font-size: 10px; color: #475569; margin: 2px 0 0 0; }
          .meta { text-align: right; font-size: 9px; color: #475569; }
          .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
          .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 7px 9px; background: #f8fafc; }
          .kpi-label { font-size: 8.5px; text-transform: uppercase; color: #64748b; font-weight: 700; }
          .kpi-val { font-size: 14px; font-weight: 800; color: #0f172a; margin-top: 2px; }
          .note { background: #fffbeb; border: 1px solid #f59e0b; border-radius: 6px; padding: 8px 10px; margin-bottom: 12px; font-size: 9.5px; }
          h2 { font-size: 11.5px; text-transform: uppercase; border-left: 3.5px solid #0284c7; padding-left: 7px; margin: 14px 0 6px 0; }
          table { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 9.5px; }
          th, td { border: 1px solid #cbd5e1; padding: 4px 6px; }
          th { background: #e2e8f0; font-weight: 700; text-align: left; text-transform: uppercase; font-size: 8.5px; }
          tr { page-break-inside: avoid; }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <p class="title">CBMDF • Sistema Netuno — Diagnóstico Preliminar de Áreas Descobertas</p>
            <p class="subtitle">Levantamento Espacial Urbano (IDE/DF SEDUH + OpenStreetMap) • Critério de Corte: ${corteLabel}</p>
          </div>
          <div class="meta">
            <div>Emissão: ${nowStr}</div>
            <div>Hash: ${docHash}</div>
          </div>
        </div>

        <div class="kpis">
          <div class="kpi">
            <div class="kpi-label">População Urbana DF</div>
            <div class="kpi-val">${formatNum(dataset.meta.totalUrbanPop)}</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Pop. Descoberta (&gt; ${isMacro500 ? '500m' : '300m'})</div>
            <div class="kpi-val" style="color:#b91c1c;">${formatNum(popDescTotal)} (${pctDescTotal.replace('.', ',')}%)</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Indício de Rede Geral</div>
            <div class="kpi-val" style="color:#0369a1;">${formatNum(popWaterTotal)} (${pctWater.replace('.', ',')}%)</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Hidrantes Operantes</div>
            <div class="kpi-val" style="color:#047857;">${formatNum(activeHydrants.length)}</div>
          </div>
        </div>

        <div class="note">
          <strong>Ressalva Técnica Importante (Esboço Preliminar):</strong> O indicador de presença de Rede Geral de Água deriva dos setores censitários oficiais da IDE/DF (SEDUH). Antes da projeção executiva de novos hidrantes pela ABNT NBR 12.218, é indispensável validar junto à <strong>CAESB</strong> a existência de tubulação com diâmetro nominal e pressão compatíveis em cada logradouro. Áreas rurais isoladas foram descartadas deste levantamento.
        </div>

        <h2>1. Ranking por Região Administrativa (RAs com Déficit Identificado)</h2>
        <table>
          <thead>
            <tr>
              <th style="width:28px;text-align:center;">#</th>
              <th>Região Administrativa</th>
              <th style="text-align:right;">Pop. Urbana</th>
              <th style="text-align:right;">Pop. Descoberta</th>
              <th style="text-align:right;">% Desc.</th>
              <th style="text-align:right;">Pop. c/ Indício Rede Geral</th>
              <th style="text-align:center;">Setores Desc.</th>
            </tr>
          </thead>
          <tbody>${raRowsHtml}</tbody>
        </table>

        <h2>2. Principais Bairros, Setores e Localidades Urbanas Descobertas (Top 45)</h2>
        <table>
          <thead>
            <tr>
              <th style="width:28px;text-align:center;">#</th>
              <th>Bairro / Setor Urbano</th>
              <th>Região Administrativa</th>
              <th style="text-align:right;">Pop. Descoberta</th>
              <th style="text-align:center;">Setores</th>
              <th style="text-align:right;">Dist. Máx. Ativo</th>
              <th style="text-align:center;">Indício Rede Geral</th>
            </tr>
          </thead>
          <tbody>${locRowsHtml}</tbody>
        </table>
      </body>
      </html>
    `;

    executePrintHtml(html, 'Diagnostico_Areas_Descobertas_DF');
  }, [dataset, activeHydrants.length, isMacro500, filteredLocalities]);

  const handleFocusProjection = (p) => {
    setShowProjections(true);
    setFocusProjection({ id: p.id });
    setCameraBounds([[p.lat - 0.004, p.lng - 0.004], [p.lat + 0.004, p.lng + 0.004]]);
    setCameraTrigger((k) => k + 1);
    setMobilePane('map');
  };

  const handlePrintProjections = async () => {
    const waiting = toast.info('Conferindo a rede de água de cada projeção...', { autoClose: false });
    let networkById = null;
    try {
      const scoped = projections.filter((p) => !raFilter || p.ra === raFilter);
      networkById = new Map(await Promise.all(scoped.map(async (p) => [p.id, await checkNetwork(p)])));
    } catch (err) {
      console.warn(err);
      toast.warn('Rede de água indisponível: o relatório sai sem essa conferência.');
    }
    toast.dismiss(waiting);
    printProjectionReport({
      analysis: projectionAnalysis,
      projections,
      mesh: meshV2,
      rules: projectionData,
      sectors: dataset?.sectors,
      ra: raFilter,
      levels,
      networkById
    });
  };

  if (!isOpen) return null;

  const meta = dataset?.meta;
  const kpiPopDesc = meta ? (isMacro500 ? meta.popUncovered500 : meta.popUncovered300) : 0;
  const kpiPopWater = meta
    ? isMacro500
      ? meta.popUncovered500WithWater
      : meta.popUncovered300WithWater
    : 0;
  const kpiPctDesc = meta?.totalUrbanPop
    ? ((kpiPopDesc / meta.totalUrbanPop) * 100).toFixed(1).replace('.', ',')
    : '0,0';
  const kpiPctWater = kpiPopDesc > 0 ? Math.round((kpiPopWater / kpiPopDesc) * 100) : 0;

  return (
    <div className="fixed inset-0 z-[220] bg-slate-950 text-slate-100 flex flex-col overflow-hidden select-none">
      {/* CABEÇALHO EXCLUSIVO — IDENTIDADE VISUAL CIANO/ÍNDIGO DISTINTA DO MAPA PRINCIPAL */}
      <header className="shrink-0 bg-gradient-to-r from-slate-950 via-cyan-950/70 to-slate-950 border-b border-cyan-500/40 px-3 sm:px-5 py-2.5 flex items-center justify-between gap-2 shadow-lg">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-400/40 flex items-center justify-center text-cyan-300 shrink-0 shadow-inner">
            <Layers size={19} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-400/40">
                Diagnóstico e Projeções
              </span>
              <span className="hidden md:inline text-[10px] font-semibold text-amber-300/90 bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 rounded-full">
                Estudo preliminar NBR 12.218
              </span>
            </div>
            <h1 className="text-sm sm:text-base font-black text-white truncate mt-0.5">
              Áreas Urbanas Cobertas e Descobertas por Hidrantes — DF
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {(selectedRA || selectedLocality) && (
            <button
              type="button"
              onClick={handleResetOverview}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-cyan-300 cursor-pointer transition-colors"
              title="Voltar para visão geral de todo o Distrito Federal"
            >
              <RotateCcw size={14} />
              <span className="hidden sm:inline">Visão Geral DF</span>
            </button>
          )}

          <button
            type="button"
            onClick={handlePrintReport}
            disabled={!dataset}
            className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-cyan-900/60 hover:bg-cyan-800/70 disabled:opacity-40 border border-cyan-500/40 text-xs font-semibold text-cyan-100 cursor-pointer transition-colors"
            title="Imprimir ou salvar relatório diagnóstico em PDF A4"
          >
            <Printer size={14} />
            <span className="hidden sm:inline">Imprimir / PDF</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-red-950/70 border border-slate-700 hover:border-red-500/50 text-slate-300 hover:text-red-300 text-xs font-bold cursor-pointer transition-colors"
            title="Fechar diagnóstico e voltar ao Netuno"
          >
            <X size={16} />
            <span className="hidden sm:inline">Fechar</span>
          </button>
        </div>
      </header>

      {/* CHAVE SELETORA MOBILE (LISTA <-> MAPA EXCLUSIVO) */}
      <div className="lg:hidden shrink-0 bg-slate-900 border-b border-slate-800 px-3 py-1.5 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setMobilePane('list')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
            mobilePane === 'list'
              ? 'bg-cyan-600 text-white border-cyan-400 shadow'
              : 'bg-slate-800/80 text-slate-300 border-slate-700'
          }`}
        >
          <List size={14} />
          <span>Relatório Clicável</span>
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('map')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
            mobilePane === 'map'
              ? 'bg-cyan-600 text-white border-cyan-400 shadow'
              : 'bg-slate-800/80 text-slate-300 border-slate-700'
          }`}
        >
          <MapIcon size={14} />
          <span>Mapa de Cobertura</span>
        </button>
      </div>

      {/* CORPO PRINCIPAL: PAINEL ESQUERDO (TEXTO/LISTAS CLICÁVEIS) + PAINEL DIREITO (MAPA EXCLUSIVO) */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* ================= COLUNA ESQUERDA: RELATÓRIO E LISTAS CLICÁVEIS ================= */}
        <aside
          className={`${
            mobilePane === 'list' ? 'flex' : 'hidden'
          } lg:flex flex-col w-full lg:w-[420px] xl:w-[460px] shrink-0 bg-slate-900/95 border-r border-slate-800 min-h-0`}
        >
          {/* KPIs Executivos */}
          <div className="p-2.5 border-b border-slate-800 grid grid-cols-3 gap-1.5 shrink-0 bg-slate-950/60">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-2">
              <div className="text-[10px] font-bold uppercase text-slate-400">Pop. Urbana DF</div>
              <div className="text-sm font-black text-white mt-0.5">
                {meta ? formatNum(meta.totalUrbanPop) : '...'}
              </div>
              <div className="text-[10px] text-emerald-400 font-semibold">
                {formatNum(activeHydrants.length)} hidrantes ativos
              </div>
            </div>

            <div className="bg-slate-900 border border-rose-500/30 rounded-xl p-2">
              <div className="text-[10px] font-bold uppercase text-rose-300">
                Descoberta (&gt;{isMacro500 ? '500m' : '300m'})
              </div>
              <div className="text-sm font-black text-rose-400 mt-0.5">
                {meta ? formatNum(kpiPopDesc) : '...'}
              </div>
              <div className="text-[10px] text-rose-300/80 font-semibold">
                {kpiPctDesc}% da pop. urbana
              </div>
            </div>

            <div className="bg-slate-900 border border-cyan-500/30 rounded-xl p-2">
              <div className="text-[10px] font-bold uppercase text-cyan-300">Indício Rede Água</div>
              <div className="text-sm font-black text-cyan-300 mt-0.5">{kpiPctWater}%</div>
              <div className="text-[10px] text-slate-400 font-medium truncate" title="Segundo setores censitários da IDE/DF">
                {formatNum(kpiPopWater)} hab. (esboço)
              </div>
            </div>
          </div>

          {/* Abas de Navegação do Relatório */}
          <div className="px-2.5 pt-2 pb-1.5 border-b border-slate-800 flex flex-col gap-2 shrink-0">
            <div className="grid grid-cols-4 gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
              <button
                type="button"
                onClick={() => setActiveTab('projections')}
                className={`py-1.5 px-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'projections' ? 'bg-fuchsia-600 text-white shadow' : 'text-fuchsia-300 hover:text-fuchsia-200'
                }`}
              >
                Projeções
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('localities')}
                className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'localities'
                    ? 'bg-cyan-600 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Bairros ({filteredLocalities.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('ras')}
                className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'ras'
                    ? 'bg-cyan-600 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Por RA ({filteredRAs.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('methodology')}
                className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'methodology'
                    ? 'bg-cyan-600 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Texto &amp; Estudo
              </button>
            </div>

            {(activeTab === 'localities' || activeTab === 'ras') && (
              <>
                {/* Busca textual */}
                <div className="relative">
                  <Search
                    size={14}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={
                      activeTab === 'ras'
                        ? 'Filtrar Região Administrativa...'
                        : 'Buscar bairro, quadra, setor ou RA...'
                    }
                    className="w-full pl-8 pr-7 py-1.5 bg-slate-950 border border-slate-700/80 focus:border-cyan-400 rounded-lg text-xs text-white placeholder-slate-500 outline-none select-text"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                {/* Filtros rápidos: RA ativa + Esboço de Rede Geral (Sugestão B) */}
                <div className="flex items-center gap-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setWaterFilter('all')}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border cursor-pointer transition-colors ${
                      waterFilter === 'all'
                        ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                        : 'bg-slate-800/70 text-slate-400 border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    Todas
                  </button>
                  <button
                    type="button"
                    onClick={() => setWaterFilter('with_water')}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border cursor-pointer transition-colors flex items-center gap-1 ${
                      waterFilter === 'with_water'
                        ? 'bg-sky-500/20 text-sky-200 border-sky-400/50'
                        : 'bg-slate-800/70 text-slate-400 border-slate-700 hover:text-slate-200'
                    }`}
                    title="Setores com moradores atendidos por rede geral de água segundo o Censo/IDE-DF (esboço inicial)"
                  >
                    <Droplets size={11} />
                    <span>C/ Indício Rede Geral</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setWaterFilter('without_water')}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border cursor-pointer transition-colors ${
                      waterFilter === 'without_water'
                        ? 'bg-purple-500/20 text-purple-200 border-purple-400/50'
                        : 'bg-slate-800/70 text-slate-400 border-slate-700 hover:text-slate-200'
                    }`}
                    title="Setores com baixa ou nenhuma cobertura de rede geral identificada no censo"
                  >
                    S/ Rede Identificada
                  </button>

                  {raFilter && activeTab === 'localities' && (
                    <button
                      type="button"
                      onClick={() => setRaFilter('')}
                      className="ml-auto px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-400/40 flex items-center gap-1 cursor-pointer"
                    >
                      <span>RA: {raFilter}</span>
                      <X size={11} />
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Conteúdo Rolável da Aba Selecionada */}
          <div ref={listContainerRef} className="flex-1 overflow-y-auto overscroll-contain p-2.5 space-y-2">
            {loading && (
              <div className="py-12 text-center text-slate-400 text-xs">
                Carregando malha urbana e setores da IDE/DF...
              </div>
            )}

            {loadError && (
              <div className="p-4 rounded-xl bg-red-950/50 border border-red-500/40 text-xs text-red-200 space-y-2">
                <p>{loadError}</p>
                <button
                  type="button"
                  onClick={fetchDataset}
                  className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-bold cursor-pointer"
                >
                  Tentar Novamente
                </button>
              </div>
            )}

            {/* ABA 0: PROJEÇÕES DE NOVOS HIDRANTES */}
            {!loading && activeTab === 'projections' && (projectionAnalysis ? (
              <ProjectionsTab
                analysis={projectionAnalysis}
                projections={projections}
                allProjections={allProjections}
                levels={levels}
                onLevelsChange={setLevels}
                ra={raFilter}
                raNames={[...meshV2.raNames].sort((a, b) => a.localeCompare(b, 'pt-BR'))}
                onRaChange={(name) => {
                  setRaFilter(name);
                  if (name) handleSelectRA(raByName.get(name), false);
                  else handleResetOverview();
                }}
                onFocus={handleFocusProjection}
                onCreate={handleCreateProjection}
                onPrint={handlePrintProjections}
              />
            ) : (
              <div className="py-10 text-center text-xs text-slate-400">Projeções indisponíveis. Feche e abra esta tela com internet.</div>
            ))}

            {/* ABA 1: BAIRROS E SETORES CONSOLIDADOS CLICÁVEIS */}
            {!loading && dataset && activeTab === 'localities' && (
              <>
                <div className="text-[11px] text-slate-400 px-1 flex items-center justify-between">
                  <span>Clique em um bairro/setor para delimitar a área no mapa:</span>
                  <span className="text-cyan-400 font-semibold">
                    Corte &gt; {isMacro500 ? '500 m' : '300 m'}
                  </span>
                </div>

                {filteredLocalities.length === 0 && (
                  <div className="py-10 text-center text-xs text-slate-500">
                    Nenhum bairro/setor descoberto encontrado para o filtro atual.
                  </div>
                )}

                {clickedArea && !selectedLocality && (
                  <div className="rounded-xl p-2.5 border-2 border-cyan-400 bg-cyan-950/75 shadow-lg space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase text-cyan-300">
                          Selecionado no Mapa • {clickedArea.raName}
                        </div>
                        <div className="text-xs sm:text-sm font-black text-white leading-snug">
                          {clickedArea.title}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setClickedArea(null);
                          setSelectedRAName(null);
                        }}
                        className="px-1.5 py-0.5 rounded bg-slate-900/90 border border-slate-600 text-[10px] font-bold text-slate-300 cursor-pointer"
                      >
                        Limpar
                      </button>
                    </div>
                    {nearestHydrantLinks.length > 0 && (
                      <div className="text-[10px] text-amber-300 font-semibold">
                        Hidrante +próx: {nearestHydrantLinks[0].hydrant.code} ({formatDistShort(nearestHydrantLinks[0].distMeters)})
                      </div>
                    )}
                  </div>
                )}

                {filteredLocalities.map((loc, idx) => {
                  const isSelected = selectedLocalityId === loc.id;
                  const pop = isMacro500 ? loc.pop500 : loc.pop300;
                  const secCount = isMacro500 ? loc.sectors500 : loc.sectors300;
                  return (
                    <div
                      key={loc.id}
                      data-locality-id={loc.id}
                      onClick={() => handleSelectLocality(loc, true)}
                      className={`w-full text-left rounded-xl p-2.5 border transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-cyan-950/70 border-cyan-400 shadow-md ring-1 ring-cyan-400/50'
                          : 'bg-slate-800/55 hover:bg-slate-800 border-slate-700/70 hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-950 text-slate-400 border border-slate-700">
                              #{idx + 1}
                            </span>
                            <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-500/30">
                              {loc.ra}
                            </span>
                          </div>
                          <h3 className="text-xs sm:text-sm font-bold text-white mt-1 leading-snug">
                            {loc.name}
                          </h3>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-xs sm:text-sm font-black text-rose-400">
                            {formatNum(pop)} hab.
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {secCount} {secCount === 1 ? 'setor' : 'setores'}
                          </div>
                        </div>
                      </div>

                      <div className="mt-2 pt-1.5 border-t border-slate-700/50 flex items-center justify-between gap-2 flex-wrap text-[10px]">
                        <span
                          className={`px-1.5 py-0.5 rounded font-semibold border ${
                            loc.hasWaterNetwork && loc.waterCoveragePct >= 50
                              ? 'bg-sky-950/60 text-sky-300 border-sky-500/30'
                              : 'bg-purple-950/60 text-purple-300 border-purple-500/30'
                          }`}
                        >
                          {loc.hasWaterNetwork
                            ? `Indício Rede Geral: ${loc.waterCoveragePct}%`
                            : 'Sem Rede Geral no Censo'}
                        </span>

                        <span className="text-amber-300 font-semibold">
                          Hidrante +próx: ~{formatDistShort(loc.maxDist)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </>
            )}

            {/* ABA 2: RANKING POR REGIÃO ADMINISTRATIVA (RA) */}
            {!loading && dataset && activeTab === 'ras' && (
              <>
                <div className="text-[11px] text-slate-400 px-1">
                  Clique em uma RA para ver onde começa/termina seu perímetro e suas manchas descobertas:
                </div>

                {filteredRAs.map((ra, idx) => {
                  const isSelected = selectedRAName === ra.name && !selectedLocalityId;
                  const popDesc = isMacro500 ? ra.popDesc500 : ra.popDesc300;
                  const pctDesc = isMacro500 ? ra.pctDesc500 : ra.pctDesc300;
                  const secDesc = isMacro500 ? ra.setoresDesc500 : ra.setoresDesc300;
                  const pctCovered = Math.max(0, Math.min(100, 100 - pctDesc));
                  const is26 = /26 DE SETEMBRO/i.test(ra.name);

                  return (
                    <div
                      key={ra.id}
                      onClick={() => handleSelectRA(ra, true)}
                      className={`rounded-xl p-2.5 border transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-cyan-950/70 border-cyan-400 shadow-md ring-1 ring-cyan-400/50'
                          : 'bg-slate-800/55 hover:bg-slate-800 border-slate-700/70 hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-mono font-bold text-slate-400">
                              #{idx + 1}
                            </span>
                            <h3 className="text-xs sm:text-sm font-extrabold text-white truncate">
                              {ra.name}
                            </h3>
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            Pop. urbana analisada: <strong className="text-slate-200">{formatNum(ra.popUrbana)}</strong>
                            {is26 ? ' (expansão urbana pós-censo)' : ''}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div
                            className={`text-xs sm:text-sm font-black ${
                              popDesc > 0 ? 'text-rose-400' : 'text-emerald-400'
                            }`}
                          >
                            {popDesc > 0 ? `${formatNum(popDesc)} desc.` : '100% coberta'}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {String(pctDesc).replace('.', ',')}% s/ cobertura ({secDesc}/{ra.setoresUrbanos})
                          </div>
                        </div>
                      </div>

                      {/* Barra visual de cobertura */}
                      <div className="mt-2 h-1.5 w-full bg-rose-950/80 rounded-full overflow-hidden flex">
                        <div
                          className="h-full bg-emerald-500 transition-all"
                          style={{ width: `${pctCovered}%` }}
                        />
                      </div>

                      {popDesc > 0 && (
                        <div className="mt-2 flex items-center justify-between text-[10px]">
                          <span className="text-slate-400">
                            Área RA: {String(ra.areaKm2).replace('.', ',')} km²
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRaFilter(ra.name);
                              setActiveTab('localities');
                              handleSelectRA(ra, false);
                            }}
                            className="text-cyan-300 hover:text-cyan-200 font-bold flex items-center gap-0.5 cursor-pointer"
                          >
                            <span>Listar bairros desta RA</span>
                            <ChevronRight size={12} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            )}

            {/* ABA 3: TEXTO COMPLETO DO DIAGNÓSTICO E METODOLOGIA */}
            {!loading && dataset && activeTab === 'methodology' && (
              <div className="space-y-3 text-xs text-slate-300 leading-relaxed select-text p-1">
                <div className="p-3 rounded-xl bg-cyan-950/40 border border-cyan-500/30 space-y-1.5">
                  <div className="font-extrabold text-cyan-300 uppercase text-[11px] flex items-center gap-1.5">
                    <FileText size={14} />
                    <span>Objetivo deste Diagnóstico Preliminar</span>
                  </div>
                  <p>
                    Identificar visualmente quais <strong>cidades, bairros e manchas urbanas consolidadas</strong> do Distrito Federal encontram-se descobertas por hidrantes operantes segundo os raios de referência da <strong>ABNT NBR 12.218</strong>, descartando pequenas edificações rurais isoladas.
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-amber-950/35 border border-amber-500/35 space-y-1.5">
                  <div className="font-extrabold text-amber-300 uppercase text-[11px] flex items-center gap-1.5">
                    <AlertTriangle size={14} />
                    <span>Esboço de Rede de Água (Pré-Validação CAESB)</span>
                  </div>
                  <p>
                    As tubulações da CAESB (<code>SistemaAbastecimentoAguaDF</code>) podem ser ligadas no mapa em <strong>Rede de água CAESB</strong>, a partir de uma cópia periódica. Como <strong>esboço inicial</strong> por área, cruzamos a variável oficial de <strong>Rede Geral de Distribuição de Água</strong> por setor censitário da <strong>IDE/DF (SEDUH)</strong>:
                  </p>
                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-300">
                    <li>
                      <strong>97% da população urbana descoberta (&gt; 500 m)</strong> já reside em setores com presença de rede geral de água — forte indício de viabilidade para futuro estudo.
                    </li>
                    <li>
                      Na etapa seguinte (Estudo Técnico Executivo), cada área pré-selecionada deverá ter o <strong>diâmetro nominal da rede (ex.: &ge; 100 mm)</strong> e a pressão confirmados junto à CAESB antes de projetar novos hidrantes.
                    </li>
                  </ul>
                </div>

                <div className="p-3 rounded-xl bg-slate-800/60 border border-slate-700 space-y-2">
                  <div className="font-extrabold text-white uppercase text-[11px]">
                    Atalhos Rápidos para Regiões Críticas no Mapa
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Toque em qualquer localidade abaixo para enquadrá-la imediatamente no mapa exclusivo:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      'CEILÂNDIA',
                      'SOBRADINHO II',
                      'SOL NASCENTE E POR DO SOL',
                      'ARAPOANGA',
                      'AGUA QUENTE',
                      'JARDIM BOTÂNICO',
                      'PARK WAY',
                      'PONTE ALTA',
                      'ARNIQUEIRA',
                      '26 DE SETEMBRO'
                    ].map((raKey) => {
                      const raObj = raByName.get(raKey);
                      if (!raObj) return null;
                      return (
                        <button
                          key={raKey}
                          type="button"
                          onClick={() => handleSelectRA(raObj, true)}
                          className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-cyan-950 border border-slate-600 hover:border-cyan-400 text-[11px] font-bold text-cyan-300 cursor-pointer transition-colors"
                        >
                          {raObj.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-800/60 border border-slate-700 space-y-1.5 text-[11px]">
                  <div className="font-extrabold text-white uppercase">Como Ler o Mapa Exclusivo</div>
                  <p>
                    <strong className="text-emerald-400">1. Áreas Verdes:</strong> Área de cobertura de cada hidrante. No modo NBR o raio é de 300, 600 ou 800 m conforme o local. Em &quot;Quais hidrantes contam&quot;, &quot;Todos&quot; inclui inoperantes e Atlas; &quot;Só operantes&quot; mostra só o que funciona hoje.
                  </p>
                  <p>
                    <strong className="text-rose-400">2. Áreas Vermelhas:</strong> Áreas urbanas descobertas. No modo NBR, as <strong className="text-purple-300">roxas</strong> não têm rede CAESB com DN acima de 75 mm no raio.
                  </p>
                  <p>
                    <strong className="text-cyan-300">3. Contorno Azul Tracejado:</strong> Delimita exatamente onde começa e onde termina a Região Administrativa selecionada.
                  </p>
                  <p>
                    <strong className="text-amber-300">4. Linhas Tracejadas Amarelas:</strong> Conectam a borda da área descoberta selecionada aos <strong>3 hidrantes operantes mais próximos</strong>, informando a distância real em metros.
                  </p>
                  <p>
                    <strong className="text-rose-300">5. Pinos Vermelhos / Âmbar:</strong> Indicam hidrantes <strong>Inoperantes</strong> (vermelho) e pontos do <strong>Atlas CAESB não cadastrados</strong> (âmbar). Toque para ver detalhes.
                  </p>
                  <p>
                    <strong className="text-fuchsia-300">6. Pontos com "+" magenta:</strong> Projeções de novos hidrantes. Fundo branco: rede de 150 mm ou mais. Fundo rosa: exige reforço de rede. Não aparecem no mapa principal nem em missões até serem convertidas em hidrante real.
                  </p>
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* ================= COLUNA DIREITA: MAPA EXCLUSIVO DE COBERTURA ================= */}
        <section
          className={`${
            mobilePane === 'map' ? 'flex' : 'hidden'
          } lg:flex flex-1 flex-col relative min-h-0 bg-slate-950`}
        >
          {/* BARRA FLUTUANTE SUPERIOR DE CONTROLES DO MAPA EXCLUSIVO */}
          <div className="absolute top-2.5 left-2.5 right-2.5 z-[500] pointer-events-none flex flex-wrap items-center justify-between gap-2">
            {/* Grupo 1: cada controle tem título e mostra todas as opções; liga/desliga vira caixa de marcar */}
            <button
              type="button"
              aria-expanded={showMapOptions}
              onClick={() => setShowMapOptions((v) => !v)}
              className="lg:hidden pointer-events-auto px-3 py-2 rounded-xl text-xs font-extrabold bg-slate-950/92 text-white border border-slate-700 shadow-xl cursor-pointer"
            >
              {showMapOptions ? 'Fechar opções ▲' : 'Opções do mapa ▼'}
            </button>
            <div className={`${showMapOptions ? 'flex' : 'hidden'} lg:flex order-last lg:order-none pointer-events-auto flex-wrap items-start gap-x-4 gap-y-2 bg-slate-950/92 backdrop-blur-md border border-slate-700/90 rounded-xl p-2.5 shadow-xl max-w-full`}>
              <SegmentedControl
                label="Raio de cada hidrante"
                options={[
                  ...(projectionData
                    ? [{
                        label: 'Norma (300/600/800 m)',
                        title: 'Raio de 300, 600 ou 800 m conforme a NBR 12218 em cada local',
                        active: showCoverageRadius && nbrMode,
                        onClick: () => { setNbrMode(true); setRadiusMeters(300); setShowCoverageRadius(true); }
                      }]
                    : []),
                  ...[150, 300, 500].map((r) => ({
                    label: `${r} m`,
                    title: `Mesmo raio de ${r} metros para todos os hidrantes`,
                    active: showCoverageRadius && !nbrMode && radiusMeters === r,
                    onClick: () => { setNbrMode(false); setRadiusMeters(r); setShowCoverageRadius(true); }
                  })),
                  {
                    label: 'Não desenhar',
                    title: 'Esconde os círculos de cobertura',
                    active: !showCoverageRadius,
                    onClick: () => setShowCoverageRadius(false)
                  }
                ]}
              />
              <SegmentedControl
                label="Quais hidrantes contam"
                options={[
                  { label: 'Todos', title: 'Operantes, inoperantes e Atlas', active: coverageScope === 'all', onClick: () => setCoverageScope('all') },
                  { label: 'Só operantes', title: 'Apenas o que funciona hoje', active: coverageScope !== 'all', onClick: () => setCoverageScope('active') }
                ]}
              />
              {projectionData && nbrMode && (
                <SegmentedControl
                  label="Cenário"
                  options={[
                    { label: 'Situação atual', active: !simulateProjections, onClick: () => setSimulateProjections(false) },
                    {
                      label: 'Com novos hidrantes',
                      title: 'Simula a cobertura depois de instalar os hidrantes propostos',
                      active: simulateProjections,
                      onClick: () => { setSimulateProjections(true); setShowProjections(true); }
                    }
                  ]}
                />
              )}
              <fieldset className="min-w-0">
                <legend className="text-[10px] font-extrabold uppercase tracking-wide text-slate-400 mb-1">Mostrar no mapa</legend>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {[
                    { label: 'Áreas sem cobertura', color: 'accent-rose-500', checked: showUncoveredPolygons, set: setShowUncoveredPolygons },
                    { label: 'Inoperantes e Atlas', color: 'accent-amber-500', checked: showNonActiveHydrants, set: setShowNonActiveHydrants },
                    ...(projectionData
                      ? [{ label: 'Hidrantes propostos', color: 'accent-fuchsia-500', checked: showProjections, set: setShowProjections }]
                      : [])
                  ].map((c) => (
                    <label key={c.label} className="flex items-center gap-1.5 py-1 text-[11px] font-bold text-slate-200 cursor-pointer">
                      <input type="checkbox" checked={c.checked} onChange={(e) => c.set(e.target.checked)} className={`w-4 h-4 cursor-pointer ${c.color}`} />
                      {c.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="min-w-0">
                <legend className="text-[10px] font-extrabold uppercase tracking-wide text-slate-400 mb-1">Rede de água CAESB</legend>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {REDE_CLASSES.map((c, i) => (
                    <label key={c.label} className="flex items-center gap-1.5 py-1 text-[11px] font-bold text-slate-200 cursor-pointer">
                      <input type="checkbox" checked={redeVisible[i]} onChange={(e) => setRedeVisible((v) => v.map((on, k) => (k === i ? e.target.checked : on)))} className="w-4 h-4 cursor-pointer accent-sky-500" />
                      <span className="w-4 inline-block rounded-full" style={{ height: c.weight, background: c.color }} />
                      {c.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>

            {/* Grupo 2: Satélite vs Mapa Limpo (Sugestão C) */}
            <div className="pointer-events-auto flex items-center bg-slate-950/92 backdrop-blur-md border border-slate-700/90 rounded-xl p-1 shadow-xl">
              <button
                type="button"
                onClick={() => setBaseMap('satellite')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                  baseMap === 'satellite'
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Satélite
              </button>
              <button
                type="button"
                onClick={() => setBaseMap('clean')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                  baseMap === 'clean'
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Mapa Limpo
              </button>
            </div>
          </div>

          {pickTarget && (
            <div className="absolute top-40 left-1/2 -translate-x-1/2 z-[510] flex items-center gap-2 bg-fuchsia-700 text-white text-xs font-bold rounded-xl px-3 py-2 shadow-xl">
              <span>Toque no mapa para {pickTarget.mode === 'create' ? 'posicionar a nova projeção' : `reposicionar ${pickTarget.projection.code}`}</span>
              <button type="button" onClick={() => setPickTarget(null)} className="px-2 py-0.5 rounded bg-black/30 cursor-pointer">Cancelar</button>
            </div>
          )}

          {/* MAPA LEAFLET EXCLUSIVO (ISOLADO DO MAPA OPERACIONAL PRINCIPAL) */}
          <div className="flex-1 w-full h-full relative">
            <MapContainer
              bounds={DF_DEFAULT_BOUNDS}
              preferCanvas={true}
              zoomControl={false}
              className="w-full h-full z-10"
              style={{ background: '#0b1120' }}
            >
              {baseMap === 'clean' ? (
                <TileLayer
                  key="clean-tiles"
                  url="https://mt0.google.com/vt/lyrs=m&hl=pt-BR&x={x}&y={y}&z={z}"
                  maxZoom={20}
                  attribution="Google Maps"
                />
              ) : (
                <TileLayer
                  key="sat-tiles"
                  url="https://mt0.google.com/vt/lyrs=y&hl=pt-BR&x={x}&y={y}&z={z}"
                  maxZoom={20}
                  attribution="Google Hybrid"
                />
              )}

              <MapCameraController
                targetBounds={cameraBounds}
                triggerKey={cameraTrigger}
                mobilePane={mobilePane}
              />
              <MapClickSelector onMapClick={handleMapClick} />

              {/* 1. Raios de Cobertura em HTML5 Canvas (Liga/Desliga instantâneo) */}
              <CanvasCoverageLayer
                activeHydrants={activeHydrants}
                coverageHydrants={coverageHydrants}
                ruleRadiusOf={nbrMode && projectionData ? ruleRadiusOf : null}
                inoperativeHydrants={inoperativeHydrants}
                unregisteredHydrants={unregisteredHydrants}
                radiusMeters={radiusMeters}
                showRadius={showCoverageRadius}
                showPoints={true}
                showNonActiveHydrants={showNonActiveHydrants}
              />

              {/* 1B. Malha Fina v2 (100m x 100m) em HTML5 Canvas */}
              {meshV2 && (
                <CanvasMeshV2Layer
                  meshMeta={meshV2.meta}
                  uncoveredCells={uncoveredMeshResult.cells}
                  selectedRAIndex={selectedRAIndex}
                  visible={showUncoveredPolygons && engineMode === 'v2'}
                />
              )}

              {showProjections && projectionAnalysis && (
                <ProjectionLayer
                  projections={projections}
                  gainById={projectionAnalysis.gainById}
                  showRadius={simulateProjections && nbrMode && showCoverageRadius}
                  focus={focusProjection}
                  onAction={handleProjectionAction}
                />
              )}

              {redeVisible.some(Boolean) && <RedeCaesbLayer visible={redeVisible} hitRef={redeHitRef} />}

              <PinCodeLabels pins={labelPins} />

              {/* 2. Perímetro Oficial da RA Selecionada (Onde começa e termina a cidade/RA) */}
              {selectedRA && selectedRA.rings?.length > 0 && (
                <Polygon
                  positions={selectedRA.rings}
                  pathOptions={{
                    color: '#22d3ee',
                    weight: selectedLocality ? 2 : 3.5,
                    dashArray: '8, 6',
                    fillColor: '#06b6d4',
                    fillOpacity: selectedLocality ? 0.02 : 0.06,
                    interactive: false
                  }}
                />
              )}

              {/* 3. Polígonos das Áreas Urbanas Descobertas (Motor v1 ou contorno da localidade selecionada no v2) */}
              {showUncoveredPolygons &&
                (engineMode === 'v1' || !meshV2) &&
                visibleUncoveredSectors.map((sec) => {
                  const isInSelectedLocality =
                    selectedLocality && selectedLocality.sectorIds.includes(sec.id);
                  const isInSelectedRA =
                    !selectedLocality && selectedRA && sec.ra === selectedRA.name;
                  const dimmed =
                    (selectedLocality && !isInSelectedLocality) ||
                    (!selectedLocality && selectedRA && !isInSelectedRA);

                  const baseFill = sec.hasWaterNetwork ? '#ef4444' : '#a855f7';
                  const highlightStroke = sec.hasWaterNetwork ? '#fde047' : '#e9d5ff';

                  return (
                    <Polygon
                      key={sec.id}
                      positions={sec.rings}
                      pathOptions={{
                        color: isInSelectedLocality
                          ? highlightStroke
                          : sec.hasWaterNetwork
                            ? '#fb7185'
                            : '#d8b4fe',
                        weight: isInSelectedLocality ? 3 : isInSelectedRA ? 2.2 : 1.7,
                        opacity: dimmed ? 0.75 : 0.95,
                        fillColor: baseFill,
                        fillOpacity: isInSelectedLocality
                          ? 0.42
                          : dimmed
                            ? 0.12
                            : isInSelectedRA
                              ? 0.35
                              : 0.26
                      }}
                      eventHandlers={{
                        click: () => {
                          const parentLoc = localityBySectorId.get(sec.id);
                          if (parentLoc) {
                            handleSelectLocality(parentLoc, false);
                          }
                        }
                      }}
                    >
                      <Tooltip sticky direction="top" opacity={0.95}>
                        <div className="text-xs leading-tight">
                          <div className="font-bold">{sec.refName}</div>
                          <div>RA: {sec.ra}</div>
                          <div>População do setor: {formatNum(sec.pop)} hab.</div>
                          <div>
                            {sec.hasWaterNetwork
                              ? `Com indício de Rede Geral (${formatNum(sec.aguaRede)} mor.)`
                              : 'Sem Rede Geral identificada no censo'}
                          </div>
                        </div>
                      </Tooltip>
                    </Polygon>
                  );
                })}

              {/* 4. Etiqueta Central da Área Selecionada */}
              {selectedLocality && selectedLocality.center && (
                <Marker
                  position={selectedLocality.center}
                  icon={createAreaLabelIcon(
                    selectedLocality.name,
                    `${formatNum(isMacro500 ? selectedLocality.pop500 : selectedLocality.pop300)} hab. • ${
                      selectedLocality.hasWaterNetwork
                        ? `Rede Geral ~${selectedLocality.waterCoveragePct}%`
                        : 'S/ Rede no Censo'
                    }`,
                    selectedLocality.hasWaterNetwork
                  )}
                  zIndexOffset={1200}
                  interactive={false}
                />
              )}

              {clickedArea && !selectedLocality && (
                <Marker
                  position={[clickedArea.lat, clickedArea.lng]}
                  icon={createAreaLabelIcon(
                    clickedArea.title,
                    `RA: ${clickedArea.raName} • Raio ${nbrMode ? cellInfoAt(clickedArea.lat, clickedArea.lng)?.radius || 600 : radiusMeters}m`,
                    clickedArea.kind !== 2
                  )}
                  zIndexOffset={1200}
                  interactive={false}
                />
              )}

              {/* 5. Linhas Tracejadas e Pinos dos 3 Hidrantes Operantes Mais Próximos */}
              {nearestHydrantLinks.map((link, idx) => {
                const colors = ['#f59e0b', '#38bdf8', '#a78bfa'];
                const lineColor = colors[idx] || '#f59e0b';
                return (
                  <React.Fragment key={`nearest-${link.hydrant.id}-${idx}`}>
                    <Polyline
                      positions={[link.fromLatLng, link.toLatLng]}
                      pathOptions={{
                        color: lineColor,
                        weight: idx === 0 ? 3 : 2.2,
                        dashArray: '7, 6',
                        opacity: 0.95
                      }}
                    />
                    <Marker
                      position={link.toLatLng}
                      icon={createNearestHydrantIcon(
                        idx + 1,
                        link.hydrant.code,
                        link.distMeters
                      )}
                      ref={(marker) => marker?.bindPopup(() => buildHydrantCard(link.hydrant, 'operante', `${idx + 1}º operante mais próximo • ${formatDist(link.distMeters)} até a borda da área`), PIN_POPUP)}
                    />
                  </React.Fragment>
                );
              })}
            </MapContainer>
          </div>

          {/* PAINEL INFERIOR FLUTUANTE: LEGENDA VISUAL + CARD DE INSPEÇÃO DA ÁREA CLICADA */}
          <div className="absolute bottom-2.5 left-2.5 right-2.5 z-[500] pointer-events-none flex flex-col sm:flex-row items-stretch sm:items-end justify-between gap-2">
            {/* Legenda Visual Compacta */}
            <div className="pointer-events-auto bg-slate-950/90 backdrop-blur-md border border-slate-700/80 rounded-xl px-3 py-2 shadow-xl text-[10px] text-slate-200 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-full bg-emerald-500/35 border border-emerald-400 inline-block" />
                <span>Área de Cobertura (Raio {nbrMode ? 'NBR 300/600/800 ' : radiusMeters}m)</span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-rose-500/55 border border-rose-400 inline-block" />
                <span>Área Descoberta</span>
              </span>
              {nbrMode && (
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-purple-500/55 border border-purple-400 inline-block" />
                  <span>Descoberta sem rede compatível</span>
                </span>
              )}
              {showProjections && projectionData && (
                <span className="flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded-full bg-white border-2 border-fuchsia-600 text-fuchsia-600 text-[11px] font-black leading-none inline-flex items-center justify-center" aria-hidden="true">+</span>
                  <span>Projeção de novo hidrante</span>
                </span>
              )}
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 border border-white inline-block" />
                <span>Operante</span>
              </span>
              {showNonActiveHydrants && (
                <>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 border border-white inline-block" />
                    <span>Inoperante</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500 border border-white inline-block" />
                    <span>Atlas (Não Cad.)</span>
                  </span>
                </>
              )}
              <span className="flex items-center gap-1.5">
                <span className="w-3.5 h-0 border-t-2 border-dashed border-cyan-400 inline-block" />
                <span>Limite da RA</span>
              </span>
              {meshV2 && (
                <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-rose-300 font-bold">
                  {(uncoveredMeshResult.totalCount * 0.01).toFixed(1)} km² descobertos ({nbrMode ? 'NBR' : `${radiusMeters}m`})
                </span>
              )}
            </div>

            {/* Card Detalhado da Seleção Atual (RA, Bairro ou Mancha v2 clicada) */}
            {(selectedLocality || clickedArea || selectedRA) && (
              <div className="pointer-events-auto bg-slate-950/95 backdrop-blur-md border border-cyan-500/50 rounded-xl p-2.5 shadow-2xl w-full sm:w-auto sm:min-w-[320px] sm:max-w-[430px] space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase text-cyan-300">
                      {selectedLocality
                        ? `Bairro / Setor em ${selectedLocality.ra}`
                        : clickedArea
                          ? `Ponto Selecionado no Mapa • ${clickedArea.raName}`
                          : 'Região Administrativa Selecionada'}
                    </div>
                    <div className="text-xs sm:text-sm font-black text-white truncate">
                      {selectedLocality
                        ? selectedLocality.name
                        : clickedArea
                          ? clickedArea.title
                          : selectedRA?.name}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {!clickedArea && (
                      <button
                        type="button"
                        onClick={handleFocusOnlyArea}
                        className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-bold text-slate-200 cursor-pointer"
                        title="Dar zoom focado apenas nos limites da área selecionada"
                      >
                        Focar Área
                      </button>
                    )}
                    {nearestHydrantLinks.length > 0 && !clickedArea && (
                      <button
                        type="button"
                        onClick={handleFrameWithNearestHydrants}
                        className="px-2 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-[10px] font-bold text-amber-200 cursor-pointer"
                        title="Enquadrar a área junto com os hidrantes operantes mais próximos"
                      >
                        Ver c/ Hidrantes
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setClickedArea(null);
                        setSelectedLocalityId(null);
                        setSelectedRAName(null);
                      }}
                      className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-bold text-slate-300 cursor-pointer"
                      title="Limpar seleção atual"
                    >
                      Limpar
                    </button>
                  </div>
                </div>

                {/* Lista dos 3 hidrantes operantes mais próximos */}
                {nearestHydrantLinks.length > 0 ? (
                  <div className="pt-1 border-t border-slate-800 space-y-1">
                    <div className="text-[10px] font-bold text-slate-400">
                      Hidrantes operantes mais próximos da borda desta área:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {nearestHydrantLinks.map((link, idx) => (
                        <button
                          key={link.hydrant.id}
                          type="button"
                          onClick={() => {
                            setCameraBounds([
                              [
                                Math.min(link.fromLatLng[0], link.toLatLng[0]) - 0.002,
                                Math.min(link.fromLatLng[1], link.toLatLng[1]) - 0.002
                              ],
                              [
                                Math.max(link.fromLatLng[0], link.toLatLng[0]) + 0.002,
                                Math.max(link.fromLatLng[1], link.toLatLng[1]) + 0.002
                              ]
                            ]);
                            setCameraTrigger((k) => k + 1);
                          }}
                          className="px-2 py-0.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[10px] font-bold text-slate-200 cursor-pointer"
                        >
                          <span className="text-amber-400">{idx + 1}º</span> {link.hydrant.code} •{' '}
                          <span className="text-emerald-300">{formatDistShort(link.distMeters)}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  selectedRA && (
                    <div className="text-[10px] text-slate-400 pt-1 border-t border-slate-800 flex items-center justify-between">
                      <span>
                        Pop. descoberta:{' '}
                        <strong className="text-rose-300">
                          {formatNum(isMacro500 ? selectedRA.popDesc500 : selectedRA.popDesc300)} hab.
                        </strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setRaFilter(selectedRA.name);
                          setActiveTab('localities');
                          setMobilePane('list');
                        }}
                        className="text-cyan-300 font-bold cursor-pointer"
                      >
                        Selecionar bairro específico →
                      </button>
                    </div>
                  )
                )}

                {/* Navegação Mobile Rápida (Anterior / Lista / Próxima) */}
                <div className="lg:hidden pt-1.5 border-t border-slate-800 flex items-center justify-between gap-1.5">
                  <button
                    type="button"
                    onClick={() => setMobilePane('list')}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 text-[11px] font-bold text-slate-200 cursor-pointer"
                  >
                    ← Lista
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleStepLocality(-1)}
                      className="px-2 py-1 rounded-lg bg-slate-800 text-[11px] font-bold text-cyan-300 cursor-pointer flex items-center gap-0.5"
                    >
                      <ChevronLeft size={13} />
                      <span>Anterior</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStepLocality(1)}
                      className="px-2 py-1 rounded-lg bg-cyan-700 text-[11px] font-bold text-white cursor-pointer flex items-center gap-0.5"
                    >
                      <span>Próximo</span>
                      <ChevronRight size={13} />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
      <ProjectionFormModal
        isOpen={!!projectionForm}
        mode={projectionForm?.mode}
        projection={projectionForm?.projection}
        activeProjections={allProjections}
        allHydrants={hidrantes}
        onClose={() => setProjectionForm(null)}
        onSaveProjection={handleSaveProjection}
        onConfirmConvert={handleConfirmConvert}
        onRequestPickOnMap={(form) => {
          setPickTarget({ mode: projectionForm.mode, projection: { ...projectionForm.projection, ...form } });
          setProjectionForm(null);
          setMobilePane('map');
        }}
      />
    </div>
  );
};

function SegmentedControl({ label, options }) {
  return (
    <div role="group" aria-label={label} className="min-w-0">
      <div className="text-[10px] font-extrabold uppercase tracking-wide text-slate-400 mb-1">{label}</div>
      <div className="flex flex-wrap bg-slate-900 rounded-lg p-0.5 border border-slate-700">
        {options.map((o) => (
          <button
            key={o.label}
            type="button"
            aria-pressed={o.active}
            title={o.title}
            onClick={o.onClick}
            className={`px-2 py-1 rounded-md text-[11px] font-bold border cursor-pointer transition-colors ${
              o.active ? 'bg-emerald-600 text-white border-emerald-400' : 'text-slate-300 border-transparent hover:bg-slate-800'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export default CoverageDiagnosisModal;
