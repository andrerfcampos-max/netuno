# Metodologia — Mensagem ao Desenvolvedor (`dev_feedback`)

Módulo genérico e exportável de feedback contínuo dentro da aplicação web, permitindo que usuários/testadores enviem relatos (bugs, sugestões, dúvidas) com texto, prints, arquivos e **áudio (estilo WhatsApp)** diretamente para o Supabase, e que o desenvolvedor/agente sincronize, analise, corrija e marque como resolvido via CLI.

---

## 1. Arquitetura do Módulo

1. **Banco & Storage (Supabase):**
   - Script SQL isolado: `methodology/supabase/dev_feedback.sql`
   - Template de componente React: `methodology/templates/DevFeedbackPanel.tsx.template`
   - Tabela: `public.dev_feedback`
   - Bucket público de anexos: `dev-feedback-files`
   - Variáveis de ambiente suportadas (Vite ou Next.js):
     - `VITE_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL`
     - `VITE_SUPABASE_ANON_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`

2. **Sincronizador Local (CLI):**
   - Script: `methodology/scripts/feedback_sync.cjs` (ou copiado para `scripts/feedback_sync.cjs` no projeto)
   - Salva localmente em `.git/feedback_inbox/INDEX.md` (fora do versionamento Git) e baixa imagens, arquivos e áudios anexados para `.git/feedback_inbox/<ID>/`.

3. **Ciclo de Vida dos Status:**
   - `open` (Em aberto) → criado pelo testador/usuário na interface.
   - `in_progress` (Em correção) → em análise/correção.
   - `resolved` (Corrigido — Testar) → marcado pelo desenvolvedor após build + deploy.
   - `approved` (Aprovado) → validado pelo testador na interface.
   - `wont_fix` (Arquivado) → descartado/arquivado.

---

## 2. Protocolo do Comando `"MENSAGENS"` (Fluxo do Desenvolvedor / Agente)

Sempre que o usuário enviar **`MENSAGENS`** (ou equivalente para verificar relatos pendentes) no chat:

1. **Puxar e listar relatos em aberto / em correção (Triagem):**
   ```bash
   node methodology/scripts/feedback_sync.cjs pull
   ```
   - Ler `.git/feedback_inbox/INDEX.md`.
   - Apresentar a lista numerada das mensagens pendentes (ID `DEV-XXXXXX`, título/resumo, contexto e quantidade de anexos).

2. **Abrir 1 conversa por mensagem, direto, sem pedir autorização:**
   - Juntar numa só conversa as mensagens que pedem a mesma coisa; pular as que já têm conversa ativa (ID no título).
   - Se duas mensagens mexem na mesma tela, avisar o usuário para confirmar uma de cada vez (a segunda só depois do push da primeira).
   - **Claude Code:** abrir cada uma com a ferramenta `start_session`, com o ID no título e a transcrição completa no briefing. Se o app limitar a quantidade, propor as restantes como cartões.
   - **Antigravity:** usar o `dispatch` (só funciona lá, depende das variáveis `ANTIGRAVITY_*`):
     ```bash
     node methodology/scripts/feedback_sync.cjs dispatch
     # ou filtrando IDs específicos:
     node methodology/scripts/feedback_sync.cjs dispatch --ids=DEV-057389,DEV-692602
     ```
   - Cada conversa apresenta o entendimento e o plano e **espera a confirmação antes de implementar**. Se o áudio vier cortado ou confuso, o agente deduz a intenção e confirma a dedução.
   - Se o usuário pedir um único relato (ex.: `MENSAGEM DEV-057389`), tratar apenas aquele ID na conversa atual.

3. **Analisar, corrigir e publicar (dentro da conversa individual):**
   - Inspecionar os anexos baixados em `.git/feedback_inbox/<ID>/` (prints/imagens, arquivos e áudios `.webm` / transcrições).
   - Diagnosticar a causa raiz e aplicar a correção respeitando rigorosamente as regras de concorrência (`methodology/METHODOLOGY.md`: worktree/fila `task_queue.cjs`, `npm run build`, commit isolado e `git push`).

4. **Marcar cada relato como corrigido:**
   ```bash
   node methodology/scripts/feedback_sync.cjs resolve <ID> "<Resumo objetivo da correção aplicada>"
   ```
   - Altera o `status` para `resolved` no Supabase e adiciona uma resposta no histórico com `role: "developer"`, deixando pronto para o usuário validar na interface.

---

## 3. Boas Práticas de UI e Áudio em Campo

- **Foco na tela:** Ao abrir a aba/modal de **Mensagem ao Desenvolvedor**, ocultar ou sobrepor as seções principais para não acumular conteúdo na visão do usuário (especialmente em mobile).
- **Anexos multi-entrada:** Priorizar botão **Anexar** (`<input type="file">`), captura de câmera em mobile, colagem via `Ctrl+V` e drag-and-drop para prints e arquivos, evitando depender de `getDisplayMedia` (instável em navegadores mobile).
- **Áudio estilo WhatsApp (`MediaRecorder`):**
  - Botão de microfone ao lado da caixa de mensagem com **toque para gravar / toque para parar**, contador de tempo ao vivo, botão de cancelar/descartar e player `<audio controls>` de pré-escuta antes do envio.
  - Detectar formato suportado no dispositivo (`audio/mp4` no iOS Safari; `audio/webm;codecs=opus` / `audio/webm` no Android/Desktop) e enviar ao bucket `dev-feedback-files` com `kind: "audio"` no JSON `attachments`.
  - Se o projeto possuir `GEMINI_API_KEY`, o sincronizador pode transcrever os áudios automaticamente durante o `pull` e incluir a transcrição no `INDEX.md`.
- **Contexto e Identificação:** Armazenar o nome do remetente em `localStorage` com chave própria do projeto (ex.: `<projeto>_feedback_sender_v1`) e registrar automaticamente em `page_context` o contexto atual da tela/usuário e resolução (`window.innerWidth x window.innerHeight`).
