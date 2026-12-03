/**
 * Endpoint Serverless Vercel / Netuno API: /api/vistorias/interpretar  (Etapas 109/110)
 *
 * Recebe texto colado (WhatsApp, relatórios) e/ou fotos/prints e usa o Gemini APENAS para
 * EXTRAIR a estrutura bruta dos lotes de vistoria (código, relato literal, data, equipe).
 * Nenhuma regra de negócio é aplicada aqui: a tradução para Q1..Q7, defeitos oficiais,
 * status e validação de datas é feita no cliente por src/utils/batchInspectionCore.js.
 *
 * Segurança:
 *  - GEMINI_API_KEY fica somente no servidor (nunca no bundle do app).
 *  - Sem senha extra: o app envia a matrícula logada (header `x-netuno-matricula`) e o servidor
 *    confere no Supabase (netuno_hydrant_mutations, id rbac_system_users) se o perfil é admin.
 *  - Aceita apenas chamadas do próprio site (Origin igual ao host) ou de localhost.
 *  - Limite de requisições por IP e por matrícula (melhor esforço, por instância).
 *  - Limitação conhecida: o login do app ainda é validado só no cliente, então a matrícula não é
 *    uma prova forte de identidade. O endpoint só EXTRAI dados (não grava nada); o risco residual
 *    é consumo da cota do Gemini, contido pelos limites acima.
 */

const GEMINI_MODEL = process.env.NETUNO_BATCH_GEMINI_MODEL || 'gemini-3.8-flash';
const MAX_IMAGES = 10;
const MAX_TEXT_CHARS = 30000;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
// O app envia 1 requisição por foto (até 10 + texto), então o limite comporta um lote completo.
const RATE_LIMIT_MAX = 24;
const RATE_LIMIT_MATRICULA_MAX = 30;
const GEMINI_FALLBACK_MODELS = (process.env.NETUNO_BATCH_GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash,gemini-3.5-flash-lite').split(',').map(m => m.trim()).filter(Boolean);
// Abaixo do maxDuration (60s): devolve erro claro em vez do 504 genérico da Vercel.
const GEMINI_TIMEOUT_MS = 52 * 1000;
const rateBuckets = new Map();

// Mesmos padrões de src/services/supabase.js (URL e chave publicável já são públicas no app).
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || 'https://ixxgleaxmiffflsqaapc.supabase.co';
const SUPABASE_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || 'sb_publishable_nfAn0i2h5mK-ku2LMuXTYQ_xmdWjNZm';
// Admin padrão do login (App.jsx handleLogin), usado só se a matrícula não estiver no RBAC da nuvem.
const FALLBACK_ADMINS = new Set(['1997400']);
const RBAC_CACHE_MS = 60 * 1000;
let rbacCache = { at: 0, users: null };

export const config = {
  api: { bodyParser: { sizeLimit: '4.5mb' } },
  maxDuration: 60
};

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    lotes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          data: { type: 'STRING', description: 'Data da vistoria declarada no texto (linha "Data ...") ou no cabeçalho da folha manuscrita, copiada literalmente, ex: "23/ 11/2026", "19/11/202" ou "09/11". Vazio se não houver.' },
          regiao: { type: 'STRING', description: 'Região/cidade do lote como escrita no cabeçalho ou informada no contexto, ex: "Sudoeste", "Taguatinga". Vazio se não houver.' },
          dataMensagens: { type: 'STRING', description: 'Data dos carimbos das mensagens do WhatsApp deste lote no formato DD/MM/AAAA. Vazio se não houver.' },
          vistoriador: { type: 'STRING', description: 'Militar vistoriador principal (primeiro nome da linha da equipe), ex: "Sgt Honorato".' },
          equipe: { type: 'STRING', description: 'Demais militares da equipe separados por vírgula, ex: "Sgt Freitas, Sgt Santiago (pttc)". Só preencha se os nomes estiverem escritos no texto/foto; senão deixe VAZIO. Nunca copie este exemplo.' },
          itens: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                codigo: { type: 'STRING', description: 'Código do hidrante exatamente como escrito, ex: "TAG 00135", "TAG 000150", "SAM 0082".' },
                local: { type: 'STRING', description: 'Quadra/agrupador anotado ao lado do item (ex: "101", "QN 304", "CSW 2", "RSW 7"). NÃO é código de hidrante. Vazio se não houver.' },
                relato: { type: 'STRING', description: 'Texto literal após o código descrevendo a situação, ex: "operante falta luva". Não resuma nem corrija.' },
                status: { type: 'STRING', enum: ['OPERANTE', 'INOPERANTE', 'INDEFINIDO'], description: 'OPERANTE ou INOPERANTE se explícito no relato; INDEFINIDO se não for possível afirmar.' },
                horaMensagem: { type: 'STRING', description: 'Hora HH:MM do carimbo da mensagem, se houver.' }
              },
              required: ['codigo', 'relato']
            }
          }
        },
        required: ['itens']
      }
    },
    regiao: { type: 'STRING', description: 'Região geral informada pelo usuário no contexto, ex: "Sudoeste". Vazio se não houver.' },
    avisos: { type: 'STRING', description: 'Qualquer trecho ilegível ou ambíguo que o administrador deva conferir.' }
  },
  required: ['lotes']
};

const SYSTEM_PROMPT = `Você é um extrator de dados para o sistema Netuno (CBMDF) de vistorias de hidrantes.
Sua ÚNICA tarefa é transcrever em JSON os lotes de vistorias presentes no texto e/ou imagens (prints de WhatsApp, relatórios de campo).
REGRAS:
- Um LOTE termina normalmente com uma linha de equipe (ex: "Sgt Honorato sgt Freitas sgt Santiago pttc") e/ou uma linha "Data dd/mm/aaaa". Mensagens de dias diferentes formam lotes diferentes.
- Cada linha com um código de hidrante (3 letras + números, ex: TAG 00135) é um item. Ignore prefixos como "Hidratantes"/"Hidrantes".
- Copie o código e o relato LITERALMENTE. Não normalize códigos, não corrija datas, não invente defeitos, não traduza termos.
- A data declarada vai em "data" exatamente como escrita (mesmo se parecer errada, ex: "19/11/202"). A data dos carimbos [hh:mm, dd/mm/aaaa] vai em "dataMensagens".
- Se a mesma vistoria aparecer repetida (mesmo código e mesmo relato no mesmo lote), mantenha apenas uma.
- FOLHAS MANUSCRITAS: cada folha com cabeçalho de data (ex: "Sudoeste 09/11") é um lote. Os itens são "número - relato" (ex: "45 - OK", "9 - Tampa quebrada"). O código é SÓ o número, copiado como escrito (ex: "013", "45"); não invente prefixo de letras.
- Números que agrupam itens com chave/colchete ou ficam na margem (ex: "101", "304", "QN 304", "CSW 5 e 6", "RSW 7") são quadras/locais, NÃO hidrantes: vão no campo "local" dos itens do grupo.
- Itens riscados (traço, rabisco ou cancelados) NÃO entram, mesmo que o número ainda seja legível; se o número foi reescrito ao lado, vale o reescrito. Um número sem relato entra com relato vazio.
- Um item só com "OK" (ex: "45 - OK") é OPERANTE sem problemas: relato "OK" e status OPERANTE.
- Extraia SOMENTE o que está neste conteúdo.
- Nunca omita itens. Se algo estiver ilegível, registre em "avisos".`;

const getClientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();

const isRateLimited = (key, max = RATE_LIMIT_MAX) => {
  const now = Date.now();
  const bucket = (rateBuckets.get(key) || []).filter(ts => now - ts < RATE_LIMIT_WINDOW_MS);
  if (bucket.length >= max) { rateBuckets.set(key, bucket); return true; }
  bucket.push(now);
  rateBuckets.set(key, bucket);
  return false;
};

const isAllowedOrigin = (req) => {
  const origin = String(req.headers.origin || '');
  if (!origin) return false;
  let originHost;
  try { originHost = new URL(origin).host.toLowerCase(); } catch { return false; }
  const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (reqHost && originHost === reqHost) return true;
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(originHost);
};

const fetchRbacUsers = async () => {
  if (rbacCache.users && Date.now() - rbacCache.at < RBAC_CACHE_MS) return rbacCache.users;
  const url = `${SUPABASE_URL}/rest/v1/netuno_hydrant_mutations?id=eq.rbac_system_users&select=payload`;
  const resp = await fetch(url, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } });
  if (!resp.ok) throw new Error(`Supabase HTTP ${resp.status}`);
  const rows = await resp.json();
  const payload = rows?.[0]?.payload;
  const users = Array.isArray(payload?.users) ? payload.users : (Array.isArray(payload) ? payload : []);
  rbacCache = { at: Date.now(), users };
  return users;
};

/** Retorna true se a matrícula tem perfil admin (mesma regra do login em App.jsx). */
const isAdminMatricula = async (matricula) => {
  const mat = String(matricula || '').trim().toLowerCase();
  if (!mat) return false;
  const users = await fetchRbacUsers();
  const found = users.find(u => String(u?.matricula || '').trim().toLowerCase() === mat);
  if (found) return found.role === 'admin';
  return FALLBACK_ADMINS.has(mat);
};

const pickGeminiKey = () => {
  const keys = String(process.env.GEMINI_API_KEY || '').split(',').map(k => k.trim()).filter(Boolean);
  if (keys.length === 0) return null;
  return keys[Math.floor(Math.random() * keys.length)];
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido. Utilize POST.' });

  if (!isAllowedOrigin(req)) {
    return res.status(403).json({ error: 'Origem não autorizada.' });
  }

  const ip = getClientIp(req);
  if (isRateLimited(`ip:${ip}`)) {
    return res.status(429).json({ error: 'Muitas requisições. Aguarde 1 minuto e tente novamente.' });
  }

  const matricula = String(req.headers['x-netuno-matricula'] || '').trim().slice(0, 40);
  let isAdmin = false;
  try {
    isAdmin = await isAdminMatricula(matricula);
  } catch (err) {
    return res.status(503).json({ error: `Não foi possível conferir o perfil no Supabase: ${err.message}` });
  }
  if (!isAdmin) {
    return res.status(403).json({ error: 'Recurso exclusivo do perfil administrador.' });
  }
  if (isRateLimited(`mat:${matricula.toLowerCase()}`, RATE_LIMIT_MATRICULA_MAX)) {
    return res.status(429).json({ error: 'Muitas requisições para esta matrícula. Aguarde 1 minuto.' });
  }

  const apiKey = pickGeminiKey();
  if (!apiKey) return res.status(503).json({ error: 'GEMINI_API_KEY não configurada no servidor.' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'JSON inválido.' }); }
  }
  const text = String(body?.text || '').slice(0, MAX_TEXT_CHARS);
  // Contexto digitado pelo usuário (região, vistoriador), enviado junto de cada foto — não contém vistorias.
  const contexto = String(body?.contexto || '').slice(0, 2000);
  const images = Array.isArray(body?.images) ? body.images.slice(0, MAX_IMAGES) : [];

  if (!text.trim() && images.length === 0) {
    return res.status(400).json({ error: 'Envie o texto das vistorias e/ou ao menos uma imagem.' });
  }

  const ctxBlock = contexto.trim() ? `\n\n=== CONTEXTO INFORMADO PELO USUÁRIO (use para região, vistoriador e equipe; NÃO extraia itens daqui) ===\n${contexto}` : '';
  const parts = [{ text: `${SYSTEM_PROMPT}\n\nData de hoje (referência): ${new Date().toISOString().slice(0, 10)}${ctxBlock}\n\n=== CONTEÚDO ENVIADO ===\n${text || '(somente imagens)'}` }];
  for (const img of images) {
    const mime = String(img?.mimeType || 'image/jpeg');
    const data = String(img?.data || '').replace(/^data:[^;]+;base64,/, '');
    if (!/^image\/(jpeg|png|webp)$/.test(mime) || !data) continue;
    parts.push({ inlineData: { mimeType: mime, data } });
  }

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), GEMINI_TIMEOUT_MS);
  try {
    // Se o modelo principal estiver sobrecarregado (503/500/429), tenta os reservas em ordem; o prazo (abort) é um só para as duas chamadas.
    const payload = JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA }
    });
    let resp;
    let usedModel = GEMINI_MODEL;
    for (const model of [GEMINI_MODEL, ...GEMINI_FALLBACK_MODELS]) {
      usedModel = model;
      resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        signal: abort.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: payload
      });
      if (![429, 500, 503].includes(resp.status)) break;
    }

    const raw = await resp.json().catch(() => null);
    if (!resp.ok) {
      const msg = raw?.error?.message || `HTTP ${resp.status}`;
      return res.status(502).json({ error: `Falha na IA: ${msg}` });
    }

    const outText = raw?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
    let extraction;
    try { extraction = JSON.parse(outText); } catch {
      return res.status(502).json({ error: 'A IA retornou um formato inesperado. Tente novamente.' });
    }
    if (!Array.isArray(extraction?.lotes)) extraction = { lotes: [], avisos: 'Nenhum lote identificado.' };
    // O Gemini não aceita enum vazio: INDEFINIDO volta como '' para o núcleo de regras do cliente.
    for (const lote of extraction.lotes) {
      for (const it of (Array.isArray(lote?.itens) ? lote.itens : [])) {
        if (String(it?.status || '').toUpperCase() === 'INDEFINIDO') it.status = '';
      }
    }

    return res.status(200).json({ ok: true, model: usedModel, extraction });
  } catch (err) {
    if (err?.name === 'AbortError') {
      return res.status(504).json({ error: 'A IA demorou demais para ler este conteúdo. Tente de novo ou envie uma foto mais nítida/recortada.' });
    }
    return res.status(500).json({ error: `Erro ao interpretar: ${err.message}` });
  } finally {
    clearTimeout(timer);
  }
}
