import React, { useEffect, useMemo, useState } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import { FileText, Plus } from 'lucide-react';
import { CELL_KM2, isImmediateNetwork, pctCovered } from '../utils/projectionCoverage';

const int = (n) => Math.round(n || 0).toLocaleString('pt-BR');
const dec = (n, d = 1) => Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });

const NETWORK_LABEL = {
  immediate: 'Instalação imediata (DN ≥ 150)',
  reinforcement: 'Exige reforço de rede (DN 76–149)'
};
const networkKey = (p) => (isImmediateNetwork(p) ? 'immediate' : 'reinforcement');

// Popup montado com textContent: endereço e notas são editáveis e não podem injetar HTML
function buildPopup(p, gain, onAction) {
  const el = document.createElement('div');
  el.style.cssText = 'font-size:12px;color:#0f172a;line-height:1.4;min-width:210px;max-width:270px';
  const line = (text, css = '') => {
    const d = document.createElement('div');
    d.textContent = text;
    d.style.cssText = css;
    el.appendChild(d);
  };
  line(`${p.code} • ${p.priority}`, 'font-weight:800;font-size:13px');
  line('Projeção de novo hidrante', 'color:#a21caf;font-weight:700');
  line(p.address || '');
  line(p.reference || '', 'color:#475569;font-size:11px');
  line(`${NETWORK_LABEL[networkKey(p)]} • ${p.pipeDiameter} mm ${p.pipeMaterial}`, 'margin-top:4px;font-weight:700');
  line(`Raio ${p.normativeRadius} m • protege ${dec(gain.cells * CELL_KM2, 2)} km² e cerca de ${int(gain.pop)} moradores`);
  if (p.nearVrp) line('VRP a até 120 m: validar pressão com a CAESB', 'color:#b45309');
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin-top:6px';
  for (const [action, label, bg] of [['edit', 'Editar', '#0e7490'], ['move', 'Mover', '#4338ca'], ['delete', 'Excluir', '#b91c1c'], ['convert', 'Converter em real', '#047857']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = `background:${bg};color:#fff;border:0;border-radius:6px;padding:4px 8px;font-size:11px;font-weight:700;cursor:pointer`;
    b.onclick = () => onAction(action, p);
    bar.appendChild(b);
  }
  el.appendChild(bar);
  return el;
}

export const ProjectionLayer = ({ projections, gainById, showRadius, focus, onAction }) => {
  const map = useMap();

  useEffect(() => {
    const renderer = L.canvas({ padding: 0.5 });
    const group = L.layerGroup();
    let focused = null;
    for (const p of projections) {
      const pos = [p.lat, p.lng];
      if (showRadius) {
        group.addLayer(L.circle(pos, { renderer, radius: p.normativeRadius, color: '#e879f9', weight: 1.5, dashArray: '5,5', fillColor: '#d946ef', fillOpacity: 0.05, interactive: false }));
      }
      const immediate = isImmediateNetwork(p);
      const dot = L.circleMarker(pos, { renderer, radius: 6.5, color: immediate ? '#ffffff' : '#c026d3', weight: 2.5, fillColor: immediate ? '#c026d3' : '#ffffff', fillOpacity: 1 });
      dot.bindPopup(() => buildPopup(p, gainById.get(p.id) || { cells: 0, pop: 0 }, (action, proj) => {
        map.closePopup();
        onAction(action, proj);
        // No celular a barra de controles cobre o topo do mapa
      }), { autoPanPaddingTopLeft: [10, window.innerWidth < 640 ? 260 : 80] });
      dot.on('click', (e) => L.DomEvent.stopPropagation(e));
      group.addLayer(dot);
      if (p.id === focus?.id) focused = dot;
    }
    group.addTo(map);
    if (focused) focused.openPopup();
    return () => {
      group.remove();
      renderer.remove();
    };
  }, [map, projections, gainById, showRadius, focus, onAction]);

  return null;
};

export const ProjectionsTab = ({ analysis, projections, ra, raNames, onRaChange, onFocus, onCreate, onPrint }) => {
  const [term, setTerm] = useState('');
  const [network, setNetwork] = useState('');
  const [priority, setPriority] = useState('');
  const stats = ra ? analysis.byRa.get(ra) : analysis.total;

  const visible = useMemo(() => {
    const t = term.trim().toLowerCase();
    return projections.filter((p) =>
      (!ra || p.ra === ra) &&
      (!network || networkKey(p) === network) &&
      (!priority || p.priority === priority) &&
      (!t || `${p.code} ${p.address} ${p.reference}`.toLowerCase().includes(t)));
  }, [projections, ra, network, priority, term]);

  const field = 'w-full px-2 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white';
  const popBefore = stats.pop ? (100 * (stats.pop - stats.popUncovBefore)) / stats.pop : 100;
  const popAfter = stats.pop ? (100 * (stats.pop - stats.popUncovAfter)) / stats.pop : 100;

  return (
    <div className="space-y-2">
      <select aria-label="Região administrativa" value={ra} onChange={(e) => onRaChange(e.target.value)} className={field}>
        <option value="">Todo o Distrito Federal</option>
        {raNames.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>

      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
        <div className="bg-slate-800/60 border border-slate-700 rounded-lg p-2">
          <div className="text-slate-400">População coberta</div>
          <div className="font-black text-sm text-white">{dec(popBefore)}% → <span className="text-fuchsia-300">{dec(popAfter)}%</span></div>
        </div>
        <div className="bg-slate-800/60 border border-slate-700 rounded-lg p-2">
          <div className="text-slate-400">Área urbana coberta</div>
          <div className="font-black text-sm text-white">{dec(pctCovered(stats, 'before'))}% → <span className="text-fuchsia-300">{dec(pctCovered(stats, 'after'))}%</span></div>
        </div>
        <div className="bg-slate-800/60 border border-slate-700 rounded-lg p-2">
          <div className="text-slate-400">Instalação imediata</div>
          <div className="font-black text-sm text-white">{int(stats.immediate)}</div>
        </div>
        <div className="bg-slate-800/60 border border-slate-700 rounded-lg p-2">
          <div className="text-slate-400">Exige reforço de rede</div>
          <div className="font-black text-sm text-white">{int(stats.reinforcement)}</div>
        </div>
      </div>
      <div className="text-[11px] text-purple-300">
        Sem rede compatível: {dec(stats.noNetCells * CELL_KM2)} km² e cerca de {int(stats.noNetPop)} moradores (anexo do relatório).
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button type="button" onClick={onPrint} className="flex items-center justify-center gap-1.5 py-2 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-xs font-bold cursor-pointer">
          <FileText size={14} /> Relatório {ra ? 'da RA' : 'do DF'}
        </button>
        <button type="button" onClick={onCreate} className="flex items-center justify-center gap-1.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-fuchsia-500/40 text-fuchsia-200 text-xs font-bold cursor-pointer">
          <Plus size={14} /> Nova no mapa
        </button>
      </div>

      <input aria-label="Buscar projeção" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Buscar código, rua ou referência..." className={`${field} select-text`} />
      <div className="grid grid-cols-2 gap-1.5">
        <select aria-label="Tipo de rede" value={network} onChange={(e) => setNetwork(e.target.value)} className={field}>
          <option value="">Toda rede</option>
          <option value="immediate">DN ≥ 150</option>
          <option value="reinforcement">DN 76–149</option>
        </select>
        <select aria-label="Prioridade" value={priority} onChange={(e) => setPriority(e.target.value)} className={field}>
          <option value="">Toda prioridade</option>
          <option>P1</option><option>P2</option><option>P3</option>
        </select>
      </div>

      <div className="text-[11px] text-slate-400">{int(visible.length)} projeções</div>
      {visible.map((p) => {
        const gain = analysis.gainById.get(p.id) || { cells: 0, pop: 0 };
        return (
          <button key={p.id} type="button" onClick={() => onFocus(p)} className="w-full text-left rounded-xl p-2.5 border border-slate-700/70 bg-slate-800/55 hover:bg-slate-800 cursor-pointer">
            <div className="flex justify-between gap-2 text-xs">
              <strong className="text-fuchsia-300">{p.code} • {p.priority}</strong>
              <span className="text-slate-300">DN {p.pipeDiameter} • {p.normativeRadius} m</span>
            </div>
            <div className="text-xs text-white mt-0.5">{p.address}</div>
            <div className="text-[10px] text-slate-400 mt-0.5">{dec(gain.cells * CELL_KM2, 2)} km² • {int(gain.pop)} moradores</div>
          </button>
        );
      })}
    </div>
  );
};
