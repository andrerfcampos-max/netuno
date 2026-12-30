import React, { useState, useEffect, useMemo, useRef } from 'react';
import { X, CheckCircle2, Navigation, ArrowRight, EyeOff, Droplets, Camera, Image as ImageIcon, Trash2, MapPin, Loader2 } from 'lucide-react';
import { suggestNextOfficialCode, sanitizeAtlasPontoReferencia } from '../utils/hydrantStatusUtils';
import { getHydrantPhoto } from '../utils/hydrantPhotoUtils';
import { reverseGeocodeCoords } from '../utils/geocodingUtils';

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
  const [fotoPerfil, setFotoPerfil] = useState('');
  const [isGeocoding, setIsGeocoding] = useState(false);
  const [geocodeHint, setGeocodeHint] = useState('');
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  useEffect(() => {
    if (isOpen && hydrant) {
      setOfficialCode(suggestedCode);
      setDscEndereco(hydrant.dscEndereco || '');
      setPontoReferencia(
        sanitizeAtlasPontoReferencia(hydrant.pontoReferencia || hydrant.dscPontoReferencia || '')
      );
      setDiametro(hydrant.diametro || '');
      setIsOperante(true);
      setObs('');
      setFotoPerfil(hydrant.fotoPerfil || getHydrantPhoto(hydrant) || '');
      setGeocodeHint('');
    }
  }, [isOpen, hydrant, suggestedCode]);

  const handleReverseGeocode = async () => {
    if (!hydrant?.numLatitude || !hydrant?.numLongitude || isGeocoding) return;
    setIsGeocoding(true);
    setGeocodeHint('');
    try {
      const geo = await reverseGeocodeCoords(hydrant.numLatitude, hydrant.numLongitude, hydrant.dscLocalidade);
      if (geo?.address) {
        setDscEndereco(geo.address);
        if (geo.reference) setPontoReferencia(geo.reference);
        setGeocodeHint('Endereço atualizado via OpenStreetMap.');
      } else {
        setGeocodeHint('Logradouro exato ainda não mapeado no OSM para este ponto.');
      }
    } catch {
      setGeocodeHint('Sem conexão para consultar o mapa.');
    } finally {
      setIsGeocoding(false);
    }
  };

  if (!isOpen || !hydrant) return null;

  const handleImageUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_SIZE = 800;
        let width = img.width;
        let height = img.height;
        if (width > height && width > MAX_SIZE) {
          height *= MAX_SIZE / width;
          width = MAX_SIZE;
        } else if (height >= width && height > MAX_SIZE) {
          width *= MAX_SIZE / height;
          height = MAX_SIZE;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        setFotoPerfil(canvas.toDataURL('image/jpeg', 0.65));
      };
      img.src = event.target.result;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const cleanCode = (officialCode || suggestedCode).trim().toUpperCase();
    if (!cleanCode) return;

    const cleanRef = sanitizeAtlasPontoReferencia(pontoReferencia).trim();

    onConfirmRegister({
      ...hydrant,
      codHidrante: cleanCode,
      nomHidrante: cleanCode,
      dscEndereco: dscEndereco.trim(),
      pontoReferencia: cleanRef,
      dscPontoReferencia: cleanRef,
      diametro: diametro.trim(),
      fotoPerfil: fotoPerfil || hydrant.fotoPerfil || '',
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
          {/* Foto de Perfil (Sniper ou Câmera em Campo) + Coordenadas */}
          <div className="flex gap-3 bg-slate-800/60 border border-slate-700/80 rounded-xl p-2.5 items-center">
            {fotoPerfil && (
              <div className="relative shrink-0">
                <img
                  src={fotoPerfil}
                  alt={hydrant.codHidrante}
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  className="w-16 h-20 object-cover rounded-lg border border-slate-600"
                />
                <button
                  type="button"
                  onClick={() => setFotoPerfil('')}
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center shadow"
                  title="Remover foto"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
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
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => window.open(`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${hydrant.numLatitude},${hydrant.numLongitude}`, '_blank')}
                  className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300 font-semibold"
                >
                  <Navigation className="w-3 h-3" /> Street View
                </button>
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-700/70 hover:bg-emerald-600 text-white text-[11px] font-bold transition-colors cursor-pointer"
                >
                  <Camera className="w-3 h-3" /> {fotoPerfil ? 'Trocar Foto' : 'Tirar Foto'}
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-700 hover:bg-slate-600 text-slate-200 text-[11px] font-bold transition-colors cursor-pointer"
                >
                  <ImageIcon className="w-3 h-3 text-cyan-400" /> Galeria
                </button>
              </div>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                ref={cameraInputRef}
                onChange={handleImageUpload}
                className="hidden"
              />
              <input
                type="file"
                accept="image/*"
                ref={galleryInputRef}
                onChange={handleImageUpload}
                className="hidden"
              />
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
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Endereço (Pré-preenchido — confira no local)
              </label>
              <button
                type="button"
                onClick={handleReverseGeocode}
                disabled={isGeocoding}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-cyan-900/50 hover:bg-cyan-800/70 border border-cyan-500/40 text-cyan-300 text-[10px] font-bold transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                title="Consultar endereço atualizado pelas coordenadas no OpenStreetMap"
              >
                {isGeocoding ? <Loader2 className="w-3 h-3 animate-spin" /> : <MapPin className="w-3 h-3" />}
                <span>Atualizar via GPS</span>
              </button>
            </div>
            <input
              type="text"
              value={dscEndereco}
              onChange={(e) => setDscEndereco(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
              required
            />
            {geocodeHint && (
              <p className="text-[10px] text-cyan-300/90 mt-1">{geocodeHint}</p>
            )}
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
