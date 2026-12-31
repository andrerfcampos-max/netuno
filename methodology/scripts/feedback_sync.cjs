#!/usr/bin/env node
/**
 * Sincronizador local de feedbacks do Supabase (Msg. ao Desenvolvedor).
 * Módulo genérico exportável (suporta Vite e Next.js).
 *
 * Uso:
 *   node methodology/scripts/feedback_sync.cjs pull
 *   node methodology/scripts/feedback_sync.cjs dispatch [--ids=DEV-1,DEV-2] [--model=flash] [--force]
 *   node methodology/scripts/feedback_sync.cjs resolve <ID> "<mensagem opcional>"
 */

const fs = require("fs");
const path = require("path");

function findRepoRoot(startDir) {
  // Em worktree o ".git" é um arquivo: .env e a caixa de entrada ficam na pasta principal
  try {
    const commonDir = require("child_process")
      .execSync("git rev-parse --path-format=absolute --git-common-dir", {
        cwd: startDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      })
      .trim();
    if (commonDir) return path.dirname(commonDir);
  } catch {
    // sem Git no PATH: procura a pasta subindo os diretórios
  }
  let dir = startDir;
  while (dir !== path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
    dir = path.dirname(dir);
  }
  return path.resolve(__dirname, "..", "..");
}

const ROOT_DIR = findRepoRoot(__dirname);
const INBOX_DIR = path.join(ROOT_DIR, ".git", "feedback_inbox");

function loadEnv() {
  const env = { ...process.env };
  for (const filename of [".env.local", ".env"]) {
    const filePath = path.join(ROOT_DIR, filename);
    if (!fs.existsSync(filePath)) continue;
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!env[key]) env[key] = val;
    }
  }
  return env;
}

function getSupabaseConfig() {
  const env = loadEnv();
  const url = (
    env.VITE_SUPABASE_URL ||
    env.NEXT_PUBLIC_SUPABASE_URL ||
    env.SUPABASE_URL ||
    ""
  ).replace(/\/+$/, "");
  const key =
    env.VITE_SUPABASE_ANON_KEY ||
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    env.SUPABASE_ANON_KEY ||
    "";

  if (!url || !key || url.includes("seu-projeto.supabase.co")) {
    console.error(
      "[FeedbackSync] Supabase não configurado em .env / .env.local.\n" +
        "Preencha VITE_SUPABASE_URL/VITE_SUPABASE_ANON_KEY (ou NEXT_PUBLIC_SUPABASE_*) para sincronizar relatos."
    );
    process.exit(1);
  }
  return { url, key };
}

function buildHeaders(key, extra = {}) {
  const headers = { apikey: key, ...extra };
  // Chaves legacy anon são JWT (eyJ...); chaves sb_publishable_ não usam Bearer
  if (key.startsWith("eyJ")) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

async function saveAttachment(att, itemDir) {
  fs.mkdirSync(itemDir, { recursive: true });
  const safeName = (att.name || "anexo").replace(/[^a-zA-Z0-9._-]/g, "_");
  const destPath = path.join(itemDir, safeName);

  if (att.url && att.url.startsWith("data:")) {
    const match = att.url.match(/^data:[^;]+;base64,(.+)$/);
    if (match) {
      fs.writeFileSync(destPath, Buffer.from(match[1], "base64"));
      return destPath;
    }
  } else if (att.url && /^https?:\/\//i.test(att.url)) {
    const res = await fetch(att.url);
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(destPath, buf);
      return destPath;
    }
  }
  return null;
}

async function transcribeAudioWithGemini(filePath, mimeType, geminiApiKey) {
  if (!geminiApiKey || !fs.existsSync(filePath)) return null;
  try {
    const audioBase64 = fs.readFileSync(filePath).toString("base64");
    const safeMime = (mimeType || "audio/webm").split(";")[0].trim();
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(geminiApiKey)}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: "Transcreva fielmente em português o áudio enviado por um usuário em campo reportando um problema ou sugestão de software. Retorne apenas a transcrição limpa, sem comentários extras.",
              },
              {
                inline_data: {
                  mime_type: safeMime,
                  data: audioBase64,
                },
              },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      console.warn(`[FeedbackSync] ⚠️ Transcrição falhou (HTTP ${res.status}): ${path.basename(filePath)}`);
      return null;
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return text ? text.trim() : null;
  } catch (err) {
    console.warn(`[FeedbackSync] ⚠️ Transcrição falhou: ${err.message}`);
    return null;
  }
}

async function pullFeedbacks() {
  const env = loadEnv();
  const geminiApiKey = env.GEMINI_API_KEY || "";
  const { url, key } = getSupabaseConfig();
  const endpoint = `${url}/rest/v1/dev_feedback?status=in.(open,in_progress)&order=created_at.desc`;
  const res = await fetch(endpoint, {
    headers: buildHeaders(key),
  });

  if (!res.ok) {
    const text = await res.text();
    console.error(`[FeedbackSync] Erro ao consultar Supabase (${res.status}): ${text}`);
    process.exit(1);
  }

  const rows = await res.json();
  fs.mkdirSync(INBOX_DIR, { recursive: true });

  const sections = [
    `# Caixa de Entrada — Mensagens ao Desenvolvedor`,
    `Atualizado em: ${new Date().toLocaleString("pt-BR")}`,
    `Total em aberto / em correção: **${rows.length}**`,
    "",
  ];

  for (const row of rows) {
    const itemDir = path.join(INBOX_DIR, row.id);
    const savedFiles = [];
    const replies = Array.isArray(row.replies) ? row.replies : [];
    const replyAttachments = replies.flatMap((r) =>
      Array.isArray(r.attachments) ? r.attachments : []
    );
    const allAttachments = [
      ...(Array.isArray(row.attachments) ? row.attachments : []),
      ...replyAttachments,
    ];
    for (const att of allAttachments) {
      try {
        const localPath = await saveAttachment(att, itemDir);
        if (localPath) {
          const isAudio = att.kind === "audio" || (att.mimeType || "").startsWith("audio/");
          let transcript = null;
          if (isAudio && geminiApiKey) {
            // GEMINI_API_KEY pode ser uma lista separada por vírgulas: tenta uma de cada vez
            for (const k of geminiApiKey.split(",").map((s) => s.trim()).filter(Boolean)) {
              transcript = await transcribeAudioWithGemini(localPath, att.mimeType, k);
              if (transcript) break;
            }
          }
          savedFiles.push({
            name: att.name,
            localPath,
            kind: att.kind || (isAudio ? "audio" : "file"),
            transcript,
          });
        }
      } catch {
        // ignora erro individual de download
      }
    }

    sections.push(`## ${row.id} — ${row.title}`);
    sections.push(
      `- **Status:** ${row.status} | **Tipo:** ${row.category} | **Prioridade:** ${row.priority}`
    );
    sections.push(
      `- **Remetente:** ${row.sender_name} (${row.sender_role}) em ${new Date(row.created_at).toLocaleString("pt-BR")}`
    );
    if (row.page_context) {
      sections.push(`- **Contexto:** \`${row.page_context}\``);
    }
    sections.push("", "**Descrição:**", row.description, "");

    if (savedFiles.length > 0) {
      sections.push("**Anexos baixados:**");
      for (const f of savedFiles) {
        sections.push(`- [${f.kind}] ${f.name} -> \`${f.localPath}\``);
        if (f.transcript) {
          sections.push(`  - **Transcrição automática:** "${f.transcript}"`);
        }
      }
      sections.push("");
    }

    if (replies.length > 0) {
      sections.push("**Histórico de conversa:**");
      for (const r of replies) {
        sections.push(`- **${r.author}** (${r.role}): ${r.message}`);
      }
      sections.push("");
    }
    sections.push("---", "");
  }

  const indexPath = path.join(INBOX_DIR, "INDEX.md");
  fs.writeFileSync(indexPath, sections.join("\n"), "utf8");
  console.log(`[FeedbackSync] ✅ ${rows.length} relato(s) sincronizado(s) em: ${indexPath}`);
}

async function resolveFeedback(id, summary) {
  if (!id) {
    console.error('Uso: node methodology/scripts/feedback_sync.cjs resolve <ID> "<resumo opcional>"');
    process.exit(1);
  }
  const { url, key } = getSupabaseConfig();
  const getRes = await fetch(
    `${url}/rest/v1/dev_feedback?id=eq.${encodeURIComponent(id)}&select=id,replies`,
    {
      headers: buildHeaders(key),
    }
  );
  if (!getRes.ok) {
    console.error(`[FeedbackSync] Erro ao buscar ${id}: ${await getRes.text()}`);
    process.exit(1);
  }
  const rows = await getRes.json();
  if (!rows.length) {
    console.error(`[FeedbackSync] Relato ${id} não encontrado.`);
    process.exit(1);
  }

  const now = new Date().toISOString();
  const existingReplies = Array.isArray(rows[0].replies) ? rows[0].replies : [];
  const newReply = {
    id: `rep-${Date.now()}`,
    author: "Equipe Dev / Técnica",
    role: "developer",
    message: summary
      ? `🔧 Corrigido e publicado: ${summary}`
      : "🔧 Demanda corrigida e publicada! Por favor, teste novamente e confirme se ficou tudo certo.",
    createdAt: now,
  };

  const patchRes = await fetch(
    `${url}/rest/v1/dev_feedback?id=eq.${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: buildHeaders(key, {
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      }),
      body: JSON.stringify({
        status: "resolved",
        replies: [...existingReplies, newReply],
        updated_at: now,
      }),
    }
  );

  if (!patchRes.ok) {
    console.error(`[FeedbackSync] Erro ao atualizar ${id}: ${await patchRes.text()}`);
    process.exit(1);
  }
  console.log(`[FeedbackSync] ✅ Relato ${id} marcado como 'Corrigido — Pronto p/ Teste'!`);
}

async function callConversationService(lsAddress, csrfToken, method, body) {
  const res = await fetch(
    `http://${lsAddress}/product.v1.ConversationService/${method}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": csrfToken,
      },
      body: JSON.stringify(body),
    }
  );
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} (${method}): ${await res.text()}`);
  }
  return res.json();
}

async function dispatchFeedbacks(args) {
  const lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS || "";
  const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN || "";
  const projectId = process.env.ANTIGRAVITY_PROJECT_ID || "";

  if (!lsAddress || !csrfToken) {
    console.error(
      "[FeedbackSync] Variáveis ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN não disponíveis neste terminal."
    );
    process.exit(1);
  }

  const indexPath = path.join(INBOX_DIR, "INDEX.md");
  if (!fs.existsSync(indexPath)) {
    console.error(
      `[FeedbackSync] ${indexPath} não encontrado. Execute "pull" antes de disparar.`
    );
    process.exit(1);
  }

  let filterIds = null;
  let model = "flash";
  let force = false;
  for (const arg of args) {
    if (arg.startsWith("--ids=")) {
      filterIds = new Set(
        arg
          .slice(6)
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      );
    } else if (arg.startsWith("--model=")) {
      model = arg.slice(8).trim() || "flash";
    } else if (arg === "--force") {
      force = true;
    }
  }

  const raw = fs.readFileSync(indexPath, "utf8");
  const sections = raw
    .split(/\r?\n(?=## DEV-)/)
    .filter((s) => s.startsWith("## DEV-"));

  let created = 0;
  let skipped = 0;

  for (const section of sections) {
    const firstLine = section.split(/\r?\n/)[0];
    const match = firstLine.match(/^## (DEV-\d+)\s+—\s+(.+)$/);
    if (!match) continue;

    const id = match[1].toUpperCase();
    if (filterIds && !filterIds.has(id)) continue;

    const summary = match[2].trim();
    const title = `[${id}] ${summary}`.slice(0, 80);

    if (!force) {
      try {
        const listBody = {
          pageSize: 20,
          includeArchived: false,
          tags: ["dev-feedback", id],
        };
        if (projectId) listBody.projectId = projectId;
        const existing = await callConversationService(
          lsAddress,
          csrfToken,
          "ListConversations",
          listBody
        );
        const active = Array.isArray(existing.conversations)
          ? existing.conversations[0]
          : null;
        if (active) {
          skipped++;
          console.log(
            `SKIP ${id} -> já possui conversa ativa: ${active.id} (${active.annotations?.title || title})`
          );
          continue;
        }
      } catch (err) {
        console.warn(`[FeedbackSync] Aviso ao checar duplicidade de ${id}: ${err.message}`);
      }
    }

    const promptText = [
      `Trate EXCLUSIVAMENTE a mensagem ao desenvolvedor **${id}**.`,
      ``,
      `Detalhes sincronizados em \`.git/feedback_inbox/INDEX.md\`:`,
      ``,
      section.trim(),
      ``,
      `Instruções obrigatórias:`,
      `1. Leia \`methodology/METHODOLOGY.md\` e \`methodology/DEV_FEEDBACK.md\`.`,
      `2. Inspecione os anexos em \`.git/feedback_inbox/${id}/\` (prints ou áudios \`.webm\` via \`read_file\`).`,
      `3. Diagnostique a causa raiz no código. Como pode haver outras conversas tratando outros relatos em paralelo, respeite rigorosamente o controle de concorrência (\`Modo A — Worktree\` ou \`scripts/task_queue.cjs\` antes de editar/commitar).`,
      `4. Após corrigir, validar \`npm run build\`, fazer commit isolado e push, marque como resolvido com:`,
      `   \`node methodology/scripts/feedback_sync.cjs resolve ${id} "<resumo objetivo da correção>"\``,
    ].join("\n");

    const createBody = {
      title,
      model,
      tags: ["dev-feedback", id],
      prompt: [{ text: promptText }],
    };
    if (projectId) createBody.projectId = projectId;

    const data = await callConversationService(
      lsAddress,
      csrfToken,
      "CreateConversation",
      createBody
    );
    created++;
    console.log(`OK ${id} -> ${data.conversation?.id} (${title})`);
  }

  console.log(
    `[FeedbackSync] ✅ Disparo concluído: ${created} criada(s), ${skipped} ignorada(s) por já terem conversa ativa.`
  );
}

(async () => {
  const [, , cmd, arg1, ...rest] = process.argv;
  if (cmd === "pull") {
    await pullFeedbacks();
  } else if (cmd === "dispatch") {
    await dispatchFeedbacks([arg1, ...rest].filter(Boolean));
  } else if (cmd === "resolve") {
    await resolveFeedback(arg1, rest.join(" ").trim());
  } else {
    console.log(
      "Uso: node methodology/scripts/feedback_sync.cjs <pull | dispatch [--ids=DEV-1,DEV-2] [--model=flash] [--force] | resolve <ID> [resumo]>"
    );
  }
})();
