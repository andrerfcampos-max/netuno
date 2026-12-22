import React, { useState, useMemo } from 'react';
import {
  X,
  CheckCircle2,
  Search,
  ArrowUpDown,
  Printer,
  Copy,
  Check,
  MapPin,
  FolderOpen,
  ListFilter,
  Target,
  AlertTriangle,
  RefreshCw,
  Send,
  Building2,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Plus
} from 'lucide-react';
import { toast } from 'react-toastify';
import {
  calculateCityPlanningData,
  formatCityPlanningWhatsAppText,
  generateCityPlanningPrintHtml
} from '../utils/cityPlanningUtils';
import { executePrintHtml } from '../utils/officialPrintUtils';
import { normalizeRAName } from '../utils/raList';
import { SEI_STATUS } from '../utils/seiProcessesStorage';
import { formatDateOnly } from '../utils/dateUtils';

const CityInspectionPlanningModal = ({
  isOpen,
  onClose,
  hidrantes = [],
  currentUser = null,
  seiProcesses = [],
  cycleConfig = null,
  onStartNewCycle = null,
  onToggleManualComplete = null,
  onSaveManualSeiProcess = null,
  onCheckSeiSignatures = null,
  onSendSeiToCoespSeaad = null,
  onSelectRA = null,
  onOpenMissions = null
}) => {
  // 'unified' = Lista única contínua e fina (1º ao 33º) | 'compact' = Tabela
  const [viewMode, setViewMode] = useState('unified');
  const [searchTerm, setSearchTerm] = useState('');
  // 'all' | 'pending' | 'in_progress' | 'completed' | 'sei_pending'
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('oldest_first');
  const [copied, setCopied] = useState(false);
  const [copiedProcNum, setCopiedProcNum] = useState(null);
  const [expandedCity, setExpandedCity] = useState(null);
  const [seiFormCity, setSeiFormCity] = useState(null);
  const [seiNumInput, setSeiNumInput] = useState('');
  const [seiYearInput, setSeiYearInput] = useState('');
  const [seiStatusInput, setSeiStatusInput] = useState(SEI_STATUS.CONCLUIDO);

  const cycleYear = Number(cycleConfig?.cycleYear) || (cycleConfig?.cycleStartDate ? new Date(cycleConfig.cycleStartDate).getFullYear() : new Date().getFullYear());
  const cycleName = String(cycleConfig?.cycleName || cycleYear);

  const data = useMemo(() => {
    return calculateCityPlanningData({
      hidrantes,
      cycleStartDate: cycleConfig?.cycleStartDate || null,
      cycleYear,
      manualCompletedCities: cycleConfig?.manualCompletedCities || [],
      seiProcesses
    });
  }, [hidrantes, cycleConfig?.cycleStartDate, cycleYear, cycleConfig?.manualCompletedCities, seiProcesses]);

  // Agrupa processos SEI por nome normalizado da RA (ordenados do mais recente para o mais antigo)
  const seiByCity = useMemo(() => {
    const map = {};
    (seiProcesses || []).forEach(proc => {
      const cityKey = normalizeRAName(proc?.cidade || '') || String(proc?.cidade || '').trim();
      if (!cityKey) return;
      if (!map[cityKey]) map[cityKey] = [];
      map[cityKey].push(proc);
    });
    Object.values(map).forEach(arr => {
      arr.sort((a, b) => new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime());
    });
    return map;
  }, [seiProcesses]);

  // Processos SEI apenas do ciclo/ano atual (para não confundir processos de anos anteriores na fila)
  const seiByCityCurrentCycle = useMemo(() => {
    const map = {};
    const cycleStartTs = cycleConfig?.cycleStartDate ? new Date(cycleConfig.cycleStartDate).getTime() : null;
    Object.entries(seiByCity).forEach(([cityKey, list]) => {
      const filtered = list.filter(proc => {
        const procYear = Number(proc?.ano || proc?.cycleYear);
        if (procYear) return procYear === cycleYear;
        if (cycleStartTs) {
          const ts = new Date(proc?.dataEnvioSeaad || proc?.updatedAt || proc?.createdAt || 0).getTime();
          return ts >= cycleStartTs;
        }
        return true;
      });
      if (filtered.length > 0) map[cityKey] = filtered;
    });
    return map;
  }, [seiByCity, cycleYear, cycleConfig?.cycleStartDate]);

  const seiMetrics = useMemo(() => {
    const aguardando = (seiProcesses || []).filter(p => p.status === SEI_STATUS.AGUARDANDO_ASSINATURA);
    const assinados = (seiProcesses || []).filter(p => p.status === SEI_STATUS.ASSINADO_PRONTO);
    const concluidos = (seiProcesses || []).filter(p => p.status === SEI_STATUS.CONCLUIDO);
    return { aguardando, assinados, concluidos, pendentesCount: aguardando.length + assinados.length };
  }, [seiProcesses]);

  const currentList = useMemo(() => {
    let list = [...data.planningList];

    if (searchTerm.trim() !== '') {
      const term = searchTerm.toLowerCase().trim();
      list = list.filter(c =>
        c.name.toLowerCase().includes(term) ||
        c.prefix.toLowerCase().includes(term) ||
        (seiByCity[c.name] || []).some(p => String(p.numeroProcesso || '').toLowerCase().includes(term))
      );
    }

    if (statusFilter === 'sei_pending') {
      list = list.filter(c => {
        const latest = (seiByCityCurrentCycle[c.name] || [])[0];
        return latest && (latest.status === SEI_STATUS.AGUARDANDO_ASSINATURA || latest.status === SEI_STATUS.ASSINADO_PRONTO);
      });
    } else if (statusFilter !== 'all') {
      list = list.filter(c => c.planningStatus === statusFilter);
    }

    list.sort((a, b) => {
      if (sortBy === 'oldest_first') return a.planningRank - b.planningRank;
      if (sortBy === 'newest_first') return b.planningRank - a.planningRank;
      if (sortBy === 'name') return a.name.localeCompare(b.name, 'pt-BR');
      if (sortBy === 'hydrants') return b.totalHydrants - a.totalHydrants;
      return 0;
    });

    return list;
  }, [data, searchTerm, statusFilter, sortBy, seiByCity, seiByCityCurrentCycle]);

  if (!isOpen) return null;

  const nextCity = data.nextPendingCity || data.planningList[0];
  const inProgressCity = data.inProgressCity;
  const isCycleComplete = data.metrics.totalCities > 0 && data.metrics.completedCities >= data.metrics.totalCities;

  const handleCopyWhatsApp = () => {
    const text = formatCityPlanningWhatsAppText({
      planningList: data.planningList,
      inProgressGroup: data.inProgressGroup,
      pendingGroup: data.pendingGroup,
      completedGroup: data.completedGroup,
      nextPendingCity: nextCity,
      inProgressCity,
      metrics: data.metrics
    });
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      toast.success('Fila prioritária copiada para a área de transferência!');
      setTimeout(() => setCopied(false), 2500);
    }).catch(() => {
      toast.error('Erro ao copiar texto.');
    });
  };

  const handleCopyProcNum = (num) => {
    if (!num) return;
    navigator.clipboard.writeText(num).then(() => {
      setCopiedProcNum(num);
      toast.success(`Processo ${num} copiado!`);
      setTimeout(() => setCopiedProcNum(null), 2000);
    }).catch(() => {});
  };

  const handleOpenSeiForm = (cityName) => {
    setSeiFormCity(cityName);
    setSeiNumInput('');
    setSeiYearInput(String(cycleYear));
    setSeiStatusInput(SEI_STATUS.CONCLUIDO);
  };

  const handleSubmitSeiForm = (e, cityName) => {
    e.preventDefault();
    if (!seiNumInput.trim()) {
      toast.error('Digite o número do processo SEI.');
      return;
    }
    if (typeof onSaveManualSeiProcess === 'function') {
      onSaveManualSeiProcess({
        cidade: cityName,
        numeroProcesso: seiNumInput.trim(),
        ano: Number(seiYearInput) || cycleYear,
        status: seiStatusInput
      });
    }
    setSeiFormCity(null);
    setSeiNumInput('');
  };

  const handlePrint = () => {
    const html = generateCityPlanningPrintHtml({
      planningList: data.planningList,
      inProgressGroup: data.inProgressGroup,
      pendingGroup: data.pendingGroup,
      completedGroup: data.completedGroup,
      nextPendingCity: nextCity,
      inProgressCity,
      metrics: data.metrics,
      currentUser
    });
    executePrintHtml(html, 'Fila_Prioritaria_Vistorias_Cidades_CBMDF');
  };

  const handleGoToMap = (raName) => {
    if (typeof onSelectRA === 'function') onSelectRA(raName);
    onClose();
  };

  const handleStartMission = (raName) => {
    if (typeof onSelectRA === 'function') onSelectRA(raName);
    if (typeof onOpenMissions === 'function') onOpenMissions();
    onClose();
  };

  const renderSeiBadge = (latestProc, targetYear = cycleYear) => {
    if (!latestProc) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-800 bg-slate-950/60 text-[10px] text-slate-500 font-medium whitespace-nowrap">
          <Building2 size={10} className="opacity-50" />
          <span>Sem SEI ({targetYear})</span>
        </span>
      );
    }
    const anoTag = latestProc.ano || targetYear;
    if (latestProc.status === SEI_STATUS.CONCLUIDO) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-600/50 bg-emerald-950/60 text-[10px] text-emerald-300 font-bold whitespace-nowrap">
          <Building2 size={10} className="text-emerald-400" />
          <span>SEI {anoTag} • Enviado SEAAD</span>
        </span>
      );
    }
    if (latestProc.status === SEI_STATUS.ASSINADO_PRONTO) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-cyan-400/70 bg-cyan-950/70 text-[10px] text-cyan-200 font-bold whitespace-nowrap animate-pulse">
          <Building2 size={10} className="text-cyan-300" />
          <span>SEI {anoTag} • Assinado (Enviar)</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-500/50 bg-amber-950/50 text-[10px] text-amber-300 font-semibold whitespace-nowrap">
        <Building2 size={10} className="text-amber-400" />
        <span>SEI {anoTag} • Bloco GPCIU</span>
      </span>
    );
  };

  return (
    <div className="fixed inset-0 z-[200] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-1 sm:p-4 animate-fadeIn">
      <div className="bg-slate-900 w-full max-w-6xl rounded-xl sm:rounded-2xl shadow-2xl flex flex-col h-[96vh] sm:h-[92vh] max-h-[96vh] overflow-hidden border border-slate-700/80 text-slate-100">

        {/* CABEÇALHO */}
        <div className="px-3 py-2 sm:px-5 sm:py-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="text-xs px-2 py-1 sm:px-2.5 sm:py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-lg font-semibold transition-colors shrink-0 cursor-pointer"
            >
              ← Voltar
            </button>
            <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 flex items-center justify-center text-white shadow-md shrink-0">
              <Target size={17} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white tracking-tight truncate flex items-center gap-2">
                <span>Fila Oficial de Vistorias & Controle SEI</span>
                <span className="bg-emerald-500/20 text-emerald-300 text-[10px] px-2 py-0.5 rounded-full border border-emerald-500/40 font-semibold hidden md:inline-flex">
                  Ciclo {cycleName} • {data.metrics.completedCities}/{data.metrics.totalCities} RAs
                </span>
              </h2>
              <p className="text-[10px] sm:text-xs text-slate-400 truncate">
                Sequência única contínua (1º ao 33º) + Tramitação SEI (Bloco Cmt GPCIU → CBMDF/COESP/SEAAD)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyWhatsApp}
              className="p-1.5 sm:px-2.5 sm:py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              title="Copiar fila prioritária para WhatsApp"
            >
              {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
              <span className="hidden sm:inline">{copied ? 'Copiado' : 'Copiar'}</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="p-1.5 sm:px-2.5 sm:py-1 rounded-lg bg-emerald-700/80 hover:bg-emerald-600 border border-emerald-600 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
              title="Imprimir / PDF da Fila"
            >
              <Printer size={14} />
              <span className="hidden sm:inline">PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              title="Fechar"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* FAIXA COMPACTA: PRÓXIMA DA FILA + PROGRESSO DO CICLO + AÇÕES SEI EM LOTE */}
        <div className="px-3 py-2 sm:px-5 sm:py-2.5 bg-slate-950/60 border-b border-slate-800 shrink-0 space-y-2">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
            {/* Destaque Próxima Cidade / Ciclo */}
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {nextCity && (
                <div className="flex items-center gap-2 bg-emerald-950/50 border border-emerald-600/40 rounded-lg px-2.5 py-1">
                  <span className="text-[10px] font-black uppercase text-emerald-300">🎯 Próxima:</span>
                  <span className="text-xs font-black text-white">{nextCity.planningRank}º {nextCity.name}</span>
                  <span className="text-[10px] text-amber-300 font-semibold hidden sm:inline">({nextCity.timeAgoLabel})</span>
                  {typeof onOpenMissions === 'function' && (
                    <button
                      type="button"
                      onClick={() => handleStartMission(nextCity.name)}
                      className="ml-1 px-2 py-0.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-[10px] font-bold cursor-pointer"
                    >
                      + Missão
                    </button>
                  )}
                </div>
              )}

              {inProgressCity && inProgressCity.name !== nextCity?.name && (
                <button
                  type="button"
                  onClick={() => handleGoToMap(inProgressCity.name)}
                  className="flex items-center gap-1.5 bg-amber-950/40 border border-amber-600/40 hover:border-amber-400 rounded-lg px-2.5 py-1 text-[11px] text-amber-200 cursor-pointer"
                >
                  <AlertTriangle size={12} className="text-amber-400 shrink-0" />
                  <span>Em aberto: <strong>{inProgressCity.name}</strong> ({inProgressCity.recentCoveragePct}%)</span>
                </button>
              )}

              {/* Indicador de Ciclo + Botão Novo Ciclo */}
              <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700/80 rounded-lg px-2.5 py-1 text-[11px]">
                <span className="text-slate-400">Ciclo {cycleName}:</span>
                <strong className={isCycleComplete ? 'text-emerald-400' : 'text-white'}>
                  {data.metrics.completedCities}/{data.metrics.totalCities} RAs
                </strong>
                {typeof onStartNewCycle === 'function' && (
                  <button
                    type="button"
                    onClick={() => {
                      const msg = isCycleComplete
                        ? 'Todas as 33 RAs foram concluídas neste ciclo! Iniciar o próximo ciclo contínuo?'
                        : `Ainda faltam ${data.metrics.totalCities - data.metrics.completedCities} RA(s) neste ciclo. Deseja realmente iniciar um novo ciclo agora?`;
                      if (window.confirm(msg)) {
                        onStartNewCycle();
                      }
                    }}
                    className={`ml-1 px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                      isCycleComplete
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white animate-pulse'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                    }`}
                    title="Reinicia as bolinhas de vistoria para o próximo ciclo mantendo a sequência contínua"
                  >
                    <RotateCcw size={10} />
                    <span>{isCycleComplete ? 'Iniciar Novo Ciclo!' : 'Novo Ciclo'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Ações Parte 2 SEI (APK) */}
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {typeof onCheckSeiSignatures === 'function' && (
                <button
                  type="button"
                  onClick={() => onCheckSeiSignatures(seiMetrics.aguardando)}
                  disabled={seiMetrics.aguardando.length === 0}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-cyan-300 border border-cyan-500/40 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                  title="Abre o SEI no APK e confere automaticamente se o Comandante do GPCIU assinou os memorandos pendentes"
                >
                  <RefreshCw size={12} />
                  <span>Conferir Assinaturas ({seiMetrics.aguardando.length})</span>
                </button>
              )}

              {typeof onSendSeiToCoespSeaad === 'function' && seiMetrics.assinados.length > 0 && (
                <button
                  type="button"
                  onClick={() => onSendSeiToCoespSeaad(seiMetrics.assinados)}
                  className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-600 to-emerald-600 hover:from-cyan-500 hover:to-emerald-500 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer shadow-md"
                  title="Tramita todos os processos com Memorando COESP assinado para CBMDF/COESP/SEAAD (mantendo aberto na SEHUR)"
                >
                  <Send size={12} />
                  <span>Enviar Todos Assinados ({seiMetrics.assinados.length}) → COESP/SEAAD</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* BARRA DE BUSCA, FILTROS E LEGENDA SEPARADA (VISTORIA vs SEI) */}
        <div className="px-3 py-2 sm:px-5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="relative flex-1 min-w-[150px] max-w-xs">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar RA, sigla ou nº SEI..."
              className="w-full pl-7 pr-6 py-1 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-500"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white text-xs cursor-pointer"
              >
                ×
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 text-[11px] overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${statusFilter === 'all' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'}`}
            >
              Ordem Única (33)
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('in_progress')}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${statusFilter === 'in_progress' ? 'bg-amber-900/60 text-amber-200 border border-amber-700/60' : 'text-slate-400 hover:text-slate-200'}`}
            >
              Em Andamento ({data.metrics.inProgressCities})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('pending')}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${statusFilter === 'pending' ? 'bg-red-900/60 text-red-200 border border-red-700/60' : 'text-slate-400 hover:text-slate-200'}`}
            >
              Na Fila ({data.metrics.pendingCities})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('completed')}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${statusFilter === 'completed' ? 'bg-emerald-900/60 text-emerald-200 border border-emerald-700/60' : 'text-slate-400 hover:text-slate-200'}`}
            >
              Vistoriadas ({data.metrics.completedCities})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('sei_pending')}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer flex items-center gap-1 ${statusFilter === 'sei_pending' ? 'bg-cyan-900/60 text-cyan-200 border border-cyan-600/60' : 'text-cyan-400/80 hover:text-cyan-200'}`}
            >
              <Building2 size={11} />
              <span>SEI Pendentes ({seiMetrics.pendentesCount})</span>
            </button>
          </div>

          <div className="flex items-center gap-2 ml-auto text-xs">
            <div className="flex items-center gap-1 bg-slate-950/80 border border-slate-800 rounded-lg px-2 py-0.5">
              <ArrowUpDown size={12} className="text-slate-400" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="bg-transparent border-none text-slate-300 text-[11px] outline-none cursor-pointer"
              >
                <option value="oldest_first">Ordem Oficial (1º → 33º)</option>
                <option value="newest_first">Mais recente primeiro</option>
                <option value="hydrants">Mais hidrantes</option>
                <option value="name">Nome (A → Z)</option>
              </select>
            </div>

            <div className="inline-flex p-0.5 bg-slate-950/80 border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setViewMode('unified')}
                className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${viewMode === 'unified' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'}`}
              >
                Lista Limpa
              </button>
              <button
                type="button"
                onClick={() => setViewMode('compact')}
                className={`px-2 py-0.5 rounded text-[11px] font-medium flex items-center gap-1 cursor-pointer ${viewMode === 'compact' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <ListFilter size={12} />
                <span className="hidden sm:inline">Tabela</span>
              </button>
            </div>
          </div>
        </div>

        {/* CONTEÚDO PRINCIPAL */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2 sm:p-4 bg-slate-950/20">
          {currentList.length === 0 ? (
            <div className="py-12 text-center text-slate-500 flex flex-col items-center justify-center gap-2">
              <Search size={28} className="text-slate-600" />
              <p className="text-xs font-medium">Nenhuma Região Administrativa encontrada para este filtro.</p>
              <button
                type="button"
                onClick={() => { setSearchTerm(''); setStatusFilter('all'); }}
                className="px-3 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs cursor-pointer"
              >
                Limpar filtros
              </button>
            </div>
          ) : viewMode === 'unified' ? (
            <div className="space-y-1.5">
              {currentList.map((city) => {
                const isNext = city.planningStatus === 'pending' && nextCity && city.name === nextCity.name;
                const isCompleted = city.planningStatus === 'completed';
                const isInProgress = city.planningStatus === 'in_progress';
                const cityProcs = seiByCity[city.name] || [];
                const currentCycleProcs = seiByCityCurrentCycle[city.name] || [];
                const latestProc = currentCycleProcs[0] || null;
                const isExpanded = expandedCity === city.name;

                // Bolinha e cores exclusivas de Vistoria (nunca misturadas com status SEI)
                const vistoriaDotClass = isCompleted
                  ? 'bg-emerald-400'
                  : isInProgress
                  ? 'bg-amber-400'
                  : 'bg-rose-400';
                const vistoriaTextClass = isCompleted
                  ? 'text-emerald-300'
                  : isInProgress
                  ? 'text-amber-300'
                  : 'text-rose-300';
                const vistoriaText = isCompleted
                  ? (city.isManualCompleted ? `Concluída (Manual)` : `Concluída (${city.recentCoveragePct}%)`)
                  : isInProgress
                  ? `Em Andamento (${city.recentCoveragePct}%)`
                  : !city.hasVisits
                  ? 'Nunca Vistoriada'
                  : 'Na Fila';

                const rowStyleClass = isNext
                  ? 'bg-emerald-950/35 border-emerald-500/80 ring-1 ring-emerald-500/30'
                  : isInProgress
                  ? 'bg-amber-950/25 border-amber-500/60 hover:border-amber-400'
                  : isCompleted
                  ? 'bg-emerald-950/15 border-emerald-800/40 hover:border-emerald-700/60 opacity-85'
                  : 'bg-rose-950/15 border-rose-900/40 hover:border-rose-700/60';

                const rankBadgeClass = isNext
                  ? 'bg-emerald-500 text-slate-950 border-emerald-400 font-black'
                  : isInProgress
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/50'
                  : isCompleted
                  ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/50'
                  : 'bg-slate-800 text-rose-200 border-rose-800/50';

                return (
                  <div
                    key={city.name}
                    className={`rounded-lg border transition-all ${rowStyleClass}`}
                  >
                    <div className="px-2.5 py-2 flex flex-wrap md:flex-nowrap items-center justify-between gap-2">
                      {/* Bloco 1: Ordem + Cidade + Mediana da campanha */}
                      <div
                        onClick={() => setExpandedCity(isExpanded ? null : city.name)}
                        className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer"
                      >
                        <span className={`w-7 h-6 rounded flex items-center justify-center text-[11px] font-bold shrink-0 border ${rankBadgeClass}`}>
                          {city.planningRank}º
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-bold text-xs sm:text-sm text-white truncate">{city.name}</span>
                            <span className="text-[10px] font-mono text-slate-400 shrink-0">[{city.prefix}]</span>
                            {isNext && (
                              <span className="text-[9px] font-black uppercase px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/50 shrink-0">
                                1º da Fila
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[10px] text-slate-400">
                            <span>Mediana: <strong className="text-slate-200">{city.lastVisitDateStr}</strong></span>
                            <span>•</span>
                            <span className={city.daysSinceLastVisit > 300 ? 'text-amber-400 font-semibold' : ''}>{city.timeAgoLabel}</span>
                            <span className="hidden sm:inline">• {city.recentInspectedCount}/{city.totalHydrants} hidr.</span>
                            {city.isolatedRecentCount > 0 && (
                              <span className="hidden md:inline text-slate-500" title="Vistorias pontuais fora de campanha (não alteram a fila)">
                                (+{city.isolatedRecentCount} avulsa{city.isolatedRecentCount > 1 ? 's' : ''})
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Bloco 2: Pílula VISTORIA (Bolinha) + Pílula SEI (Prédio/Escudo) claramente separados */}
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-slate-950/70 border border-slate-800 text-[10px] font-semibold whitespace-nowrap ${vistoriaTextClass}`}
                          title="Status da Vistoria em Campo"
                        >
                          <span className={`w-2 h-2 rounded-full shrink-0 ${vistoriaDotClass}`} />
                          <span>{vistoriaText}</span>
                        </span>

                        {renderSeiBadge(latestProc)}
                      </div>

                      {/* Bloco 3: Ações Rápidas */}
                      <div className="flex items-center gap-1 shrink-0 ml-auto md:ml-0">
                        {latestProc && latestProc.status === SEI_STATUS.ASSINADO_PRONTO && typeof onSendSeiToCoespSeaad === 'function' && (
                          <button
                            type="button"
                            onClick={() => onSendSeiToCoespSeaad([latestProc])}
                            className="px-2 py-1 bg-cyan-600 hover:bg-cyan-500 text-white rounded text-[10px] font-bold flex items-center gap-1 cursor-pointer shadow"
                            title="Enviar processo assinado para CBMDF/COESP/SEAAD"
                          >
                            <Send size={10} />
                            <span>Enviar SEAAD</span>
                          </button>
                        )}
                        {typeof onToggleManualComplete === 'function' && (!isCompleted || city.isManualCompleted) && (
                          <button
                            type="button"
                            onClick={() => onToggleManualComplete(city.name)}
                            className={`px-2 py-1 rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer border ${
                              city.isManualCompleted
                                ? 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-amber-600/40'
                                : 'bg-emerald-950/60 hover:bg-emerald-900/80 text-emerald-300 border-emerald-700/50'
                            }`}
                            title={city.isManualCompleted
                              ? `Reabrir ${city.name} no Ciclo ${cycleName}`
                              : `Marcar ${city.name} manualmente como concluída no Ciclo ${cycleName}`}
                          >
                            {city.isManualCompleted ? <RotateCcw size={10} /> : <CheckCircle2 size={10} />}
                            <span className="hidden sm:inline">{city.isManualCompleted ? 'Reabrir' : 'Concluir'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleGoToMap(city.name)}
                          className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                          title="Filtrar cidade no Mapa"
                        >
                          <MapPin size={10} className="text-emerald-400" />
                          <span className="hidden sm:inline">Mapa</span>
                        </button>
                        {typeof onOpenMissions === 'function' && (
                          <button
                            type="button"
                            onClick={() => handleStartMission(city.name)}
                            className="px-2 py-1 bg-emerald-950/70 hover:bg-emerald-900 text-emerald-300 border border-emerald-700/50 rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                            title="Abrir Missões"
                          >
                            <FolderOpen size={10} />
                            <span className="hidden sm:inline">Missão</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setExpandedCity(isExpanded ? null : city.name)}
                          className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 cursor-pointer"
                          title="Ver detalhes SEI da cidade"
                        >
                          {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        </button>
                      </div>
                    </div>

                    {/* Detalhe Expansível: Processos SEI vinculados à cidade (2026, 2027, ...) */}
                    {isExpanded && (
                      <div className="px-3 pb-2.5 pt-2 border-t border-slate-800/80 bg-slate-950/50 text-[11px] space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400">
                          <span>Cobertura atual: <strong className="text-white">{city.recentInspectedCount} de {city.totalHydrants}</strong> hidrantes ({city.recentCoveragePct}%)</span>
                          <div className="flex flex-wrap items-center gap-2">
                            {typeof onSaveManualSeiProcess === 'function' && (
                              <button
                                type="button"
                                onClick={() => seiFormCity === city.name ? setSeiFormCity(null) : handleOpenSeiForm(city.name)}
                                className="px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 cursor-pointer border bg-cyan-950/70 hover:bg-cyan-900/80 text-cyan-300 border-cyan-600/50"
                              >
                                <Plus size={10} />
                                <span>Registrar SEI</span>
                              </button>
                            )}
                            {typeof onToggleManualComplete === 'function' && (!isCompleted || city.isManualCompleted) && (
                              <button
                                type="button"
                                onClick={() => onToggleManualComplete(city.name)}
                                className={`px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 cursor-pointer border ${
                                  city.isManualCompleted
                                    ? 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-amber-600/40'
                                    : 'bg-emerald-700/80 hover:bg-emerald-600 text-white border-emerald-500/50'
                                }`}
                              >
                                {city.isManualCompleted ? <RotateCcw size={10} /> : <CheckCircle2 size={10} />}
                                <span>{city.isManualCompleted ? `Reabrir no Ciclo ${cycleName}` : `Marcar Concluída no Ciclo ${cycleName}`}</span>
                              </button>
                            )}
                            <span className="font-mono text-[10px]">{cityProcs.length} processo(s) SEI</span>
                          </div>
                        </div>

                        {seiFormCity === city.name && (
                          <form
                            onSubmit={(e) => handleSubmitSeiForm(e, city.name)}
                            className="flex flex-wrap items-center gap-1.5 bg-slate-900 border border-cyan-700/50 rounded p-2"
                          >
                            <input
                              type="text"
                              value={seiNumInput}
                              onChange={(e) => setSeiNumInput(e.target.value)}
                              placeholder="Nº Processo SEI (ex: 00053-00012345/2026-11)"
                              className="flex-1 min-w-[190px] px-2 py-1 bg-slate-950 border border-slate-700 rounded text-[11px] text-white placeholder-slate-500 outline-none focus:border-cyan-500 font-mono"
                              autoFocus
                            />
                            <input
                              type="number"
                              min="2020"
                              max="2099"
                              value={seiYearInput}
                              onChange={(e) => setSeiYearInput(e.target.value)}
                              className="w-16 px-2 py-1 bg-slate-950 border border-slate-700 rounded text-[11px] text-white outline-none focus:border-cyan-500 text-center"
                              title="Ano do ciclo do processo SEI"
                            />
                            <select
                              value={seiStatusInput}
                              onChange={(e) => setSeiStatusInput(e.target.value)}
                              className="px-2 py-1 bg-slate-950 border border-slate-700 rounded text-[11px] text-slate-200 outline-none focus:border-cyan-500 cursor-pointer"
                            >
                              <option value={SEI_STATUS.CONCLUIDO}>Enviado SEAAD</option>
                              <option value={SEI_STATUS.ASSINADO_PRONTO}>Assinado (Enviar)</option>
                              <option value={SEI_STATUS.AGUARDANDO_ASSINATURA}>Bloco GPCIU</option>
                            </select>
                            <button
                              type="submit"
                              className="px-2.5 py-1 bg-cyan-600 hover:bg-cyan-500 text-white rounded text-[10px] font-bold cursor-pointer"
                            >
                              Salvar
                            </button>
                            <button
                              type="button"
                              onClick={() => setSeiFormCity(null)}
                              className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-[10px] cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </form>
                        )}
                        {cityProcs.length === 0 ? (
                          <div className="text-slate-500 italic">Nenhum processo SEI registrado ainda para {city.name} pelo Netuno-SEI.</div>
                        ) : (
                          <div className="space-y-1">
                            {cityProcs.map(p => (
                              <div key={p.id || p.numeroProcesso} className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/90 border border-slate-800 rounded px-2.5 py-1.5">
                                <div className="flex flex-wrap items-center gap-2 min-w-0">
                                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${
                                    Number(p.ano || p.cycleYear) === cycleYear
                                      ? 'bg-emerald-950/60 text-emerald-300 border-emerald-600/50'
                                      : 'bg-slate-800 text-slate-400 border-slate-700'
                                  }`}>
                                    {Number(p.ano || p.cycleYear) === cycleYear ? `Ciclo ${cycleName}` : `Histórico ${p.ano || p.cycleYear || ''}`}
                                  </span>
                                  <span className="font-bold text-white">{p.nomeCiclo || `${city.name} ${p.ano || ''}`}</span>
                                  <span className="font-mono text-cyan-300">{p.numeroProcesso}</span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyProcNum(p.numeroProcesso)}
                                    className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                                    title="Copiar nº do processo"
                                  >
                                    {copiedProcNum === p.numeroProcesso ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                                  </button>
                                  {Array.isArray(p.hydrantIds) && p.hydrantIds.length > 0 && (
                                    <span className="text-[10px] text-slate-400">• {p.hydrantIds.length} hidrantes vinculados</span>
                                  )}
                                  {p.dataEnvioSeaad && (
                                    <span className="text-[10px] text-emerald-400">• Enviado em {formatDateOnly(p.dataEnvioSeaad)}</span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {renderSeiBadge(p)}
                                  {p.status === SEI_STATUS.ASSINADO_PRONTO && typeof onSendSeiToCoespSeaad === 'function' && (
                                    <button
                                      type="button"
                                      onClick={() => onSendSeiToCoespSeaad([p])}
                                      className="px-2 py-0.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded text-[10px] font-bold cursor-pointer"
                                    >
                                      Enviar COESP/SEAAD
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            /* TABELA COMPACTA */
            <div className="bg-slate-900 rounded-lg border border-slate-800 overflow-hidden text-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-950/90 text-slate-400 border-b border-slate-800 text-[10px] uppercase font-bold tracking-wider">
                      <th className="py-2 px-2.5 text-center w-10">Ord.</th>
                      <th className="py-2 px-3">Região Administrativa</th>
                      <th className="py-2 px-2.5 text-center">Data Mediana</th>
                      <th className="py-2 px-2.5 text-center">Progresso</th>
                      <th className="py-2 px-2.5 text-center">Vistoria</th>
                      <th className="py-2 px-2.5 text-center">Controle SEI</th>
                      <th className="py-2 px-3 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {currentList.map(city => {
                      const latestProc = (seiByCityCurrentCycle[city.name] || [])[0] || null;
                      const isNext = city.planningStatus === 'pending' && nextCity && city.name === nextCity.name;
                      const isCompleted = city.planningStatus === 'completed';
                      const isInProgress = city.planningStatus === 'in_progress';
                      return (
                        <tr key={`tbl-${city.name}`} className={isNext ? 'bg-emerald-950/25' : 'hover:bg-slate-800/40'}>
                          <td className="py-1.5 px-2.5 text-center font-bold text-slate-300">{city.planningRank}º</td>
                          <td className="py-1.5 px-3 font-bold text-white">
                            {city.name} <span className="text-[10px] font-mono text-slate-400">({city.prefix})</span>
                          </td>
                          <td className="py-1.5 px-2.5 text-center text-slate-300">{city.lastVisitDateStr}</td>
                          <td className="py-1.5 px-2.5 text-center text-white font-semibold">
                            {city.recentInspectedCount}/{city.totalHydrants} ({city.recentCoveragePct}%)
                          </td>
                          <td className="py-1.5 px-2.5 text-center">
                            <span className={`text-[10px] font-bold ${isCompleted ? 'text-emerald-400' : isInProgress ? 'text-amber-400' : 'text-rose-400'}`}>
                              {isCompleted ? 'Concluída' : isInProgress ? 'Em Andamento' : 'Na Fila'}
                            </span>
                          </td>
                          <td className="py-1.5 px-2.5 text-center">{renderSeiBadge(latestProc)}</td>
                          <td className="py-1.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleGoToMap(city.name)}
                              className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[10px] cursor-pointer"
                            >
                              Mapa
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* RODAPÉ */}
        <div className="px-3 py-2 sm:px-5 bg-slate-900 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 shrink-0">
          <div>
            <strong>33 Regiões</strong> • Ordem única contínua (não zera na virada do ano) • SEI: <strong>Bloco GPCIU → COESP/SEAAD</strong>
          </div>
          <div className="text-slate-500">
            Vistoria (bolinha) ≠ SEI (🏛️ processo)
          </div>
        </div>
      </div>
    </div>
  );
};

export default CityInspectionPlanningModal;
