/**
 * SNIPER V9 — MOSAICO (modelo oficial de salvamento de fotos de perfil de hidrantes)
 *
 * Em vez de uma chamada de IA por angulo (V8: ~7 chamadas por hidrante), o V9 junta as 4 vistas de uma
 * posicao do carro (frente, 180°, +25°, -25°) num MOSAICO 2x2 e faz UMA chamada. O Gemini cobra a imagem
 * por um numero quase fixo de tokens (~1.100), entao 4 vistas custam o preco de 1.
 *   Etapa 1: mosaico da posicao inicial (1 chamada).
 *   Etapa 2: so para os nao achados, os mosaicos das duas posicoes a ~15 m numa unica chamada.
 *   Foto final: o angulo sai do quadro + centro_x informados pela IA (sem nova chamada).
 * Validado no gabarito de Sobradinho: 45/49 hidrantes + 7 que o V8 perdia, com 1,31 chamada por hidrante.
 *
 * MODO UNICO (o mais economico): SEMPRE API Batch do Gemini (50% mais barata), sem opcao a escolher.
 *   - Estado de cada lote em .sniper_estado/ : se o PC desligar, nada se perde.
 *   - Toda execucao primeiro RETOMA SOZINHA os lotes pendentes e so depois comeca o trabalho novo.
 *   - Lote vencido/falho e reenviado 1 vez; se falhar de novo, a etapa e feita no modo sincrono.
 *   - So entra na fila de tarefas (task_queue) na hora de gravar a base e ja faz build/commit/push/complete
 *     sozinho, liberando o lock em minutos. --task=TASK-N usa o lock da conversa e deixa a integracao com ela.
 *
 * Uso:
 *   node scripts/extract_hydrants_sniper.cjs --ra=gama [--limit=30] [--force] [--skip-audited] [--report=nome.json]
 *   node scripts/extract_hydrants_sniper.cjs --missing          (faltantes do DF inteiro)
 *   node scripts/extract_hydrants_sniper.cjs                    (so termina lotes pendentes)
 *   --sem-gravar [--debug-dir=pasta]   teste: analisa sem salvar fotos nem alterar a base
 */
const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');
const jpeg = require('jpeg-js');
const { createClient } = require('@supabase/supabase-js');

const ROOT = path.join(__dirname, '..');
const envPath = path.join(ROOT, '.env');
if (fs.existsSync(envPath)) {
  fs.readFileSync(envPath, 'utf8').split('\n').forEach(line => {
    const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
    if (m) process.env[m[1]] = (m[2] || '').trim().replace(/^['"]|['"]$/g, '');
  });
}

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://ixxgleaxmiffflsqaapc.supabase.co';
const SUPABASE_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_nfAn0i2h5mK-ku2LMuXTYQ_xmdWjNZm';
const PROFILE_BUCKET = 'hidrantes-perfil';
const PROFILE_PUBLIC_BASE = `${SUPABASE_URL}/storage/v1/object/public/${PROFILE_BUCKET}`;
const supabaseClient = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });

const GOOGLE_MAPS_API_KEY = (process.env.GOOGLE_MAPS_API_KEY || '').trim();
const GEMINI_KEYS = (process.env.GEMINI_API_KEY || '').split(',').map(k => k.trim()).filter(Boolean);
if (!GOOGLE_MAPS_API_KEY || !GEMINI_KEYS.length) {
  console.error('❌ ERRO: Chaves GOOGLE_MAPS_API_KEY ou GEMINI_API_KEY não encontradas no .env!');
  process.exit(1);
}
let keyIdx = 0;
const nextKey = () => GEMINI_KEYS[keyIdx++ % GEMINI_KEYS.length];

const MODEL = 'gemini-3.8-flash';
const API = 'https://generativelanguage.googleapis.com/v1beta';
const DB_PATH_PUBLIC = path.join(ROOT, 'public', 'base-de-dados.xlsx');
const DB_PATH_ROOT = path.join(ROOT, 'base-de-dados.xlsx');
const MIN_CONFIANCA = 70;
const MAX_DIST_PANORAMA_M = 60;
const CONCORRENCIA_SYNC = 4;
const LOTE_MAX_BYTES = 18 * 1024 * 1024; // limite de requisicao inline da API Batch e 20 MB
const VIEWS = [['frente', 0, 65], ['180', 180, 65], ['+25', 25, 60], ['-25', -25, 60]];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const toRad = v => (v * Math.PI) / 180;

function isAtlasHydrant(h) {
  const nom = String(h.nomHidrante || h.codHidrante || '').toUpperCase().trim();
  const origem = String(h.origem || '').toUpperCase().trim();
  const cls = String(h.classificacao || '').toLowerCase().trim();
  return origem === 'ATLAS_CAESB' || cls === 'nao_cadastrado' || nom.startsWith('ATL');
}

function normalizeText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function resolveFolderForHydrant(h) {
  const nom = normalizeText(h.nomHidrante || h.codHidrante);
  const dsc = normalizeText(h.dscLocalidade || h.cidade);
  if (nom.startsWith('OCT') || nom.startsWith('SUD') || dsc.includes('SUDOESTE') || dsc.includes('OCTOGONAL')) return 'sudoeste';
  if (nom.startsWith('CEI') || nom.startsWith('CEL') || dsc.includes('CEIL')) return 'ceilandia';
  if (nom.startsWith('TAG') || dsc.includes('TAGUAT')) return 'taguatinga';
  if (nom.startsWith('SAM') || dsc.includes('SAMAMB')) return 'samambaia';
  if (nom.startsWith('BSB') || nom.startsWith('PAN') || dsc.includes('PLANO') || dsc.includes('ASA') || dsc.includes('BRASILIA')) return 'plano_piloto';
  if (nom.startsWith('GUA') || dsc.includes('GUARA')) return 'guara';
  if (nom.startsWith('LGS') || nom.startsWith('LAS') || dsc.includes('LAGO SUL')) return 'lago_sul';
  if (nom.startsWith('LGN') || nom.startsWith('LAN') || nom.startsWith('TAQ') || dsc.includes('LAGO NORTE')) return 'lago_norte';
  if (nom.startsWith('GAM') || dsc.includes('GAMA')) return 'gama';
  if (nom.startsWith('STM') || nom.startsWith('SMA') || dsc.includes('SANTA MARIA')) return 'santa_maria';
  if (nom.startsWith('REC') || dsc.includes('RECANTO')) return 'recanto_das_emas';
  if (nom.startsWith('SOB') || nom.startsWith('SO2') || nom.startsWith('SB2') || dsc.includes('SOBRADINHO')) return 'sobradinho';
  if (nom.startsWith('PLA') || nom.startsWith('PLN') || nom.startsWith('AEM') || dsc.includes('PLANALTINA')) return 'planaltina';
  if (nom.startsWith('BRZ') || nom.startsWith('BRA') || dsc.includes('BRAZ')) return 'brazlandia';
  if (nom.startsWith('ACL') || dsc.includes('AGUAS CLARAS')) return 'aguas_claras';
  if (nom.startsWith('ARN') || dsc.includes('ARNIQUEIRA')) return 'arniqueira';
  if (nom.startsWith('CDG') || nom.startsWith('CAN') || dsc.includes('CANDANGO')) return 'candangolandia';
  if (nom.startsWith('PAR') || dsc.includes('PARANO')) return 'paranoa';
  if (nom.startsWith('SEB') || nom.startsWith('SSB') || dsc.includes('SEBASTI')) return 'sao_sebastiao';
  if (nom.startsWith('JAR') || nom.startsWith('JDB') || dsc.includes('BOTANICO')) return 'jardim_botanico';
  if (nom.startsWith('RF2') || dsc.includes('RIACHO FUNDO II')) return 'riacho_fundo_ii';
  if (nom.startsWith('RIA') || dsc.includes('RIACHO FUNDO')) return 'riacho_fundo';
  if (nom.startsWith('NBA') || nom.startsWith('NUB') || dsc.includes('BANDEIRANTE')) return 'nucleo_bandeirante';
  if (nom.startsWith('VIC') || nom.startsWith('VCP') || dsc.includes('VICENTE PIRES')) return 'vicente_pires';
  if (nom.startsWith('PAW') || nom.startsWith('PKW') || dsc.includes('PARK WAY')) return 'park_way';
  if (nom.startsWith('CRU') || dsc.includes('CRUZEIRO')) return 'cruzeiro';
  if (nom.startsWith('SCI') || nom.startsWith('STR') || dsc.includes('ESTRUTURAL') || dsc.includes('SCIA')) return 'estrutural';
  if (nom.startsWith('SIA') || /\bSIA\b/.test(dsc) || dsc.includes('INDUSTRIA E ABASTECIMENTO')) return 'sia';
  if (nom.startsWith('SNP') || nom.startsWith('POR') || dsc.includes('SOL NASCENTE') || dsc.includes('POR DO SOL')) return 'sol_nascente';
  if (nom.startsWith('FER') || nom.startsWith('FRC') || dsc.includes('FERCAL')) return 'fercal';
  if (dsc.includes('ARAPOANGA')) return 'arapoanga';
  if (nom.startsWith('ITA') || nom.startsWith('ITP') || dsc.includes('ITAPOA')) return 'itapoa';
  if (nom.startsWith('VAR') || dsc.includes('VARJAO')) return 'varjao';
  return 'geral';
}

function bearing(lat1, lng1, lat2, lng2) {
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const a = Math.sin(toRad(lat2 - lat1) / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lng2 - lng1) / 2) ** 2;
  return Math.round(2 * 6371000 * Math.asin(Math.sqrt(a)));
}

const stats = { imagensStreetView: 0, chamadasIA: 0, tokensEntrada: 0, tokensSaida: 0, tokensRaciocinio: 0 };

async function fetchMetadata(lat, lng) {
  for (const src of ['&source=outdoor', '']) {
    try {
      const r = await (await fetch(`https://maps.googleapis.com/maps/api/streetview/metadata?location=${lat},${lng}&radius=50${src}&key=${GOOGLE_MAPS_API_KEY}`)).json();
      if (r && r.status === 'OK') return r;
    } catch (e) {}
  }
  return null;
}

async function findStepPanoramas(lat, lng, initialPanoId) {
  const offsets = [[0.00014, 0], [-0.00014, 0], [0, 0.00014], [0, -0.00014], [0.00023, 0], [-0.00023, 0]];
  const seen = new Set([initialPanoId]);
  const out = [];
  for (const [dLat, dLng] of offsets) {
    const m = await fetchMetadata(lat + dLat, lng + dLng);
    if (m && !seen.has(m.pano_id)) {
      seen.add(m.pano_id);
      out.push(m);
      if (out.length >= 2) break;
    }
  }
  return out;
}

async function downloadStreetView(lat, lng, heading, fov, width, height) {
  const url = `https://maps.googleapis.com/maps/api/streetview?size=${width}x${height}&location=${lat},${lng}&heading=${Math.round(heading)}&pitch=-10&fov=${fov}&key=${GOOGLE_MAPS_API_KEY}`;
  for (let t = 0; t < 3; t++) {
    try {
      const res = await fetch(url);
      if (res.ok) { stats.imagensStreetView++; return Buffer.from(await res.arrayBuffer()); }
    } catch (e) {}
    await sleep(1500);
  }
  throw new Error('Falha ao baixar imagem do Street View');
}

/** Mosaico 2x2 (1288x968) com faixa branca de 8 px entre as 4 vistas. */
function composeMosaic(buffers) {
  const W = 640, H = 480, G = 8, MW = W * 2 + G, MH = H * 2 + G;
  const out = Buffer.alloc(MW * MH * 4, 255);
  buffers.forEach((b, i) => {
    const img = jpeg.decode(b, { useTArray: true, formatAsRGBA: true });
    const ox = (i % 2) * (W + G), oy = Math.floor(i / 2) * (H + G);
    for (let y = 0; y < Math.min(H, img.height); y++) {
      const src = y * img.width * 4;
      out.set(img.data.subarray(src, src + Math.min(W, img.width) * 4), ((oy + y) * MW + ox) * 4);
    }
  });
  return Buffer.from(jpeg.encode({ data: out, width: MW, height: MH }, 85).data);
}

/** Mosaico a partir dos dados da posicao do carro (permite refazer o mosaico depois de uma retomada). */
async function mosaicFromMeta(meta) {
  const bufs = [];
  for (const [, off, fov] of VIEWS) bufs.push(await downloadStreetView(meta.carLat, meta.carLng, (meta.base + off + 360) % 360, fov, 640, 480));
  return composeMosaic(bufs);
}

function mosaicMeta(pano, gpsLat, gpsLng) {
  const carLat = pano.location.lat, carLng = pano.location.lng;
  return { carLat, carLng, base: bearing(carLat, carLng, gpsLat, gpsLng) };
}

const CRITERIOS = `Voce e um perito em combate a incendio do Corpo de Bombeiros Militar do DF (CBMDF).
Procure com rigor tecnico um HIDRANTE DE COLUNA (cilindrico metalico amarelo ou vermelho, na calcada, meio-fio ou canteiro).
NAO confunda hidrante com: sacos de lixo, lixeiras metalicas, postes, caixas de luz, cones ou carros.`;
const CAUSAS = 'OBSTRUCAO_VEICULO, OBSTRUCAO_VEGETACAO, CALCADA_LIMPA_SEM_EQUIPAMENTO, MURO_OU_CONSTRUCAO, ANGULO_OU_DISTANCIA';
const QUADROS = 'quadro 1 = superior esquerdo, quadro 2 = superior direito, quadro 3 = inferior esquerdo, quadro 4 = inferior direito.';

const PROMPT_1 = `${CRITERIOS}
A imagem e um MOSAICO 2x2 de quatro vistas de Street View feitas do mesmo ponto, separadas por faixas brancas:
${QUADROS}
Se houver hidrante nitido em algum quadro, informe o quadro onde ele aparece MAIOR, o centro horizontal dentro desse quadro (0.0 = borda esquerda do quadro, 1.0 = borda direita), a confianca de 0 a 100, uma descricao curta e a referencia no cenario.
Se NAO houver hidrante nitido, marque encontrado: false e classifique a causa em: ${CAUSAS}.
Retorne ESTRITAMENTE JSON: {"encontrado": boolean, "quadro": int, "centro_x": float, "confianca": int, "descricao": string, "referencia": string, "causa": string}`;

const PROMPT_2 = `${CRITERIOS}
Sao DUAS imagens (A e B, nesta ordem), cada uma um MOSAICO 2x2 de quatro vistas de Street View feitas de um ponto da via, separadas por faixas brancas:
${QUADROS}
Se houver hidrante nitido, informe o mosaico (A ou B) e o quadro onde ele aparece MAIOR, o centro horizontal dentro do quadro (0.0 a 1.0), a confianca de 0 a 100, descricao curta e referencia.
Se NAO houver hidrante nitido em nenhuma, marque encontrado: false e classifique a causa em: ${CAUSAS}.
Retorne ESTRITAMENTE JSON: {"encontrado": boolean, "mosaico": "A" ou "B", "quadro": int, "centro_x": float, "confianca": int, "descricao": string, "referencia": string, "causa": string}`;

function makeRequest(prompt, jpgs) {
  return {
    contents: [{ parts: [{ text: prompt }, ...jpgs.map(j => ({ inline_data: { mime_type: 'image/jpeg', data: j.toString('base64') } }))] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
  };
}

function parseResponse(resp) {
  const u = resp.usageMetadata || {};
  stats.chamadasIA++;
  stats.tokensEntrada += u.promptTokenCount || 0;
  stats.tokensSaida += u.candidatesTokenCount || 0;
  stats.tokensRaciocinio += u.thoughtsTokenCount || 0;
  const txt = (resp.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('').replace(/```json|```/g, '').trim();
  const r = JSON.parse(txt);
  if (r.confianca > 0 && r.confianca <= 1) r.confianca = Math.round(r.confianca * 100);
  return r;
}

/** Modo sincrono: chama a API normal com retry inteligente (429 -> espera o tempo pedido). */
async function askSync(request) {
  const body = JSON.stringify(request);
  for (let t = 0; t < 10; t++) {
    try {
      const j = await (await fetch(`${API}/models/${MODEL}:generateContent?key=${nextKey()}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).json();
      if (j.error) {
        const msg = j.error.message || '';
        const m = msg.match(/retry in ([0-9.]+)s/i);
        const wait = m ? Math.ceil(+m[1]) + 2 : 10;
        console.log(`   ⏳ Gemini: ${msg.slice(0, 90)} — aguardando ${wait}s`);
        await sleep(wait * 1000);
        continue;
      }
      return parseResponse(j);
    } catch (e) {
      await sleep(3000);
    }
  }
  return { encontrado: false, causa: 'ERRO_IA' };
}

/** Modo lote: envia os pedidos pela API Batch (50% mais barata) e aguarda as respostas. */
// ===================== API Batch com retomada =====================

function chunkItems(items) {
  const chunks = [];
  let cur = [], size = 0;
  for (const it of items) {
    const s = JSON.stringify(it.request).length;
    if (cur.length && size + s > LOTE_MAX_BYTES) { chunks.push(cur); cur = []; size = 0; }
    cur.push(it); size += s;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

/** Envia os pedidos ao Google e devolve as referencias dos lotes (gravadas no arquivo de estado). */
async function submitBatch(items, label) {
  const refs = [];
  const chunks = chunkItems(items);
  for (const [ci, chunk] of chunks.entries()) {
    const body = JSON.stringify({
      batch: {
        display_name: `sniper-v9-${label}-${Date.now()}-${ci}`,
        input_config: { requests: { requests: chunk.map(it => ({ request: it.request, metadata: { key: it.key } })) } }
      }
    });
    let op;
    for (let t = 0; t < 5; t++) {
      op = await (await fetch(`${API}/models/${MODEL}:batchGenerateContent?key=${GEMINI_KEYS[0]}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).json();
      if (!op.error) break;
      const errCode = op.error.code;
      const errStatus = op.error.status || '';
      const errMsg = op.error.message || '';
      const isNonRetryable = errCode === 400 || errCode === 401 || errCode === 403 || errStatus === 'FAILED_PRECONDITION' || /precondition|billing|invalid argument/i.test(errMsg);
      if (isNonRetryable) {
        const err = new Error(`Lote recusado (${errCode || errStatus}): ${errMsg}. Verifique se a GEMINI_API_KEY possui faturamento/plano pago ativo para API Batch.`);
        err.nonRetryable = true;
        throw err;
      }
      console.log(`   ⏳ Envio do lote falhou: ${errMsg.slice(0, 90)} — nova tentativa em 30s`);
      await sleep(30000);
    }
    if (op.error) throw new Error('Lote recusado: ' + op.error.message);
    console.log(`   📦 Lote ${ci + 1}/${chunks.length} enviado ao Google (${chunk.length} pedidos): ${op.name}`);
    refs.push({ name: op.name, keys: chunk.map(it => it.key) });
  }
  return refs;
}

/** Busca as respostas dos lotes. Com esperar=false, devolve null se algum ainda estiver processando. */
async function collectBatch(refs, esperar) {
  const results = {};
  for (const ref of refs) {
    let job, waited = 0;
    while (true) {
      job = await (await fetch(`${API}/${ref.name}?key=${GEMINI_KEYS[0]}`)).json();
      if (job.error) throw new Error(`Consulta do lote ${ref.name} falhou: ${job.error.message}`);
      const state = job.metadata?.state || job.state || '';
      if (/SUCCEEDED/.test(state)) break;
      if (/FAILED|CANCELLED|EXPIRED/.test(state)) throw new Error(`Lote ${ref.name} terminou com estado ${state}`);
      if (!esperar) { console.log(`   ⏳ Lote ${ref.name} ainda em processamento no Google (${state}).`); return null; }
      if (waited % 300 === 0) console.log(`   ⏳ Lote ${ref.name}: ${state || 'processando'} (${Math.round(waited / 60)} min)`);
      const step = waited < 300 ? 15 : 60;
      await sleep(step * 1000);
      waited += step;
    }
    const out = job.response?.inlinedResponses?.inlinedResponses
      || job.metadata?.output?.inlinedResponses?.inlinedResponses
      || job.output?.inlinedResponses?.inlinedResponses || [];
    out.forEach((entry, i) => {
      const key = entry.metadata?.key || ref.keys[i];
      try {
        results[key] = entry.error ? null : parseResponse(entry.response);
      } catch (e) {
        results[key] = null;
      }
    });
    console.log(`   ✅ Lote ${ref.name} concluído (${out.length} respostas).`);
  }
  return results;
}

async function runSync(items) {
  const results = {};
  let idx = 0;
  const worker = async () => {
    while (idx < items.length) {
      const it = items[idx++];
      results[it.key] = await askSync(it.request);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCORRENCIA_SYNC, items.length) }, worker));
  return results;
}

function headingFrom(meta, r) {
  const q = Math.min(Math.max(parseInt(r.quadro, 10) || 1, 1), 4);
  const [vista, off, fov] = VIEWS[q - 1];
  const cx = typeof r.centro_x === 'number' && r.centro_x >= 0 && r.centro_x <= 1 ? r.centro_x : 0.5;
  return { vista, heading: (meta.base + off + (cx - 0.5) * fov + 720) % 360 };
}

// ===================== Estado persistente (retomada) =====================

const STATE_DIR = path.join(ROOT, '.sniper_estado');

function saveState(st) {
  if (!st.file) return;
  st.stats = { ...stats };
  st.atualizado_em = new Date().toISOString();
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(st.file, JSON.stringify(st, null, 2), 'utf8');
}

function loadState(which) {
  let file = which && which !== 'true' ? (path.isAbsolute(which) ? which : path.join(STATE_DIR, which)) : null;
  if (!file) {
    const open = fs.existsSync(STATE_DIR)
      ? fs.readdirSync(STATE_DIR).filter(f => f.endsWith('.json')).map(f => path.join(STATE_DIR, f))
        .filter(f => JSON.parse(fs.readFileSync(f, 'utf8')).fase !== 'concluido')
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
      : [];
    if (!open.length) throw new Error('Nenhum lote pendente para retomar em .sniper_estado/');
    file = open[0];
  }
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  st.file = file;
  Object.assign(stats, st.stats || {});
  return st;
}

function printResumeHint() {
  console.log('\n   💡 Lote entregue ao Google. Se o PC desligar, nada se perde: a próxima execução do Sniper');
  console.log('      (qualquer pedido de fotos) retoma este lote automaticamente antes do trabalho novo.\n');
}

// ===================== Etapas =====================

async function prepare(opts) {
  const workbook = xlsx.readFile(DB_PATH_PUBLIC);
  const allRows = xlsx.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]]);

  const audited = new Set();
  if (opts.skipAudited) {
    const auditDirs = opts.targetRA
      ? [path.join(ROOT, 'public', 'hidrantes', opts.targetRA)]
      : [path.join(ROOT, 'public', 'hidrantes')];
    for (const dir of auditDirs) {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir).filter(f => /^relatorio_auditoria_sniper.*\.json$/.test(f))) {
        try {
          const rep = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
          [...(rep.aprovados || []), ...(rep.rejeitados || [])].forEach(a => audited.add(a.nom));
        } catch (e) {}
      }
    }
    console.log(`Já auditados ignorados (--skip-audited): ${audited.size}`);
  }

  const targets = allRows.filter(h => {
    if (!h.codHidrante && !h.nomHidrante) return false;
    if (opts.onlyAtlas && !isAtlasHydrant(h)) return false;
    if (opts.targetRA && resolveFolderForHydrant(h) !== opts.targetRA) return false;
    if (audited.has(h.nomHidrante)) return false;
    // Regra 8 do STREETVIEW_PIPELINE.md: nao capturar hidrantes removidos/nao encontrados
    if (/removido|n[aã]o encontrado/i.test(String(h.problemasHidrante || ''))) return false;
    if (opts.forceRefetch) return true;
    return !h.fotoPerfil || String(h.fotoPerfil).trim() === '';
  }).slice(0, opts.limit);
  console.log(`📊 Hidrantes selecionados: ${targets.length}\n`);

  const st = { versao: 'Sniper V9', fase: 'preparado', criado_em: new Date().toISOString(), opts, total: targets.length, rejeitadosPrevios: [], ctx: [] };
  console.log('🛰️  Etapa 1: metadados do Street View e mosaicos da posição inicial...');
  for (const [i, h] of targets.entries()) {
    const c = { nom: h.nomHidrante, cod: h.codHidrante, endereco: h.dscEndereco, folder: resolveFolderForHydrant(h), lat: parseFloat(h.numLatitude), lng: parseFloat(h.numLongitude) };
    c.gps = c.lat && c.lng ? `${c.lat}, ${c.lng}` : null;
    const rej = (causa, motivo, extra = {}) => st.rejeitadosPrevios.push({ ...c, causa, motivo, ...extra });
    if (!c.lat || !c.lng) { rej('GPS_INVALIDO', 'Coordenadas GPS ausentes ou inválidas'); continue; }
    const m0 = await fetchMetadata(c.lat, c.lng);
    if (!m0) { rej('SEM_COBERTURA_STREETVIEW', 'Rua ou localidade sem cobertura do Google Street View'); continue; }
    c.pano0 = { lat: m0.location.lat, lng: m0.location.lng, pano_id: m0.pano_id };
    c.dist = distanceMeters(m0.location.lat, m0.location.lng, c.lat, c.lng);
    c.panoDate = m0.date || null;
    if (c.dist > MAX_DIST_PANORAMA_M) {
      rej('SEM_COBERTURA_STREETVIEW', `Panorama mais próximo está a ${c.dist} m do GPS cadastrado`, { detalhes: 'Provável área interna ou condomínio fechado.' });
      continue;
    }
    c.mos0 = mosaicMeta(m0, c.lat, c.lng);
    st.ctx.push(c);
    if ((i + 1) % 25 === 0) console.log(`   ... ${i + 1}/${targets.length}`);
  }
  return st;
}

/**
 * Roda uma etapa de IA SEMPRE pela API Batch (50% mais barata), com protecoes:
 *  - estado gravado logo apos o envio (PC pode desligar; a proxima execucao retoma sozinha);
 *  - lote vencido/falho/sumido e reenviado 1 vez (mosaicos remontados das posicoes salvas);
 *  - se o reenvio tambem falhar, a etapa e feita no modo sincrono (preco cheio, mas sem perder o trabalho);
 *  - pedido sem resposta valida e refeito individualmente no modo sincrono.
 */
async function runStage(st, stage, list, buildItem, jpgMem) {
  const key = `respostas${stage}`;
  if (st[key]) return st[key];
  if (!list.length) { st[key] = {}; saveState(st); return st[key]; }
  const ensureJpg = async (id, meta) => {
    if (!jpgMem.has(id)) jpgMem.set(id, await mosaicFromMeta(meta));
    return jpgMem.get(id);
  };
  const makeItems = async () => {
    const items = [];
    for (const c of list) items.push({ key: c.nom, request: await buildItem(c, ensureJpg) });
    return items;
  };

  const refKey = `lotes${stage}`;
  const retryKey = `reenvios${stage}`;
  let results = null;
  while (!results) {
    try {
      if (!st[refKey]) {
        st[refKey] = await submitBatch(await makeItems(), `etapa${stage}`);
        st.fase = `aguardando_etapa${stage}`;
        saveState(st);
        printResumeHint();
        if (st.opts.naoEsperar) return null;
      }
      results = await collectBatch(st[refKey], !st.opts.naoEsperar);
      if (!results) return null;
    } catch (err) {
      st[retryKey] = (st[retryKey] || 0) + 1;
      console.log(`   ⚠️ Problema no lote da etapa ${stage}: ${err.message}`);
      if (err.nonRetryable) {
        throw err;
      }
      if (st[retryKey] <= 1) {
        console.log('   🔁 Reenviando o lote ao Google...');
        delete st[refKey];
        saveState(st);
        continue;
      }
      console.log('   🔁 Reenvio também falhou: fazendo esta etapa no modo síncrono (preço cheio, sem perder o trabalho).');
      results = await runSync(await makeItems());
    }
  }
  // Pedidos sem resposta valida sao refeitos no modo sincrono (remontando o mosaico se preciso)
  const missing = list.filter(c => !results[c.nom]);
  if (missing.length) console.log(`   🔁 Refazendo ${missing.length} pedidos sem resposta no modo síncrono...`);
  for (const c of missing) results[c.nom] = await askSync(await buildItem(c, ensureJpg));
  st[key] = results;
  saveState(st);
  return results;
}

async function finalize(st) {
  const { opts } = st;
  const r1 = st.respostas1 || {};
  const r2 = st.respostas2 || {};
  const approved = [];
  const rejected = [];
  const now = () => new Date().toISOString();
  const rejectRow = (c, causa, motivo, extra = {}) => rejected.push({
    nom: c.nom, codHidrante: c.cod, folderName: c.folder, endereco: c.endereco, gps: c.gps, causa_principal: causa, motivo,
    dist_carro_gps_m: c.dist ?? null, data_panorama: c.panoDate ?? null, data_auditoria: now(), ...extra
  });
  st.rejeitadosPrevios.forEach(c => rejectRow(c, c.causa, c.motivo, c.detalhes ? { detalhes: c.detalhes } : {}));

  const found = [];
  for (const c of st.ctx) {
    const a = r1[c.nom];
    if (a && a.encontrado && a.confianca >= MIN_CONFIANCA) { found.push({ c, r: a, meta: c.mos0, etapa: 'posicao_inicial' }); continue; }
    const b = r2[c.nom];
    if (b && b.encontrado && b.confianca >= MIN_CONFIANCA && c.stepMos && c.stepMos.length) {
      const useB = b.mosaico === 'B' && c.stepMos[1];
      found.push({ c, r: b, meta: useB ? c.stepMos[1] : c.stepMos[0], etapa: useB ? 'passo_2' : 'passo_1' });
      continue;
    }
    const causa = (b && b.causa) || (a && a.causa) || 'NAO_LOCALIZADO';
    if (opts.debugDir) {
      try { fs.writeFileSync(path.join(opts.debugDir, `${c.nom}_rejeitado_pos0.jpg`), await mosaicFromMeta(c.mos0)); } catch (e) {}
    }
    rejectRow(c, causa, 'Hidrante não localizado com nitidez nos mosaicos analisados');
    console.log(`   ❌ ${c.nom}: ${causa}`);
  }

  console.log(`\n📸 Salvando ${found.length} fotos de perfil...`);
  // As fotos sao arquivos novos da pasta da RA: podem ser baixadas antes de entrar na fila
  for (const { c, r, meta, etapa } of found) {
    const { vista, heading } = headingFrom(meta, r);
    if (!opts.dryRun) {
      const dir = path.join(ROOT, 'public', 'hidrantes', c.folder);
      fs.mkdirSync(dir, { recursive: true });
      const stdBuf = await downloadStreetView(meta.carLat, meta.carLng, heading, 50, 800, 600);
      const hdBuf = await downloadStreetView(meta.carLat, meta.carLng, heading, 50, 1200, 900);
      fs.writeFileSync(path.join(dir, `${c.nom}.jpeg`), stdBuf);
      fs.writeFileSync(path.join(dir, `${c.nom}_hd.jpeg`), hdBuf);
      for (const [suffix, buf] of [[`${c.nom}.jpeg`, stdBuf], [`${c.nom}_hd.jpeg`, hdBuf]]) {
        const storagePath = `${c.folder}/${suffix}`;
        const { error: upErr } = await supabaseClient.storage
          .from(PROFILE_BUCKET)
          .upload(storagePath, buf, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: true });
        if (upErr) {
          console.warn(`   ⚠️ Falha ao subir ${storagePath} para o Supabase Storage: ${upErr.message}`);
        }
      }
    }
    approved.push({
      nom: c.nom, codHidrante: c.cod, folderName: c.folder, confianca: r.confianca, descricao: r.descricao, referencia: r.referencia,
      etapa_encontrado: `${etapa} / ${vista}`, dist_carro_gps_m: c.dist, data_panorama: c.panoDate, data_auditoria: now()
    });
    console.log(`   ✨ ${c.nom} (${r.confianca}% | ${etapa} / ${vista} | mira ${Math.round(heading)}°)${opts.dryRun ? ' [sem gravar]' : ''}`);
  }

  if (!opts.dryRun) {
    // Planilhas e JSON/CSV oficiais sao compartilhados com outras conversas: so grava com o lock da fila
    await acquireLock();
    console.log('\n📦 Salvando base de dados (xlsx raiz e public)...');
    // Le a base de novo: entre o envio do lote e agora outras tarefas podem ter alterado a planilha
    const workbook = xlsx.readFile(DB_PATH_PUBLIC);
    const sheetName = workbook.SheetNames[0];
    const allRows = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '' });
    const byNom = {};
    allRows.forEach(row => { byNom[row.nomHidrante] = row; });
    for (const { c } of found) if (byNom[c.nom]) byNom[c.nom].fotoPerfil = `${PROFILE_PUBLIC_BASE}/${c.folder}/${c.nom}.jpeg`;
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, xlsx.utils.json_to_sheet(allRows), sheetName);
    xlsx.writeFile(wb, DB_PATH_PUBLIC);
    xlsx.writeFile(wb, DB_PATH_ROOT);
    console.log('🚀 Atualizando hidrantes_df_oficial.json e .csv...');
    try {
      require('child_process').execSync('node scripts/export_clean_database.cjs', { stdio: 'inherit', cwd: ROOT });
    } catch (err) {
      console.error('Falha no export final:', err.message);
    }
  }

  const reportFolder = opts.targetRA ? path.join(ROOT, 'public', 'hidrantes', opts.targetRA) : path.join(ROOT, 'public', 'hidrantes');
  const reportPath = opts.dryRun ? path.join(opts.debugDir || reportFolder, `teste_${opts.reportFileName}`) : path.join(reportFolder, opts.reportFileName);
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  const analisados = st.ctx.length;
  const report = {
    gerado_em: now(),
    versao: 'Sniper V9 (mosaico 2x2)',
    modo_ia: 'batch',
    reenvios_lote: (st.reenvios1 || 0) + (st.reenvios2 || 0),
    filtro_ra: opts.targetRA || 'todas',
    filtro_atlas: Boolean(opts.onlyAtlas),
    total_processados: st.total,
    total_aprovados: approved.length,
    total_rejeitados: rejected.length,
    taxa_aproveitamento: st.total ? `${((approved.length / st.total) * 100).toFixed(1)}%` : '0%',
    consumo: { ...stats, chamadas_por_hidrante_analisado: analisados ? +(stats.chamadasIA / analisados).toFixed(2) : 0 },
    aprovados: approved,
    rejeitados: rejected
  };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  st.fase = 'concluido';
  st.relatorio = reportPath;
  saveState(st);

  console.log('\n==========================================================');
  console.log('🎉 SNIPER V9 CONCLUÍDO');
  console.log(`   ✅ Aprovados: ${approved.length} | ❌ Rejeitados: ${rejected.length} | 📊 ${report.taxa_aproveitamento}`);
  console.log(`   🤖 Chamadas de IA: ${stats.chamadasIA} (${report.consumo.chamadas_por_hidrante_analisado} por hidrante analisado)`);
  console.log(`   🔢 Tokens: ${stats.tokensEntrada} entrada | ${stats.tokensSaida} saída | ${stats.tokensRaciocinio} raciocínio`);
  console.log(`   🖼️  Imagens Street View: ${stats.imagensStreetView}`);
  console.log(`   📄 Relatório: ${reportPath}`);
  console.log('==========================================================\n');
  if (!opts.dryRun) integrate(found, reportPath, opts.targetRA || (opts.onlyAtlas ? 'Atlas CAESB' : null));
}

// Build/commit/push so dos arquivos deste lote e libera o lock: a pasta principal nao fica suja esperando a conversa
function integrate(found, reportPath, ra) {
  if (!lockTask) return;
  if (lockFromArgs) {
    console.log(`🔒 Lock ${lockTask} é da conversa: ela faz build/commit/push e o complete.`);
    return;
  }
  const { execSync, execFileSync } = require('child_process');
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, stdio: 'inherit' });
  const files = [DB_PATH_PUBLIC, DB_PATH_ROOT, reportPath,
    path.join(ROOT, 'public', 'hidrantes_df_oficial.json'), path.join(ROOT, 'public', 'hidrantes_df_oficial.csv')];
  try {
    console.log('\n🏗️  Integrando na main (build, commit, push)...');
    execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });
    git('add', '--', ...files);
    git('commit', '-m', `feat(fotos): Sniper V9 salva fotos de ${ra || 'varias RAs'} (${found.length} hidrantes)`, '--', ...files);
    git('pull', '--rebase', 'origin', 'main');
    git('push', 'origin', 'main');
    require('./task_queue.cjs').complete(lockTask);
    console.log(`✅ Fotos publicadas e lock ${lockTask} liberado.`);
    clearInterval(lockTimer);
    lockTask = null; // o proximo lote pendente deste processo entra na fila de novo
  } catch (e) {
    console.error(`❌ Integração automática falhou (${e.message}). Lock ${lockTask} mantido: termine build/commit/push e rode node scripts/task_queue.cjs complete ${lockTask}`);
    process.exitCode = 1;
  }
}

// ===================== Fila de tarefas (so na hora de gravar a base) =====================

let lockTask = null;
let lockFromArgs = false;
let lockTimer = null;
async function acquireLock() {
  if (lockTask) return;
  const queue = require('./task_queue.cjs');
  const preset = process.argv.slice(2).find(a => a.startsWith('--task='));
  if (preset) {
    lockTask = preset.split('=')[1].trim();
    lockFromArgs = true;
    console.log(`\n🔒 Usando o lock da fila já obtido pela conversa: ${lockTask}`);
  } else {
    const item = queue.enqueue('Sniper V9: gravar fotos de perfil na base', 'sniper-v9');
    lockTask = item.id;
    console.log(`\n🔒 Entrando na fila para gravar a base: ${lockTask}`);
    if (!(await queue.waitTurn(lockTask, 4 * 3600))) {
      throw new Error(`A fila não liberou ${lockTask} em 4 h. As respostas do Google ficaram salvas e serão gravadas na próxima execução.`);
    }
  }
  // Sem lock valido nao grava: foi assim que Taguatinga gravou a base no meio da tarefa de outra conversa
  if (!queue.heartbeat(lockTask)) {
    const lost = lockTask;
    lockTask = null;
    throw new Error(`Lock ${lost} perdido: base NÃO gravada. As respostas do Google ficaram salvas; rode de novo para gravar.`);
  }
  lockTimer = setInterval(() => { try { queue.heartbeat(lockTask); } catch (e) {} }, 10 * 60 * 1000);
  lockTimer.unref();
}

function pendingStateFiles() {
  if (!fs.existsSync(STATE_DIR)) return [];
  return fs.readdirSync(STATE_DIR).filter(f => f.endsWith('.json')).map(f => path.join(STATE_DIR, f))
    .filter(f => { try { const d = JSON.parse(fs.readFileSync(f, 'utf8')); return Boolean(d && d.fase && d.opts && d.fase !== 'concluido'); } catch (e) { return false; } })
    .sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs);
}

async function run() {
  const args = process.argv.slice(2);
  const arg = (name) => { const a = args.find(x => x === `--${name}` || x.startsWith(`--${name}=`)); return a ? (a.includes('=') ? a.split('=').slice(1).join('=').trim() : 'true') : null; };
  const naoEsperar = args.includes('--nao-esperar'); // uso interno em testes

  console.log('==========================================================');
  console.log('🎯 SNIPER V9 — MOSAICO 2x2 EM LOTE (modo único, o mais econômico)');
  console.log('==========================================================');

  // 1) Retomada automatica: antes de qualquer trabalho novo, termina os lotes que ficaram pendentes
  //    (PC desligado, sessao fechada, queda de internet...). Mais antigos primeiro.
  const pendentes = arg('retomar') && arg('retomar') !== 'true' ? [loadState(arg('retomar')).file] : pendingStateFiles();
  for (const file of pendentes) {
    for (const k of Object.keys(stats)) stats[k] = 0;
    const pst = loadState(file);
    pst.opts.naoEsperar = naoEsperar;
    console.log(`\n🔄 Retomando lote pendente ${path.basename(pst.file)} (fase: ${pst.fase}, RA: ${pst.opts.targetRA || 'todas'}, ${pst.ctx.length} hidrantes)`);
    if (!(await processState(pst))) return;
  }

  // 2) Trabalho novo, se foi pedido: --ra=<cidade>, --atlas, --missing ou --force
  const targetRA = arg('ra') ? arg('ra').toLowerCase() : null;
  const onlyAtlas = args.includes('--atlas');
  if (!targetRA && !onlyAtlas && !args.includes('--missing') && !args.includes('--force')) {
    console.log(pendentes.length ? '\n✅ Lotes pendentes concluídos. Nenhum pedido novo.' : '\nℹ️ Nenhum lote pendente e nenhum pedido novo (use --ra=<cidade>, --atlas ou --missing).');
    return;
  }
  for (const k of Object.keys(stats)) stats[k] = 0;
  const opts = {
    targetRA,
    onlyAtlas,
    forceRefetch: args.includes('--force'),
    skipAudited: args.includes('--skip-audited'),
    naoEsperar,
    dryRun: args.includes('--sem-gravar'),
    limit: arg('limit') ? parseInt(arg('limit'), 10) : Infinity,
    reportFileName: arg('report') || (onlyAtlas && !targetRA ? 'relatorio_auditoria_sniper_atlas.json' : 'relatorio_auditoria_sniper.json'),
    debugDir: arg('debug-dir')
  };
  console.log(`\nFiltro RA: ${opts.targetRA || 'TODAS'}${opts.onlyAtlas ? ' | Escopo: ATLAS CAESB' : ''} | Modo: ${opts.forceRefetch ? 'REFAZER (--force)' : 'FALTANTES'} | Limite: ${opts.limit === Infinity ? 'sem limite' : opts.limit}`);
  console.log(`IA: ${MODEL} via API Batch (50% mais barata)${opts.dryRun ? ' | SEM GRAVAR (teste)' : ''}\n`);
  const st = await prepare(opts);
  const statePrefix = opts.targetRA || (opts.onlyAtlas ? 'atlas' : 'df');
  st.file = path.join(STATE_DIR, `${statePrefix}_${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  saveState(st);
  await processState(st);
}

async function processState(st) {
  const jpgMem = new Map();
  if (st.opts.debugDir) fs.mkdirSync(st.opts.debugDir, { recursive: true });

  // Etapa 1: um mosaico por hidrante
  console.log(`\n🤖 Etapa 1: analisando ${st.ctx.length} mosaicos...`);
  const r1 = await runStage(st, 1, st.ctx, async (c, ensureJpg) => makeRequest(PROMPT_1, [await ensureJpg(`${c.nom}#0`, c.mos0)]), jpgMem);
  if (!r1) return false;
  const pending = st.ctx.filter(c => { const a = r1[c.nom]; return !(a && a.encontrado && a.confianca >= MIN_CONFIANCA); });
  console.log(`   ✅ Achados na posição inicial: ${st.ctx.length - pending.length} | 🚗 Para contornar: ${pending.length}`);

  // Etapa 2: duas posicoes a ~15 m numa unica chamada
  if (!st.passosPreparados) {
    for (const c of pending) {
      const steps = await findStepPanoramas(c.pano0.lat, c.pano0.lng, c.pano0.pano_id);
      c.stepMos = steps.map(p => mosaicMeta(p, c.lat, c.lng));
    }
    st.passosPreparados = true;
    saveState(st);
  }
  const step2 = pending.filter(c => c.stepMos && c.stepMos.length);
  console.log(`\n🤖 Etapa 2: analisando ${step2.length} hidrantes de outras posições da via...`);
  const r2 = await runStage(st, 2, step2, async (c, ensureJpg) => {
    const jpgs = [];
    for (const [i, m] of c.stepMos.entries()) jpgs.push(await ensureJpg(`${c.nom}#s${i}`, m));
    return makeRequest(jpgs.length === 2 ? PROMPT_2 : PROMPT_1, jpgs);
  }, jpgMem);
  if (!r2) return false;

  await finalize(st);
  return true;
}

run().catch(err => {
  console.error('❌ ERRO FATAL:', err);
  process.exit(1);
});
