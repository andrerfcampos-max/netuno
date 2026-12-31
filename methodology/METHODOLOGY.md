# Metodologia de Desenvolvimento — Guia Genérico

Este documento reúne as regras **genéricas e reutilizáveis** de engenharia, concorrência entre conversas, automação via `workflow.json` e segurança de credenciais. Ele é independente de projeto e pode ser exportado para qualquer repositório.

Os dados específicos de cada projeto (nome, repositório, URL de produção, especificação técnica) ficam apenas nos arquivos da raiz (`GEMINI.md` e `CLAUDE.md`).

---

## 1. Fluxo por Etapas (`workflow.json` + `run_automation.js`)

- Quando o projeto utilizar pipeline automatizada, `workflow.json` é a fonte da verdade das etapas (`steps`).
- Não codifique funcionalidades complexas manualmente na base de código, salvo solicitação expressa de conserto pontual.
- Para propor novas implementações no fluxo automatizado, formule e adicione uma etapa com `"status": "pending"` e um `"prompt"` claro e autossuficiente na lista `"steps"` do `workflow.json`.
- Após aprovação, execute `node run_automation.js` para rodar as etapas pendentes em sequência, com validação, commit isolado e registro automático em `historico_implementacoes.md`.

---

## 2. Deploy Contínuo e Validação

- Toda e qualquer alteração (via `run_automation.js` ou ajuste pontual) deve passar pelo build do projeto (ex.: `npm run build`), ser commitada isoladamente e enviada via `git push origin main` (ou `git push origin HEAD:main` em worktree).
- Nunca deixe commits retidos apenas localmente quando houver deploy automático configurado.

---

## 3. Controle de Concorrência entre Conversas (Task Queue + Worktrees + Commit Isolado)

Objetivo: evitar colisões, conflitos no Git (`index.lock`), commits levando código de outra conversa, perda acidental de código e builds corrompidos quando houver múltiplos chats/agentes trabalhando em paralelo.

### 3.1 Modo de trabalho (escolhido no início da tarefa)
- **Modo A — Worktree (preferido para tarefas de código):**
  - Crie uma pasta/branch própria: `git worktree add ../<projeto>-<tarefa> -b <tarefa> origin/main`
  - Instale dependências (`npm install`) e copie `.env` / `.env.local` da pasta principal.
  - Edição livre sem lock; a fila só é obrigatória na **integração** (3.3).
- **Modo B — Pasta principal:**
  - A fila vale para a **tarefa inteira**: nenhuma alteração de arquivo, build ou deploy antes de obter o lock, que só é liberado após o push.

### 3.2 Ciclo da Fila (`scripts/task_queue.cjs` — FIFO, uma conversa por vez)
1. **Enfileirar:** `node scripts/task_queue.cjs enqueue "<resumo_da_tarefa>" "<conversation_id>"` → gera `TASK-N` (`queued`).
2. **Aguardar a vez:** `node scripts/task_queue.cjs wait <taskId>` → bloqueia até o lock ser adquirido (`running`).
3. **Heartbeat:** em tarefas longas, `node scripts/task_queue.cjs heartbeat <taskId>` a cada ~10 min. Lock sem heartbeat por **30 min** expira e passa à próxima conversa. Se o heartbeat informar que o lock foi perdido, **pare de alterar arquivos** e enfileire de novo.
4. **Liberar:** após o push, `node scripts/task_queue.cjs complete <taskId>` (em erro impeditivo: `fail <taskId> "<motivo>"`). Nunca liberar a tarefa de outra conversa.
5. **Status:** `node scripts/task_queue.cjs status`.
- **Armazenamento:** a fila fica no diretório `.git` comum (compartilhado entre todas as worktrees e fora do versionamento).

### 3.3 Integração na `main` (com o lock na mão)
1. Atualizar: `git pull --rebase origin main` (Modo B) ou `git fetch origin && git rebase origin/main` (Modo A).
   - **Conflito no rebase:** manter as duas alterações (entender o que a outra conversa fez). Nunca descartar um lado inteiro (`--ours`/`--theirs`) nem usar `push --force`. Arquivo binário (ex.: `.xlsx`, APK) não se mescla: gerar de novo sobre a versão atualizada. Na dúvida, perguntar ao usuário.
2. Validar o build (`npm run build`).
3. Commit isolado (3.4) e push: `git push origin main` (Modo B) ou `git push origin HEAD:main` (Modo A).
4. `node scripts/task_queue.cjs complete <taskId>`; no Modo A, remover a worktree (`git worktree remove <pasta>`).

### 3.4 Commit isolado — somente o que a própria conversa alterou
- Use `git add <arquivos explícitos>`. **Proibido** `git add .`, `git add -A` e `git commit -a`.
- Confira `git diff --cached` antes do commit: apenas trechos desta tarefa.
- Se um arquivo da tarefa contiver alterações de outra conversa: **pare e pergunte ao usuário**. Não commite junto, não reverta e não use `git stash`, `git checkout -- <arquivo>` nem `git reset` sobre alterações alheias.
- Um assunto por commit, feito logo ao concluir a tarefa.

---

## 4. Segurança de Credenciais e Segredos

- **Nunca** grave tokens, senhas ou chaves de API em URL de remote, `.git/config`, scripts, `.md`, `workflow.json`, `task_queue.json`, commits ou mensagens de chat.
- Autenticação via **Git Credential Manager** (`credential.helper = manager`).
- Verificação rápida antes de push:
  - `git remote get-url origin` (deve vir sem token)
  - `Select-String -Path .git\config -Pattern 'ghp_'` (não deve retornar nada)
  - `git config --show-origin --get-all credential.helper` (deve mostrar `manager`)
- Arquivos de ambiente (`.env`, `.env.*`, `*.local`) ficam sempre no `.gitignore` e nunca devem ser commitados.
