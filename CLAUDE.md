# CLAUDE.md — Netuno (Super Argos 2.1)

## Regra 0 — As diretrizes do projeto estão no `GEMINI.md`
Antes de qualquer tarefa, leia e siga **todas** as regras de `GEMINI.md` (fonte da verdade, workflow, deploy contínuo,
abastecimento da base, lotes do Sgt Honorato, Sniper V9, credenciais do GitHub). Este arquivo existe porque o Claude Code
só carrega `CLAUDE.md` automaticamente; o `GEMINI.md` continua sendo a referência principal e as duas devem ficar em sincronia.
Responda ao usuário sempre em português.

## Concorrência entre conversas (OBRIGATÓRIO)
O usuário trabalha com várias conversas ao mesmo tempo (Claude Code e Gemini/Antigravity). Sem estas regras, uma conversa
altera arquivos que outra está editando, commits levam código alheio e o build quebra. Detalhes completos: regra 7 do `GEMINI.md`.

### 1. Escolha o modo de trabalho no início da tarefa
- **Modo A — Worktree (preferido para tarefas de código):** a conversa trabalha numa pasta/branch própria (sessão aberta com
  worktree no app do Claude, ou `git worktree add ../netuno-<tarefa> -b <tarefa> origin/main`). Ninguém vê seus arquivos
  pela metade. A fila só é necessária na **integração** (passo 3).
  - Ao criar a worktree: rode `npm install` e copie o `.env` da pasta principal (não é versionado).
- **Modo B — Pasta principal (`argosa 2-1`):** a fila vale para a **tarefa inteira**: entre na fila antes de alterar o
  primeiro arquivo e só libere depois do push.

### 2. Fila de tarefas (`scripts/task_queue.cjs`)
```bash
node scripts/task_queue.cjs enqueue "<resumo>" "<id_da_conversa>"   # gera TASK-N
node scripts/task_queue.cjs wait TASK-N                              # bloqueia até ser a sua vez
node scripts/task_queue.cjs heartbeat TASK-N                         # a cada ~10 min em tarefas longas
node scripts/task_queue.cjs complete TASK-N                          # após o push (ou: fail TASK-N "<motivo>")
node scripts/task_queue.cjs status
```
- A fila fica em `.git/netuno_task_queue.json` (compartilhada por todas as worktrees, fora do versionamento).
- Lock sem heartbeat por **30 min** expira e passa para a próxima conversa. Se `heartbeat` responder que o lock foi
  perdido, **pare de alterar arquivos** e enfileire de novo.
- Nunca libere (`complete`/`fail`) a tarefa de outra conversa.

### 3. Integração na `main` (com o lock na mão, nos dois modos)
1. Atualize: `git pull --rebase origin main` (Modo B) ou `git fetch origin && git rebase origin/main` (Modo A).
2. `npm run build` precisa passar.
3. Commit (regra 4) e push: `git push origin main` (Modo B) ou `git push origin HEAD:main` (Modo A).
4. `complete TASK-N`. No Modo A, depois do merge, remova a worktree (`git worktree remove <pasta>`).

### 4. Commitar somente o que a própria conversa alterou
- `git add <arquivo1> <arquivo2>` com os nomes explícitos. **Proibido** `git add .`, `git add -A`, `git commit -a`.
- Antes do commit, confira `git diff --cached`: só pode haver trechos desta tarefa.
- Se um arquivo da tarefa tiver alterações de outra conversa (mudou em disco sem você ter editado, ou o diff traz trechos
  que você não escreveu): **pare e pergunte ao usuário**. Não commite junto, não reverta, não use `git stash`,
  `git checkout -- <arquivo>` nem `git reset` em alterações alheias.
- Um assunto por commit, feito logo ao terminar a tarefa; nada fica pela metade na pasta principal esperando outra conversa.

## Fotos de perfil dos hidrantes — modelo oficial: Sniper V9 (mosaico)
Toda extração de fotos de hidrantes, de qualquer cidade e em qualquer conversa, usa **`scripts/extract_hydrants_sniper.cjs` (Sniper V9)**.
Leia a regra 9 do `GEMINI.md` e o `STREETVIEW_PIPELINE.md` antes de rodar. **Modo único, sempre em lote (o mais econômico):**
não há modo a escolher. Use `--ra=<cidade>` (+ `--limit=N`) ou `--missing`; sem argumentos o script só termina lotes pendentes.
Toda execução retoma sozinha os lotes que ficaram pendentes (PC desligado etc.), então rode em segundo plano. **Não entre na fila
antes**: o script entra na fila só para gravar a base e faz sozinho build/commit/push/`complete` (lock liberado em minutos).
`--skip-audited` para não repetir auditados, `--sem-gravar` para teste. Não filtrar hidrantes soterrados/tampa concretada.
Confira algumas fotos aprovadas depois que o script terminar (foto ruim: commit novo, pela fila).
**Sniper rodando não bloqueia nada:** não espere ele acabar para desenvolver outras coisas; enquanto o Google processa, ele só
cria fotos novas (não versionadas) em `public/hidrantes/<ra>/`. Nunca inclua essas fotos/relatórios nos commits de outra tarefa.
