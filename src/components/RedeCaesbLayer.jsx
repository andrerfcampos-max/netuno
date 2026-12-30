import React, { useEffect, useState } from 'react';
import { useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { toast } from 'react-toastify';
import { REDE_CLASSES, REDE_MIN_ZOOM, loadRedeTile, redeLineAt } from '../utils/redeCaesb';
import { PIN_POPUP } from './mapPins';

const TILE = 256;

function drawTile(canvas, lines, coords, visible) {
  const scale = TILE * 2 ** coords.z;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = canvas.height = TILE * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.lineJoin = ctx.lineCap = 'round';
  const left = coords.x * TILE;
  const top = coords.y * TILE;
  const pad = 4 / scale;
  const [x0, x1, y0, y1] = [left / scale - pad, (left + TILE) / scale + pad, top / scale - pad, (top + TILE) / scale + pad];
  const paths = REDE_CLASSES.map(() => new Path2D());
  for (const l of lines) {
    if (!visible[l.cls] || l.maxX < x0 || l.minX > x1 || l.maxY < y0 || l.minY > y1) continue;
    l.pts.forEach(([x, y], i) => paths[l.cls][i ? 'lineTo' : 'moveTo'](x * scale - left, y * scale - top));
  }
  // Contorno escuro para ler sobre satélite e mapa claro; a rede mais grossa fica por cima
  for (let c = REDE_CLASSES.length - 1; c >= 0; c--) {
    ctx.strokeStyle = 'rgba(2,6,23,0.65)';
    ctx.lineWidth = REDE_CLASSES[c].weight + 1.5;
    ctx.stroke(paths[c]);
    ctx.strokeStyle = REDE_CLASSES[c].color;
    ctx.lineWidth = REDE_CLASSES[c].weight;
    ctx.stroke(paths[c]);
  }
}

// hitRef recebe a função que abre o card do trecho tocado e devolve true quando havia um
export const RedeCaesbLayer = ({ visible, hitRef }) => {
  const map = useMap();
  const [zoom, setZoom] = useState(map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });

  useEffect(() => {
    if (!map.getPane('redeCaesb')) {
      const pane = map.createPane('redeCaesb');
      pane.style.zIndex = 350; // entre o mapa de fundo e as áreas/pinos
      pane.style.pointerEvents = 'none';
    }
    const Grid = L.GridLayer.extend({
      createTile(coords, done) {
        const canvas = document.createElement('canvas');
        const shift = coords.z - REDE_MIN_ZOOM;
        loadRedeTile(coords.x >> shift, coords.y >> shift).then((lines) => {
          drawTile(canvas, lines, coords, visible);
          done(null, canvas);
        }).catch((err) => done(err, canvas));
        return canvas;
      }
    });
    const layer = new Grid({ pane: 'redeCaesb', minZoom: REDE_MIN_ZOOM, tileSize: TILE });
    layer.on('tileerror', ({ error }) => {
      console.warn(error);
      toast.warn('Não foi possível carregar a rede de água. Verifique a internet e ligue a camada de novo.', { toastId: 'rede-caesb' });
    });
    layer.addTo(map);
    hitRef.current = (latlng) => {
      const info = map.getZoom() >= REDE_MIN_ZOOM && redeLineAt(latlng, map.getZoom(), visible);
      if (!info) return false;
      const card = document.createElement('div');
      card.style.cssText = 'font-size:12px;color:#0f172a;line-height:1.4;white-space:pre-line';
      card.textContent = info.join('\n');
      L.popup(PIN_POPUP).setLatLng(latlng).setContent(card).openOn(map);
      return true;
    };
    return () => {
      layer.remove();
      hitRef.current = null;
    };
  }, [map, visible, hitRef]);

  return zoom < REDE_MIN_ZOOM ? (
    <div className="absolute bottom-28 left-1/2 -translate-x-1/2 z-[600] pointer-events-none bg-slate-950/90 border border-sky-500/50 text-sky-200 text-xs font-bold rounded-xl px-3 py-2 shadow-xl whitespace-nowrap">
      Aproxime o mapa para ver a rede de água
    </div>
  ) : null;
};
