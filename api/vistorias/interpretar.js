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
 *  - Requer header `x-netuno-admin-code` igual a NETUNO_BATCH_ADMIN_CODE (variável da Vercel).
 *  - Limite de requisições por IP (melhor esforço, por instância).
 */
import crypto from 'crypto';

const GEMINI_MODEL = process.env.NETUNO_BATCH_GEMINI_MODEL || 'gemini-3.8-flash';
const MAX_IMAGES = 10;
const MAX_TEXT_CHARS = 30000;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 8;
const rateBuckets = new Map();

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
                status: { type: 'STRING', enum: ['OPERANTE', 'INOPERANTE', ''], description: 'OPERANTE ou INOPERANTE se explícito no relato; vazio se não for possível afirmar.' },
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

const isRateLimited = (ip) => {
  const now = Date.now();
  const bucket = (rateBuckets.get(ip) || []).filter(ts => now - ts < RATE_LIMIT_WINDOW_MS);
  if (bucket.length >= RATE_LIMIT_MAX) { rateBuckets.set(ip, bucket); return true; }
  bucket.push(now);
  rateBuckets.set(ip, bucket);
  return false;
};

const safeEqual = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a || '')).digest();
  const hb = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(ha, hb);
};

const pickGeminiKey = () => {
  const keys = String(process.env.GEMINI_API_KEY || '').split(',').map(k => k.trim()).filter(Boolean);
  if (keys.length === 0) return null;
  return keys[Math.floor(Math.random() * keys.length)];
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-netuno-admin-code');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido. Utilize POST.' });

  const expectedCode = process.env.NETUNO_BATCH_ADMIN_CODE;
  if (!expectedCode) {
    return res.status(503).json({ error: 'Recurso não configurado no servidor: defina NETUNO_BATCH_ADMIN_CODE nas variáveis de ambiente da Vercel.' });
  }
  if (!safeEqual(req.headers['x-netuno-admin-code'], expectedCode)) {
    return res.status(401).json({ error: 'Código de administrador inválido.' });
  }

  const ip = getClientIp(req);
  if (isRateLimited(ip)) {
    return res.status(429).json({ error: 'Muitas requisições. Aguarde 1 minuto e tente novamente.' });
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

    return res.status(200).json({ ok: true, model: GEMINI_MODEL, extraction });
  } catch (err) {
    return res.status(500).json({ error: `Erro ao interpretar: ${err.message}` });
  }
}
