import React, { useState, useEffect, useMemo } from 'react';
import { X, CheckCircle2, MapPin, Navigation, AlertTriangle, ArrowRight, EyeOff, Droplets } from 'lucide-react';
import { suggestNextOfficialCode } from '../utils/hydrantStatusUtils';
import { getHydrantPhoto } from '../utils/hydrantPhotoUtils';

const ConfirmAtlasHydrantModal = ({
  isOpen,
  hydrant,
  allHydrants = [],
  onClose,
  onConfirmRegister,
  onMarkNotFound,
}) => {
  const suggestedCode = useMemo(
    () => (hydrant ? suggestNextOfficialCode(hydrant.dscLocalidade, allHydrants) : ''),
    [hydrant, allHydrants]
  );

  const [officialCode, setOfficialCode] = useState('');
  const [dscEndereco, setDscEndereco] = useState('');
  const [pontoReferencia, setPontoReferencia] = useState('');
  const [diametro, setDiametro] = useState('');
  const [isOperante, setIsOperante] = useState(true);
  const [obs, setObs] = useState('');

  useEffect(() => {
    if (isOpen && hydrant) {
      setOfficialCode(suggestedCode);
      setDscEndereco(hydrant.dscEndereco || '');
      setPontoReferencia(hydrant.pontoReferencia || hydrant.dscPontoReferencia || '');
      setDiametro(hydrant.diametro || '');
      setIsOperante(true);
      setObs('');
    }
  }, [isOpen, hydrant, suggestedCode]);

  if (!isOpen || !hydrant) return null;

  const photoUrl = getHydrantPhoto(hydrant);

  const handleSubmit = (e) => {
    e.preventDefault();
    const cleanCode = (officialCode || suggestedCode).trim().toUpperCase();
    if (!cleanCode) return;

    onConfirmRegister({
      ...hydrant,
      codHidrante: cleanCode,
      nomHidrante: cleanCode,
      dscEndereco: dscEndereco.trim(),
      pontoReferencia: pontoReferencia.trim(),
      dscPontoReferencia: pontoReferencia.trim(),
      diametro: diametro.trim(),
      flgAtivo: isOperante,
      status: isOperante ? 'Operante' : 'Inoperante',
      classificacao: 'cadastrado',
      origem: 'ATLAS_CAESB_CONFIRMADO',
      problemasHidrante: isOperante ? '' : 'Inoperante na constatação inicial',
      dscObservacao: obs.trim()
        ? `${obs.trim()} (Constatado do Atlas CAESB ${hydrant.codHidrante})`
        : `Constatado em campo a partir do Atlas CAESB (${hydrant.codHidrante})`,
    });
  };

  return (
    <div className="fixed inset-0 z-[3100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4">
      <div className="bg-slate-900 border border-amber-500/40 rounded-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-2xl text-slate-100">
        {/* Cabeçalho */}
        <div className="sticky top-0 z-10 bg-slate-900/95 backdrop-blur border-b border-slate-800 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center shrink-0">
              <Droplets className="w-5 h-5 text-amber-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-black uppercase tracking-wider px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  Não Cadastrado • {hydrant.codHidrante}
                </span>
              </div>
              <h3 className="text-sm font-bold text-white truncate mt-0.5">
                Constatar Existência e Cadastrar no Netuno
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            title="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3.5">
          {/* Foto de Perfil (se disponível) + Coordenadas */}
          <div className="flex gap-3 bg-slate-800/60 border border-slate-700/80 rounded-xl p-2.5 items-center">
            {photoUrl && (
              <img
                src={photoUrl}
                alt={hydrant.codHidrante}
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                className="w-16 h-20 object-cover rounded-lg border border-slate-600 shrink-0"
              />
            )}
            <div className="min-w-0 flex-1 text-xs space-y-1">
              <div className="font-bold text-slate-200">{hydrant.dscLocalidade}</div>
              <div className="text-slate-400 font-mono text-[11px]">
                {Number(hydrant.numLatitude).toFixed(6)}, {Number(hydrant.numLongitude).toFixed(6)}
                {hydrant.diametro ? ` • Ø ${hydrant.diametro}` : ''}
              </div>
              {hydrant.caesbNotes && (
                <div className="text-[11px] text-amber-300/90 line-clamp-2">
                  CAESB: {hydrant.caesbNotes}
                </div>
              )}
              <button
                type="button"
                onClick={() => window.open(`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${hydrant.numLatitude},${hydrant.numLongitude}`, '_blank')}
                className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300 font-semibold mt-0.5"
              >
                <Navigation className="w-3 h-3" /> Ver no Street View
              </button>
            </div>
          </div>

          {/* Código Oficial */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Código Oficial Netuno
              </label>
              <input
                type="text"
                value={officialCode}
                onChange={(e) => setOfficialCode(e.target.value.toUpperCase())}
                className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-sm font-mono font-bold text-emerald-300 focus:outline-none focus:border-emerald-500"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Diâmetro
              </label>
              <input
                type="text"
                value={diametro}
                onChange={(e) => setDiametro(e.target.value)}
                placeholder="Ex: 100mm"
                className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {/* Endereço Pré-preenchido */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Endereço (Pré-preenchido — confira no local)
            </label>
            <input
              type="text"
              value={dscEndereco}
              onChange={(e) => setDscEndereco(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
              required
            />
          </div>

          {/* Ponto de Referência Pré-preenchido */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Ponto de Referência (Pré-preenchido — confira no local)
            </label>
            <input
              type="text"
              value={pontoReferencia}
              onChange={(e) => setPontoReferencia(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
            />
          </div>

          {/* Situação Inicial */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Condição Constatada
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setIsOperante(true)}
                className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all ${
                  isOperante
                    ? 'bg-emerald-600/30 border-emerald-500 text-emerald-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                ● Operante (Normal)
              </button>
              <button
                type="button"
                onClick={() => setIsOperante(false)}
                className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all ${
                  !isOperante
                    ? 'bg-red-600/30 border-red-500 text-red-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                ● Inoperante
              </button>
            </div>
          </div>

          {/* Observação rápida opcional */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Observação Rápida (Opcional)
            </label>
            <input
              type="text"
              value={obs}
              onChange={(e) => setObs(e.target.value)}
              placeholder="Ex: Hidrante de coluna visível na calçada..."
              className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
            />
          </div>

          {/* Ações */}
          <div className="pt-2 flex flex-col gap-2">
            <button
              type="submit"
              className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-sm shadow-lg shadow-emerald-950/60 flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer"
            >
              <CheckCircle2 className="w-5 h-5" />
              <span>Confirmar Cadastro e Ir para o Próximo</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => onMarkNotFound && onMarkNotFound(hydrant)}
              className="w-full py-2 px-3 rounded-xl bg-slate-800 hover:bg-rose-950/70 border border-slate-700 hover:border-rose-500/50 text-slate-300 hover:text-rose-300 font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
            >
              <EyeOff className="w-4 h-4" />
              <span>Não Encontrado no Local (Pular para o Próximo)</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ConfirmAtlasHydrantModal;
