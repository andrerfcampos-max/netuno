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
7. **Controle de Concorrência e Fila Ordenada entre Conversas/Chats (Task Queue):**
   - **Objetivo Tático:** Evitar colisões, conflitos de concorrência no Git (`index.lock`), perda acidental de código e builds corrompidos quando o usuário enviar comandos em múltiplos chats/conversas simultaneamente.
   - **Regra de Ouro (Execução Estritamente Sequencial / FIFO):**
     - **TODA E QUALQUER tarefa enviada via chat deve aguardar sua vez na fila antes de alterar arquivos, rodar comandos ou fazer deploy.**
     - Uma tarefa de uma conversa **só pode ser executada quando a tarefa ativa de outra conversa finalizar por completo**.
     - As tarefas de diferentes conversas organizam suas esperas em uma **fila ordenada** de prioridade por ordem de chegada.
   - **Ciclo Operacional Obrigatório em Toda Conversa:**
     1. **Enfileirar (Enqueue):**
        Logo ao receber o comando do usuário, antes de qualquer alteração, o agente DEVE registrar a tarefa na fila:
        ```bash
        node scripts/task_queue.cjs enqueue "<resumo_da_tarefa>" "<conversation_id>"
        ```
        Isso gera o ID da tarefa (ex: `TASK-1`, `TASK-2`, ...) e define o status como `queued`.
     2. **Aguardar a Vez (Wait Turn):**
        O agente DEVE verificar e aguardar até que a fila seja liberada e sua tarefa seja a próxima da vez:
        ```bash
        node scripts/task_queue.cjs wait <taskId>
        ```
        O script aguarda ativamente a liberação do lock. Se nenhuma outra conversa estiver em `running` e esta tarefa for a primeira da fila, o lock é adquirido imediatamente (`running`).
     3. **Execução Segura:**
        Com o lock garantido exclusivamente para a conversa atual, execute a alteração do código, compilação (`npm run build`) e testes necessários com total isolamento.
     4. **Liberação Imediata da Fila (Release / Complete):**
        Após o deploy bem-sucedido via `git push origin main`, o agente DEVE liberar imediatamente o lock para que a próxima conversa da fila assuma:
        ```bash
        node scripts/task_queue.cjs complete <taskId>
        ```
        *(Em caso de erro impeditivo, utilize `node scripts/task_queue.cjs fail <taskId> "<motivo>"` para não travar a fila de outras conversas).*
     5. **Consulta Rápida de Status:**
        Para inspecionar a fila a qualquer momento: `node scripts/task_queue.cjs status`.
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
9. **Procedimento Padrão: Extração de Fotos de Perfil Street View Sniper V6 (`scripts/extract_hydrants_sniper.cjs`):**
   - **Contexto Operacional (100% via Chat em Português):**
     - **O USUÁRIO NÃO UTILIZA O TERMINAL.** Todas as ordens de extração de fotos serão enviadas pelo usuário em **linguagem natural diretamente pelo chat** (ex: *"salve as fotos do Gama"*, *"extraia 30 hidrantes de Ceilândia"*, *"pegue fotos dos hidrantes que faltam no DF"*).
     - Cabe ao agente interpretar a RA, limites e hidrantes solicitados e disparar internamente o script `scripts/extract_hydrants_sniper.cjs`.
   - **Arquitetura Sniper V6:**
     - **Tiro Direto Amplo (FOV 85°, pitch -8°):** Mira calculada diretamente do carro para o GPS do hidrante (`calculateBearing`). Acerta em >80% dos casos em 1 único tiro.
     - **Micro-Ajuste Tático:** Apenas ±22° se o tiro frontal for inconclusivo (elimina giros de 120°/180° desnecessários).
     - **Token Saver:** Imagens de análise redimensionadas para 480x480 (50% menos tokens de visão). A foto final é salva em 800x600 e 1200x900 HD para uso dos militares.
     - **Pool de Chaves:** Suporte a múltiplas chaves no `.env` separadas por vírgula (`GEMINI_API_KEY=key1,key2`).
   - **Estrutura de Armazenamento:**
     - As fotos são salvas em `public/hidrantes/[ra]/[NOM_HIDRANTE].jpeg` e `[NOM_HIDRANTE]_hd.jpeg`.
     - Gravação síncrona na planilha `public/base-de-dados.xlsx` e `base-de-dados.xlsx` (campo `fotoPerfil`).
     - Atualização automática dos arquivos oficiais `public/hidrantes_df_oficial.json` e `.csv` via `export_clean_database.cjs`.
   - **Mapeamento Interno das Intenções do Usuário (Executado pelo Agente via Terminal):**
     - Quando o usuário pedir por Região Administrativa: o agente roda internamente `node scripts/extract_hydrants_sniper.cjs --ra=[nome_da_ra]` (ex: `--ra=gama`, `--ra=ceilandia`, `--ra=sudoeste`).
     - Quando o usuário pedir faltantes no DF inteiro: o agente roda `node scripts/extract_hydrants_sniper.cjs --missing`.
     - Quando o usuário estipular quantidade/lote: o agente anexa `--limit=N` (ex: `--limit=40`).
     - Quando o usuário pedir para refazer/forçar: o agente anexa `--force`.
   - **Pipeline Git e Retorno:**
     - O agente cuida de todo o ciclo de fila (`TASK-QUEUE`), build (`npm run build`), commit e `git push origin main`, respondendo ao usuário em português com o resumo das fotos salvas.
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

