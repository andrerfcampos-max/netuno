import { getRARoman, normalizeRAName } from './raList.js';

/**
 * Gera o texto exato do corpo do Memorando SEI (com minuta de ofício acoplada)
 * para encaminhamento ao Comandante do GPCIU referente a vistorias de hidrantes.
 * 
 * Observação institucional: O cabeçalho (Governo do DF / CBMDF / SUOMA / Numeração)
 * e o rodapé com assinatura eletrônica são gerados nativamente pelo sistema SEI.
 */
export const generateSeiMemorandoMinutaText = ({
  cidade,
  raRomano,
  ano = new Date().getFullYear(),
  numeroSeiRelatorio = ''
}) => {
  const nomeCidade = cidade || 'Distrito Federal';
  const romano = raRomano || getRARoman(nomeCidade);
  const raSufixo = romano ? `(RA ${romano})` : '';
  const cidadeUpper = nomeCidade.toUpperCase();
  const docRef = numeroSeiRelatorio && numeroSeiRelatorio.trim() !== '' 
    ? numeroSeiRelatorio.trim() 
    : '[Nº SEI DO RELATÓRIO EXTERNO]';

  return `Para: Cel. QOBM/Comb. Comandante do Grupamento de Prevenção e Combate a Incêndio Urbano (GPCIU)
Assunto: Vistoria de Hidrantes em ${nomeCidade} ${raSufixo}

Senhor(a) Comandante,

1.     Informo a Vossa Senhoria que esta Seção de Hidrantes Urbanos procedeu às devidas vistorias anuais em ${nomeCidade} ${raSufixo}.
2.     Conforme registrado no Relatório de Vistoria da Fiscalização (${docRef}), constatou-se que os hidrantes encontram-se com alterações, apresentando avarias estruturais e demandando manutenção corretiva imediata por parte da CAESB conforme previsto no Acordo de Cooperação Técnica CAESB/CBMDF.
3.     Dessa forma, submeto o expediente à apreciação de Vossa Senhoria para conhecimento e posterior encaminhamento de ofício para o ambiente SEI [CAESB/DP] (minuta de ofício em anexo).


**** Anexo - Minuta de ofício ao ambiente CAESB/DP ****

Ao Senhor Diretor de Operações e Manutenção - Companhia de Saneamento Ambiental do Distrito Federal - CAESB
Assunto: Solicitação de Manutenção Corretiva em Hidrantes Urbanos de Incêndio – ${romano ? `RA ${romano} ` : ''}${cidadeUpper} - ${ano}.
Referência: Relatório de Vistoria da Fiscalização (${docRef})

Senhor Diretor,

Cumprimentando-o cordialmente, dirijo-me a Vossa Senhoria para solicitar a atenção dessa Companhia quanto à premente necessidade de manutenção corretiva e/ou substituição de aparelho na rede de hidrantes urbanos de incêndio instalados na Região Administrativa de ${nomeCidade} ${raSufixo}.

Durante vistoria técnica, constatou-se que os hidrantes situados em ${nomeCidade}, encontram-se com avarias e necessidade de manutenção corretiva imediata.

A plena funcionalidade dos referidos dispositivos é indispensável para garantir o suprimento ininterrupto e célere de água às viaturas operacionais em caso de sinistros, sendo medida crucial para a salvaguarda de vidas e proteção ao patrimônio na localidade.

Dessa forma, solicito os valorosos préstimos dessa Companhia para a adoção das providências necessárias visando a regularização dos componentes. O Relatório de Vistoria da Fiscalização (${docRef}) segue com as informações pertinentes para subsidiar as equipes técnicas em campo.

Renovo, na oportunidade, os protestos de elevada estima e consideração institucional.

Atenciosamente,`;
};

/**
 * Gera o texto oficial do 2º Memorando (GPCIU/CMD -> Comandante do COESP)
 * com a Minuta de Ofício acoplada para remessa ao GABCG / CAESB,
 * referenciando dinamicamente o 1º Memorando da SEHUR e o Relatório de Vistoria da Fiscalização.
 */
export const generateSeiMemorandoCoespText = ({
  cidade,
  raRomano,
  ano = new Date().getFullYear(),
  numeroSeiRelatorio = '',
  numeroSeiMemo1 = '',
  refMemo1Cabecalho = ''
}) => {
  const nomeCidade = cidade || 'Distrito Federal';
  const romano = raRomano || getRARoman(nomeCidade);
  const raSufixo = romano ? ` (RA ${romano})` : '';
  const cidadeUpper = nomeCidade.toUpperCase();
  const assuntoLinha = `Solicitação de Manutenção Corretiva em Hidrantes Urbanos de Incêndio - ${romano ? `RA ${romano} ` : ''}${cidadeUpper} - ${ano}.`;

  const docRefRel = numeroSeiRelatorio && String(numeroSeiRelatorio).trim() !== ''
    ? String(numeroSeiRelatorio).trim()
    : '[Nº SEI DO RELATÓRIO EXTERNO]';
  const docRefMemo1 = numeroSeiMemo1 && String(numeroSeiMemo1).trim() !== ''
    ? String(numeroSeiMemo1).trim()
    : '[Nº SEI DO 1º MEMORANDO]';
  const cabecalhoLimpo = (refMemo1Cabecalho && String(refMemo1Cabecalho).trim() !== ''
    ? String(refMemo1Cabecalho).replace(/\s*\(\d+\)\s*$/, '').trim()
    : 'Memorando CBMDF/COESP/GPCIU/SEHUR');

  return `Ao Senhor Cel. QOBM/Comb. Comandante do COESP.

Assunto: ${assuntoLinha}

Ao tempo em que cumprimento Vossa Senhoria, encaminho o ${cabecalhoLimpo} (${docRefMemo1}) e o respectivo Relatório de Vistoria da Fiscalização (${docRefRel}), que constatam que os hidrantes urbanos de incêndio instalados na Região Administrativa de ${nomeCidade}${raSufixo} encontram-se com alterações, apresentando avarias estruturais e demandando manutenção corretiva imediata por parte da CAESB conforme previsto no Acordo de Cooperação Técnica CAESB/CBMDF.

Solicito remessa ao GABCG para análise e deliberações.

Segue Minuta de Ofício em anexo.


MINUTA DE OFÍCIO

Ao Senhor
Diretor de Operações e Manutenção - Companhia de Saneamento Ambiental do Distrito Federal - CAESB

Assunto: ${assuntoLinha}
Referência: Relatório de Vistoria da Fiscalização (${docRefRel})

Senhor Diretor,

Cumprimentando-o cordialmente, dirijo-me a Vossa Senhoria para solicitar a atenção dessa Companhia quanto à premente necessidade de manutenção corretiva e/ou substituição de aparelho na rede de hidrantes urbanos de incêndio instalados na Região Administrativa de ${nomeCidade}${raSufixo}.

Durante vistoria técnica, constatou-se que os hidrantes situados em ${nomeCidade}, encontram-se com avarias e necessidade de manutenção corretiva imediata.

A plena funcionalidade dos referidos dispositivos é indispensável para garantir o suprimento ininterrupto e célere de água às viaturas operacionais em caso de sinistros, sendo medida crucial para a salvaguarda de vidas e proteção ao patrimônio na localidade.

Dessa forma, solicito os valorosos préstimos dessa Companhia para a adoção das providências necessárias visando a regularização dos componentes. O Relatório de Vistoria da Fiscalização (${docRefRel}) segue com as informações pertinentes para subsidiar as equipes técnicas em campo.

Renovo, na oportunidade, os protestos de elevada estima e consideração institucional.

Atenciosamente,
Moisés Alves BARCELOS - Cel QOBM/Comb.
Comandante-Geral do CBMDF

Atenciosamente,`;
};
