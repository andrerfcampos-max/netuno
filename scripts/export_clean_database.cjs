const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');

function generateCleanDatabase() {
  const xlsxPath = path.resolve(__dirname, '../public/base-de-dados.xlsx');
  if (!fs.existsSync(xlsxPath)) {
    console.error('Arquivo public/base-de-dados.xlsx não encontrado.');
    return;
  }

  console.log('Lendo base de dados atual...');
  const wb = xlsx.readFile(xlsxPath);
  const rawData = xlsx.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });

  const jsonOutput = path.resolve(__dirname, '../public/hidrantes_df_oficial.json');
  const prevByKey = new Map();
  if (fs.existsSync(jsonOutput)) {
    try {
      const prevData = JSON.parse(fs.readFileSync(jsonOutput, 'utf8'));
      if (Array.isArray(prevData)) {
        for (const item of prevData) {
          if (item._internalId) prevByKey.set(`id:${String(item._internalId).trim()}`, item);
          if (item.nomHidrante) prevByKey.set(`nom:${String(item.nomHidrante).trim().toUpperCase()}`, item);
          if (item.codHidrante) prevByKey.set(`cod:${String(item.codHidrante).trim().toUpperCase()}`, item);
        }
      }
    } catch (e) {
      console.warn('Aviso: não foi possível ler JSON anterior para mesclagem:', e.message);
    }
  }

  console.log(`Processando ${rawData.length} linhas brutas para formato canônico limpo...`);

  const cleanRecords = [];

  for (let i = 0; i < rawData.length; i++) {
    const row = rawData[i];
    const legacyCode = String(row.codHidrante || '').trim();
    const officialNom = String(row.nomHidrante || '').trim();
    const code = officialNom || legacyCode || String(row['Código'] || '').trim();
    const address = String(row.dscEndereco || row['Endereço'] || '').trim();
    const ra = String(row.dscLocalidade || row['RA'] || row['Cidade'] || '').trim();

    if (!code && !address && !ra) continue;
    if (code.startsWith('-15') || code.startsWith('-16') || code.startsWith('OBS:')) continue;

    const prev =
      (row._internalId ? prevByKey.get(`id:${String(row._internalId).trim()}`) : null) ||
      (officialNom ? prevByKey.get(`nom:${officialNom.toUpperCase()}`) : null) ||
      (legacyCode ? prevByKey.get(`cod:${legacyCode.toUpperCase()}`) : null) ||
      null;

    let lat = parseFloat(String(row.numLatitude || row.Latitude || '').replace(',', '.'));
    let lng = parseFloat(String(row.numLongitude || row.Longitude || '').replace(',', '.'));

    if (isNaN(lat)) lat = -15.7942;
    if (isNaN(lng)) lng = -47.8822;

    const flgAtivoRaw = row.flgAtivo !== undefined ? row.flgAtivo : (row.Status || row.status);
    const ativoStr = String(flgAtivoRaw).toLowerCase().trim();
    const isAtivo = ['true', '1', 'v', 'verdadeiro', 'sim', 's', 'operante', 'ativo'].includes(ativoStr) || flgAtivoRaw === true;

    const classificacao = String(row.classificacao || prev?.classificacao || '').trim();
    const origem = String(row.origem || prev?.origem || '').trim();
    const rawStatus = String(row.status || prev?.status || '').trim();
    const isUnregistered = classificacao === 'nao_cadastrado' || /^n[aã]o cadastrado$/i.test(rawStatus);
    const isNotFound = classificacao === 'nao_encontrado' || /^n[aã]o encontrado$/i.test(rawStatus);
    const resolvedStatus = isUnregistered
      ? 'Não Cadastrado'
      : (isNotFound ? 'Não Encontrado' : (isAtivo ? 'Operante' : 'Inoperante'));

    const pontoRef = String(row.dscPontoReferencia || row['Ponto de referência'] || row.pontoReferencia || prev?.pontoReferencia || '').trim();

    const record = {
      _internalId: row._internalId || prev?._internalId || `hid_${i}`,
      codHidrante: legacyCode || code,
      nomHidrante: officialNom || code,
      codLegado: legacyCode || prev?.codLegado || '',
      dscLocalidade: ra || 'Brasília',
      dscEndereco: address,
      pontoReferencia: pontoRef,
      dscPontoReferencia: pontoRef,
      numLatitude: parseFloat(lat.toFixed(6)),
      numLongitude: parseFloat(lng.toFixed(6)),
      flgAtivo: (isUnregistered || isNotFound) ? false : isAtivo,
      status: resolvedStatus,
      ...(classificacao ? { classificacao } : {}),
      ...(origem ? { origem } : {}),
      ...(row.caesbObjectId !== '' && row.caesbObjectId !== undefined
        ? { caesbObjectId: row.caesbObjectId }
        : (prev?.caesbObjectId !== undefined ? { caesbObjectId: prev.caesbObjectId } : {})),
      ...(row.caesbCodigo || prev?.caesbCodigo ? { caesbCodigo: String(row.caesbCodigo || prev?.caesbCodigo || '').trim() } : {}),
      ...(row.caesbNotes || prev?.caesbNotes ? { caesbNotes: String(row.caesbNotes || prev?.caesbNotes || '').trim() } : {}),
      problemasHidrante: String(row.problemasHidrante || row['Problemas'] || '').trim(),
      dscObservacao: String(row.dscObservacao || row.observacoes || '').trim(),
      datHoraVistoria: String(row.datHoraVistoria || row['Data da Vistoria'] || row.datHoraUltimaVistoria || prev?.datHoraVistoria || '').trim(),
      datHoraUltimaVistoria: String(row.datHoraUltimaVistoria || row.datHoraVistoria || prev?.datHoraUltimaVistoria || '').trim(),
      vistoriadorNome: String(row.vistoriadorNome || row['Vistoriador'] || prev?.vistoriadorNome || '').trim(),
      diametro: String(row.diametro || prev?.diametro || '100mm').trim(),
      fotoPerfil: String(row.fotoPerfil || prev?.fotoPerfil || '').trim(),
      HISTORICO_VISTORIAS: Array.isArray(row.HISTORICO_VISTORIAS)
        ? row.HISTORICO_VISTORIAS
        : (Array.isArray(prev?.HISTORICO_VISTORIAS) ? prev.HISTORICO_VISTORIAS : []),
      vistoriador: row.vistoriador || row.vistoriadorNome || prev?.vistoriador || '',
      vistoriadorMatricula: row.vistoriadorMatricula || row.matricula || prev?.vistoriadorMatricula || '',
      matricula: row.matricula || row.vistoriadorMatricula || prev?.matricula || '',
      equipeVistoria: row.equipeVistoria || row.equipe || prev?.equipeVistoria || '',
      ultimaAtualizacao: row.ultimaAtualizacao || prev?.ultimaAtualizacao || new Date().toISOString()
    };

    cleanRecords.push(record);
  }

  // Gera CSV Limpo
  const headers = [
    '_internalId',
    'codHidrante',
    'nomHidrante',
    'codLegado',
    'dscLocalidade',
    'dscEndereco',
    'pontoReferencia',
    'dscPontoReferencia',
    'numLatitude',
    'numLongitude',
    'flgAtivo',
    'status',
    'classificacao',
    'origem',
    'problemasHidrante',
    'dscObservacao',
    'datHoraVistoria',
    'datHoraUltimaVistoria',
    'vistoriadorNome',
    'diametro',
    'fotoPerfil'
  ];

  const csvRows = [headers.join(',')];

  cleanRecords.forEach(r => {
    const rowValues = headers.map(h => {
      const val = r[h] ?? '';
      if (typeof val === 'string') {
        const escaped = val.replace(/"/g, '""');
        return `"${escaped}"`;
      }
      return val;
    });
    csvRows.push(rowValues.join(','));
  });

  const csvOutput = path.resolve(__dirname, '../public/hidrantes_df_oficial.csv');
  fs.writeFileSync(csvOutput, csvRows.join('\n'), 'utf8');
  console.log(`✅ Base limpa oficial em CSV gerada com sucesso (${cleanRecords.length} hidrantes): ${csvOutput}`);

  fs.writeFileSync(jsonOutput, JSON.stringify(cleanRecords, null, 2), 'utf8');
  console.log(`✅ Base limpa oficial em JSON gerada: ${jsonOutput}`);
}

generateCleanDatabase();