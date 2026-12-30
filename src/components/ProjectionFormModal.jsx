import React, { useState, useEffect } from 'react';
import { X, MapPin, CheckCircle2, Sparkles, Crosshair } from 'lucide-react';
import { RA_LIST } from '../utils/raList';
import {
  resolveNetunoRaFromSeduh,
  getProjectionPrefix,
  suggestNextProjectionCode
} from '../utils/hydrantProjectionsStorage';
import { suggestNextOfficialCode } from '../utils/hydrantStatusUtils';

const SEDUH_RA_OPTIONS = [
  '26 DE SETEMBRO',
  'AGUA QUENTE',
  'ÁGUAS CLARAS',
  'ARAPOANGA',
  'ARNIQUEIRA',
  'BRAZLÂNDIA',
  'CANDANGOLÂNDIA',
  'CEILÂNDIA',
  'CRUZEIRO',
  'FERCAL',
  'GAMA',
  'GUARÁ',
  'ITAPOÃ',
  'JARDIM BOTÂNICO',
  'LAGO NORTE',
  'LAGO SUL',
  'NÚCLEO BANDEIRANTE',
  'PARANOÁ',
  'PARK WAY',
  'PLANALTINA',
  'PLANO PILOTO',
  'PONTE ALTA',
  'RECANTO DAS EMAS',
  'RIACHO FUNDO',
  'RIACHO FUNDO II',
  'SAMAMBAIA',
  'SANTA MARIA',
  'SÃO SEBASTIÃO',
  'SCIA',
  'SIA',
  'SOBRADINHO',
  'SOBRADINHO II',
  'SOL NASCENTE E POR DO SOL',
  'SUDOESTE/OCTOGONAL',
  'TAGUATINGA',
  'VARJÃO',
  'VICENTE PIRES'
];

const RULE_CATEGORIES_BY_RADIUS = {
  300: 'Ocupação Especial / Alto Adensamento Vertical / Industrial (300m)',
  600: 'Verticalização Adensada / Baixa Mobilidade (600m)',
  800: 'Urbano Horizontalizado / Unifamiliar (800m)'
};

const ProjectionFormModal = ({
  isOpen,
  mode = 'edit', // 'create' | 'edit' | 'convert'
  projection = null,
  activeProjections = [],
  allHydrants = [],
  onClose,
  onSaveProjection,
  onConfirmConvert,
  onRequestPickOnMap
}) => {
  const [form, setForm] = useState({
    id: '',
    code: '',
    ra: 'CEILÂNDIA',
    netunoRa: 'Ceilândia',
    lat: '',
    lng: '',
    normativeRadius: 600,
    ruleCategory: RULE_CATEGORIES_BY_RADIUS[600],
    priority: 'P2',
    pipeDiameter: 150,
    pipeMaterial: 'FF',
    address: '',
    reference: '',
    notes: '',
    officialCode: '',
    flgAtivo: true
  });
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen || !projection) return;
    setErrorMsg('');
    const ra = String(projection.ra || 'CEILÂNDIA').toUpperCase();
    const netunoRa = projection.netunoRa || resolveNetunoRaFromSeduh(ra);
    const radius = Number(projection.normativeRadius) || 600;
    const autoCode =
      projection.code || suggestNextProjectionCode(ra, activeProjections);
    const nextRealCode = suggestNextOfficialCode(netunoRa, allHydrants);

    setForm({
      id: projection.id || '',
      code: autoCode,
      ra,
      netunoRa,
      lat: projection.lat !== undefined ? Number(projection.lat).toFixed(6) : '',
      lng: projection.lng !== undefined ? Number(projection.lng).toFixed(6) : '',
      normativeRadius: radius,
      ruleCategory: projection.ruleCategory || RULE_CATEGORIES_BY_RADIUS[radius] || RULE_CATEGORIES_BY_RADIUS[600],
      priority: projection.priority || (radius === 300 ? 'P1' : radius === 600 ? 'P2' : 'P3'),
      pipeDiameter: projection.pipeDiameter || '',
      pipeMaterial: projection.pipeMaterial || 'FF',
      address: projection.address || '',
      reference: projection.reference || '',
      notes: projection.notes || '',
      officialCode: nextRealCode,
      flgAtivo: true
    });
    // Só ao abrir: a sincronização troca as listas em segundo plano e apagaria o que está sendo digitado
  }, [isOpen, projection]);

  if (!isOpen || !projection) return null;

  const isConvert = mode === 'convert';

  const handleRaChange = (newRa) => {
    const netunoRa = resolveNetunoRaFromSeduh(newRa);
    const nextCode =
      mode === 'create'
        ? suggestNextProjectionCode(newRa, activeProjections)
        : form.code;
    setForm((prev) => ({
      ...prev,
      ra: newRa,
      netunoRa,
      code: nextCode
    }));
  };

  const handleNetunoRaChange = (newNetunoRa) => {
    const nextOfficial = suggestNextOfficialCode(newNetunoRa, allHydrants);
    setForm((prev) => ({
      ...prev,
      netunoRa: newNetunoRa,
      officialCode: nextOfficial
    }));
  };

  const handleRadiusChange = (r) => {
    const numR = Number(r);
    setForm((prev) => ({
      ...prev,
      normativeRadius: numR,
      ruleCategory: RULE_CATEGORIES_BY_RADIUS[numR] || prev.ruleCategory,
      priority: numR === 300 ? 'P1' : numR === 600 ? 'P2' : 'P3'
    }));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const lat = parseFloat(String(form.lat).replace(',', '.'));
    const lng = parseFloat(String(form.lng).replace(',', '.'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -16.5 || lat > -15.2 || lng < -48.6 || lng > -47.0) {
      setErrorMsg('Informe coordenadas geográficas válidas dentro do Distrito Federal.');
      return;
    }

    if (isConvert) {
      if (!String(form.address || '').trim() || !String(form.reference || '').trim()) {
        setErrorMsg('Endereço e Ponto de Referência são obrigatórios para converter em hidrante real.');
        return;
      }
      onConfirmConvert({
        ...projection,
        ...form,
        lat: +lat.toFixed(6),
        lng: +lng.toFixed(6)
      });
      return;
    }

    const diam = Number(form.pipeDiameter);
    if (!(diam > 75)) {
      setErrorMsg('Informe o diâmetro da rede CAESB, maior que 75 mm.');
      return;
    }

    onSaveProjection({
      ...projection,
      id: form.id || undefined,
      code: String(form.code || '').trim() || suggestNextProjectionCode(form.ra, activeProjections),
      ra: form.ra,
      netunoRa: resolveNetunoRaFromSeduh(form.ra),
      prefix: getProjectionPrefix(form.ra),
      lat: +lat.toFixed(6),
      lng: +lng.toFixed(6),
      normativeRadius: Number(form.normativeRadius) || 600,
      ruleCategory: String(form.ruleCategory || '').trim(),
      priority: form.priority || 'P2',
      pipeDiameter: diam,
      pipeMaterial: String(form.pipeMaterial || 'FF').trim(),
      address: String(form.address || '').trim() || `Esquina / Via pública em ${form.ra}`,
      reference:
        String(form.reference || '').trim() ||
        `Projeção Manual • Rede CAESB DN ${diam}mm (${form.pipeMaterial || 'FF'})`,
      notes: String(form.notes || '').trim(),
      origin: mode === 'create' ? 'MANUAL_GESTOR' : (projection.origin === 'MANUAL_GESTOR' ? 'MANUAL_GESTOR' : 'EDITADA_GESTOR')
    });
  };

  return (
    <div className="fixed inset-0 z-[600] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 overflow-y-auto select-text">
      <div className="w-full max-w-lg bg-slate-900 border border-fuchsia-500/40 rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-4 py-3 bg-gradient-to-r from-slate-950 via-fuchsia-950/60 to-slate-950 border-b border-fuchsia-500/30 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-fuchsia-500/20 border border-fuchsia-400/40 flex items-center justify-center text-fuchsia-300">
              {isConvert ? <CheckCircle2 size={17} /> : <Sparkles size={17} />}
            </div>
            <div>
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-fuchsia-300">
                {isConvert
                  ? 'Implantação Confirmada em Campo'
                  : mode === 'create'
                    ? 'Nova Projeção Manual (NBR 12.218)'
                    : 'Editar Projeção de Novo Hidrante'}
              </div>
              <h3 className="text-sm font-black text-white">
                {isConvert
                  ? `Converter ${form.code} em Hidrante Oficial (${form.officialCode})`
                  : `${form.code || 'Nova Projeção'} • ${form.ra}`}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3 text-xs">
          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-red-950/70 border border-red-500/50 text-red-200 font-semibold">
              {errorMsg}
            </div>
          )}

          {isConvert ? (
            <div className="p-3 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-emerald-200 space-y-1">
              <div className="font-extrabold text-emerald-300">
                Atenção — Promoção para Base Operacional Real
              </div>
              <p className="text-[11px] leading-relaxed">
                Ao confirmar, esta projeção sairá da lista de projeções pendentes e será cadastrada como{' '}
                <strong>hidrante real ({form.officialCode})</strong> no mapa principal do Netuno e sincronizada na nuvem, sem alterar ordens de missão em andamento.
              </p>
            </div>
          ) : (
            <div className="p-2.5 rounded-xl bg-fuchsia-950/30 border border-fuchsia-500/30 text-fuchsia-200 text-[11px]">
              Esta projeção fica visível <strong>apenas no Mapa de Áreas Descobertas</strong> e alimenta automaticamente o <strong>Relatório Dinâmico para o Comando e CAESB</strong>.
            </div>
          )}

          {/* Linha 1: RA e Código */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {isConvert ? (
              <>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    RA Oficial no Netuno
                  </label>
                  <select
                    value={form.netunoRa}
                    onChange={(e) => handleNetunoRaChange(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-semibold"
                  >
                    {RA_LIST.map((r) => (
                      <option key={r.name} value={r.name}>
                        {r.name} ({r.prefix})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Código Oficial Gerado
                  </label>
                  <input
                    type="text"
                    value={form.officialCode}
                    readOnly
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-emerald-500/40 text-emerald-300 font-mono font-extrabold"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Região Administrativa (SEDUH)
                  </label>
                  <select
                    value={form.ra}
                    onChange={(e) => handleRaChange(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-semibold"
                  >
                    {SEDUH_RA_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Código da Projeção
                  </label>
                  <input
                    type="text"
                    value={form.code}
                    onChange={(e) => setForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-fuchsia-300 font-mono font-bold"
                  />
                </div>
              </>
            )}
          </div>

          {/* Linha 2: Coordenadas + Botão Reposicionar no Mapa */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
            <div className="col-span-1 sm:col-span-2">
              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                Latitude
              </label>
              <input
                type="text"
                value={form.lat}
                onChange={(e) => setForm((p) => ({ ...p, lat: e.target.value }))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono"
              />
            </div>
            <div className="col-span-1 sm:col-span-2">
              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                Longitude
              </label>
              <input
                type="text"
                value={form.lng}
                onChange={(e) => setForm((p) => ({ ...p, lng: e.target.value }))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono"
              />
            </div>
            {!isConvert && onRequestPickOnMap && (
              <button
                type="button"
                onClick={() => onRequestPickOnMap(form)}
                className="col-span-2 sm:col-span-1 py-1.5 px-2 rounded-lg bg-cyan-900/70 hover:bg-cyan-800 border border-cyan-400/50 text-cyan-200 font-bold flex items-center justify-center gap-1 cursor-pointer"
                title="Clicar direto no mapa para escolher outra esquina ou coordenada"
              >
                <Crosshair size={13} />
                <span>Mapa</span>
              </button>
            )}
          </div>

          {/* Linha 3: Raio Normativo, Prioridade e Rede CAESB */}
          {!isConvert ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Raio NBR 12218
                </label>
                <select
                  value={form.normativeRadius}
                  onChange={(e) => handleRadiusChange(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-bold"
                >
                  <option value={300}>300 m (Especial)</option>
                  <option value={600}>600 m (Urbano)</option>
                  <option value={800}>800 m (Horiz.)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Prioridade
                </label>
                <select
                  value={form.priority}
                  onChange={(e) => setForm((p) => ({ ...p, priority: e.target.value }))}
                  className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-bold"
                >
                  <option value="P1">P1 — Crítica</option>
                  <option value="P2">P2 — Alta</option>
                  <option value="P3">P3 — Compl.</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Rede DN (mm)
                </label>
                <input
                  type="number"
                  min={80}
                  max={2500}
                  value={form.pipeDiameter}
                  onChange={(e) => setForm((p) => ({ ...p, pipeDiameter: e.target.value }))}
                  className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-cyan-300 font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Material CAESB
                </label>
                <select
                  value={form.pipeMaterial}
                  onChange={(e) => setForm((p) => ({ ...p, pipeMaterial: e.target.value }))}
                  className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-semibold"
                >
                  <option value="FF">FF (Ferro Fund.)</option>
                  <option value="PEAD">PEAD</option>
                  <option value="PVC DEFOFO">PVC DEFOFO</option>
                  <option value="PVC">PVC</option>
                  <option value="ACO">AÇO</option>
                  <option value="CA">CA</option>
                </select>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Diâmetro Nominal (mm)
                </label>
                <input
                  type="number"
                  value={form.pipeDiameter}
                  onChange={(e) => setForm((p) => ({ ...p, pipeDiameter: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Situação Inicial
                </label>
                <select
                  value={form.flgAtivo ? 'operante' : 'inoperante'}
                  onChange={(e) => setForm((p) => ({ ...p, flgAtivo: e.target.value === 'operante' }))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-emerald-300 font-bold"
                >
                  <option value="operante">Operante</option>
                  <option value="inoperante">Inoperante</option>
                </select>
              </div>
            </div>
          )}

          {/* Endereço e Ponto de Referência */}
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
              Endereço / Esquina Sugerida {isConvert && <span className="text-rose-400">*</span>}
            </label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
              placeholder="Ex.: Esq. Av. Comercial c/ QNM 12 — Ceilândia"
              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
              Ponto de Referência (Visibilidade População / Guarnição){' '}
              {isConvert && <span className="text-rose-400">*</span>}
            </label>
            <input
              type="text"
              value={form.reference}
              onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))}
              placeholder="Ex.: Esquina visível • Próx. Escola Classe 10 (45m) • Rede DN 150mm"
              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
              Justificativa / Observações Técnicas (Relatório Comando &amp; CAESB)
            </label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              placeholder="Observações técnicas sobre acesso de viatura, ocupação especial ou rede CAESB..."
              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white resize-none"
            />
          </div>

          <div className="pt-2 border-t border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className={`px-4 py-1.5 rounded-lg font-extrabold text-white shadow cursor-pointer flex items-center gap-1.5 ${
                isConvert
                  ? 'bg-emerald-600 hover:bg-emerald-500'
                  : 'bg-fuchsia-600 hover:bg-fuchsia-500'
              }`}
            >
              {isConvert ? (
                <>
                  <CheckCircle2 size={14} />
                  <span>Converter em Hidrante Real</span>
                </>
              ) : (
                <>
                  <MapPin size={14} />
                  <span>Salvar Projeção</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ProjectionFormModal;
