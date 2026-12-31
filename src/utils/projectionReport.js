import { CELL_KM2, clusterNetworkGaps, isImmediateNetwork, pctCovered, PRIORITY_LEVELS } from './projectionCoverage';
import { calculateDistanceMeters } from './geoUtils';
import { executePrintHtml, generateDocHash } from './officialPrintUtils';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const int = (n) => Math.round(n || 0).toLocaleString('pt-BR');
const dec = (n, d = 2) => Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const km2 = (cells) => dec(cells * CELL_KM2);
const MIN_GAP_POP = 50;

function nearestLocality(sectors, gap) {
  let best = null;
  let bestD = 1800;
  for (const s of sectors || []) {
    if (s.ra !== gap.ra || !s.center) continue;
    const d = calculateDistanceMeters(gap.lat, gap.lng, s.center[0], s.center[1]);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best?.refName || gap.ra;
}

const projectionRows = (list, gainById, networkById) => list.map((p) => {
  const gain = gainById.get(p.id) || { cells: 0, pop: 0 };
  return `<tr>
    <td style="white-space:nowrap"><strong>${esc(p.code)}</strong><br>${esc(p.priority)}</td>
    <td>${esc(p.ra)}</td>
    <td>${esc(p.address)}<br><span class="muted">${esc(p.reference)}${p.nearVrp ? ' • VRP a até 120 m: validar pressão' : ''}</span>${p.origin !== 'AUTO_NBR12218' ? `<br><span class="muted">Ajustada pelo gestor. ${esc(p.notes)}</span>` : ''}</td>
    <td class="n">${Number(p.lat).toFixed(6)}<br>${Number(p.lng).toFixed(6)}</td>
    <td class="n">${int(p.normativeRadius)} m</td>
    <td class="n">${int(p.pipeDiameter)}<br><span class="muted">${esc(p.pipeMaterial)}</span></td>
    <td>${esc(networkById?.get(p.id)?.text || 'Não conferida')}</td>
    <td class="n">${km2(gain.cells)}</td>
    <td class="n">${int(gain.pop)}</td>
  </tr>`;
}).join('');

const projectionTable = (list, gainById, networkById) => (list.length ? `<table>
  <thead><tr><th>Código</th><th>RA</th><th>Local sugerido e referência</th><th class="n">Coordenadas</th><th class="n">Raio</th><th class="n">DN (mm)</th><th>Há rede de distribuição?</th><th class="n">Área (km²)</th><th class="n">Pop.</th></tr></thead>
  <tbody>${projectionRows(list, gainById, networkById)}</tbody></table>` : '<p>Nenhuma projeção nesta categoria.</p>');

/**
 * Relatório de projeções para o Comando e a CAESB. Recebe o resultado vivo de analyzeCoverage,
 * então sempre reflete as projeções criadas, movidas, excluídas ou convertidas até o momento.
 */
export function printProjectionReport({ analysis, projections, mesh, rules, sectors, ra, levels, networkById }) {
  const inScope = (name) => !ra || name === ra;
  const list = projections.filter((p) => inScope(p.ra));
  const immediate = list.filter(isImmediateNetwork);
  const reinforcement = list.filter((p) => !isImmediateNetwork(p));
  const stats = ra ? analysis.byRa.get(ra) : analysis.total;
  const gaps = clusterNetworkGaps({ mesh, rules, state: analysis.state }).filter((g) => inScope(g.ra));
  const mainGaps = gaps.filter((g) => g.pop >= MIN_GAP_POP);
  const minorGaps = gaps.filter((g) => g.pop < MIN_GAP_POP);
  const sum = (arr, k) => arr.reduce((t, g) => t + g[k], 0);
  const countNetwork = (status) => int(list.filter((p) => networkById.get(p.id).status === status).length);
  const popPct = (uncovered) => dec(stats.pop ? (100 * (stats.pop - uncovered)) / stats.pop : 100, 1);
  const now = new Date().toLocaleString('pt-BR');
  const scope = ra || 'Distrito Federal';
  const raRows = [...analysis.byRa]
    .filter(([name, s]) => inScope(name) && s.uncovBefore > 0)
    .sort((a, b) => b[1].popUncovBefore - a[1].popUncovBefore)
    .map(([name, s]) => `<tr><td><strong>${esc(name)}</strong></td><td class="n">${dec(pctCovered(s, 'before'), 1)}%</td><td class="n">${dec(pctCovered(s, 'after'), 1)}%</td><td class="n">${int(s.popUncovBefore)}</td><td class="n">${int(s.popUncovAfter)}</td><td class="n">${s.immediate}</td><td class="n">${s.reinforcement}</td><td class="n">${km2(s.noNetCells)}</td></tr>`)
    .join('');
  const gapRows = mainGaps.map((g) => `<tr><td>${esc(g.ra)}</td><td>${esc(nearestLocality(sectors, g))}</td><td class="n">${g.lat.toFixed(5)}<br>${g.lng.toFixed(5)}</td><td class="n">${km2(g.cells)}</td><td class="n">${int(g.pop)}</td><td>${g.thinPct >= 50 ? 'Ampliar diâmetro da rede existente' : 'Estender rede'}${g.thinPct > 0 && g.thinPct < 100 ? ` <span class="muted">(${g.thinPct}% da área com rede fina)</span>` : ''}</td></tr>`).join('');

  const title = `Projecao_Novos_Hidrantes_${scope.replace(/[^\p{L}\p{N}]+/gu, '_')}`;
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8" /><title>${esc(title)}</title><style>
    @page { size: A4 portrait; margin: 13mm 11mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 10px; line-height: 1.4; margin: 0; }
    h1 { font-size: 14px; margin: 0; text-transform: uppercase; }
    h2 { font-size: 11.5px; margin: 14px 0 5px; border-left: 3.5px solid #a21caf; padding-left: 7px; break-after: avoid; }
    .head { border-bottom: 2px solid #0f172a; padding-bottom: 7px; margin-bottom: 10px; }
    .muted { color: #475569; font-size: 8.5px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 7px; margin: 8px 0; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 5px; padding: 6px 8px; }
    .kpi b { display: block; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: 9px; }
    th, td { border: 1px solid #cbd5e1; padding: 3px 5px; text-align: left; vertical-align: top; }
    th { background: #e2e8f0; font-size: 8px; text-transform: uppercase; }
    .n { text-align: right; white-space: nowrap; }
    tr { break-inside: avoid; }
    thead { display: table-header-group; }
  </style></head><body>
  <div class="head"><h1>CBMDF • Projeção de novos hidrantes — ${esc(scope)}</h1>
    <div class="muted">Estudo preliminar conforme ABNT NBR 12218 • Emissão: ${now} • Controle: ${generateDocHash(JSON.stringify(list.map((p) => [p.id, p.lat, p.lng, p.pipeDiameter])))}</div></div>
  <div class="kpis">
    <div class="kpi">Área urbana coberta<b>${dec(pctCovered(stats, 'before'), 1)}% → ${dec(pctCovered(stats, 'after'), 1)}%</b></div>
    <div class="kpi">População coberta<b>${popPct(stats.popUncovBefore)}% → ${popPct(stats.popUncovAfter)}%</b></div>
    <div class="kpi">Instalação imediata (DN ≥ 150)<b>${int(immediate.length)}</b></div>
    <div class="kpi">Exige reforço de rede (DN 76–149)<b>${int(reinforcement.length)}</b></div>
  </div>
  <h2>1. Critérios</h2>
  <p>Raio em linha reta de 300 m em hospitais, escolas, shoppings, presídios, museus, depósitos, indústrias e áreas verticais; 600 m em áreas adensadas; 800 m em áreas horizontais. São considerados na cobertura atual os hidrantes operantes, os inoperantes e os pontos do Atlas CAESB ainda não cadastrados, porque podem ser recuperados sem nova instalação. Os locais foram escolhidos sobre rede CAESB com DN acima de 75 mm, com via de acesso e preferência por esquinas e pontos conhecidos.</p>
  <p><strong>Limites:</strong> a população é uma estimativa, distribuída pelas edificações a partir do censo por setor e por RA. Diâmetro, pressão, vazão e posição exata precisam de confirmação da CAESB e de vistoria no local antes da instalação.</p>
  <p><strong>Rede de distribuição:</strong> ${networkById ? `das ${int(list.length)} projeções, ${countNetwork('sim')} têm rede de distribuição com DN acima de 75 mm a até 30 m, ${countNetwork('validar')} têm só adutora, subadutora ou trecho de descarga por perto e precisam de validação da CAESB, e ${countNetwork('nao')} não têm rede acima de 75 mm nessa distância.` : 'não foi possível conferir a rede da CAESB nesta emissão.'}</p>
  <p><strong>Níveis de prioridade incluídos neste estudo:</strong> ${PRIORITY_LEVELS.filter((l) => levels.includes(l.id)).map((l) => `${l.id} (${l.rule})`).join(', ') || 'nenhum'}. O nível é dado pelos moradores hoje descobertos que a projeção passa a proteger, calculado sobre o conjunto completo de projeções. Os totais "com projeções" consideram somente os níveis incluídos.</p>
  <h2>2. Resumo por região administrativa</h2>
  <table><thead><tr><th>RA</th><th class="n">Área cob. hoje</th><th class="n">Com projeções</th><th class="n">Pop. descoberta hoje</th><th class="n">Com projeções</th><th class="n">DN ≥ 150</th><th class="n">DN 76–149</th><th class="n">Sem rede (km²)</th></tr></thead><tbody>${raRows}</tbody></table>
  <h2>3. Instalação imediata — rede com DN de 150 mm ou mais (${int(immediate.length)})</h2>
  ${projectionTable(immediate, analysis.gainById, networkById)}
  <h2>4. Exige reforço de rede — DN de 76 a 149 mm (${int(reinforcement.length)})</h2>
  ${projectionTable(reinforcement, analysis.gainById, networkById)}
  <h2>Anexo — Áreas que precisam de extensão ou ampliação de rede</h2>
  <p>Áreas urbanas que continuam descobertas porque não há rede com DN acima de 75 mm dentro do raio exigido. A coordenada indica o trecho mais populoso de cada área.</p>
  ${mainGaps.length ? `<table><thead><tr><th>RA</th><th>Localidade próxima</th><th class="n">Coordenadas</th><th class="n">Área (km²)</th><th class="n">Pop.</th><th>Necessidade</th></tr></thead><tbody>${gapRows}</tbody></table>` : ''}
  <p class="muted">Outras ${int(minorGaps.length)} áreas com menos de ${MIN_GAP_POP} moradores cada somam ${km2(sum(minorGaps, 'cells'))} km² e ${int(sum(minorGaps, 'pop'))} moradores.</p>
  </body></html>`;
  executePrintHtml(html, title);
}
