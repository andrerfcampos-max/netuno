import React, { useEffect, useMemo, useState } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import { FileText, Plus } from 'lucide-react';
import { CELL_KM2, isImmediateNetwork, pctCovered, PRIORITY_LEVELS } from '../utils/projectionCoverage';
import { checkNetwork } from '../utils/redeCaesb';
import { PIN_RADIUS, PIN_POPUP, buildPinCard } from './mapPins';

const int = (n) => Math.round(n || 0).toLocaleString('pt-BR');
const dec = (n, d = 1) => Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });

const NETWORK_LABEL = {
  immediate: 'Instalação imediata (DN ≥ 150)',
  reinforcement: 'Exige reforço de rede (DN 76–149)'
};
const networkKey = (p) => (isImmediateNetwork(p) ? 'immediate' : 'reinforcement');
const LEVEL_COLOR = Object.fromEntries(PRIORITY_LEVELS.map((l) => [l.id, l.color]));

function buildPopup(p, gain, onAction) {
  const card = buildPinCard(`${p.code} • ${p.priority}`, 'projecao', [
    [p.address],
    [p.reference, 'color:#475569;font-size:11px'],
    [`Raio ${p.normativeRadius} m • protege ${dec(gain.cells * CELL_KM2, 2)} km² e cerca de ${int(gain.pop)} moradores`, 'margin-top:4px'],
    [`${NETWORK_LABEL[networkKey(p)]} • ${p.pipeDiameter} mm ${p.pipeMaterial}`, 'color:#64748b;font-size:10px'],
    [p.nearVrp && 'VRP a até 120 m: validar pressão com a CAESB', 'color:#b45309;font-size:10px']
  ], [['edit', 'Editar', '#0e7490'], ['move', 'Mover', '#4338ca'], ['delete', 'Excluir', '#b91c1c'], ['convert', 'Converter em real', '#047857']]
    .map(([action, label, bg]) => [label, bg, () => onAction(action, p)]));
  const network = document.createElement('div');
  network.style.cssText = 'font-size:11px;margin-top:4px';
  const show = (text) => { network.textContent = `Rede de distribuição: ${text}`; };
  show('consultando...');
  checkNetwork(p).then((n) => show(n.text), () => show('não foi possível consultar'));
  card.insertBefore(network, card.lastChild);
  return card;
}

// Disco claro com "+" para não se confundir com os pontos cheios (inoperante é vermelho cheio)
const PlusMarker = L.CircleMarker.extend({
  _updatePath() {
    L.CircleMarker.prototype._updatePath.call(this);
    if (!this._renderer._drawing || this._empty()) return;
    const ctx = this._renderer._ctx;
    const { x, y } = this._point;
    const arm = this._radius * 0.65;
    ctx.beginPath();
    ctx.moveTo(x - arm, y);
    ctx.lineTo(x + arm, y);
    ctx.moveTo(x, y - arm);
    ctx.lineTo(x, y + arm);
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = this.options.color;
    ctx.stroke();
  }
});

export const ProjectionLayer = ({ projections, gainById, showRadius, focus, onAction }) => {
  const map = useMap();

  useEffect(() => {
    // Sem renderer próprio: um segundo canvas por cima engole os cliques dos pinos de baixo
    const group = L.layerGroup();
    let focused = null;
    for (const p of projections) {
      const pos = [p.lat, p.lng];
      if (showRadius) {
        group.addLayer(L.circle(pos, { radius: p.normativeRadius, color: '#e879f9', weight: 1.5, dashArray: '5,5', fillColor: '#d946ef', fillOpacity: 0.05, interactive: false }));
      }
      const immediate = isImmediateNetwork(p);
      // Diferença mínima (só o fundo): o tipo de rede interessa à CAESB, não ao CBMDF
      const dot = new PlusMarker(pos, { radius: PIN_RADIUS + 1.5, color: LEVEL_COLOR[p.priority], weight: 2, fillColor: immediate ? '#ffffff' : '#f5d0fe', fillOpacity: 1 });
      dot.bindPopup(() => buildPopup(p, gainById.get(p.id) || { cells: 0, pop: 0 }, (action, proj) => {
        map.closePopup();
        onAction(action, proj);
      }), PIN_POPUP);
      dot.on('click', (e) => L.DomEvent.stopPropagation(e));
      group.addLayer(dot);
      if (p.id === focus?.id) focused = dot;
    }
    group.addTo(map);
    if (focused) focused.openPopup();
    return () => {
      group.remove();
    };
  }, [map, projections, gainById, showRadius, focus, onAction]);

  return null;
};

export const ProjectionsTab = ({ analysis, projections, allProjections, levels, onLevelsChange, ra, raNames, onRaChange, onFocus, onCreate, onPrint }) => {
  const [term, setTerm] = useState('');
  const [network, setNetwork] = useState('');
  const stats = ra ? analysis.byRa.get(ra) : analysis.total;

  const visible = useMemo(() => {
    const t = term.trim().toLowerCase();
    return projections.filter((p) =>
      (!ra || p.ra === ra) &&
      (!network || networkKey(p) === network) &&
      (!t || `${p.code} ${p.address} ${p.reference}`.toLowerCase().includes(t)));
  }, [projections, ra, network, term]);

  const levelTotals = useMemo(() => PRIORITY_LEVELS.map((l) => {
    const list = allProjections.filter((p) => p.priority === l.id && (!ra || p.ra === ra));
    const sum = (k) => list.reduce((t, p) => t + (analysis.gainById.get(p.id)?.[k] || 0), 0);
    return { ...l, count: list.length, pop: sum('pop'), cells: sum('cells') };
  }), [allProjections, analysis, ra]);

  const field = 'w-full px-2 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white';
  const popBefore = stats.pop ? (100 * (stats.pop - stats.popUncovBefore)) / stats.pop : 100;
  const popAfter = stats.pop ? (100 * (stats.pop - stats.popUncovAfter)) / stats.pop : 100;

  return (
    <div className="space-y-2">
      <select aria-label="Região administrativa" value={ra} onChange={(e) => onRaChange(e.target.value)} className={field}>
        <option value="">Todo o Distrito Federal</option>
        {raNames.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>

      <fieldset className="bg-slate-800/60 border border-slate-700 rounded-lg px-2 py-1">
        <legend className="text-[10px] font-extrabold uppercase text-slate-400">Prioridade: moradores protegidos</legend>
        {levelTotals.map((l) => (
          <label key={l.id} className="flex items-center gap-1.5 py-1 text-[11px] text-slate-200 cursor-pointer">
            <input type="checkbox" checked={levels.includes(l.id)} onChange={(e) => onLevelsChange(e.target.checked ? [...levels, l.id] : levels.filter((id) => id !== l.id))} className="w-4 h-4 cursor-pointer accent-fuchsia-500" />
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: l.color }} />
            <span className="flex-1"><strong>{l.id}</strong> <span className="text-slate-400">{l.rule}</span></span>
            <span className="text-right whitespace-nowrap"><strong>{int(l.count)}</strong> <span className="text-slate-400">• {int(l.pop)} hab. • {dec(l.cells * CELL_KM2)} km²</span></span>
          </label>
        ))}
      </fieldset>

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
      <select aria-label="Tipo de rede" value={network} onChange={(e) => setNetwork(e.target.value)} className={field}>
        <option value="">Toda rede</option>
        <option value="immediate">DN ≥ 150</option>
        <option value="reinforcement">DN 76–149</option>
      </select>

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
