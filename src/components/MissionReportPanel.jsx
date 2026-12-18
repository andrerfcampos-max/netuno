import React, { useMemo, useState, useRef, useEffect } from 'react';
import { X, Maximize2, Minimize2, Printer, Copy, MessageCircle, Download, FileSpreadsheet, Building2, ShieldHalf, ArrowUp, ArrowDown, Share2, ChevronDown, Check, FileText, ExternalLink, Loader2, Smartphone } from 'lucide-react';
import { toast } from 'react-toastify';
import { extractProblemsList, sanitizeProblem, isHidranteRemovido, isExcluidoRelatorioCaesb, getHydrantSeiRecurrence } from '../utils/problemUtils';
import { normalizeRAName, getRARoman } from '../utils/raList';
import { fixEncoding } from '../utils/textUtils';
import { printGeneralReport, printCaesbReport, generateCaesbReportHtml, generateDocHash, extractPhotos, optimizeAllReportPhotos } from '../utils/officialPrintUtils';
import { generateSeiMemorandoMinutaText } from '../utils/seiMemorandoUtils';
import { isHydrantInSet } from '../utils/idMapping';
import { formatDateOnly, parseDateToTimestamp } from '../utils/dateUtils';

const MissionReportPanel = ({ hidrantes, currentMission, onClose, currentUser, activeFilters = null, onBatchUpdateSeiProcess }) => {
  const [isMaximized, setIsMaximized] = useState(false);
  const panelRef = useRef(null);
  const [copied, setCopied] = useState(false);
  const [copiedMinuta, setCopiedMinuta] = useState(false);
  const [seiDocNumber, setSeiDocNumber] = useState('');
  const [batchSeiNumber, setBatchSeiNumber] = useState('');
  const [keepExistingSei, setKeepExistingSei] = useState(true);
  const [batchSeiFeedback, setBatchSeiFeedback] = useState('');
  const [editingRowSeiKey, setEditingRowSeiKey] = useState(null);
  const [editingRowSeiValue, setEditingRowSeiValue] = useState('');
  const [minutaText, setMinutaText] = useState('');
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [showSeiAppHelperModal, setShowSeiAppHelperModal] = useState(false);
  const [showManageSeiModal, setShowManageSeiModal] = useState(false);
  const [reportType, setReportType] = useState(() => {
    return localStorage.getItem('lastReportType') || 'interno';
  });
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [pdfProgressStatus, setPdfProgressStatus] = useState('');

  const isGestorOrAdmin = currentUser?.role === 'admin' || currentUser?.role === 'gestor';
  const isVistoriador = currentUser?.role === 'vistoriador';

  useEffect(() => {
    if (isVistoriador && reportType !== 'interno') {
      setReportType('interno');
    }
  }, [isVistoriador, reportType]);

  useEffect(() => {
    localStorage.setItem('lastReportType', reportType);
    setIsExportMenuOpen(false);
  }, [reportType]);

  // Fecha dropdown ao clicar fora
  const exportDropdownRef = useRef(null);
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (exportDropdownRef.current && !exportDropdownRef.current.contains(event.target)) {
        setIsExportMenuOpen(false);
      }
    };
    if (isExportMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [isExportMenuOpen]);

  const parseDate = (dateStr) => {
    const t = parseDateToTimestamp(dateStr);
    return t === -Infinity ? 0 : t;
  };

  const getYear = (dateStr) => {
    if (!dateStr || dateStr === '-') return 'N/A';
    const str = String(dateStr).trim();
    const parts = str.split(' ');
    if (parts.length < 1) return 'N/A';
    const [d, m, y] = parts[0].split('/');
    if (!y) return 'N/A';
    const clean = y.replace(/[^0-9]/g, '');
    return clean && clean.length === 4 ? clean : (clean || 'N/A');
  };

  const sortedHidrantesGeral = useMemo(() => {
    if (currentMission) {
      // Para Relatório de Missão (Parcial ou Conclusivo):
      // Inclui ESTRITAMENTE os hidrantes que foram vistoriados (concluídos) nesta missão!
      // Nenhum hidrante pendente/não vistoriado da base legada entra no relatório de vistoria.
      const completed = hidrantes.filter(h => isHydrantInSet(h, currentMission.completedIds || []));

      // Ordena rigorosamente da vistoria mais recente para a mais antiga realizada
      return completed.sort((a, b) => {
        const dateA = parseDate(a.datHoraUltimaVistoria || a.datHoraVistoria);
        const dateB = parseDate(b.datHoraUltimaVistoria || b.datHoraVistoria);
        return dateB - dateA;
      });
    }

    // Relatório Global (sem missão ativa):
    const inspected = [];
    const uninspected = [];

    hidrantes.forEach(h => {
      const date = parseDate(h.datHoraUltimaVistoria || h.datHoraVistoria);
      if (date > 0) {
        inspected.push(h);
      } else {
        uninspected.push(h);
      }
    });

    // 1. Vistorias realizadas: ordenadas rigorosamente da MAIS RECENTE para a MAIS ANTIGA
    inspected.sort((a, b) => {
      const dateA = parseDate(a.datHoraUltimaVistoria || a.datHoraVistoria);
      const dateB = parseDate(b.datHoraUltimaVistoria || b.datHoraVistoria);
      return dateB - dateA;
    });

    // 2. Vistorias não realizadas (pendentes)
    return [...inspected, ...uninspected];
  }, [hidrantes, currentMission]);

  const sortedHidrantesCaesb = useMemo(() => {
    return sortedHidrantesGeral.filter(h => {
      // Regra de Negócio: Hidrante com defeito de "removido ou não encontrado" não deve aparecer no relatório CAESB, apenas no relatório geral
      if (isExcluidoRelatorioCaesb(h)) {
        return false;
      }
      return !h.flgAtivo || (h.problemasHidrante && extractProblemsList(h.problemasHidrante).length > 0) || (h.dscObservacao && h.dscObservacao.trim().length > 0);
    });
  }, [sortedHidrantesGeral]);

  const currentData = reportType === 'interno' ? sortedHidrantesGeral : sortedHidrantesCaesb;

  const total = currentData.length;
  const operantes = currentData.filter(h => h.flgAtivo).length;
  const inoperantes = total - operantes;
  const operantesPercent = total > 0 ? ((operantes / total) * 100).toFixed(1) : 0;
  const inoperantesPercent = total > 0 ? ((inoperantes / total) * 100).toFixed(1) : 0;

  const isPartialMission = Boolean(
    currentMission && 
    (currentMission.selectedIds?.length || 0) > currentData.length
  );
  const totalMissionPlanned = currentMission?.selectedIds?.length || currentData.length;

  const rasPresentes = useMemo(() => {
    const r = new Set(currentData.map(h => normalizeRAName(h.dscLocalidade)).filter(Boolean));
    return Array.from(r).sort().join(', ');
  }, [currentData]);

  // Resolução precisa e prioritária da Região Administrativa
  const effectiveCity = useMemo(() => {
    if (activeFilters?.ra) {
      return normalizeRAName(activeFilters.ra);
    }
    if (currentMission?.ra) {
      return normalizeRAName(currentMission.ra);
    }
    const ras = rasPresentes ? rasPresentes.split(',').map(s => s.trim()).filter(Boolean) : [];
    if (ras.length === 1) {
      return ras[0];
    }
    if (ras.length > 1) {
      return ras[0];
    }
    return 'Distrito Federal';
  }, [activeFilters?.ra, currentMission?.ra, rasPresentes]);

  const effectiveRaRomano = useMemo(() => {
    return getRARoman(effectiveCity) || '';
  }, [effectiveCity]);

  // Sincroniza a minuta inicial com a localidade correta
  useEffect(() => {
    setMinutaText(generateSeiMemorandoMinutaText({
      cidade: effectiveCity,
      raRomano: effectiveRaRomano,
      ano: new Date().getFullYear(),
      numeroSeiRelatorio: ''
    }));
  }, [effectiveCity, effectiveRaRomano]);

  const docHash = useMemo(() => {
    const docSeed = `${new Date().toLocaleDateString('pt-BR')}_${currentData.length}_${operantes}_${inoperantes}_${currentUser?.nome || 'CBMDF'}_${rasPresentes}`;
    return generateDocHash(docSeed);
  }, [currentData.length, operantes, inoperantes, currentUser?.nome, rasPresentes]);

  const topDefeitos = useMemo(() => {
    const defeitosCount = {};
    const totalHidrantes = currentData.length;
    currentData.forEach(h => {
      let problemas = [];
      if (h.problemasHidrante) {
        problemas = Array.from(new Set(extractProblemsList(h.problemasHidrante)));
      } else if (!h.flgAtivo) {
        problemas = ['Inoperante (sem detalhe)'];
      }
      problemas.forEach(p => {
        defeitosCount[p] = (defeitosCount[p] || 0) + 1;
      });
    });
    const max = Math.max(...Object.values(defeitosCount), 1);
    return Object.entries(defeitosCount)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([nome, count]) => ({
        nome,
        count,
        percent: totalHidrantes > 0 ? (count / totalHidrantes) * 100 : 0,
        barPercent: (count / max) * 100
      }));
  }, [currentData]);

  // Estatísticas Detalhadas por Cidade (para visão multi-cidade)
  const cityOperabilityStats = useMemo(() => {
    const statsByCity = {};
    currentData.forEach(h => {
      const city = normalizeRAName(h.dscLocalidade) || 'Não informada';
      if (!statsByCity[city]) {
        statsByCity[city] = { nome: city, total: 0, operantes: 0, inoperantes: 0 };
      }
      statsByCity[city].total += 1;
      if (h.flgAtivo) {
        statsByCity[city].operantes += 1;
      } else {
        statsByCity[city].inoperantes += 1;
      }
    });

    return Object.values(statsByCity)
      .map(c => ({
        ...c,
        operantesPercent: c.total > 0 ? ((c.operantes / c.total) * 100).toFixed(1) : '0.0',
        inoperantesPercent: c.total > 0 ? ((c.inoperantes / c.total) * 100).toFixed(1) : '0.0',
      }))
      .sort((a, b) => {
        if (b.total !== a.total) return b.total - a.total;
        return b.inoperantes - a.inoperantes;
      });
  }, [currentData]);

  const maxCityTotal = useMemo(() => {
    if (!cityOperabilityStats || cityOperabilityStats.length === 0) return 1;
    return Math.max(...cityOperabilityStats.map(c => c.total), 1);
  }, [cityOperabilityStats]);

  const isMultiCity = cityOperabilityStats.length > 1;

  // Top Defeitos com distribuição pelas Cidades com maior incidência (% sobre hidrantes listados)
  const topDefeitosComCidades = useMemo(() => {
    const defeitosMap = {};
    const totalHidrantes = currentData.length;
    currentData.forEach(h => {
      const city = normalizeRAName(h.dscLocalidade) || 'Não informada';
      let distinctProblems = [];
      if (h.problemasHidrante) {
        distinctProblems = Array.from(new Set(extractProblemsList(h.problemasHidrante)));
      } else if (!h.flgAtivo) {
        distinctProblems = ['Inoperante (sem detalhe)'];
      }

      distinctProblems.forEach(p => {
        if (!defeitosMap[p]) {
          defeitosMap[p] = { nome: p, total: 0, cidades: {} };
        }
        defeitosMap[p].total += 1;
        defeitosMap[p].cidades[city] = (defeitosMap[p].cidades[city] || 0) + 1;
      });
    });

    const maxDefeito = Math.max(...Object.values(defeitosMap).map(d => d.total), 1);

    return Object.values(defeitosMap)
      .sort((a, b) => b.total - a.total)
      .slice(0, 6)
      .map(d => {
        const topCidades = Object.entries(d.cidades)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([cidade, qtd]) => ({ cidade, qtd }));
        return {
          nome: d.nome,
          total: d.total,
          percent: totalHidrantes > 0 ? (d.total / totalHidrantes) * 100 : 0,
          barPercent: (d.total / maxDefeito) * 100,
          topCidades
        };
      });
  }, [currentData]);

  const raStats = useMemo(() => {
    const counts = {};
    currentData.forEach(h => {
      const ra = normalizeRAName(h.dscLocalidade) || 'N/A';
      counts[ra] = (counts[ra] || 0) + 1;
    });
    const max = Math.max(...Object.values(counts), 1);
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([nome, count]) => ({ nome, count, percent: (count / max) * 100 }));
  }, [currentData]);

  const yearStats = useMemo(() => {
    const counts = {};
    currentData.forEach(h => {
      const year = getYear(h.datHoraUltimaVistoria);
      if (year !== 'N/A') {
        counts[year] = (counts[year] || 0) + 1;
      }
    });
    const max = Math.max(...Object.values(counts), 1);
    return Object.entries(counts)
      .sort((a, b) => b[0].localeCompare(a[0])) // Sort by year descending
      .map(([nome, count]) => ({ nome, count, percent: (count / max) * 100 }));
  }, [currentData]);

  const handlePrint = async () => {
    if (isGeneratingPdf) return;
    setIsGeneratingPdf(true);
    setPdfProgressStatus('Iniciando processamento...');

    const handleProgress = (current, totalUrls) => {
      setPdfProgressStatus(`Otimizando fotos: ${current}/${totalUrls}`);
    };

    try {
      if (reportType === 'caesb') {
        await printCaesbReport({
          currentData,
          rasPresentes,
          currentMission,
          currentUser,
          isMultiCity,
          cityOperabilityStats,
          topDefeitosComCidades,
          stats: { total, operantes, inoperantes },
          topDefeitos,
          activeFilters,
          onProgress: handleProgress
        });
      } else {
        await printGeneralReport({
          currentData,
          currentMission,
          rasPresentes,
          currentUser,
          isMultiCity,
          cityOperabilityStats,
          topDefeitosComCidades,
          total,
          operantes,
          operantesPercent,
          inoperantes,
          inoperantesPercent,
          topDefeitos,
          yearStats,
          activeFilters,
          onProgress: handleProgress
        });
      }
    } catch (err) {
      console.error('Erro ao gerar relatório PDF:', err);
    } finally {
      setIsGeneratingPdf(false);
      setPdfProgressStatus('');
    }
  };

  const handleCopySEI = async () => {
    try {
      const nowStr = `${new Date().toLocaleDateString('pt-BR')} às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
      
      let html = `<div style="font-family: Arial, Helvetica, sans-serif; color: #1e293b; max-width: 1000px; line-height: 1.4;">`;
      
      // 1. Cabeçalho Oficial
      html += `<div style="text-align: center; border-bottom: 2px solid #334155; padding-bottom: 12px; margin-bottom: 16px;">
        <h2 style="margin: 0; font-size: 16px; color: #0f172a; text-transform: uppercase; letter-spacing: 0.5px;">Corpo de Bombeiros Militar do Distrito Federal</h2>
        <div style="margin: 2px 0 0 0; font-size: 12px; font-weight: bold; color: #475569; text-transform: uppercase;">SEHUR / GPCIU</div>
        <h3 style="margin: 4px 0 0 0; font-size: 14px; color: #1e40af; text-transform: uppercase; font-weight: bold;">
          ${currentMission 
            ? (isPartialMission ? `Relatório Parcial de Missão (${currentData.length}/${totalMissionPlanned} Vistoriados)` : `Relatório Conclusivo de Missão (${currentData.length} Vistoriados)`)
            : 'Relatório de Vistoria de Hidrantes Urbanos'}
        </h3>
        <div style="margin-top: 8px; font-size: 12px; color: #475569;">
          <strong>Localidade / RAs:</strong> ${rasPresentes || 'Todas as Cidades / DF Completo'}<br/>
          ${currentMission ? `<strong>Missão:</strong> ${currentMission.name} ${isPartialMission ? `<span style="color: #b45309; font-weight: bold;">(Relatório Parcial: ${currentData.length} de ${totalMissionPlanned} vistoriados)</span>` : `<span style="color: #15803d; font-weight: bold;">(Conclusiva: ${currentData.length} vistoriados)</span>`}<br/>` : ''}
          <strong>Emissão:</strong> ${nowStr}
        </div>
      </div>`;

      // 2. Quadro de Indicadores Gerais (KPIs)
      if (reportType === 'interno') {
        html += `<div style="margin-bottom: 20px;">
          <h4 style="margin: 0 0 8px 0; font-size: 13px; color: #0f172a; text-transform: uppercase; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px;">
            📊 Resumo Geral de Operacionalidade
          </h4>
          <table style="width: 100%; border-collapse: collapse; margin-bottom: 12px; font-family: Arial, sans-serif; font-size: 12px;">
            <tr>
              <td style="width: 33%; padding: 10px; background-color: #f1f5f9; border: 1px solid #cbd5e1; text-align: center;">
                <span style="font-size: 10px; color: #64748b; font-weight: bold; text-transform: uppercase;">Total Vistoriado</span><br/>
                <span style="font-size: 20px; font-weight: bold; color: #0f172a;">${total}</span>
              </td>
              <td style="width: 33%; padding: 10px; background-color: #ecfdf5; border: 1px solid #a7f3d0; text-align: center;">
                <span style="font-size: 10px; color: #065f46; font-weight: bold; text-transform: uppercase;">Operantes</span><br/>
                <span style="font-size: 20px; font-weight: bold; color: #166534;">${operantes}</span>
                <span style="font-size: 12px; font-weight: bold; color: #059669;"> (${operantesPercent}%)</span>
              </td>
              <td style="width: 33%; padding: 10px; background-color: #fef2f2; border: 1px solid #fecaca; text-align: center;">
                <span style="font-size: 10px; color: #991b1b; font-weight: bold; text-transform: uppercase;">Inoperantes</span><br/>
                <span style="font-size: 20px; font-weight: bold; color: #dc2626;">${inoperantes}</span>
                <span style="font-size: 12px; font-weight: bold; color: #b91c1c;"> (${inoperantesPercent}%)</span>
              </td>
            </tr>
          </table>

          <div style="padding: 8px; background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px;">
            <div style="font-size: 11px; font-weight: bold; color: #334155; margin-bottom: 6px; text-transform: uppercase;">
              Operacionalidade Global: ${operantesPercent}% OK (${operantes} Operantes / ${inoperantes} Inoperantes)
            </div>
            <table style="width: 100%; height: 16px; border-collapse: collapse; background-color: #e2e8f0; border-radius: 4px; overflow: hidden;">
              <tr>
                ${operantesPercent > 0 ? `<td style="width: ${operantesPercent}%; background-color: #10b981;" title="Operantes: ${operantesPercent}%"></td>` : ''}
                ${inoperantesPercent > 0 ? `<td style="width: ${inoperantesPercent}%; background-color: #ef4444;" title="Inoperantes: ${inoperantesPercent}%"></td>` : ''}
              </tr>
            </table>
          </div>
        </div>`;
      } else {
        html += `<div style="margin-bottom: 20px; padding: 10px; background-color: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 4px;">
          <strong style="color: #065f46; font-size: 13px;">Total de Hidrantes com Solicitação de Manutenção / Alteração:</strong>
          <span style="font-size: 18px; font-weight: bold; color: #166534; margin-left: 8px;">${currentData.length}</span>
        </div>`;
      }

      // 3. Comparativo por Região Administrativa (Multi-Cidades)
      if (reportType === 'interno' && isMultiCity && cityOperabilityStats.length > 0) {
        html += `<div style="margin-bottom: 20px;">
          <h4 style="margin: 0 0 8px 0; font-size: 13px; color: #0f172a; text-transform: uppercase; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px;">
            📊 Comparativo de Operacionalidade por Região Administrativa (RA)
          </h4>
          <table style="width: 100%; border-collapse: collapse; font-family: Arial, sans-serif; font-size: 11px;" border="1" bordercolor="#cbd5e1">
            <tr style="background-color: #f1f5f9; font-weight: bold;">
              <th style="padding: 6px; text-align: left;">Região Administrativa (RA)</th>
              <th style="padding: 6px; text-align: center;">Total</th>
              <th style="padding: 6px; text-align: center; color: #166534;">Operantes</th>
              <th style="padding: 6px; text-align: center; color: #991b1b;">Inoperantes</th>
              <th style="padding: 6px; text-align: left; width: 35%;">Proporção Visual (Operante / Inoperante)</th>
            </tr>
            ${cityOperabilityStats.map(c => {
              const barWidth = Math.max(6, (c.total / maxCityTotal) * 100).toFixed(1);
              return `
              <tr>
                <td style="padding: 6px; font-weight: bold;">${c.nome}</td>
                <td style="padding: 6px; text-align: center;">${c.total}</td>
                <td style="padding: 6px; text-align: center; color: #166534; font-weight: bold;">${c.operantes} (${c.operantesPercent}%)</td>
                <td style="padding: 6px; text-align: center; color: #991b1b; font-weight: bold;">${c.inoperantes} (${c.inoperantesPercent}%)</td>
                <td style="padding: 6px;">
                  <div style="width: 100%; height: 12px; background-color: #e2e8f0; border-radius: 3px; overflow: hidden; display: flex;">
                    <div style="width: ${barWidth}%; height: 100%; display: flex;">
                      <div style="width: ${c.operantesPercent}%; background-color: #10b981; height: 100%;" title="Operantes: ${c.operantesPercent}%"></div>
                      <div style="width: ${c.inoperantesPercent}%; background-color: #ef4444; height: 100%;" title="Inoperantes: ${c.inoperantesPercent}%"></div>
                    </div>
                  </div>
                </td>
              </tr>
            `;}).join('')}
          </table>
        </div>`;
      }

      // 4. Top Defeitos e Cidades Mais Afetadas
      if (reportType === 'interno' && topDefeitosComCidades && topDefeitosComCidades.length > 0) {
        html += `<div style="margin-bottom: 20px;">
          <h4 style="margin: 0 0 8px 0; font-size: 13px; color: #991b1b; text-transform: uppercase; border-bottom: 1px solid #fecaca; padding-bottom: 4px;">
            ⚠️ Principais Defeitos do DF e Cidades Mais Afetadas
          </h4>
          <table style="width: 100%; border-collapse: collapse; font-family: Arial, sans-serif; font-size: 11px;" border="1" bordercolor="#cbd5e1">
            <tr style="background-color: #fef2f2; font-weight: bold; color: #991b1b;">
              <th style="padding: 6px; text-align: left;">Defeito / Inconformidade</th>
              <th style="padding: 6px; text-align: center;">Ocorrências</th>
              <th style="padding: 6px; text-align: center;">% do Total de Defeitos</th>
              <th style="padding: 6px; text-align: left;">Cidades com Maior Incidência</th>
            </tr>
            ${topDefeitosComCidades.map(d => `
              <tr>
                <td style="padding: 6px; font-weight: bold; color: #7f1d1d;">${d.nome}</td>
                <td style="padding: 6px; text-align: center; font-weight: bold;">${d.total}</td>
                <td style="padding: 6px; text-align: center;">${d.percent.toFixed(1)}%</td>
                <td style="padding: 6px; color: #475569;">${d.topCidades.map(tc => `${tc.cidade} (${tc.qtd})`).join(', ') || '-'}</td>
              </tr>
            `).join('')}
          </table>
        </div>`;
      }

      // 5. Tabela Detalhada de Hidrantes
      html += `<div style="margin-bottom: 20px;">
        <h4 style="margin: 0 0 8px 0; font-size: 13px; color: #0f172a; text-transform: uppercase; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px;">
          📋 Relação Detalhada dos Hidrantes (${currentData.length} registros)
        </h4>
        <table style="width: 100%; border-collapse: collapse; font-family: Arial, sans-serif; font-size: 11px;" border="1" bordercolor="#cbd5e1">`;
      
      if (reportType === 'interno') {
        html += `<tr style="background-color: #f1f5f9; font-weight: bold;">
          <th style="padding: 6px; text-align: left; width: 15%;">CÓDIGO / DATA</th>
          <th style="padding: 6px; text-align: left; width: 30%;">ENDEREÇO E REFERÊNCIA</th>
          <th style="padding: 6px; text-align: left; width: 15%;">VISTORIADOR</th>
          <th style="padding: 6px; text-align: left; width: 30%;">SITUAÇÃO / PROBLEMAS / OBSERVAÇÕES</th>
          <th style="padding: 6px; text-align: center; width: 10%;">LOCALIZAÇÃO</th>
        </tr>`;
      } else {
        html += `<tr style="background-color: #f1f5f9; font-weight: bold;">
          <th style="padding: 6px; text-align: left; width: 18%;">CÓDIGO / DATA</th>
          <th style="padding: 6px; text-align: left; width: 37%;">ENDEREÇO E REFERÊNCIA</th>
          <th style="padding: 6px; text-align: left; width: 35%;">PROBLEMAS / OBSERVAÇÕES</th>
          <th style="padding: 6px; text-align: center; width: 10%;">LOCALIZAÇÃO</th>
        </tr>`;
      }
      
      currentData.forEach(h => {
        const wazeLink = `https://waze.com/ul?ll=${h.numLatitude},${h.numLongitude}&navigate=yes`;
        const code = h.nomHidrante || h.codHidrante;
        const dataVis = formatDateOnly(h.datHoraUltimaVistoria || h.datHoraVistoria);
        const end = fixEncoding(h.dscEndereco) || h.dscLocalidade || '-';
        const ref = h.dscPontoReferencia ? `Ref: ${fixEncoding(h.dscPontoReferencia)}` : '';
        const prob = h.problemasHidrante ? sanitizeProblem(h.problemasHidrante) : (!h.flgAtivo ? 'INOPERANTE' : '');
        const obs = h.dscObservacao || h.observacoes || h.obsVistoria || '';

        html += `<tr>`;
        // Coluna Código / Data
        html += `<td style="padding: 6px; font-weight: bold;">
          <div style="font-size: 12px; color: #0f172a;">${code}</div>
          <div style="font-size: 10px; color: #64748b; font-weight: normal; margin-top: 2px;">${dataVis}</div>
        </td>`;

        // Coluna Endereço e Ponto de Referência
        html += `<td style="padding: 6px;">
          <div>${end}</div>
          ${ref ? `<div style="font-size: 10px; color: #64748b; margin-top: 2px; font-style: italic;">${ref}</div>` : ''}
        </td>`;

        if (reportType === 'interno') {
          // Vistoriador
          html += `<td style="padding: 6px; font-weight: bold; color: #047857;">${h.vistoriadorNome || '-'}</td>`;

          // Situação / Problemas / Observações
          html += `<td style="padding: 6px;">
            <div style="font-weight: bold; color: ${h.flgAtivo ? '#166534' : '#dc2626'};">${h.flgAtivo ? '● OPERANTE' : '● INOPERANTE'}</div>
            ${prob ? `<div style="color: #b91c1c; font-size: 10.5px; margin-top: 2px;">${prob}</div>` : ''}
            ${obs ? `<div style="color: #475569; font-size: 10px; margin-top: 2px; font-style: italic;"><strong>Obs:</strong> ${obs}</div>` : ''}
          </td>`;
        } else {
          // CAESB: Problemas e Observações
          const seiInfo = getHydrantSeiRecurrence(h);
          const seiHtml = seiInfo.hasSei
            ? (seiInfo.isSameProblem
                ? `<div style="margin-top: 4px; padding: 4px 6px; background: #fef3c7; border: 1px solid #d97706; border-left: 3px solid #b45309; color: #78350f; font-size: 9.5px; font-weight: bold;">⚠️ JÁ REGISTRADO NO PROCESSO SEI Nº ${seiInfo.processoSei} PELO MESMO PROBLEMA</div>`
                : `<div style="margin-top: 4px; color: #475569; font-size: 9px;">🏛️ SEI anterior: ${seiInfo.processoSei}</div>`)
            : '';
          html += `<td style="padding: 6px;">
            <div style="color: #dc2626; font-weight: bold;">${prob || 'INOPERANTE (Necessita Reparo)'}</div>
            ${obs ? `<div style="color: #475569; font-size: 10px; margin-top: 2px; font-style: italic;"><strong>Obs:</strong> ${obs}</div>` : ''}
            ${seiHtml}
          </td>`;
        }

        // Localização
        html += `<td style="padding: 6px; text-align: center;"><a href="${wazeLink}" style="color: #2563eb; text-decoration: underline;">Waze</a></td>`;
        html += `</tr>`;
      });
      html += `</table></div></div>`;

      // Plain text fallback
      let text = `========================================================\n`;
      text += `CORPO DE BOMBEIROS MILITAR DO DISTRITO FEDERAL\n`;
      text += currentMission 
        ? (isPartialMission ? `SISTEMA NETUNO - RELATÓRIO PARCIAL DE MISSÃO (${currentData.length}/${totalMissionPlanned})\n` : `SISTEMA NETUNO - RELATÓRIO CONCLUSIVO DE MISSÃO\n`)
        : `SISTEMA NETUNO - RELATÓRIO DE VISTORIA\n`;
      text += `Emissão: ${nowStr}\n`;
      text += `Regiões: ${rasPresentes || 'Todas as RAs'}\n`;
      if (currentMission) text += `Missão: ${currentMission.name}${isPartialMission ? ` (Parcial: ${currentData.length}/${totalMissionPlanned} vistoriados)` : ' (Conclusiva)'}\n`;
      text += `========================================================\n\n`;
      text += `RESUMO: Total: ${total} | Operantes: ${operantes} (${operantesPercent}%) | Inoperantes: ${inoperantes} (${inoperantesPercent}%)\n\n`;
      text += `CÓDIGO\tENDEREÇO\tSITUAÇÃO\tPROBLEMAS\n`;
      currentData.forEach(h => {
        const seiInfo = getHydrantSeiRecurrence(h);
        const seiNote = (reportType === 'caesb' && seiInfo.hasSei && seiInfo.isSameProblem)
          ? ` [REINCIDÊNCIA - JÁ REGISTRADO NO PROCESSO SEI Nº ${seiInfo.processoSei} PELO MESMO PROBLEMA]`
          : '';
        text += `${h.nomHidrante || h.codHidrante}\t${h.dscEndereco || h.dscLocalidade || '-'}\t${h.flgAtivo ? 'OPERANTE' : 'INOPERANTE'}\t${h.problemasHidrante ? sanitizeProblem(h.problemasHidrante) : (!h.flgAtivo ? 'INOPERANTE' : '-')}${seiNote}\n`;
      });

      const blobHtml = new Blob([html], { type: 'text/html' });
      const blobText = new Blob([text], { type: 'text/plain' });
      
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': blobHtml,
          'text/plain': blobText,
        })
      ]);
      
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch (err) {
      console.error("Falha ao copiar:", err);
      alert("Não foi possível copiar para a área de transferência.");
    }
  };

  const handleWhatsApp = () => {
    const reportName = currentMission ? currentMission.name : 'Status de Vistoria';

    // Identificar vistoriadores que executaram as vistorias
    const vistoriadoresUnicos = Array.from(
      new Set(currentData.map(h => h.vistoriadorNome || h.nomVistoriador).filter(Boolean))
    );
    
    let vistoriadorText = 'Pendente de início';
    if (currentData.length > 0) {
      vistoriadorText = vistoriadoresUnicos.length > 0 
        ? vistoriadoresUnicos.join(', ') 
        : (currentUser?.nome || 'Equipe CBMDF');
    }

    let text = isPartialMission 
      ? `🚒 *NETUNO - RELATÓRIO PARCIAL DE MISSÃO*\n\n`
      : `🚒 *NETUNO - STATUS DE VISTORIA*\n\n`;
    text += `📋 *Missão:* ${reportName}${isPartialMission ? ` *(PARCIAL - ${currentData.length}/${totalMissionPlanned})*` : ''}\n`;
    text += `👤 *Vistoriador:* ${vistoriadorText}\n`;
    text += `📊 *Progresso:* ${currentData.length} Hidrantes Vistoriados${isPartialMission ? ` de ${totalMissionPlanned} planejados` : ''}\n\n`;
    
    if (currentData.length > 0) {
      text += `✅ *HIDRANTES VISTORIADOS (${currentData.length}):*\n`;
      currentData.forEach(h => {
        const id = h.nomHidrante || h.codHidrante;
        const probs = extractProblemsList(h.problemasHidrante);
        const probText = probs.length > 0 ? ` - ${probs.join(', ')}` : '';
        const status = h.flgAtivo 
          ? (probs.length > 0 ? `🟢 Operante (Avarias: ${probs.join(', ')})` : '🟢 Operante')
          : `🔴 Inoperante${probText}`;
        const seiInfo = getHydrantSeiRecurrence(h);
        const seiTag = (reportType === 'caesb' && seiInfo.hasSei && seiInfo.isSameProblem)
          ? ` ⚠️ _Já registrado no SEI ${seiInfo.processoSei} (mesmo problema)_`
          : '';
        text += `• ${id} (${status})${seiTag}\n`;
      });
      text += `\n`;
    }
    
    const baseUrl = window.location.origin;
    if (currentMission?.id) {
      const magicLink = `${baseUrl}/?m=${encodeURIComponent(currentMission.id)}`;
      text += `📲 *Abrir no App Netuno:*\n${magicLink}\n`;
    } else if (currentData.length > 0) {
      const idsString = currentData.slice(0, 15).map(h => h.nomHidrante || h.codHidrante).filter(Boolean).join(',');
      const magicLink = `${baseUrl}/?ds=${idsString}`;
      text += `📲 *Abrir no App Netuno:*\n${magicLink}\n`;
    } else {
      text += `🌐 *Netuno Web:*\n${baseUrl}/\n`;
    }
    
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    const url = isMobile
      ? `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`
      : `https://web.whatsapp.com/send?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
  };

  
  const handleCopySeiMinuta = async (customText = null) => {
    try {
      const text = typeof customText === 'string' && customText.trim() ? customText : (minutaText || '');
      await navigator.clipboard.writeText(text);
      setCopiedMinuta(true);
      setTimeout(() => setCopiedMinuta(false), 3000);
    } catch (err) {
      console.error('Falha ao copiar minuta SEI:', err);
      alert('Não foi possível copiar a minuta para a área de transferência.');
    }
  };

  const isNativeAndroidSeiApp = typeof window !== 'undefined' && Boolean(window.NetunoAndroid);
  const isMobileBrowser = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  const buildCaesbReportHtmlAsync = async (onProgress = null) => {
    const rawCaesbData = sortedHidrantesCaesb.filter(h => !isExcluidoRelatorioCaesb(h));
    const preparedData = rawCaesbData.map(h => ({
      ...h,
      extractedPhotos: (Array.isArray(h.extractedPhotos) && h.extractedPhotos.length > 0)
        ? Array.from(new Set(h.extractedPhotos))
        : extractPhotos(h)
    }));
    const caesbData = await optimizeAllReportPhotos(preparedData, onProgress);

    const caesbTotal = caesbData.length;
    const caesbOperantes = caesbData.filter(h => h.flgAtivo).length;
    const caesbInoperantes = caesbTotal - caesbOperantes;

    const defeitosCount = {};
    caesbData.forEach(h => {
      let problemas = [];
      if (h.problemasHidrante) {
        problemas = Array.from(new Set(extractProblemsList(h.problemasHidrante)));
      } else if (!h.flgAtivo) {
        problemas = ['Inoperante (sem detalhe)'];
      }
      problemas.forEach(p => {
        defeitosCount[p] = (defeitosCount[p] || 0) + 1;
      });
    });
    const maxDef = Math.max(...Object.values(defeitosCount), 1);
    const caesbTopDefeitos = Object.entries(defeitosCount)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([nome, count]) => ({
        nome,
        count,
        percent: caesbTotal > 0 ? (count / caesbTotal) * 100 : 0,
        barPercent: (count / maxDef) * 100
      }));

    const statsByCity = {};
    caesbData.forEach(h => {
      const city = normalizeRAName(h.dscLocalidade) || 'Não informada';
      if (!statsByCity[city]) {
        statsByCity[city] = { nome: city, total: 0, operantes: 0, inoperantes: 0 };
      }
      statsByCity[city].total += 1;
      if (h.flgAtivo) {
        statsByCity[city].operantes += 1;
      } else {
        statsByCity[city].inoperantes += 1;
      }
    });

    const caesbCityStats = Object.values(statsByCity)
      .map(c => ({
        ...c,
        operantesPercent: c.total > 0 ? ((c.operantes / c.total) * 100).toFixed(1) : '0.0',
        inoperantesPercent: c.total > 0 ? ((c.inoperantes / c.total) * 100).toFixed(1) : '0.0',
      }))
      .sort((a, b) => b.total - a.total);

    const caesbRas = Array.from(new Set(caesbData.map(h => normalizeRAName(h.dscLocalidade)).filter(Boolean))).sort().join(', ');

    return generateCaesbReportHtml({
      currentData: caesbData,
      rasPresentes: caesbRas || rasPresentes,
      currentMission,
      currentUser,
      isMultiCity: caesbCityStats.length > 1,
      cityOperabilityStats: caesbCityStats,
      topDefeitosComCidades: [],
      stats: { total: caesbTotal, operantes: caesbOperantes, inoperantes: caesbInoperantes },
      topDefeitos: caesbTopDefeitos,
      activeFilters
    });
  };

  // Disparo unificado da Automação SEI (App Nativo Android M3 + Extensão Chrome Desktop)
  const handleAutuarProcessoSei = async () => {
    if (!isGestorOrAdmin) {
      toast.warn('Acesso restrito: A autuação no SEI é exclusiva para Gestores e Administradores.');
      return;
    }
    if (sortedHidrantesCaesb.length === 0) {
      toast.warn('Não há hidrantes com alteração neste relatório CAESB para autuar no SEI.');
      return;
    }

    const hydrantIds = sortedHidrantesCaesb.map(h => ({
      _internalId: h._internalId || null,
      codHidrante: h.codHidrante || null,
      nomHidrante: h.nomHidrante || null
    }));

    const basePayload = {
      tipo: 'caesb',
      cidade: effectiveCity,
      raRomano: effectiveRaRomano,
      blocoAssinaturaId: '4773979',
      blocoAssinaturaNome: 'SUOMA',
      origem: 'CBMDF/COESP/GPCIU/SEHUR',
      memorandoMinuta: minutaText,
      operador: currentUser?.nome || currentUser?.matricula || 'Gestor SEHUR',
      matricula: currentUser?.matricula || '',
      hydrantIds,
      dataCriacao: new Date().toISOString(),
      uploadedAt: Date.now(),
      consumed: false
    };

    // 1. MODO M3: Aplicativo Android Dedicado (Netuno-SEI.apk com WebView e PDF Vetorial Nativo)
    if (window.NetunoAndroid && typeof window.NetunoAndroid.startSeiAutomation === 'function') {
      if (isGeneratingPdf) return;
      setIsGeneratingPdf(true);
      setPdfProgressStatus('Preparando relatório CAESB para o SEI...');
      try {
        const { html, docTitle } = await buildCaesbReportHtmlAsync((curr, tot) => {
          setPdfProgressStatus(`Otimizando fotos p/ SEI: ${curr}/${tot}`);
        });
        setPdfProgressStatus('Convertendo PDF vetorial e abrindo aba SEI DF...');
        const fileName = `${docTitle || `Relatorio_alteracoes_CAESB_${(effectiveCity || 'DF').replace(/\s+/g, '_')}`}.pdf`;
        const androidPayload = {
          ...basePayload,
          fileName,
          htmlContent: html
        };
        localStorage.setItem('netuno_sei_data', JSON.stringify(basePayload));
        localStorage.setItem('netuno_sei_active_package', JSON.stringify(basePayload));
        window.NetunoAndroid.startSeiAutomation(JSON.stringify(androidPayload));
        toast.success(`Relatório de ${effectiveCity} enviado para a aba SEI DF do aplicativo!`);
      } catch (err) {
        console.error('[Netuno Android SEI] Erro ao preparar relatório:', err);
        toast.error(`Falha ao enviar para o SEI Mobile: ${err.message || err}`);
      } finally {
        setIsGeneratingPdf(false);
        setPdfProgressStatus('');
      }
      return;
    }

    // 2. MODO DESKTOP CHROME: Extensão Netuno SEI Integrator ativa
    const extInstalled = sessionStorage.getItem('netuno_sei_ext_installed') === 'true';
    if (extInstalled) {
      localStorage.setItem('netuno_sei_data', JSON.stringify(basePayload));
      localStorage.setItem('netuno_sei_active_package', JSON.stringify(basePayload));

      let handledByBackground = false;
      const onAck = (ev) => {
        if (ev.source === window && ev.data?.type === 'NETUNO_SEI_DISPATCHED_TO_TAB') {
          handledByBackground = true;
          window.removeEventListener('message', onAck);
          if (ev.data.openedNewTab) {
            toast.info('Aba do SEI DF aberta! Faça login e suba o PDF CAESB no painel do Netuno.');
          } else {
            toast.success(`Painel Netuno SEI aberto na aba do SEI (${effectiveCity} • ${hydrantIds.length} hidrantes vinculados)!`);
          }
        }
      };
      window.addEventListener('message', onAck);

      window.postMessage({
        type: 'NETUNO_SEI_SEND_PACKAGE',
        payload: basePayload,
        openSeiTab: true
      }, '*');

      // Fallback caso a extensão instalada no Chrome ainda esteja na versão anterior sem openSeiTab no bridge
      setTimeout(() => {
        window.removeEventListener('message', onAck);
        if (!handledByBackground) {
          window.open('https://sei.df.gov.br', 'netuno_sei_tab');
          toast.info(`Dados de ${effectiveCity} enviados à extensão! Na aba do SEI, suba o PDF CAESB e clique em Dar Play.`);
        }
      }, 450);
      return;
    }

    // 3. Navegador Mobile comum (fora do APK) ou Desktop sem a extensão instalada
    setShowSeiAppHelperModal(true);
  };
  
  const handleExportCSV = () => {
    let headers = [];
    let rows = [];
    
    if (reportType === 'interno') {
      headers = ["CÓDIGO", "DATA DA VISTORIA", "ENDEREÇO", "PONTO DE REFERÊNCIA", "VISTORIADOR", "SITUAÇÃO ATUAL", "PROBLEMAS ENCONTRADOS", "OBSERVAÇÕES", "LOCALIZAÇÃO"];
      rows = currentData.map(h => [
        h.nomHidrante || h.codHidrante || '',
        formatDateOnly(h.datHoraUltimaVistoria),
        (fixEncoding(h.dscEndereco) || h.dscLocalidade || '').replace(/[;|]/g, ' - '),
        (fixEncoding(h.dscPontoReferencia) || '').replace(/[;|]/g, ' - '),
        h.vistoriadorNome || '',
        h.flgAtivo ? 'OPERANTE' : 'INOPERANTE',
        (sanitizeProblem(h.problemasHidrante) || '').replace(/[;|]/g, ' - '),
        (h.dscObservacao || h.observacoes || h.obsVistoria || '').replace(/[;|]/g, ' - '),
        `https://waze.com/ul?ll=${h.numLatitude},${h.numLongitude}&navigate=yes`
      ]);
    } else {
      headers = ["CÓDIGO", "DATA DA VISTORIA", "ENDEREÇO", "PONTO DE REFERÊNCIA", "PROBLEMA DO HIDRANTE", "OBSERVAÇÕES", "LOCALIZAÇÃO"];
      rows = currentData.map(h => [
        h.nomHidrante || h.codHidrante || '',
        formatDateOnly(h.datHoraUltimaVistoria),
        (fixEncoding(h.dscEndereco) || h.dscLocalidade || '').replace(/[;|]/g, ' - '),
        (fixEncoding(h.dscPontoReferencia) || '').replace(/[;|]/g, ' - '),
        (sanitizeProblem(h.problemasHidrante) || '').replace(/[;|]/g, ' - '),
        (h.dscObservacao || h.observacoes || h.obsVistoria || '').replace(/[;|]/g, ' - '),
        `https://waze.com/ul?ll=${h.numLatitude},${h.numLongitude}&navigate=yes`
      ]);
    }
    
    const csvContent = '\uFEFF' + [
      headers.join(';'),
      ...rows.map(r => r.join(';'))
    ].join('\n');
    
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    let cityName = (activeFilters?.ra || currentMission?.name || '').trim();
    if (!cityName && sortedHidrantesGeral && sortedHidrantesGeral.length > 0) {
      const uniqueCities = Array.from(
        new Set(sortedHidrantesGeral.map(h => h.dscLocalidade || h.nomLocalidade).filter(Boolean))
      );
      if (uniqueCities.length === 1) {
        cityName = uniqueCities[0];
      }
    }
    const safeCity = cityName
      ? cityName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').toLowerCase()
      : '';
    const dateStr = new Date().toISOString().slice(0, 10);
    const fileName = safeCity ? `relatorio_${reportType}_${safeCity}_${dateStr}.csv` : `relatorio_${reportType}_${dateStr}.csv`;
    link.setAttribute("download", fileName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const scrollToTop = () => {
    if (panelRef.current) {
      if (isMaximized) {
        panelRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        panelRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  const scrollToBottom = () => {
    if (panelRef.current) {
      if (isMaximized) {
        panelRef.current.scrollTo({ top: panelRef.current.scrollHeight, behavior: 'smooth' });
      } else {
        panelRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
      }
    }
  };

  const containerClasses = isMaximized
    ? "fixed inset-0 z-[100] bg-slate-900 flex flex-col print-container overflow-y-auto p-4 select-none"
    : "flex flex-col p-2 lg:p-4 w-full h-auto bg-slate-900/50 print-container select-none";

  return (
    <div 
      className={containerClasses} 
      ref={panelRef}
    >
      <style>{`
        @media print {
          @page { size: A4; margin: 15mm; }
          body { -webkit-print-color-adjust: exact; print-color-adjust: exact; background-color: white; }
          .page-break-inside-avoid { break-inside: avoid; }
          .print-bg-white { background-color: white !important; }
          .print-text-black { color: black !important; }
          .print-border-black { border-color: black !important; }
          .print-divide-gray > :not([hidden]) ~ :not([hidden]) { border-color: #e5e7eb !important; }
        }
      `}</style>
      
      
  {showSeiAppHelperModal && (
    <div className="fixed inset-0 z-[1000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 animate-fadeIn no-print">
      <div className="bg-slate-900 border border-emerald-500/40 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh] text-slate-100">
        <div className="bg-emerald-950/60 px-4 py-3.5 border-b border-emerald-500/30 flex justify-between items-center shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="text-xl">🏛️</span>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-white">Autuação Automática no SEI DF</h3>
              <p className="text-[11px] text-emerald-300">
                {effectiveCity} {effectiveRaRomano ? `(RA ${effectiveRaRomano})` : ''} • {sortedHidrantesCaesb.length} hidrantes
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowSeiAppHelperModal(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto text-xs">
          {/* Bloco Mobile Android (M3 - Netuno-SEI.apk) */}
          <div className="bg-emerald-950/30 border border-emerald-500/40 rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-center gap-2 font-bold text-emerald-300 text-xs sm:text-sm">
              <Smartphone size={16} className="text-emerald-400 shrink-0" />
              <span>Pelo Celular Android (App Netuno SEI)</span>
            </div>
            <p className="text-slate-300 text-[11px] leading-relaxed">
              Para autuar processos, anexar o PDF vetorial CAESB, assinar o 1º Memorando e disponibilizar automaticamente o 2º Memorando (COESP) em Bloco de Assinatura direto pelo celular, utilize o aplicativo dedicado <strong>Netuno SEI</strong> (com navegador SEI integrado):
            </p>
            <a
              href="/downloads/Netuno-SEI.apk"
              download="Netuno-SEI.apk"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2.5 px-3.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold rounded-xl shadow-lg flex items-center justify-center gap-2 transition-all text-xs sm:text-sm"
            >
              <Download size={16} />
              <span>📲 Baixar Aplicativo Android (Netuno-SEI.apk)</span>
            </a>
            <div className="text-[10.5px] text-slate-400 space-y-1 pt-1">
              <div>1. Baixe e instale o <strong>Netuno-SEI.apk</strong> no seu celular Android.</div>
              <div>2. Abra o aplicativo, gere o Relatório CAESB e toque em <strong>Autuar Processo no SEI</strong>.</div>
              <div>3. O PDF oficial é gerado automaticamente e enviado para a aba interna do SEI DF para assinatura!</div>
            </div>
          </div>

          {/* Bloco Desktop Chrome */}
          {!isMobileBrowser && (
            <div className="bg-slate-800/60 border border-slate-700 rounded-xl p-3.5 space-y-2">
              <div className="font-bold text-cyan-300 text-xs flex items-center gap-1.5">
                <span>💻</span>
                <span>Pelo Computador (Extensão do Chrome)</span>
              </div>
              <p className="text-slate-300 text-[11px] leading-relaxed">
                A extensão <strong>Netuno SEI Integrator</strong> não foi detectada ativa nesta aba. Certifique-se de que ela está ativada em <code className="text-cyan-300 font-mono">chrome://extensions</code> (pasta <code className="text-amber-300 font-mono">netuno-sei-extension</code>) e recarregue esta página (F5).
              </p>
              <button
                type="button"
                onClick={() => {
                  window.open('https://sei.df.gov.br', 'netuno_sei_tab');
                  setShowSeiAppHelperModal(false);
                }}
                className="w-full py-2 px-3 bg-slate-700 hover:bg-slate-600 text-slate-100 font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer text-xs"
              >
                <span>Abrir SEI DF Mesmo Assim</span>
                <ExternalLink size={14} />
              </button>
            </div>
          )}
        </div>

        <div className="px-4 py-3 bg-slate-950/80 border-t border-slate-800 flex justify-end shrink-0">
          <button
            type="button"
            onClick={() => setShowSeiAppHelperModal(false)}
            className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-semibold cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  )}

  {/* MODAL DEDICADO: CADASTRAR PROCESSO SEI (CONTROLE DO GESTOR FORA DO CORPO DO RELATÓRIO) */}
  {showManageSeiModal && reportType === 'caesb' && isGestorOrAdmin && onBatchUpdateSeiProcess && (
    <div className="fixed inset-0 z-[1000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 animate-fadeIn no-print">
      <div className="bg-slate-900 border border-amber-500/40 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl text-slate-100">
        {/* Cabeçalho */}
        <div className="px-4 py-3.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
              <FileText size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-white truncate">Cadastrar processo SEI</h3>
              <p className="text-[11px] text-slate-400 truncate">
                Controle interno do gestor • {currentData.length} {currentData.length === 1 ? 'hidrante relacionado' : 'hidrantes relacionados'} neste relatório CAESB
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { setShowManageSeiModal(false); setEditingRowSeiKey(null); }}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            title="Fechar"
          >
            <X size={18} />
          </button>
        </div>

        {/* Corpo */}
        <div className="p-4 overflow-y-auto flex-1 space-y-4">
          {/* Bloco em Lote */}
          <div className="p-3.5 rounded-xl bg-amber-950/30 border border-amber-500/40 flex flex-col gap-2.5">
            <div>
              <h4 className="text-xs sm:text-sm font-bold text-amber-300">Aplicar a todos os hidrantes deste relatório</h4>
              <p className="text-[11px] text-slate-300 mt-0.5">
                No próximo Relatório CAESB, os hidrantes que continuarem com o mesmo problema serão enfatizados como reincidentes.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                value={batchSeiNumber}
                onChange={(e) => setBatchSeiNumber(e.target.value)}
                placeholder="Ex: 00053-00012345/2026-10"
                className="flex-1 bg-slate-950 border border-amber-500/40 rounded-lg px-3 py-2 text-xs sm:text-sm text-white font-mono focus:outline-none focus:border-amber-400"
              />
              <button
                type="button"
                onClick={() => {
                  const cleanSei = batchSeiNumber.trim();
                  if (!cleanSei) {
                    alert('Informe o número do Processo SEI.');
                    return;
                  }
                  const targets = keepExistingSei
                    ? currentData.filter(h => !String(h.processoSei || '').trim())
                    : currentData;
                  if (targets.length === 0) {
                    setBatchSeiFeedback('Todos os hidrantes já possuem Processo SEI. Desmarque a opção abaixo para sobrescrever.');
                    setTimeout(() => setBatchSeiFeedback(''), 5000);
                    return;
                  }
                  const count = onBatchUpdateSeiProcess(targets, cleanSei);
                  setBatchSeiFeedback(`✅ Processo SEI ${cleanSei} vinculado a ${count ?? targets.length} hidrante(s)!`);
                  setTimeout(() => setBatchSeiFeedback(''), 5000);
                }}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white font-bold rounded-lg text-xs sm:text-sm transition-colors shadow-md cursor-pointer shrink-0"
              >
                Aplicar a Todos
              </button>
            </div>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={keepExistingSei}
                onChange={(e) => setKeepExistingSei(e.target.checked)}
                className="accent-amber-500 rounded"
              />
              <span>Manter Processo SEI anterior nos hidrantes que já possuem registro</span>
            </label>
            {batchSeiFeedback && (
              <div className="text-xs text-emerald-300 font-bold bg-emerald-950/40 border border-emerald-500/30 rounded-lg px-3 py-1.5">
                {batchSeiFeedback}
              </div>
            )}
          </div>

          {/* Lista Individual */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
              Edição individual ({currentData.length})
            </h4>
            {currentData.length === 0 ? (
              <p className="text-xs text-slate-500 italic">Nenhum hidrante relacionado neste relatório CAESB.</p>
            ) : (
              <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden bg-slate-950/50">
                {currentData.map((h, i) => {
                  const code = h.nomHidrante || h.codHidrante || '-';
                  const prob = h.problemasHidrante ? sanitizeProblem(h.problemasHidrante) : (!h.flgAtivo ? 'INOPERANTE' : '');
                  const seiInfo = getHydrantSeiRecurrence(h);
                  const rowKey = h._internalId || h.codHidrante || h.nomHidrante || String(i);
                  const isEditingRow = editingRowSeiKey === rowKey;

                  return (
                    <div key={rowKey} className="p-2.5 sm:p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-xs sm:text-sm text-white">{code}</span>
                          <span className="text-[11px] text-slate-400 truncate">{normalizeRAName(h.dscLocalidade) || 'DF'}</span>
                        </div>
                        <div className="text-[11px] text-red-300 truncate">{prob || 'Inoperante'}</div>
                        {seiInfo.hasSei && !isEditingRow && (
                          <div className="text-[11px] text-amber-300 font-mono mt-0.5">
                            SEI: {seiInfo.processoSei}
                            {seiInfo.isSameProblem ? ' (mesmo problema)' : ''}
                          </div>
                        )}
                      </div>

                      <div className="shrink-0">
                        {isEditingRow ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={editingRowSeiValue}
                              onChange={(e) => setEditingRowSeiValue(e.target.value)}
                              placeholder="Nº Processo SEI"
                              className="w-40 sm:w-48 bg-slate-900 border border-amber-500/50 rounded-lg px-2 py-1 text-xs text-white font-mono focus:outline-none focus:border-amber-400"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                onBatchUpdateSeiProcess([h], editingRowSeiValue.trim(), { allowClear: true });
                                setEditingRowSeiKey(null);
                              }}
                              className="px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-white rounded-lg text-xs font-bold cursor-pointer"
                            >
                              Salvar
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingRowSeiKey(null)}
                              className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs cursor-pointer"
                            >
                              ✕
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRowSeiKey(rowKey);
                              setEditingRowSeiValue(seiInfo.processoSei || '');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 text-xs font-semibold cursor-pointer"
                          >
                            {seiInfo.hasSei ? '✏️ Editar SEI' : '+ Inserir SEI'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Rodapé */}
        <div className="px-4 py-3 bg-slate-900 border-t border-slate-800 flex justify-end shrink-0">
          <button
            type="button"
            onClick={() => { setShowManageSeiModal(false); setEditingRowSeiKey(null); }}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-lg text-xs cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  )}
  

        {/* BOTÕES FLUTUANTES (ELEVADOR + EXPORTAÇÃO RÁPIDA) */}
      <div className="fixed right-3 sm:right-4 bottom-20 sm:bottom-24 z-50 flex flex-col gap-2 no-print">
        {/* Botão Flutuante de Compartilhar/Exportar */}
        <div className="relative" ref={exportDropdownRef}>
          <button 
            onClick={() => setIsExportMenuOpen(!isExportMenuOpen)} 
            className="p-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-full shadow-[0_0_15px_rgba(16,185,129,0.5)] transition-all active:scale-95 flex items-center justify-center"
            title="Exportar / Compartilhar Relatório"
          >
            <Share2 size={20} />
          </button>

          {isExportMenuOpen && (
            <div className="absolute right-0 bottom-full mb-2 w-64 sm:w-72 bg-slate-800 border border-slate-600 rounded-xl shadow-2xl z-[120] py-2 text-xs sm:text-sm text-slate-200 animate-scaleUp">
              <div className="px-3.5 sm:px-4 py-1.5 border-b border-slate-700/80 mb-1 flex items-center gap-1.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                {reportType === 'interno' ? (
                  <>
                    <ShieldHalf size={14} className="text-blue-400 shrink-0" />
                    <span className="text-blue-300">Relatório Geral (CBMDF)</span>
                  </>
                ) : (
                  <>
                    <Building2 size={14} className="text-emerald-400 shrink-0" />
                    <span className="text-emerald-300">Relatório CAESB</span>
                  </>
                )}
              </div>

              {/* Botão 1: PDF */}
              <button 
                onClick={() => { handlePrint(); setIsExportMenuOpen(false); }}
                disabled={isGeneratingPdf}
                className={`flex items-center gap-2.5 sm:gap-3 w-full px-3.5 sm:px-4 py-2.5 text-left font-semibold transition-colors ${isGeneratingPdf ? 'bg-slate-700/60 text-slate-400 cursor-not-allowed' : 'hover:bg-slate-700 text-white cursor-pointer'}`}
                title={reportType === 'caesb' ? 'Baixar PDF CAESB diretamente' : 'Baixar PDF oficial diretamente'}
              >
                {isGeneratingPdf ? (
                  <Loader2 size={16} className="text-cyan-400 shrink-0 animate-spin" />
                ) : (
                  <Download size={16} className="text-cyan-400 shrink-0" />
                )}
                <div className="flex flex-col">
                  <span>{isGeneratingPdf ? 'Otimizando fotos...' : (reportType === 'caesb' ? 'Baixar PDF CAESB' : 'Baixar PDF')}</span>
                  {isGeneratingPdf && pdfProgressStatus && (
                    <span className="text-[10px] text-cyan-300 font-mono font-normal">{pdfProgressStatus}</span>
                  )}
                </div>
              </button>

              {/* Botão 2: Copiar Minuta SEI (CAESB) ou Copiar Dados (Interno) */}
              {reportType === 'caesb' ? (
                <button 
                  onClick={() => { handleCopySeiMinuta(); setIsExportMenuOpen(false); }}
                  className="flex items-center gap-2.5 sm:gap-3 w-full px-3.5 sm:px-4 py-2.5 text-left hover:bg-slate-700 text-white font-semibold transition-colors"
                  title="Copiar texto da Minuta do Memorando com Minuta de Ofício para colar no SEI"
                >
                  <Copy size={16} className="text-amber-400 shrink-0" />
                  <span>{copiedMinuta ? 'MINUTA SEI COPIADA!' : 'Copiar Minuta SEI (Memorando)'}</span>
                </button>
              ) : (
                <button 
                  onClick={() => { handleCopySEI(); setIsExportMenuOpen(false); }}
                  className="flex items-center gap-2.5 sm:gap-3 w-full px-3.5 sm:px-4 py-2.5 text-left hover:bg-slate-700 text-white font-semibold transition-colors"
                  title="Copiar dados e gráficos formatados para SEI / Word"
                >
                  <Copy size={16} className="text-amber-400 shrink-0" />
                  <span>{copied ? 'DADOS COPIADOS!' : 'COPIAR DADOS'}</span>
                </button>
              )}

              {/* Botão 3: WhatsApp */}
              <button 
                onClick={() => { handleWhatsApp(); setIsExportMenuOpen(false); }}
                className="flex items-center gap-2.5 sm:gap-3 w-full px-3.5 sm:px-4 py-2.5 text-left hover:bg-slate-700 text-white font-semibold transition-colors"
              >
                <MessageCircle size={16} className="text-emerald-400 shrink-0" />
                <span>Compartilhar WhatsApp</span>
              </button>

              {/* Botão 4: Planilha CSV */}
              <button 
                onClick={() => { handleExportCSV(); setIsExportMenuOpen(false); }}
                className="flex items-center gap-2.5 sm:gap-3 w-full px-3.5 sm:px-4 py-2.5 text-left hover:bg-slate-700 text-white font-semibold transition-colors"
              >
                <Download size={16} className="text-blue-400 shrink-0" />
                <span>Exportar Planilha (CSV)</span>
              </button>

              {/* Botão 5: Autuação Automática SEI (Extensão Chrome / App Android M3) */}
              {isGestorOrAdmin && reportType === 'caesb' && (
                <>
                  <button 
                    onClick={() => { setIsExportMenuOpen(false); handleAutuarProcessoSei(); }}
                    disabled={isGeneratingPdf}
                    className="flex items-center gap-2.5 sm:gap-3 w-full px-3.5 sm:px-4 py-2.5 text-left bg-emerald-950/50 hover:bg-emerald-900/70 text-white font-bold transition-colors border-t border-emerald-500/40 mt-1 cursor-pointer disabled:opacity-50"
                    title={isNativeAndroidSeiApp ? 'Gerar PDF automaticamente e abrir na aba SEI DF do aplicativo' : 'Abrir painel da extensão Netuno SEI na aba do SEI DF com os hidrantes vinculados'}
                  >
                    <span className="shrink-0 text-base">🏛️</span>
                    <div className="flex flex-col">
                      <span className="text-emerald-300">Autuar Processo no SEI</span>
                      <span className="text-[10px] text-emerald-400/80 font-normal">
                        {isNativeAndroidSeiApp ? 'PDF Automático • Aba SEI Integrada' : 'Extensão Chrome / App Mobile'}
                      </span>
                    </div>
                  </button>

                  {!isNativeAndroidSeiApp && (
                    <button
                      onClick={() => { setIsExportMenuOpen(false); setShowSeiAppHelperModal(true); }}
                      className="flex items-center gap-2.5 sm:gap-3 w-full px-3.5 sm:px-4 py-2 text-left hover:bg-slate-700 text-cyan-300/90 hover:text-cyan-200 text-xs font-semibold transition-colors cursor-pointer"
                      title="Baixar o aplicativo Android dedicado Netuno SEI (.apk)"
                    >
                      <Smartphone size={15} className="text-cyan-400 shrink-0" />
                      <span>Baixar App Android (SEI Mobile)</span>
                    </button>
                  )}

                  {onBatchUpdateSeiProcess && (
                    <button
                      onClick={() => { setShowManageSeiModal(true); setIsExportMenuOpen(false); }}
                      className="flex items-center gap-2.5 sm:gap-3 w-full px-3.5 sm:px-4 py-2.5 text-left hover:bg-amber-950/50 text-amber-300 font-semibold transition-colors border-t border-slate-700/80 cursor-pointer"
                      title="Cadastrar ou editar número do Processo SEI nos hidrantes deste relatório"
                    >
                      <FileText size={16} className="text-amber-400 shrink-0" />
                      <span>Cadastrar processo SEI</span>
                    </button>
                  )}
                </>
              )}

            </div>
          )}
        </div>

        <button 
          onClick={scrollToTop} 
          className="p-3 bg-slate-700/80 backdrop-blur hover:bg-slate-600 text-white rounded-full shadow-[0_0_15px_rgba(0,0,0,0.3)] transition-all active:scale-95"
          title="Ir para o topo"
        >
          <ArrowUp size={20} />
        </button>
        <button 
          onClick={scrollToBottom} 
          className="p-3 bg-slate-700/80 backdrop-blur hover:bg-slate-600 text-white rounded-full shadow-[0_0_15px_rgba(0,0,0,0.3)] transition-all active:scale-95"
          title="Ir para o final"
        >
          <ArrowDown size={20} />
        </button>
      </div>

      {/* TOAST FLUTUANTE DE STATUS DE GERAÇÃO DO PDF */}
      {isGeneratingPdf && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-[200] bg-slate-900/95 border border-cyan-500/80 text-white px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-3 backdrop-blur animate-bounce-subtle pointer-events-none">
          <Loader2 size={18} className="text-cyan-400 animate-spin shrink-0" />
          <div className="flex flex-col text-xs">
            <span className="font-bold text-cyan-200">Gerando Relatório PDF Ultraleve</span>
            <span className="text-[11px] text-slate-300 font-mono">{pdfProgressStatus || 'Otimizando imagens...'}</span>
          </div>
        </div>
      )}

      {/* TOOLBAR SUPERIOR NO PRINT */}
      <div className={`flex justify-between items-center mb-4 pb-2 border-b border-slate-700 no-print px-2 lg:px-0 gap-3 ${isMaximized ? 'sticky top-0 z-[110] bg-slate-900/95 backdrop-blur-sm pt-3 pb-3 shadow-md' : 'flex-col lg:flex-row items-start lg:items-center'}`}>
        <div className="flex items-center justify-between w-full lg:w-auto gap-2">
          <h2 className="text-base sm:text-xl font-bold text-blue-400 flex items-center gap-2 drop-shadow-sm truncate">
            <FileSpreadsheet size={22} className="shrink-0" /> 
            <span>Relatórios de Vistoria</span>
            {isMaximized && (
              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-800 text-emerald-400 border border-slate-700 ml-2">
                {reportType === 'interno' ? (
                  <>
                    <ShieldHalf size={13} /> Relatório Geral (CBMDF)
                  </>
                ) : (
                  <>
                    <Building2 size={13} /> Relatório CAESB
                  </>
                )}
              </span>
            )}
          </h2>

          <div className="flex items-center gap-1.5 lg:hidden">
            <button 
              onClick={() => setIsMaximized(!isMaximized)} 
              className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-400 rounded-lg transition-colors border border-slate-600"
              title={isMaximized ? "Restaurar Janela" : "Maximizar Tela Cheia"}
            >
              {isMaximized ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
            </button>
            <button onClick={onClose} className="p-1.5 bg-slate-800 hover:bg-red-900/50 hover:text-red-400 text-slate-400 rounded-lg transition-colors border border-slate-600">
              <X size={18} />
            </button>
          </div>
        </div>
        
        {/* Seletor de Relatório: Ocultado em tela cheia para eliminar sobreposição */}
        {!isMaximized && (
          currentUser?.role !== 'vistoriador' ? (
            <div className="flex bg-slate-900/80 rounded-xl p-1 w-full lg:w-auto shadow-inner border border-slate-700/80">
              <button 
                onClick={() => {
                  setReportType('interno');
                  setIsExportMenuOpen(false);
                }}
                className={`flex-1 lg:flex-none flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-6 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all cursor-pointer ${reportType === 'interno' ? 'bg-emerald-600 text-white shadow-md' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <ShieldHalf size={15} /> Relatório Geral (CBMDF)
              </button>
              <button 
                onClick={() => {
                  setReportType('caesb');
                  setIsExportMenuOpen(false);
                }}
                className={`flex-1 lg:flex-none flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-6 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all cursor-pointer ${reportType === 'caesb' ? 'bg-emerald-600 text-white shadow-md' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <Building2 size={15} /> Relatório de Alterações (CAESB)
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 px-4 py-2 bg-emerald-950/80 border border-emerald-500/40 rounded-xl text-emerald-300 font-bold text-xs sm:text-sm shadow-md">
              <ShieldHalf size={16} /> Relatório Geral da Missão (CBMDF)
            </div>
          )
        )}

        {/* Controles Desktop */}
        <div className="hidden lg:flex items-center gap-2">
          <button 
            onClick={() => setIsMaximized(!isMaximized)} 
            className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-400 rounded-full transition-colors border border-slate-600"
            title={isMaximized ? "Restaurar Janela" : "Maximizar Tela Cheia"}
          >
            {isMaximized ? <Minimize2 size={22} /> : <Maximize2 size={22} />}
          </button>
          <button onClick={onClose} className="p-2 bg-slate-800 hover:bg-red-900/50 hover:text-red-400 text-slate-400 rounded-full transition-colors border border-slate-600">
            <X size={22} />
          </button>
        </div>
      </div>

      {/* ÁREA IMPRIMÍVEL (Relatório) */}
      <div className="w-full h-auto bg-slate-800/50 lg:bg-slate-800 rounded-xl p-3 sm:p-6 border border-slate-700 report-content print-bg-white print-text-black pb-24">
        
        {/* CABEÇALHO DO RELATÓRIO NA TELA */}
        <div className="text-center mb-6 sm:mb-8 border-b-2 border-slate-700 print-border-black pb-4">
          <div className="w-full text-center">
            <h1 className="text-lg sm:text-2xl font-bold text-slate-100 print-text-black uppercase tracking-wide">Corpo de Bombeiros Militar do Distrito Federal</h1>
            <div className="text-xs sm:text-sm font-bold text-slate-300 print-text-black uppercase tracking-wider mt-0.5">SEHUR / GPCIU</div>
            <h2 className="text-sm sm:text-base text-blue-400 print-text-black mt-0.5 uppercase font-bold">
              {currentMission
                ? (isPartialMission
                    ? `Relatório Parcial de Missão (${currentData.length}/${totalMissionPlanned} Vistoriados)`
                    : `Relatório Conclusivo de Missão (${currentData.length} Vistoriados)`)
                : 'Relatório de Vistoria de Hidrantes Urbanos'}
            </h2>
            <div className="mt-3 flex flex-col items-center gap-1 text-xs sm:text-sm text-slate-300 print-text-black">
              <span className="bg-slate-700/50 print-bg-transparent px-3 sm:px-4 py-1.5 rounded-full border border-slate-600 print-border-gray shadow-sm">
                <strong>Localidade / RAs:</strong> {rasPresentes || 'Todas as Cidades / DF Completo'}
              </span>
              {currentMission && (
                <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                  <span className="text-[11px] sm:text-xs text-slate-300 print-text-black font-semibold">
                    <strong>Missão:</strong> {currentMission.name}
                  </span>
                  {isPartialMission ? (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm print-bg-transparent print-text-black print-border">
                      ⚠️ Relatório Parcial ({currentData.length} de {totalMissionPlanned} hidrantes)
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-sm print-bg-transparent print-text-black print-border">
                      ✅ Missão Concluída (100%)
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* KPIs e GRÁFICOS */}
        {reportType === 'interno' ? (
          <div className="flex flex-col gap-5 sm:gap-6 mb-8">
            
            {/* Bloco de Totais e Indicador Geral */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 sm:gap-4 print-flex print-flex-row">
              {/* Bloco de Totais Numéricos */}
              <div className="md:col-span-8 grid grid-cols-3 gap-2 sm:gap-3">
                <div className="bg-slate-800 p-2.5 sm:p-4 rounded-xl border border-slate-700 print-border-gray print-bg-white flex flex-col justify-between shadow-sm">
                  <div className="text-slate-400 text-[10px] sm:text-xs font-bold uppercase tracking-wider mb-1 truncate">Total Vistoriado</div>
                  <div className="text-xl sm:text-3xl font-black text-white print-text-black">{total}</div>
                </div>
                <div className="bg-emerald-950/40 p-2.5 sm:p-4 rounded-xl border border-emerald-800/60 print-border-gray print-bg-white flex flex-col justify-between shadow-sm">
                  <div className="text-emerald-400 text-[10px] sm:text-xs font-bold uppercase tracking-wider mb-1 truncate">Operantes</div>
                  <div className="flex items-baseline justify-between gap-1 flex-wrap">
                    <span className="text-xl sm:text-3xl font-black text-emerald-400 print-text-black">{operantes}</span>
                    <span className="text-[10px] sm:text-xs font-bold text-emerald-300 bg-emerald-900/60 px-1.5 py-0.5 rounded border border-emerald-700/60">{operantesPercent}%</span>
                  </div>
                </div>
                <div className="bg-red-950/40 p-2.5 sm:p-4 rounded-xl border border-red-800/60 print-border-gray print-bg-white flex flex-col justify-between shadow-sm">
                  <div className="text-red-400 text-[10px] sm:text-xs font-bold uppercase tracking-wider mb-1 truncate">Inoperantes</div>
                  <div className="flex items-baseline justify-between gap-1 flex-wrap">
                    <span className="text-xl sm:text-3xl font-black text-red-500 print-text-black">{inoperantes}</span>
                    <span className="text-[10px] sm:text-xs font-bold text-red-300 bg-red-900/60 px-1.5 py-0.5 rounded border border-red-700/60">{inoperantesPercent}%</span>
                  </div>
                </div>
              </div>

              {/* Donut Geral de Operacionalidade */}
              <div className="md:col-span-4 bg-slate-800 p-3 sm:p-4 rounded-xl border border-slate-700 print-border-gray print-bg-white flex items-center justify-around shadow-sm page-break-inside-avoid">
                <div className="flex flex-col items-center">
                  <h3 className="text-[10px] sm:text-xs font-bold text-slate-300 print-text-black uppercase tracking-wider text-center mb-1.5">Operacionalidade Geral</h3>
                  <div className="relative w-20 h-20 sm:w-28 sm:h-28 rounded-full print-donut shadow-inner border-4 border-slate-900 print-border-white" style={{ background: `conic-gradient(#10b981 ${operantesPercent}%, #ef4444 ${operantesPercent}% 100%)` }}>
                    <div className="absolute inset-1.5 sm:inset-2 bg-slate-800 print-bg-white rounded-full flex flex-col items-center justify-center shadow-md">
                      <span className="text-base sm:text-xl font-black text-white print-text-black">{operantesPercent}%</span>
                      <span className="text-[8px] sm:text-[9px] text-slate-400 print-text-black font-bold uppercase">OK</span>
                    </div>
                  </div>
                </div>
                <div className="flex flex-col gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-semibold">
                  <div className="flex items-center gap-1.5 text-emerald-400 print-text-black">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block shrink-0"></span>
                    <span>{operantes} Operantes</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-red-400 print-text-black">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block shrink-0"></span>
                    <span>{inoperantes} Inoperantes</span>
                  </div>
                </div>
              </div>
            </div>

            {/* SEÇÃO MULTI-CIDADES: Comparativo de Operacionalidade por Cidade e Quebra de Problemas */}
            {isMultiCity ? (
              <div className="space-y-6">
                
                {/* 1. Gráfico de Barras Empilhadas por Cidade */}
                <div className="bg-slate-800 p-5 rounded-xl border border-slate-700 print-border-gray print-bg-white shadow-sm page-break-inside-avoid">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 mb-4 border-b border-slate-700 print-border-gray gap-2">
                    <div>
                      <h3 className="text-base font-bold text-slate-100 print-text-black uppercase tracking-wide">
                        📊 Comparativo de Operacionalidade por Cidade (RAs)
                      </h3>
                      <p className="text-xs text-slate-400 print-text-gray">
                        Cidades ordenadas por volume total de hidrantes cadastrados / vistoriados (ordem decrescente).
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-xs font-bold self-start sm:self-auto">
                      <span className="flex items-center gap-1 text-emerald-400 print-text-black">
                        <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500"></span> Operante
                      </span>
                      <span className="flex items-center gap-1 text-red-400 print-text-black">
                        <span className="w-2.5 h-2.5 rounded-sm bg-red-500"></span> Inoperante
                      </span>
                    </div>
                  </div>

                  <div className="space-y-3.5">
                    {cityOperabilityStats.map((c, idx) => (
                      <div key={idx} className="flex flex-col gap-1">
                        <div className="flex justify-between items-center text-xs font-medium">
                          <span className="text-slate-200 print-text-black font-bold text-sm">
                            {c.nome} <span className="text-slate-400 font-normal text-xs">({c.total} {c.total === 1 ? 'hidrante' : 'hidrantes'})</span>
                          </span>
                          <div className="flex items-center gap-2 text-xs">
                            <span className="text-emerald-400 print-text-black font-bold">🟢 {c.operantes} ({c.operantesPercent}%)</span>
                            <span className="text-slate-500">|</span>
                            <span className={`font-bold ${c.inoperantes > 0 ? 'text-red-400 print-text-black' : 'text-slate-400'}`}>
                              🔴 {c.inoperantes} ({c.inoperantesPercent}%)
                            </span>
                          </div>
                        </div>
                        {/* Barra Proporcional ao Volume da Cidade com Divisão Operante / Inoperante */}
                        <div className="w-full h-3 bg-slate-900/60 rounded-full overflow-hidden flex shadow-inner print-bg-gray border border-slate-700/50">
                          <div 
                            className="h-full rounded-full overflow-hidden flex transition-all duration-700"
                            style={{ width: `${Math.max(6, (c.total / maxCityTotal) * 100)}%` }}
                          >
                            <div 
                              className="bg-emerald-500 h-full transition-all duration-700 hover:brightness-110" 
                              style={{ width: `${c.operantesPercent}%` }}
                              title={`${c.nome}: ${c.operantes} operantes (${c.operantesPercent}%)`}
                            ></div>
                            <div 
                              className="bg-red-500 h-full transition-all duration-700 hover:brightness-110" 
                              style={{ width: `${c.inoperantesPercent}%` }}
                              title={`${c.nome}: ${c.inoperantes} inoperantes (${c.inoperantesPercent}%)`}
                            ></div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 2. Top Defeitos com Distribuição pelas Cidades com Maior Incidência */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 page-break-inside-avoid">
                  
                  <div className="lg:col-span-7 bg-slate-800 p-5 rounded-xl border border-slate-700 print-border-gray print-bg-white shadow-sm">
                    <h3 className="text-sm font-bold text-slate-100 print-text-black uppercase tracking-wider mb-4 border-b border-slate-700 print-border-gray pb-2">
                      ⚠️ Top Defeitos do DF e Cidades Mais Afetadas
                    </h3>
                    {topDefeitosComCidades.length > 0 ? (
                      <div className="space-y-4">
                        {topDefeitosComCidades.map((defeito, idx) => (
                          <div key={idx} className="flex flex-col gap-1.5">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between text-xs gap-1">
                              <span className="font-bold text-slate-200 print-text-black text-xs sm:text-sm break-words leading-tight" title={defeito.nome}>
                                {defeito.nome}
                              </span>
                              <span className="font-bold text-rose-400 print-text-black text-[11px] sm:text-xs shrink-0 whitespace-nowrap bg-rose-950/40 border border-rose-800/40 px-2 py-0.5 rounded">
                                {defeito.total} ocorr. ({defeito.percent.toFixed(1)}%)
                              </span>
                            </div>
                            
                            {/* Barra de Progresso Geral */}
                            <div className="w-full bg-slate-700 h-2.5 rounded-full overflow-hidden print-bg-gray">
                              <div 
                                className="bg-red-500 h-full print-bg-black transition-all duration-700" 
                                style={{ width: `${Math.max(4, defeito.barPercent)}%` }}
                              ></div>
                            </div>

                            {/* Cidades Líderes desse Defeito */}
                            {defeito.topCidades && defeito.topCidades.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                <span className="text-[10px] text-slate-400 uppercase font-semibold">Cidades c/ maior foco:</span>
                                {defeito.topCidades.map((tc, tcIdx) => (
                                  <span key={tcIdx} className="text-[11px] bg-slate-700/80 print-bg-gray text-slate-200 print-text-black px-2 py-0.5 rounded font-medium border border-slate-600">
                                    📍 <strong>{tc.cidade}</strong>: {tc.qtd}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-slate-500 text-center italic mt-4">Nenhum defeito registrado no período.</p>
                    )}
                  </div>

                  {/* Vistorias por Ano */}
                  <div className="lg:col-span-5 bg-slate-800 p-5 rounded-xl border border-slate-700 print-border-gray print-bg-white shadow-sm flex flex-col justify-start">
                    <h3 className="text-sm font-bold text-slate-100 print-text-black uppercase tracking-wider mb-4 border-b border-slate-700 print-border-gray pb-2">
                      📅 Distribuição Temporal (Vistorias por Ano)
                    </h3>
                    {yearStats.length > 0 ? (
                      <div className="space-y-3">
                        {yearStats.map((y, idx) => (
                          <div key={idx} className="flex flex-col gap-1">
                            <div className="flex justify-between text-xs text-slate-300 print-text-black">
                              <span className="font-bold text-sm">{y.nome}</span>
                              <span className="font-black text-emerald-400 print-text-black">{y.count} vistorias</span>
                            </div>
                            <div className="w-full bg-slate-700 h-2 rounded-full overflow-hidden print-bg-gray">
                              <div className="bg-emerald-500 h-full print-bg-black transition-all duration-1000" style={{ width: `${y.percent}%` }}></div>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-slate-500 text-center italic mt-4">Sem histórico temporal.</p>
                    )}
                  </div>

                </div>

              </div>
            ) : (
              /* MODO CIDADE ÚNICA */
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 page-break-inside-avoid">
                {/* Top Defeitos */}
                <div className="bg-slate-800 p-5 rounded-xl border border-slate-700 print-border-gray print-bg-white shadow-sm">
                  <h3 className="text-sm font-bold text-slate-200 print-text-black uppercase tracking-wider mb-4 border-b border-slate-700 print-border-gray pb-2">Top Defeitos Registrados</h3>
                  {topDefeitos.length > 0 ? (
                    <div className="space-y-3.5">
                      {topDefeitos.map((defeito, idx) => (
                        <div key={idx} className="flex flex-col gap-1">
                          <div className="flex justify-between items-center text-xs text-slate-300 print-text-black gap-2">
                            <span className="truncate font-medium" title={defeito.nome}>{defeito.nome}</span>
                            <span className="font-bold text-rose-400 bg-rose-950/40 border border-rose-800/40 px-2 py-0.5 rounded text-[11px] shrink-0">{defeito.count} ocorr. ({defeito.percent.toFixed(1)}%)</span>
                          </div>
                          <div className="w-full bg-slate-700 h-2.5 rounded-full overflow-hidden print-bg-gray">
                            <div 
                              className="bg-red-500 h-full print-bg-black transition-all duration-700" 
                              style={{ width: `${Math.max(4, defeito.barPercent)}%` }}
                            ></div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500 text-center italic mt-4">Nenhum defeito registrado.</p>
                  )}
                </div>

                {/* Vistorias por Ano */}
                <div className="bg-slate-800 p-5 rounded-xl border border-slate-700 print-border-gray print-bg-white shadow-sm">
                  <h3 className="text-sm font-bold text-slate-200 print-text-black uppercase tracking-wider mb-4 border-b border-slate-700 print-border-gray pb-2">Vistorias por Ano</h3>
                  {yearStats.length > 0 ? (
                    <div className="space-y-3.5">
                      {yearStats.map((y, idx) => (
                        <div key={idx} className="flex flex-col gap-1">
                          <div className="flex justify-between text-xs text-slate-300 print-text-black">
                            <span className="font-medium">{y.nome}</span>
                            <span className="font-bold">{y.count} vist.</span>
                          </div>
                          <div className="w-full bg-slate-700 h-2 rounded-full overflow-hidden print-bg-gray">
                            <div className="bg-emerald-500 h-full print-bg-black transition-all duration-1000" style={{ width: `${y.percent}%` }}></div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500 text-center italic mt-4">Sem histórico temporal.</p>
                  )}
                </div>
              </div>
            )}

          </div>
        ) : (
          /* CAESB KPIs e GRÁFICOS (MODO MULTI-CIDADE E CIDADE ÚNICA) */
          <div className="space-y-6 mb-6 page-break-inside-avoid">
            
            {/* Bloco de Totais de Reparo CAESB */}
            <div className="bg-red-950/30 p-5 rounded-xl border border-red-800/60 print-border-gray print-bg-white flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
              <div className="flex items-center gap-4">
                <div className="text-5xl font-black text-red-500 print-text-black drop-shadow-md">{total}</div>
                <div>
                  <div className="text-slate-100 text-sm sm:text-base font-extrabold uppercase">Total de Hidrantes para Reparo</div>
                  <div className="text-xs text-slate-400">Encaminhamento para manutenção preventiva e corretiva CAESB</div>
                </div>
              </div>
              {isMultiCity && (
                <div className="text-xs font-bold text-amber-400 bg-amber-950/40 px-3.5 py-2 rounded-lg border border-amber-800/50">
                  📍 {cityOperabilityStats.filter(c => c.total > 0).length} cidades com demanda de reparo
                </div>
              )}
            </div>

            {/* Se for multi-cidade, exibe a Demanda de Manutenção por Cidade em Barras Horizontais Idêntico ao Relatório Geral */}
            {isMultiCity && (
              <div className="bg-slate-800 p-5 rounded-xl border border-slate-700 print-border-gray print-bg-white shadow-sm page-break-inside-avoid">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 mb-4 border-b border-slate-700 print-border-gray gap-2">
                  <div>
                    <h3 className="text-base font-bold text-slate-100 print-text-black uppercase tracking-wide">
                      🏢 Demanda de Manutenção por Cidade (Ranking CAESB)
                    </h3>
                    <p className="text-xs text-slate-400 print-text-gray">
                      Cidades ordenadas por volume de hidrantes que necessitam de intervenção ou reparo (ordem decrescente).
                    </p>
                  </div>
                  <div className="text-xs font-bold text-slate-400 self-start sm:self-auto">
                    Total CAESB: <span className="text-amber-400 font-black">{total} reparos</span>
                  </div>
                </div>

                <div className="space-y-3.5">
                  {cityOperabilityStats.filter(c => c.total > 0).map((c, idx) => {
                    const percentDF = total > 0 ? ((c.total / total) * 100).toFixed(1) : '0.0';
                    return (
                      <div key={idx} className="flex flex-col gap-1">
                        <div className="flex justify-between items-center text-xs font-medium">
                          <span className="text-slate-200 print-text-black font-bold text-sm">
                            {c.nome} <span className="text-slate-400 font-normal text-xs">({c.total} hidrantes para reparo)</span>
                          </span>
                          <div className="flex items-center gap-2 text-xs">
                            <span className="text-amber-400 print-text-black font-black">
                              🛠️ {c.total} reparos ({percentDF}% do DF)
                            </span>
                          </div>
                        </div>
                        {/* Barra Proporcional ao Volume de Reparos da Cidade */}
                        <div className="w-full h-3 bg-slate-900/60 rounded-full overflow-hidden flex shadow-inner print-bg-gray border border-slate-700/50">
                          <div 
                            className="h-full rounded-full overflow-hidden flex transition-all duration-700"
                            style={{ width: `${Math.max(6, (c.total / maxCityTotal) * 100)}%` }}
                          >
                            <div 
                              className="bg-amber-500 h-full transition-all duration-700 hover:brightness-110 w-full rounded-full" 
                              title={`${c.nome}: ${c.total} reparos (${percentDF}% do DF)`}
                            ></div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            
            {/* Principais Defeitos CAESB com Foco Regional */}
            <div className="bg-slate-800 p-5 rounded-xl border border-slate-700 print-border-gray print-bg-white shadow-sm">
              <h3 className="text-sm font-bold text-slate-100 print-text-black uppercase tracking-wider mb-4 border-b border-slate-700 print-border-gray pb-2">
                🛠️ Principais Tipos de Defeitos para Intervenção CAESB {isMultiCity && 'e Cidades com Maior Volume'}
              </h3>
              {topDefeitosComCidades.length > 0 ? (
                <div className="space-y-4">
                  {topDefeitosComCidades.map((defeito, idx) => (
                    <div key={idx} className="flex flex-col gap-1.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between text-xs gap-1">
                        <span className="font-bold text-slate-200 print-text-black text-xs sm:text-sm break-words leading-tight" title={defeito.nome}>
                          {defeito.nome}
                        </span>
                        <span className="font-bold text-rose-400 print-text-black text-[11px] sm:text-xs shrink-0 whitespace-nowrap bg-rose-950/40 border border-rose-800/40 px-2 py-0.5 rounded">
                          {defeito.total} ocorr. ({defeito.percent.toFixed(1)}%)
                        </span>
                      </div>
                      
                      <div className="w-full bg-slate-700 h-2.5 rounded-full overflow-hidden print-bg-gray">
                        <div 
                          className="bg-rose-500 h-full print-bg-black transition-all duration-700" 
                          style={{ width: `${Math.max(4, defeito.barPercent)}%` }}
                        ></div>
                      </div>

                      {/* Cidades onde a CAESB deve priorizar peças e equipes */}
                      {isMultiCity && defeito.topCidades && defeito.topCidades.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="text-[10px] text-slate-400 uppercase font-semibold">Priorizar em:</span>
                          {defeito.topCidades.map((tc, tcIdx) => (
                            <span key={tcIdx} className="text-[11px] bg-slate-700/80 print-bg-gray text-slate-200 print-text-black px-2 py-0.5 rounded font-medium border border-slate-600">
                              📍 <strong>{tc.cidade}</strong>: {tc.qtd}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-500 italic mt-4">Nenhum defeito de manutenção registrado.</p>
              )}
            </div>

          </div>
        )}

        {/* TABELA CONSOLIDADA */}
        <div className="page-break-inside-avoid w-full">
          <h3 className="text-lg font-bold text-slate-200 mb-4 print-text-black border-b border-slate-700 print-border-gray pb-2 flex items-center gap-2">
            {reportType === 'interno' ? 'Relação Geral de Hidrantes' : 'Lista de Hidrantes com Problemas'}
          </h3>
          <div className="w-full border border-slate-700/80 rounded-xl shadow-md overflow-hidden bg-slate-900/50 print-bg-white print-border-black">
            <table className="w-full text-left text-xs sm:text-sm text-slate-300 print-text-black print-table border-collapse">
              <thead className="text-xs text-slate-400 uppercase bg-slate-800/90 border-b border-slate-700 print-bg-gray print-text-black">
                {reportType === 'interno' ? (
                  <tr>
                    <th className="px-3 py-3 w-28 sm:w-36 print-border">CÓDIGO / DATA</th>
                    <th className="px-3 py-3 min-w-[160px] print-border">ENDEREÇO E REF.</th>
                    <th className="px-3 py-3 w-28 sm:w-36 print-border">VISTORIADOR</th>
                    <th className="px-3 py-3 min-w-[200px] print-border">SITUAÇÃO / PROBLEMAS / OBS.</th>
                    <th className="px-3 py-3 w-16 text-center print-border">LOCAL</th>
                  </tr>
                ) : (
                  <tr>
                    <th className="px-3 py-3 w-28 sm:w-36 print-border">CÓDIGO / DATA</th>
                    <th className="px-3 py-3 min-w-[200px] print-border">ENDEREÇO E REF.</th>
                    <th className="px-3 py-3 min-w-[240px] print-border">PROBLEMAS / OBSERVAÇÕES</th>
                    <th className="px-3 py-3 w-16 text-center print-border">LOCAL</th>
                  </tr>
                )}
              </thead>
              <tbody className="divide-y divide-slate-700/60 print-divide-gray bg-slate-900/30 print-bg-transparent">
                {currentData.map((h, i) => {
                  const code = h.nomHidrante || h.codHidrante;
                  const dataVis = formatDateOnly(h.datHoraUltimaVistoria || h.datHoraVistoria);
                  const end = fixEncoding(h.dscEndereco) || h.dscLocalidade || '-';
                  const ref = h.dscPontoReferencia ? fixEncoding(h.dscPontoReferencia) : '';
                  const prob = h.problemasHidrante ? sanitizeProblem(h.problemasHidrante) : (!h.flgAtivo ? 'INOPERANTE' : '');
                  const obs = h.dscObservacao || h.observacoes || h.obsVistoria || '';

                  return (
                    <tr key={h.codHidrante || h.nomHidrante || h._internalId || i} className="hover:bg-slate-800/60 transition-colors print-row-avoid">
                      {/* Código, Data e GPS na Mesma Célula */}
                      <td className="px-3 py-2.5 font-medium text-slate-100 print-text-black print-border align-top">
                        <div className="font-bold text-sm text-slate-100 print-text-black font-mono">{code}</div>
                        <div className="text-[11px] text-slate-400 print-text-black font-normal mt-0.5">{dataVis}</div>
                        {h.numLatitude && h.numLongitude && (
                          <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                            GPS: {Number(h.numLatitude).toFixed(6)}, {Number(h.numLongitude).toFixed(6)}
                          </div>
                        )}
                      </td>

                      {/* Endereço e Referência na Mesma Célula */}
                      <td className="px-3 py-2.5 text-slate-300 print-text-black print-border align-top">
                        <div className="font-medium text-xs sm:text-sm text-slate-200 print-text-black leading-tight">{end}</div>
                        {ref && (
                          <div className="text-[11px] text-slate-400 print-text-black italic mt-0.5">Ref: {ref}</div>
                        )}
                      </td>
                      
                      {reportType === 'interno' ? (
                        <>
                          {/* Vistoriador */}
                          <td className="px-3 py-2.5 text-xs text-emerald-300 print-text-black font-bold print-border align-top whitespace-nowrap">
                            {h.vistoriadorNome || '-'}
                          </td>

                          {/* Situação, Problemas e Observações Fundidos na Mesma Célula com Quebra de Linha */}
                          <td className="px-3 py-2.5 text-xs print-border align-top">
                            <div className="flex items-center gap-1.5 mb-1">
                              <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-black tracking-wide ${
                                h.flgAtivo 
                                  ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-500/40 print-bg-transparent print-text-black' 
                                  : 'bg-red-950/80 text-red-300 border border-red-500/40 print-bg-transparent print-text-black'
                              }`}>
                                {h.flgAtivo ? '● OPERANTE' : '● INOPERANTE'}
                              </span>
                            </div>

                            {prob && (
                              <div className="text-red-300 print-text-black font-semibold text-[11px] leading-tight mt-1">
                                {prob}
                              </div>
                            )}

                            {obs && (
                              <div className="text-slate-400 print-text-black text-[11px] italic bg-slate-950/50 print-bg-transparent p-1 rounded border border-slate-800 print-border-0 mt-1">
                                <span className="font-semibold text-slate-300 print-text-black not-italic">Obs: </span>
                                {obs}
                              </div>
                            )}
                          </td>
                        </>
                      ) : (
                        <>
                          {/* CAESB: Problemas e Observações + Destaque de Reincidência SEI */}
                          <td className="px-3 py-2.5 text-xs font-bold text-red-400 print-text-black print-border align-top">
                            <div className="leading-tight">
                              {prob || 'INOPERANTE (Necessita Manutenção)'}
                            </div>
                            {obs && (
                              <div className="mt-1 text-[11px] font-normal text-slate-300 print-text-black italic bg-slate-950/50 print-bg-transparent p-1 rounded border border-slate-800 print-border-0">
                                <span className="font-semibold text-slate-400 print-text-black not-italic">Obs: </span>
                                {obs}
                              </div>
                            )}
                            {(() => {
                              const seiInfo = getHydrantSeiRecurrence(h);
                              return (
                                <>
                                  {seiInfo.hasSei && seiInfo.isSameProblem && (
                                    <div className="mt-1.5 p-2 rounded-lg bg-amber-950/80 border border-amber-400/70 border-l-4 border-l-amber-400 text-amber-200 print-bg-transparent print-text-black text-[11px] font-bold leading-snug">
                                      <div>⚠️ JÁ REGISTRADO NO PROCESSO SEI Nº <span className="font-mono text-white print-text-black">{seiInfo.processoSei}</span></div>
                                      <div className="text-[10px] font-normal text-amber-300/90 print-text-black mt-0.5">
                                        Hidrante reincidente: já encaminhado anteriormente pelo mesmo problema.
                                      </div>
                                    </div>
                                  )}
                                  {seiInfo.hasSei && !seiInfo.isSameProblem && (
                                    <div className="mt-1 text-[10px] font-normal text-slate-400 print-text-black">
                                      🏛️ Processo SEI anterior: <span className="font-mono font-semibold">{seiInfo.processoSei}</span>
                                    </div>
                                  )}
                                </>
                              );
                            })()}
                          </td>
                        </>
                      )}
                      
                      {/* Localização Waze */}
                      <td className="px-2 py-2.5 text-center print-border align-middle">
                        <a href={`https://waze.com/ul?ll=${h.numLatitude},${h.numLongitude}&navigate=yes`} target="_blank" rel="noreferrer" className="inline-block bg-blue-600/20 text-blue-400 hover:bg-blue-600 hover:text-white px-2.5 py-1 rounded text-xs font-bold transition-all whitespace-nowrap">
                          Waze
                        </a>
                      </td>
                    </tr>
                  );
                })}
                {currentData.length === 0 && (
                  <tr>
                    <td colSpan={reportType === 'interno' ? 5 : 4} className="px-4 py-12 text-center text-slate-500 print-border text-base font-bold">
                      Nenhum hidrante correspondente aos filtros.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* ANEXO FOTOGRÁFICO DE EVIDÊNCIAS (CAESB / LAUDO) */}
        {(() => {
          const hidrantesComFotos = currentData.map(h => ({
            ...h,
            extractedPhotos: extractPhotos(h)
          })).filter(item => item.extractedPhotos.length > 0);

          if (hidrantesComFotos.length === 0) return null;

          const totalFotos = hidrantesComFotos.reduce((acc, h) => acc + h.extractedPhotos.length, 0);

          return (
            <div className="mt-12 pt-8 border-t border-slate-700 print-border-gray print-page-break-before">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-2 mb-6 border-b border-slate-700 print-border-gray pb-3">
                <h3 className="text-xl font-bold text-slate-100 print-text-black uppercase flex items-center gap-2">
                  📷 Anexo Fotográfico - Evidências das Vistorias
                </h3>
                <span className="text-xs font-bold text-emerald-400 bg-emerald-950/60 border border-emerald-800/60 px-3 py-1 rounded-full print-border-gray print-text-black">
                  {totalFotos} {totalFotos === 1 ? 'registro fotográfico' : 'registros fotográficos'}
                </span>
              </div>

              <div className="flex flex-col gap-6">
                {hidrantesComFotos.map((h, i) => {
                  const cod = h.nomHidrante || h.codHidrante;
                  const dataVis = formatDateOnly(h.datHoraUltimaVistoria || h.datHoraVistoria);
                  const isOp = Boolean(h.flgAtivo);
                  const defeito = h.problemasHidrante ? sanitizeProblem(h.problemasHidrante) : (!isOp ? 'Inoperante (necessita manutenção)' : 'Sem alteração');
                  const pCount = h.extractedPhotos.length;

                  let galleryCols = 'grid-cols-1';
                  let imgHeight = 'h-64 sm:h-80 max-w-xl mx-auto';
                  let imgFit = 'object-contain';
                  if (pCount === 2) {
                    galleryCols = 'grid-cols-1 sm:grid-cols-2';
                    imgHeight = 'h-56 sm:h-64 w-full';
                    imgFit = 'object-cover';
                  } else if (pCount === 3) {
                    galleryCols = 'grid-cols-1 sm:grid-cols-3';
                    imgHeight = 'h-48 sm:h-56 w-full';
                    imgFit = 'object-cover';
                  } else if (pCount === 4) {
                    galleryCols = 'grid-cols-2';
                    imgHeight = 'h-48 sm:h-56 w-full';
                    imgFit = 'object-cover';
                  } else if (pCount === 5 || pCount === 6) {
                    galleryCols = 'grid-cols-2 sm:grid-cols-3';
                    imgHeight = 'h-44 sm:h-52 w-full';
                    imgFit = 'object-cover';
                  } else if (pCount > 6) {
                    galleryCols = 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4';
                    imgHeight = 'h-36 sm:h-44 w-full';
                    imgFit = 'object-cover';
                  }
                  
                  return (
                    <div key={`foto-${cod || i}`} className="bg-slate-800/80 p-5 rounded-xl border border-slate-700 print-border-gray print-bg-white page-break-inside-avoid shadow-lg flex flex-col justify-between w-full">
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700 print-border-gray pb-3 mb-3">
                          <div className="flex items-center gap-2">
                            <span className="font-black text-slate-100 print-text-black text-lg">
                              {cod}
                            </span>
                            <span className="text-xs font-bold text-slate-300 print-text-black bg-slate-900/80 px-2.5 py-0.5 rounded border border-slate-700">
                              {h.dscLocalidade || 'DF'} • {dataVis}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-300 bg-slate-700/60 px-2.5 py-0.5 rounded-full border border-slate-600">
                              📷 {pCount} {pCount === 1 ? 'foto' : 'fotos'}
                            </span>
                            <span className={`text-xs font-black px-2.5 py-0.5 rounded-md ${isOp ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-700' : 'bg-rose-950/80 text-rose-300 border border-rose-700'}`}>
                              {isOp ? 'OPERANTE' : 'INOPERANTE'}
                            </span>
                          </div>
                        </div>
                        
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs mb-3">
                          <div>
                            <p className="text-slate-200 print-text-black truncate" title={h.dscEndereco}>
                              📍 <strong>{h.dscEndereco || 'Endereço não informado'}</strong>
                            </p>
                            {h.dscPontoReferencia && (
                              <p className="text-[11px] text-slate-400 italic">
                                Ref: {h.dscPontoReferencia}
                              </p>
                            )}
                          </div>
                          {h.numLatitude && h.numLongitude && (
                            <p className="text-xs text-slate-300 font-mono sm:text-right">
                              🌐 GPS: {Number(h.numLatitude).toFixed(6)}, {Number(h.numLongitude).toFixed(6)}
                            </p>
                          )}
                        </div>

                        <div className={`text-xs font-semibold p-2.5 rounded-lg mb-4 border-l-4 ${isOp ? 'bg-emerald-950/30 text-emerald-300 border-emerald-500' : 'bg-rose-950/30 text-rose-300 border-rose-500'}`}>
                          ⚠️ <strong>{isOp ? 'Condição Operacional:' : 'Inconformidades / Defeitos:'}</strong> {defeito}
                        </div>
                      </div>

                      {/* Galeria de Fotos Adaptativa */}
                      <div className={`grid gap-3 bg-black/60 print-bg-transparent p-3 rounded-lg border border-slate-700/80 ${galleryCols}`}>
                        {h.extractedPhotos.map((fotoSrc, pIdx) => (
                          <div key={pIdx} className={`overflow-hidden rounded-md group relative bg-slate-950 flex items-center justify-center border border-slate-700/60 ${pCount === 1 ? 'max-w-xl mx-auto w-full' : ''}`}>
                            <img 
                              src={fotoSrc} 
                              alt={`Registro ${pIdx + 1} do hidrante ${cod}`} 
                              className={`w-full ${imgHeight} ${imgFit} rounded shadow-inner group-hover:scale-105 transition-transform duration-300 cursor-pointer`}
                              onClick={() => {
                                const w = window.open('');
                                w?.document.write(`<title>Foto ${pIdx + 1} - ${cod}</title><body style="margin:0;background:#111;display:flex;align-items:center;justify-content:center;height:100vh;"><img src="${fotoSrc}" style="max-width:95%;max-height:95%;border-radius:8px;box-shadow:0 0 20px rgba(0,0,0,0.8);" /></body>`);
                              }}
                            />
                            {pCount > 1 && (
                              <span className="absolute bottom-1.5 right-1.5 bg-black/80 text-white text-[10px] font-bold px-2 py-0.5 rounded border border-white/20 pointer-events-none">
                                {pIdx + 1}/{pCount}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* RODAPÉ DO DOCUMENTO DE RELATÓRIO - IDENTIFICAÇÃO INSTITUCIONAL SEM LINHA DE CANETA */}
        <div className="mt-16 pt-4 flex flex-col items-center justify-center text-sm text-slate-400 print-text-black page-break-inside-avoid">
          <p className="font-bold text-center text-xs sm:text-sm text-slate-200 print-text-black uppercase tracking-wide">
            {currentUser?.nome ? `${currentUser.nome}` : 'Equipe CBMDF'}
          </p>
          <p className="text-xs text-slate-300 print-text-black mt-0.5">
            {(currentUser?.role === 'admin' || currentUser?.role === 'gestor') ? 'Gestor de Hidrante' : 'Vistoriador Operacional'}
            {currentUser?.matricula ? ` • Matrícula: ${currentUser.matricula}` : ''}
          </p>
          <p className="text-xs font-semibold text-slate-400 print-text-gray mt-1">
            SEHUR / GPCIU • CBMDF
          </p>
          <div className="mt-6 pt-3 border-t border-slate-700/50 print-border-gray w-full max-w-xl flex flex-col items-center gap-1 text-[11px] text-slate-500 font-mono text-center">
            <p>Gerado em: {new Date().toLocaleString('pt-BR')}</p>
            <p className="font-semibold text-slate-400 print-text-black">
              Controle / Hash: {reportType === 'caesb' ? `NETUNO-CAESB-${docHash}` : `NETUNO-DF-${docHash}`} • Emitido eletronicamente via Sistema NETUNO • CBMDF
            </p>
          </div>
        </div>

      </div>
    </div>
  );
};

export default MissionReportPanel;
