// Padrão único dos pinos do Mapa de Áreas Descobertas: cores, card e rótulo de código
import { useEffect } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';

export const PIN_RADIUS = 5.5;
// Abre o card abaixo da barra de opções que cobre o topo do mapa
export const PIN_POPUP = { autoPanPaddingTopLeft: [10, 260] };
export const PIN_TYPES = {
  operante: { label: 'Operante', color: '#10b981', badgeBg: '#d1fae5', badgeColor: '#065f46' },
  inoperante: { label: 'Inoperante', color: '#ef4444', badgeBg: '#fee2e2', badgeColor: '#991b1b' },
  atlas: { label: 'Atlas (Não Cad.)', color: '#f59e0b', badgeBg: '#fef3c7', badgeColor: '#92400e' },
  projecao: { label: 'Projeção', color: '#c026d3', badgeBg: '#fae8ff', badgeColor: '#86198f' }
};

// Montado com textContent: endereço e notas são editáveis e não podem injetar HTML
export function buildPinCard(code, type, lines, actions = []) {
  const make = (tag, text, css, parent) => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.style.cssText = css;
    parent.appendChild(node);
    return node;
  };
  const el = document.createElement('div');
  el.style.cssText = 'font-size:12px;color:#0f172a;line-height:1.4;min-width:210px;max-width:270px';
  const head = make('div', '', 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px', el);
  make('strong', code, 'font-size:13px', head);
  const { label, badgeBg, badgeColor } = PIN_TYPES[type];
  make('span', label, `background:${badgeBg};color:${badgeColor};font-size:10px;font-weight:800;padding:1px 6px;border-radius:999px;white-space:nowrap`, head);
  for (const [text, css = ''] of lines) if (text) make('div', text, css, el);
  const bar = make('div', '', 'display:flex;flex-wrap:wrap;gap:4px;margin-top:6px', el);
  for (const [text, bg, onClick] of actions) {
    const button = make('button', text, `background:${bg};color:#fff;border:0;border-radius:6px;padding:4px 8px;font-size:11px;font-weight:700;cursor:pointer`, bar);
    button.type = 'button';
    button.onclick = onClick;
  }
  return el;
}

const LABEL_MIN_ZOOM = 17;

// Código sob cada pino, só de perto e só dentro da tela. pins: [{ code, lat, lng, type }]
export const PinCodeLabels = ({ pins }) => {
  const map = useMap();

  useEffect(() => {
    const group = L.layerGroup().addTo(map);
    const redraw = () => {
      group.clearLayers();
      if (map.getZoom() < LABEL_MIN_ZOOM) return;
      const bounds = map.getBounds();
      for (const p of pins) {
        if (!bounds.contains([p.lat, p.lng])) continue;
        const tag = document.createElement('span');
        tag.textContent = p.code;
        tag.style.cssText = `position:absolute;top:8px;left:0;transform:translateX(-50%);background:rgba(15,23,42,0.95);color:#fff;border:1px solid ${PIN_TYPES[p.type].color};border-radius:4px;padding:1px 5px;font:800 10px ui-monospace,Consolas,monospace;white-space:nowrap`;
        L.marker([p.lat, p.lng], { interactive: false, keyboard: false, icon: L.divIcon({ className: '', html: tag, iconSize: [0, 0] }) }).addTo(group);
      }
    };
    redraw();
    map.on('moveend', redraw);
    return () => {
      map.off('moveend', redraw);
      group.remove();
    };
  }, [map, pins]);

  return null;
};
