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
const RATE_LIMIT_MAX = 8;
const RATE_LIMIT_MATRICULA_MAX = 12;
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
          data: { type: 'STRING', description: 'Data da vistoria declarada no texto (linha "Data ..."), copiada literalmente, ex: "23/ 11/2026" ou "19/11/202". Vazio se não houver.' },
          dataMensagens: { type: 'STRING', description: 'Data dos carimbos das mensagens do WhatsApp deste lote no formato DD/MM/AAAA. Vazio se não houver.' },
          vistoriador: { type: 'STRING', description: 'Militar vistoriador principal (primeiro nome da linha da equipe), ex: "Sgt Honorato".' },
          equipe: { type: 'STRING', description: 'Demais militares da equipe separados por vírgula, ex: "Sgt Freitas, Sgt Santiago (pttc)".' },
          itens: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                codigo: { type: 'STRING', description: 'Código do hidrante exatamente como escrito, ex: "TAG 00135", "TAG 000150", "SAM 0082".' },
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
  const images = Array.isArray(body?.images) ? body.images.slice(0, MAX_IMAGES) : [];

  if (!text.trim() && images.length === 0) {
    return res.status(400).json({ error: 'Envie o texto das vistorias e/ou ao menos uma imagem.' });
  }

  const parts = [{ text: `${SYSTEM_PROMPT}\n\nData de hoje (referência): ${new Date().toISOString().slice(0, 10)}\n\n=== CONTEÚDO ENVIADO ===\n${text || '(somente imagens)'}` }];
  for (const img of images) {
    const mime = String(img?.mimeType || 'image/jpeg');
    const data = String(img?.data || '').replace(/^data:[^;]+;base64,/, '');
    if (!/^image\/(jpeg|png|webp)$/.test(mime) || !data) continue;
    parts.push({ inlineData: { mimeType: mime, data } });
  }

  try {
    const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA
        }
      })
    });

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

    return res.status(200).json({ ok: true, model: GEMINI_MODEL, extraction });
  } catch (err) {
    return res.status(500).json({ error: `Erro ao interpretar: ${err.message}` });
  }
}
