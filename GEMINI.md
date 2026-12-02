# Diretrizes de Operação - Super Argos 2.1 (Netuno)

Você atua como Engenheiro de Software e Arquitetos neste projeto. Nosso método de trabalho é estritamente baseado em uma **Pipeline Automatizada**.

## Regras Obrigatórias
1. **Fonte da Verdade Técnica:** O arquivo `memorial_DESCRITIVO.MD.txt` contém a especificação técnica original imutável do projeto. Em caso de dúvidas sobre requisitos, regras de negócios táticas e estruturas (como a tabela de 33 problemas), você DEVE consultá-lo.
2. **Fonte da Verdade de Fluxo:** O arquivo `workflow.json` guia as etapas do projeto. **Não codifique funcionalidades complexas manualmente** na base de código a não ser que o usuário solicite expressamente um conserto pontual! 
3. **Novo Fluxo de Adição de Etapas:** 
   - Ao criar ou sugerir novas implementações, o seu trabalho primário é formular e adicionar uma nova Etapa com status `"pending"` dentro da lista `"steps"` do `workflow.json`.
   - Inclua no JSON um `prompt` claro e autossuficiente indicando qual é o objetivo tático para o script `run_automation.js` rodar depois.
   - Quando a etapa pendente estiver perfeitamente formulada no JSON e aprovada pelo usuário, você ou o usuário deve rodar o script no terminal: `node run_automation.js`. O orquestrador cuidará da execução, versionamento e log no `historico_implementacoes.md`.
4. **Testes de Qualidade:** Qualquer instrução sobre o QA deve seguir as regras de `QA_TESTING_GUIDE.md`, incluindo a seção de Testes Mobile e PWA em campo.
5. **Deploy Contínuo e Testes Mobile (Produção Automática):**
   - **Repositório GitHub:** `https://github.com/andrerfcampos-max/netuno`
   - **Ambiente de Testes Mobile (Vercel):** `https://netuno-eight.vercel.app/`
   - **Ciclo Obrigatório de Atualização:** Toda e qualquer alteração (seja via `run_automation.js` ou conserto pontual) DEVE ser imediatamente commitada E enviada via `git push origin main`. Nunca deixe commits retidos apenas localmente, pois a Vercel dispara o deploy de produção automaticamente a cada push, garantindo que os testes mobile em campo reflitam sempre a versão mais recente e evitem retrabalho.
6. **Procedimento Padrão de Abastecimento da Base de Dados (Exportações Argos):**
   - **Contexto:** Durante o período de testes, os dados do sistema legado Argos são exportados periodicamente em planilhas (`result (X).xlsx` ou `.csv`).
   - **Regra de Leitura e Higienização:**
     - As exportações do Argos podem conter campos parciais (ex: coluna `problemasHidrante` omitida na query, uso de `codLocalidade` numérico em vez do nome da RA).
     - **NUNCA substitua a base de forma crua.** Utilize SEMPRE o script de pipeline: `npm run update-db` (ou `node scripts/update_database.cjs [caminho_do_arquivo]`).
     - O script garante:
       1. **Mapeamento de RAs:** Resolução 100% precisa por prefixo (`BSB`, `GUA`, `TAG`, `SAM`, `STM`, `REC`, etc.) e `codLocalidade`.
       2. **Preservação de Defeitos:** Mantém o catálogo histórico detalhado de problemas (`Falta luva`, `Falta tampão`, `Registro soterrado`, etc.), prevenindo a ocorrência genérica de 'Inoperante (sem detalhe)'.
       3. **Sanitização de Coordenadas e Status:** Normaliza latitude/longitude e booleano de `flgAtivo`.
       4. **Gravação Dupla:** Atualiza tanto `public/base-de-dados.xlsx` quanto a raiz `base-de-dados.xlsx`.
     - Após rodar a atualização, valide o build (`npm run build`), versione com `git commit` e envie via `git push origin main`.
7. **Controle de Concorrência entre Conversas/Chats (Task Queue + Worktrees + Commit Isolado):**
   - **Objetivo Tático:** Evitar colisões, conflitos no Git (`index.lock`), commits levando código de outra conversa, perda acidental de código e builds corrompidos quando o usuário enviar comandos em múltiplos chats/conversas simultaneamente (Gemini/Antigravity e Claude Code).
   - **Arquivos de regras:** estas regras valem para todos os agentes. O Claude Code lê `CLAUDE.md` (que remete a este arquivo); ao alterar esta regra, mantenha o `CLAUDE.md` em sincronia.
   - **7.1 Modo de trabalho (escolhido no início da tarefa):**
     - **Modo A — Worktree (preferido para tarefas de código):** a conversa trabalha numa pasta/branch própria (`git worktree add ../netuno-<tarefa> -b <tarefa> origin/main`, ou sessão com worktree no app do Claude). Rodar `npm install` e copiar o `.env` da pasta principal. Edição livre sem lock; a fila só é obrigatória na **integração** (7.3).
     - **Modo B — Pasta principal (`argosa 2-1`):** a fila vale para a **tarefa inteira**: nenhuma alteração de arquivo, comando de build ou deploy antes de obter o lock, que só é liberado após o push.
     - **Sniper V9 rodando não bloqueia ninguém:** NÃO espere a extração de fotos terminar para desenvolver outras coisas. Enquanto o Google processa o lote (minutos a horas), o script não toca em nenhum arquivo versionado (só cria fotos novas em `public/hidrantes/<ra>/`, que nenhuma outra tarefa usa). Na hora de gravar a base, ele entra na fila como qualquer conversa, faz build/commit/push sozinho e libera o lock em minutos (regra 9). As outras conversas seguem a fila normalmente; nunca incluem em seus commits fotos ou relatórios do Sniper.
   - **7.2 Ciclo da Fila (FIFO, uma conversa por vez):**
     1. **Enfileirar:** `node scripts/task_queue.cjs enqueue "<resumo_da_tarefa>" "<conversation_id>"` → gera `TASK-N` (`queued`).
     2. **Aguardar a vez:** `node scripts/task_queue.cjs wait <taskId>` → bloqueia até o lock ser adquirido (`running`).
     3. **Heartbeat:** em tarefas longas, `node scripts/task_queue.cjs heartbeat <taskId>` a cada ~10 min. Lock sem heartbeat por **30 min** expira e passa à próxima conversa. Se o heartbeat informar que o lock foi perdido, **parar de alterar arquivos** e enfileirar de novo.
     4. **Liberar:** após o push, `node scripts/task_queue.cjs complete <taskId>` (em erro impeditivo: `fail <taskId> "<motivo>"`). Nunca liberar a tarefa de outra conversa.
     5. **Status:** `node scripts/task_queue.cjs status` (mostra também o caminho do arquivo da fila).
     - **Armazenamento:** a fila fica em `.git/netuno_task_queue.json` (diretório Git comum, compartilhado por todas as worktrees e fora do versionamento). O antigo `task_queue.json` da raiz não é mais usado nem versionado. Gravações da fila são protegidas por trava entre processos.
   - **7.3 Integração na `main` (com o lock na mão):**
     1. Atualizar: `git pull --rebase origin main` (Modo B) ou `git fetch origin && git rebase origin/main` (Modo A).
     2. `npm run build` deve passar.
     3. Commit (7.4) e push: `git push origin main` (Modo B) ou `git push origin HEAD:main` (Modo A).
     4. `complete <taskId>`; no Modo A, remover a worktree (`git worktree remove <pasta>`).
   - **7.4 Commit isolado — somente o que a própria conversa alterou:**
     - `git add <arquivos explícitos>`. **Proibido** `git add .`, `git add -A` e `git commit -a`.
     - Conferir `git diff --cached` antes do commit: só trechos desta tarefa.
     - Se um arquivo da tarefa contiver alterações de outra conversa: **parar e perguntar ao usuário**. Não commitar junto, não reverter, não usar `git stash`, `git checkout -- <arquivo>` ou `git reset` sobre alterações alheias.
     - Um assunto por commit, feito logo ao concluir a tarefa.
     - O orquestrador `run_automation.js` segue a mesma regra: aguarda o lock (`waitTurn`), renova com heartbeat e commita apenas os arquivos alterados pela etapa; se a etapa mexer em arquivo que já tinha alteração alheia, não commita e pausa para intervenção humana.
8. **Procedimento Padrão: Vistorias em Lote do Militar Vistoriador Sgt Rrm Honorato (Via Chat):**
   - **Contexto Operacional:** O militar vistoriador **Sgt Rrm Honorato** (acompanhado da equipe de apoio Sgt Freitas e Sgt Santiago pttc) não utiliza diretamente o aplicativo móvel Netuno em campo. Suas vistorias são transcritas periodicamente em mensagens de texto (WhatsApp, relatórios de campo ou Google Docs compartilhados) e **serão lançadas em lote diretamente aqui pelos chats**.
   - **Fluxo Obrigatório de Processamento em Lote:**
     1. **Leitura e Normalização dos Códigos:**
        - Identificar os lotes, datas e anotações técnicas.
        - Os códigos enviados (ex: `SAM 0082`, `TAG 00001`, `SAM 0061`) devem ser SEMPRE normalizados para o formato canônico com 5 dígitos numéricos (`SAM00082`, `TAG00001`, `SAM00061`).
     2. **Mapeamento das Perguntas Netuno (Q1 a Q7):**
        - Traduzir os relatos para o formulário oficial Netuno:
          - Q1: `SIM` / `NÃO, FALTA LUVA` (cabeçote da haste).
          - Q2: `SEM ALTERAÇÃO` / `SOTERRADO` / `COM VAZAMENTO` / `EMPERRADO`.
          - Q3: `SEM ALTERAÇÃO` / `LACRADA` / `QUEBRADA`.
          - Q4: `SIM` / `FALTA 1 TAMPÃO` / `FALTAM 2 TAMPÕES` / `FALTAM TODOS OS TAMPÕES`.
          - Q5: `SIM` (Operante) / `NÃO` (Inoperante se houver inativador).
          - Q6 e Q7: Defeitos catalogados e observações de campo.
     3. **Gravação Quádrupla Local + Nuvem (Supabase):**
        - O script de ingestão DEVE atualizar atômica e simultaneamente:
          - `public/hidrantes_df_oficial.json`
          - `public/hidrantes_df_oficial.csv`
          - `public/base-de-dados.xlsx`
          - `base-de-dados.xlsx` (raiz)
        - O `HISTORICO_VISTORIAS` de cada hidrante deve arquivar a vistoria anterior e registrar o novo apontamento contendo militar, equipe, data e situação.
     4. **Atualização Total do Histórico de Atividades / Auditoria Individual:**
        - Cada vistoria do lote DEVE gerar um evento de auditoria individual no formato do `logAuditEvent` (tipo `audit_event`, ação `create`, `entityType: 'vistoria'`), contendo coordenadas, endereço, problemas, observações e dados do militar vistoriador/equipe.
        - Os eventos são enviados em lotes (chunks) para `netuno_hydrant_mutations` (tipo `audit_event`), alimentando o `SystemHistoryModal` e os contadores de auditoria do sistema.
     5. **Atualização Automática do Andamento das Missões e Rotas:**
        - O script DEVE buscar todas as missões cadastradas no Supabase (`netuno_missions`).
        - Identificar com resolução ampla (`_internalId`, `codHidrante`, `nomHidrante`, Argos legado) quais hidrantes do lote pertencem a missões existentes (`selected_ids`).
        - Adicionar imediatamente esses hidrantes a `completed_ids` da respectiva missão e atualizar `updated_at`, garantindo que o progresso (ex: 35/173 concluídos) e a rota ativa reflitam a conclusão exatamente como se tivessem sido vistoriados manualmente no aplicativo móvel.
     6. **Comando de Execução Padrão:**
        - Para rodar a ingestão: `node scripts/import_honorato_inspections.cjs [caminho_do_arquivo_json]`
     7. **Pipeline Git e Deploy:**
        - Seguir estritamente o ciclo de Fila (`TASK-QUEUE`), validar o build (`npm run build`), versionar com `git commit` e efetuar o `git push origin main`.
9. **Procedimento Padrão OFICIAL: Extração de Fotos de Perfil Street View — Sniper V9 Mosaico (`scripts/extract_hydrants_sniper.cjs`):**
   - **Modelo oficial de salvamento de fotos desde 01/12/2026.** Toda extração de fotos de qualquer cidade, em qualquer conversa, usa o Sniper V9. As versões V6/V7/V8 estão aposentadas (ficam só no histórico do Git). Detalhes técnicos e números da validação: `STREETVIEW_PIPELINE.md`.
   - **Contexto Operacional (100% via Chat em Português):**
     - **O USUÁRIO NÃO UTILIZA O TERMINAL.** Todas as ordens de extração de fotos serão enviadas pelo usuário em **linguagem natural diretamente pelo chat** (ex: *"salve as fotos do Gama"*, *"extraia 30 hidrantes de Ceilândia"*, *"pegue fotos dos hidrantes que faltam no DF"*).
     - Cabe ao agente interpretar a RA, limites e hidrantes solicitados e disparar internamente o script `scripts/extract_hydrants_sniper.cjs`.
   - **Arquitetura Sniper V9 (Mosaico 2x2):**
     - **Mosaico:** as 4 vistas de uma posição do carro (frente para o GPS, 180° calçada oposta, +25° e -25°) são juntadas numa única imagem 2x2 e analisadas em **1 chamada** do `gemini-3.8-flash` (raciocínio normal, prompt pericial completo). O Gemini cobra a imagem por ~1.100 tokens fixos: 4 vistas pelo preço de 1.
     - **Etapa 2 (contorno):** só para os não achados, as duas posições a ~15 m na via vão numa única chamada com 2 mosaicos.
     - **Foto final sem IA extra:** o ângulo sai do quadro + `centro_x` informados pela IA; foto em zoom tático FOV 50° (800x600 e 1200x900 HD).
     - **Filtros grátis antes da IA:** sem cobertura Street View, panorama a mais de 60 m do GPS e hidrantes "removido/não encontrado" são rejeitados sem gastar chamada. **NÃO** filtrar hidrantes marcados como soterrados ou com tampa concretada (decisão do usuário).
     - **Validação (gabarito de Sobradinho, 65 hidrantes):** achou 45 dos 49 hidrantes conhecidos e mais 7 que o V8 perdia, com **1,31 chamada por hidrante** (V8: ~7) e ~2.200 tokens de entrada por hidrante (V8: ~9.100).
     - **Modo único, sempre em LOTE (o mais econômico):** todo pedido vai pela API Batch do Gemini (50% mais barata). Não existe modo a escolher. Custo ~R$ 0,02 por hidrante. O saldo pré-pago fica em Google AI Studio > Faturamento (projeto "Projeto do Gemini", chave "Netuno - Sniper Hidrantes Oficial"); recarga automática desligada.
     - **Pool de Chaves:** Suporte a múltiplas chaves no `.env` separadas por vírgula (`GEMINI_API_KEY=key1,key2`).
   - **Estrutura de Armazenamento:**
     - As fotos são salvas em `public/hidrantes/[ra]/[NOM_HIDRANTE].jpeg` e `[NOM_HIDRANTE]_hd.jpeg`.
     - Gravação na planilha `public/base-de-dados.xlsx` e `base-de-dados.xlsx` (campo `fotoPerfil`).
     - Atualização automática dos arquivos oficiais `public/hidrantes_df_oficial.json` e `.csv` via `export_clean_database.cjs`.
     - Relatório pericial em `public/hidrantes/[ra]/relatorio_auditoria_sniper*.json`, com consumo de chamadas e tokens.
   - **Mapeamento Interno das Intenções do Usuário (Executado pelo Agente via Terminal):**
     - Por Região Administrativa: `node scripts/extract_hydrants_sniper.cjs --ra=[nome_da_ra]` (ex: `--ra=gama`, `--ra=ceilandia`, `--ra=sudoeste`).
     - Faltantes no DF inteiro: `node scripts/extract_hydrants_sniper.cjs --missing`.
     - Quantidade: anexar `--limit=N`. Refazer/forçar: anexar `--force`.
     - **Retomada automática:** toda execução do Sniper primeiro termina sozinha os lotes que ficaram pendentes (PC desligado, sessão fechada, queda de internet) e só depois começa o trabalho novo. O estado fica em `.sniper_estado/` (fora do Git). Se o usuário disser *"continue as fotos"* sem cidade nova, rode o script sem argumentos (só termina os pendentes). Lote vencido ou com falha é reenviado sozinho 1 vez; se falhar de novo, aquela etapa é feita no modo síncrono (preço cheio, sem perder o trabalho).
     - **Tempo:** o Google devolve o lote em minutos ou horas (até 24 h). Rode o script em segundo plano e avise o usuário que ele pode deixar o PC ligado ou desligar; se desligar, o próximo pedido de fotos retoma.
     - **Fila de tarefas:** NÃO entre na fila antes de rodar o Sniper (a espera do Google pode levar horas e travaria as outras conversas). O próprio script entra na fila (`enqueue`/`wait`) só na hora de gravar planilhas e JSON/CSV e, com o lock na mão, **faz sozinho** `npm run build`, commit só dos arquivos do lote (fotos aprovadas, relatório, planilhas, JSON/CSV), `git pull --rebase`, `git push origin main` e `complete`. Se o lock tiver expirado, ele não grava a base (rode de novo depois). Se a integração falhar, o lock fica com a conversa (o ID aparece na saída) para terminar à mão. Com `--task=TASK-N` (lock que a conversa já tinha), a integração fica com a conversa.
     - Não repetir hidrantes já auditados em relatórios anteriores da RA: `--skip-audited`. Relatório com outro nome (sem sobrescrever o anterior): `--report=relatorio_auditoria_sniper_loteN.json`.
     - Teste sem gravar fotos nem base: `--sem-gravar` (com `--debug-dir=<pasta>` para guardar os mosaicos rejeitados).
   - **Conferência obrigatória:** quando o script terminar (o commit já foi feito por ele), abra algumas fotos aprovadas (e mosaicos rejeitados, se houver `--debug-dir`) para confirmar que mostram hidrante real. Foto ruim: corrija num commit novo, pela fila.
   - **Pipeline Git e Retorno:**
     - O script cuida da fila, do build, do commit e do push. O agente roda em segundo plano, confere as fotos e responde ao usuário em português com o resumo das fotos salvas e o consumo (chamadas/tokens) do relatório.
10. **Segurança de Credenciais do GitHub (Git Credential Manager):**
   - **Regra de ouro:** NUNCA gravar token/senha do GitHub na URL do remote (`https://usuario:token@github.com/...`), no `.git/config`, em scripts, `.md`, `workflow.json`, `task_queue.json`, commits ou mensagens de chat. O remote deve ser sempre `https://github.com/andrerfcampos-max/netuno.git`.
   - **Autenticação:** feita pelo Git Credential Manager do Windows (`credential.helper = manager`, já configurado no gitconfig do sistema pelo Git for Windows). O token (escopo `repo`) fica guardado no Gerenciador de Credenciais do Windows (Credenciais do Windows > `git:https://github.com`).
   - **Verificação rápida antes de push (sem push):**
     - `git remote get-url origin` (deve vir sem token);
     - `Select-String -Path .git\config -Pattern 'ghp_'` (não deve retornar nada);
     - `git config --show-origin --get-all credential.helper` (deve mostrar `manager`).
   - **Se o push pedir login:** digitar usuário `andrerfcampos-max` e o token como senha uma única vez (ou concluir o login pelo navegador do GCM); o gerenciador guarda automaticamente. Nunca "consertar" colando o token na URL.
   - **Troca/revogação do token:** gerar novo em github.com/settings/tokens, remover a credencial antiga no Gerenciador de Credenciais do Windows (ou `git credential-manager erase` / `cmdkey /delete:git:https://github.com`) e, no próximo push, informar o novo token.
   - **Token encontrado em texto puro:** se algum agente/script encontrar token exposto, remover imediatamente com `git remote set-url origin https://github.com/andrerfcampos-max/netuno.git`, avisar o usuário e recomendar a revogação caso o arquivo tenha sido compartilhado/sincronizado (a pasta do projeto está no OneDrive).
   - **Arquivos de ambiente:** `.env` / `.env.local` continuam fora do Git (`.gitignore`) e nunca devem ser commitados.

*Sempre siga essa metodologia para evitar assimetria entre código humano e gerado pelo pipeline de IA.*

