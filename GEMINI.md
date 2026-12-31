# Diretrizes de Operação — Netuno

Você atua como Engenheiro de Software e Arquiteto neste projeto. Responda ao usuário sempre em português.

> **Sincronia Obrigatória:** `GEMINI.md` e `CLAUDE.md` contêm as regras exclusivas deste projeto e devem ser mantidos **sempre em sincronia** ao alterar qualquer diretriz.

---

## 1. Identificação do Projeto

- **Nome / Slug:** Netuno / `netuno`
- **Fonte da Verdade Técnica:** `memorial_DESCRITIVO.MD.txt` (especificação original imutável, incluindo a tabela de 33 problemas)
- **Guia de QA (Mobile e PWA em Campo):** `QA_TESTING_GUIDE.md`
- **Repositório GitHub:** `https://github.com/andrerfcampos-max/netuno`
- **Ambiente de Produção / Testes Mobile (Vercel):** `https://netuno-gpciu.vercel.app/`
- **Stack / Particularidades:** Vite + React + Tailwind + Supabase (`src/services/supabase.js`) + PWA / APK Android (`Netuno-SEI.apk`). A fila de tarefas fica em `.git/netuno_task_queue.json`.

---

## 2. Metodologia Genérica Obrigatória (`methodology/`)

Antes de executar qualquer tarefa, leia e siga **integralmente** os guias genéricos da pasta `methodology/`:

1. **`methodology/METHODOLOGY.md`** — Fluxo automatizado por etapas (`workflow.json` + `run_automation.js`, sem codificar funcionalidades complexas manualmente fora de etapa `pending`), validação de `npm run build` antes de commit/push para deploy contínuo na Vercel, controle de concorrência entre conversas (`Modo A — Worktree` vs. `Modo B — Pasta principal` com `scripts/task_queue.cjs` e commits isolados) e segurança de credenciais (Git Credential Manager).
2. **`methodology/DEV_FEEDBACK.md`** — Arquitetura de **Mensagem ao Desenvolvedor** (`dev_feedback` no Supabase, bucket `dev-feedback-files`, sincronizador CLI e armazenamento local em `.git/feedback_inbox/`).
   - **Comando `"MENSAGENS"` (1 Conversa por Mensagem, sem pedir autorização):** Sempre que o usuário digitar `mensagens` (ou equivalente), execute `node methodology/scripts/feedback_sync.cjs pull`, leia `.git/feedback_inbox/INDEX.md`, liste as pendentes (ID, tipo, contexto e resumo) e **abra direto uma conversa por mensagem**, juntando as que pedem a mesma coisa e pulando as que já têm conversa ativa (ID no título). Se duas mexem na mesma tela, avise para o usuário confirmar uma de cada vez. No **Claude Code**, use a ferramenta `start_session` (se o app limitar a quantidade, proponha as restantes como cartões); no **Antigravity**, `node methodology/scripts/feedback_sync.cjs dispatch [--ids=...]` (o `dispatch` só funciona lá). Cada conversa apresenta o entendimento e o plano e **espera a confirmação antes de implementar**; se o áudio vier cortado ou confuso, deduza a intenção e confirme a dedução. Se o usuário pedir um ID específico (ex.: `MENSAGEM DEV-057389`), trate apenas aquele relato na conversa atual. Em todos os casos, após corrigir e publicar, rode `node methodology/scripts/feedback_sync.cjs resolve <ID> "<resumo>"`.

---

## 3. Procedimentos Exclusivos do Projeto Netuno

### 3.1 Abastecimento da Base de Dados (Exportações do sistema legado)
- As exportações do sistema legado (`result (X).xlsx` ou `.csv`) podem conter campos parciais (`problemasHidrante` omitida, `codLocalidade` numérico).
- **NUNCA substitua a base de forma crua.** Use sempre: `npm run update-db` (ou `node scripts/update_database.cjs [caminho_do_arquivo]`).
- O script garante mapeamento de RAs por prefixo (`BSB`, `GUA`, `TAG`, `SAM`, `STM`, `REC`, etc.) e `codLocalidade`, preservação do catálogo histórico de defeitos, sanitização de coordenadas/`flgAtivo` e gravação dupla em `public/base-de-dados.xlsx` e `base-de-dados.xlsx`.
- Após atualizar, valide `npm run build`, faça commit isolado e `git push origin main`.

### 3.2 Vistorias em Lote do Militar Vistoriador Sgt Rrm Honorato (Via Chat)
- O militar **Sgt Rrm Honorato** (com equipe de apoio Sgt Freitas e Sgt Santiago pttc) envia vistorias transcritas em texto pelo chat para lançamento em lote.
- **Fluxo obrigatório:**
  1. **Normalização dos códigos:** converter códigos (ex.: `SAM 0082`, `TAG 00001`) para o formato canônico com 5 dígitos (`SAM00082`, `TAG00001`).
  2. **Mapeamento Q1 a Q7:** Q1 (`SIM` / `NÃO, FALTA LUVA`), Q2 (`SEM ALTERAÇÃO` / `SOTERRADO` / `COM VAZAMENTO` / `EMPERRADO`), Q3 (`SEM ALTERAÇÃO` / `LACRADA` / `QUEBRADA`), Q4 (`SIM` / `FALTA 1 TAMPÃO` / `FALTAM 2 TAMPÕES` / `FALTAM TODOS OS TAMPÕES`), Q5 (`SIM` Operante / `NÃO` Inoperante), Q6 e Q7 (defeitos catalogados e observações).
  3. **Gravação quádrupla + nuvem:** atualizar `public/hidrantes_df_oficial.json`, `public/hidrantes_df_oficial.csv`, `public/base-de-dados.xlsx` e `base-de-dados.xlsx`, arquivando `HISTORICO_VISTORIAS`.
  4. **Auditoria individual:** gerar evento `audit_event` (`create`, `entityType: 'vistoria'`) em lotes para `netuno_hydrant_mutations` no Supabase.
  5. **Atualização de missões:** buscar `netuno_missions` no Supabase e adicionar hidrantes concluídos em `completed_ids` + `updated_at`.
  6. **Comando:** `node scripts/import_honorato_inspections.cjs [caminho_do_arquivo_json]`.
  7. Seguir fila (`task_queue.cjs`), `npm run build`, commit isolado e `git push origin main`.

### 3.3 Extração de Fotos Street View — Sniper V9 Mosaico (`scripts/extract_hydrants_sniper.cjs`)
- **Modelo oficial desde 01/12/2026.** Toda extração de fotos de qualquer cidade, em qualquer conversa, usa o Sniper V9 (detalhes técnicos em `STREETVIEW_PIPELINE.md`).
- **100% via chat:** o usuário pede em linguagem natural (ex.: *"salve as fotos do Gama"*, *"extraia 30 hidrantes de Ceilândia"*, *"continue as fotos"*); o agente traduz para o comando:
  - Por RA: `node scripts/extract_hydrants_sniper.cjs --ra=[nome_da_ra]`
  - Faltantes no DF: `node scripts/extract_hydrants_sniper.cjs --missing`
  - Opções: `--limit=N`, `--force`, `--skip-audited`, `--report=relatorio_auditoria_sniper_loteN.json`, `--sem-gravar` (com `--debug-dir=<pasta>`), `--task=TASK-N`.
  - Sem argumentos: apenas retoma lotes pendentes salvos em `.sniper_estado/` (fora do Git).
- **Modo único (Lote Gemini Batch):** `gemini-3.8-flash`, mosaico 2x2 (4 vistas por chamada), foto final em zoom tático FOV 50° (`public/hidrantes/[ra]/[NOM_HIDRANTE].jpeg` e `_hd.jpeg`). **Não** filtrar hidrantes soterrados ou com tampa concretada.
- **Concorrência do Sniper:** **NÃO** entre na fila antes de rodar o Sniper e **NÃO** espere o lote terminar para desenvolver outras tarefas. Enquanto o Google processa, ele cria apenas fotos não versionadas; na hora de gravar a base, o próprio script entra na fila, faz `npm run build`, commit isolado, `git pull --rebase`, `git push origin main` e `complete`.
- **Conferência obrigatória:** ao concluir, abra algumas fotos aprovadas para confirmar que mostram hidrante real (foto ruim: corrigir em novo commit pela fila) e responda com o resumo de fotos salvas e consumo do relatório.
