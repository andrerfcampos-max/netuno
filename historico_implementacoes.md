# 📚 Histórico de Implementações Extras (Fora do Memorial)

Este documento registra todas as implementações, refatorações, correções de bugs e otimizações de performance que foram adicionadas ao projeto **Super Argos 2.1 (Netuno)**, mas que **não constavam originalmente no escopo** do `memorial_DESCRITIVO.MD.txt`.

A finalidade deste registro é manter um rastro claro e auditável da evolução paralela do software, facilitando futuras consultas por outros agentes, desenvolvedores ou pela equipe da DICTEC.

---

## 🛠️ Modificações Recentes

### [23/10/2026] Etapa 107 - Extensão Netuno SEI Integrator (Opção A) e Ajuste de Endereçamento para Cel no Memorando
- **Contexto Operacional:** Para viabilizar a Opção A solicitada pelo usuário e permitir a automação completa na aba oficial do SEI (`sei.df.gov.br`) sem necessidade de expor senhas no Netuno:
- **Implementação Realizada:**
  1. **Ajuste de Posto no Memorando:** Atualizado o cabeçalho em `seiMemorandoUtils.js` de Maj. para **Cel. QOBM/Comb. Comandante do Grupamento de Prevenção e Combate a Incêndio Urbano (GPCIU)**.
  2. **Ponte de Dados (Bridge):** Desenvolvido `netuno-bridge.js` na extensão para capturar mensagens e pacotes do Netuno Web App (`netuno-eight.vercel.app` e localhost) e sincronizar em `chrome.storage.local`.
  3. **Robô de Automação no SEI (`content.js`):** Implementado motor completo injetado em `sei.df.gov.br`:
     - Exibe card flutuante moderno do Netuno no SEI assim que o militar faz o login na SUOMA.
     - Executa com 1 clique a autuação do processo de Fiscalização de Hidrantes (tipo `100000446`).
     - Realiza upload do Relatório Oficial CAESB (tipo `2056`, documento nato-digital).
     - Cria o Memorando interno (tipo `165`) com a minuta oficial de ofício endereçada ao Cel. Comandante do GPCIU.
     - Abre a tela nativa de assinatura eletrônica do SEI para o militar digitar a 2ª senha.
     - Tramita o processo automaticamente para **`CBMDF/COESP/GPCIU/SEHUR`**, mantendo cópia aberta na SUOMA.

- **Problema Inicial:** A integração ao SEI anterior solicitava usuário e senhas no modal do Netuno, o que violava normas institucionais de segurança e causava vulnerabilidades. Além disso, o botão aparecia erroneamente no Relatório Geral e a tramitação apontava para a SUTEC antiga.
- **Implementação Realizada:**
  1. **Restrição Exclusiva CAESB:** O botão "Enviar Direto ao SEI (1 Toque)" agora só é exibido quando `reportType === 'caesb'` e perfil gestor/adm em `MissionReportPanel.jsx`.
  2. **Eliminação Total de Credenciais no Netuno:** Removidos todos os campos de login/senha da aplicação. O Netuno apenas empacota os dados da RA (PDF nato-digital, metadados, fotos e minuta) e abre a aba oficial do SEI DF (`sei.df.gov.br`).
  3. **Fluxo das 2 Senhas Oficiais:**
     - 1ª Senha: Login de acesso no navegador oficial do SEI DF.
     - 2ª Senha: Senha de assinatura eletrônica solicitada nativamente pelo SEI no pop-up de assinatura do Memorando.
  4. **Tramitação Oficial:** Destino parametrizado para **`CBMDF/COESP/GPCIU/SEHUR`**, mantendo o processo aberto na unidade geradora (`SUOMA`).
  5. **Histórico e Registro:** Adicionada vinculação opcional do número do processo SEI autuado para auditoria local.


### [14/10/2026] Correção de Duplicação de Fotos no Anexo de PDF (TASK-208)
- **Problema Inicial:** Fotos de hidrantes com defeito apareciam duplicadas lado a lado (ex: 2 fotos onde havia apenas 1 na tela) no relatório gerado em PDF.
- **Causa Raiz Identificada:** A rotina de compressão atualizava `fotoVistoria` na raiz do objeto, mas `HISTORICO_VISTORIAS` continha a string original. Ao rodar `extractPhotos`, o comparador `photos.includes` não encontrava a correspondência por igualdade de string e adicionava a mesma foto novamente a partir do histórico arquivado.
- **Implementação Realizada:**
  1. Ajustado `extractPhotos` em `officialPrintUtils.js` para somente recorrer ao `HISTORICO_VISTORIAS` se a vistoria atual não possuir nenhuma foto anexada.
  2. Reutilização de `h.extractedPhotos` pré-calculado e deduplicação estrita via `Array.from(new Set(...))` em `printGeneralReport` e `generateCaesbReportHtml`.
  3. Sincronização e compressão abrangente também em `HISTORICO_VISTORIAS` dentro de `imageCompressor.js`.

### [14/10/2026] Otimização e Compressão de Fotos em Relatórios PDF (TASK-207)
- **Problema Inicial:** Relatórios em PDF gerados com anexos fotográficos atingiam tamanhos excessivos devido a fotos em resolução original da câmera.
- **Implementação Realizada:**
  1. Criado módulo utilitário dedicado (imageCompressor.js) com rotinas assíncronas de redimensionamento e recompressão agressiva via Offscreen Canvas (compressImageForReport e optimizeAllReportPhotos).
  2. Redimensionamento calibrado para escala A4 (máx 800px) e JPEG com qualidade 0.68, reduzindo fotos de ~4MB para ~35-50KB sem perda visível.
  3. **Preservação Total do Acervo:** Todas as fotos anexadas pelos vistoriadores são 100% mantidas (sem exclusão de fotos).
  4. Adicionado feedback visual de progresso em tempo real durante a geração (isGeneratingPdf com contador de fotos) no botão e em toast flutuante no MissionReportPanel.jsx.
  5. Integração síncrona/assíncrona transparente em printGeneralReport e printCaesbReport em officialPrintUtils.js.

### [12/08/2026] Bateria de Correções e Melhorias de QA (Quality Assurance)
Estas implementações foram extraídas do *Relatório Final Consolidado de QA e Performance* e aplicadas via automação, visando robustez para produção:

1. **Correção de Try/Catch e Logs Seguros (`MissionManagerModal.jsx`)**
   - **Problema Inicial:** Falhas no parseamento de datas pelo JavaScript não eram registradas devido a um `catch` silencioso.
   - **Implementação Extra:** Adicionada uma validação estrita com `!isNaN(d.getTime())` e o erro agora é devidamente propagado no terminal (`console.error`) e devolve uma string de alerta amigável na interface ("Data Inválida").

2. **Limpeza de Contexto e Memory Leaks (`App.jsx`)**
   - **Problema Inicial:** Riscos de vazamento de memória com os *Event Listeners* de inatividade.
   - **Implementação Extra:** O relógio invisível do `setTimeout` (`throttleTimer`) agora é destruído explicitamente (`clearTimeout`) dentro da função de desmontagem (cleanup hook) do React.

3. **Integração com a History API (Navegação Segura e Botão Voltar)**
   - **Problema Inicial:** A arquitetura Single Page Application (SPA) original usava apenas variáveis de estado (ex: `setActiveView`), o que impedia que o usuário clicasse no botão "Voltar" do celular sem sair do sistema inteiro por acidente.
   - **Implementação Extra:** Sem instalar pacotes pesados como o *React Router*, integramos as views nativamente à barra de endereços (URLs) manipulando o `window.history.pushState` e escutando ativamente o evento `popstate`. O botão de navegação voltou a ser fluido.

4. **Sanitização de Formulários e Notificações (UX/UI)**
   - **Problema Inicial:** Caixas de *alert* nativas bloqueavam a aplicação e inputs não tinham limites.
   - **Implementação Extra:** Instalado e configurado globalmente a biblioteca `react-toastify`. Todos os travamentos por `.alert()` foram substituídos por notificações flutuantes (Toasts em modo Dark). Inseridos os escudos de segurança com a tag HTML `maxLength` para matrículas (20 caracteres) e senhas (50 caracteres).

5. **Aprimoramento de Resiliência de Conexão (Banner Offline)**
   - **Problema Inicial:** Equipes de campo costumam trafegar por áreas sem cobertura celular. O sistema original quebrava silenciosamente ao perder o carregamento dos *Tiles* via satélite.
   - **Implementação Extra:** Criado um observador ativo (listeners baseados em `navigator.onLine`) atrelado a um estado `isOffline`. Caso a rede caia, um banner vermelho é instantaneamente renderizado no topo da página, avisando a guarnição do risco e justificando o não carregamento momentâneo de mapas.

6. **Paginação Inteligente e Virtualização (Performance da Tabela)**
   - **Problema Inicial:** Filtrar por localidades extensas, com muitos hidrantes, gerava um *Main Thread Lock* na interface devido ao custo da renderização.
   - **Implementação Extra:** Desenvolvida a paginação dinâmica sem a necessidade de instâncias visuais. O `DataTable.jsx` agora renderiza no máximo 50 resultados na primeira carga, permitindo liberação rápida da interface. O usuário agora enxerga a quantia de *cards* pendentes e pode expandir a lista sob demanda (Botão *Carregar Mais*).

---

*(Novas atualizações ou correções fora do padrão principal devem ser adicionadas neste arquivo sequencialmente.)*

### [12/08/2026] Etapas 10 a 16 Concluídas Automaticamente
- **Atualização Super Argos 2.1** foi executada e validada com sucesso pelo agente orquestrador.

### [12/08/2026] Etapa 22 Concluída (Execução Manual via Agente)
- **Ajustes Finos de UI/UX e Atualização do Modal de Vistoria** aplicados no repositório. Inclui revisão do formulário de vistorias (regras de equivalência do registro inoperante e novos defeitos), correção de cliques no mapa, agrupamento de ações em menu dropdown superior e atualização da lista oficial das 34 pastas dos quartéis.

### [14/08/2026] Etapas 28 e 29 Concluídas (Execução Manual via Agente)
- **Etapa 28**: Ajustes de UI no Bloco de Lista (inclusão de Endereço, Referência e botão de Abrir Dialog) e implementação da Memória de Estado do Mapa (preservação do zoom e centro ao navegar entre telas). O primeiro clique no pino também foi corrigido para abrir a dialog imediatamente.
- **Etapa 29**: Implementação do Módulo de Estudo Técnico de Hidrantes (focado nas regras da ABNT NBR 12.218/2017). Adicionado cálculo automático espacial de coberturas (raios de 300, 600 e 800m), sugestões de alocação de novos hidrantes, plotagem visual via Leaflet e exportação de Parecer Técnico em PDF. Módulo restrito aos perfis Gestor e Admin.

### [17/08/2026] Etapa 32 Concluída: Dashboard de Comando, Vistoria, Estudo Técnico, Permissões e Refinamentos UX/UI
- **1. Dashboard de Comando & Relatórios:**
  - Padronização de nomenclatura de "Visão de Comando" para "Dashboard de Comando".
  - Eliminação da duplicidade de relatórios: mantido relatório unificado no Dashboard de Comando.
  - Navegação ao clicar em cards de quartel no Dashboard de Comando: abre diretamente a pasta de missões correspondente.
- **2. Navegação, Menu, Botões de Voltar & Permissões:**
  - Header visível nas telas e modais (Estudo Técnico, Central de Missões, Novo Hidrante, etc.).
  - Adicionados botões funcionais de "← Voltar" nos modais secundários.
  - Links do menu com tags `<a>` e `href="?modal=..."`, permitindo abrir páginas em nova guia via botão direito do mouse sem perder o contexto.
  - Separação de visibilidade por perfil: vistoriador visualiza diretamente apenas o atalho para a "Central de Missões", enquanto gestores e administradores acessam o menu completo.
- **3. Mapa, Filtros e Atalhos de Gestos:**
  - Auto-pan/FitBounds no mapa: o mapa enquadra e centraliza automaticamente a visualização sempre que a RA ou os filtros globais são alterados.
  - Seleção para rota de missão no mapa via `Ctrl + Clique` ou duplo clique no marcador.
  - Atalho de arrastar para o lado (swipe) na tela principal para alternar entre abas (Mapa, Lista, Rota, Relatório).
  - Atalho de arrastar para o lado no bloco de relatório para alternar entre "Relatório Geral" e "Relatório CAESB".
- **4. Cadastro de Novo Hidrante:**
  - Numeração automática do código com base no prefixo da RA e no número sequencial posterior ao último hidrante cadastrado naquela localidade (campo de código bloqueado para digitação manual).
- **5. Cadastro de Nova Vistoria (Regras e Travas de Inoperância):**
  - Pergunta 3 atualizada: "3) A TAMPA DA CAIXA ESTÁ... Sem alteração / Lacrada / Quebrada / Removida".
  - Pergunta 4 atualizada: "4) TODOS OS TAMPÕES ESTÃO PRESENTES? Sim / Falta 1 tampão / Faltam 2 tampões / Faltam todos os tampões" (2+ tampões inativa automaticamente).
  - Remoção de itens de tampa e tampão da lista suspensa de defeitos (mantendo o registro nos problemas da vistoria).
  - Exigência de preenchimento de todas as perguntas antes de salvar a vistoria.
  - Trava estrita de inoperância: se houver qualquer problema inativador (ex: registro soterrado, registro emperrado, 2+ tampões ausentes, tampa lacrada, etc.), bloqueia marcar o hidrante como operante e exibe alerta explicativo da inconsistência.
- **6. Módulo de Estudo Técnico:**
  - Botão de copiar parecer técnico em formato rico/HTML para colagem direta no SEI, omitindo cabeçalhos e assinaturas redundantes.
  - Remoção de "(Consulta Automática)" e inclusão de coordenadas geográficas na lista de equipamentos adjacentes.
  - Estilização do mapa: hidrante alvo em destaque laranja e hidrantes adjacentes em preto com borda mais espessa.
  - Nova regra de cálculo espacial: análise baseada em pontos de perímetro para considerar equipamentos com cobertura concorrente sobre a área de proteção do alvo.
### [17/08/2026] Etapa 33 Concluída: Validação de Cadastro, Navegação por Nova Guia, Unificação de RAs, Edição de Hidrante e Melhorias no Estudo Técnico
- **1. Validação Obrigatória no Cadastro de Novo Hidrante (`EditHydrantModal.jsx`):**
  - Os campos `Endereço` e `Ponto de Referência` passaram a ser estritamente obrigatórios no cadastro de novos hidrantes (`isNew`).
  - Ao tentar salvar sem preenchê-los, o sistema bloqueia o envio e exibe alerta orientando o usuário a preencher os respectivos campos, além de sinalizadores visuais (`*`).
- **2. Navegação e Abertura em Nova Guia (`App.jsx`):**
  - Implementado interceptador de rotas e parâmetros de URL (`?modal=...` e `?view=...`) na inicialização do sistema.
  - Ao abrir links do menu em nova guia via botão direito do mouse ("Abrir link em nova guia"), a aplicação preserva a sessão de autenticação do `localStorage` e abre diretamente a tela solicitada (Central de Missões, Estudo Técnico, Novo Hidrante, etc.) sem resetar para a tela inicial.
- **3. Centralização e Unificação da Lista de Cidades / RAs (`src/utils/raList.js`):**
  - Criado módulo centralizado com as 35 Regiões Administrativas oficiais do Distrito Federal, coordenadas geográficas, prefixos de código e função de normalização `normalizeRAName`.
  - Unificada a lista de cidades compartilhada entre `FilterBar` (Filtro Global), `EditHydrantModal` (Cadastro e Edição), `TechnicalStudyModal` e relatórios.
  - Padronização oficial de "Brasília" (removendo divergências de "Plano Piloto").
  - Remoção/normalização de duplicidades na base de dados (ex: 'gama' minúsculo com 1 hidrante normalizado para a RA oficial 'Gama').
- **4. Código do Hidrante na Tela de Edição (`EditHydrantModal.jsx`):**
  - Corrigida a exibição do código do hidrante na edição para exibir o padrão oficial completo com 3 letras do prefixo + número (ex: `TAG00001`, `GUA00101`, `BSB00120`) em vez de números inteiros sequenciais internos do banco.
- **5. Revisão Visual da Dialog do Hidrante (`MapComponent.jsx`):**
  - Reformulação tipográfica, hierarquia visual, espaçamentos e organização das informações no popup do hidrante.
  - Adicionado badge destacado de status (`OPERANTE` / `INOPERANTE`), alinhamento claro de labels e valores com contraste alto, coordenadas com precisão e botões com visual moderno.
- **6. Aprimoramentos no Módulo de Estudo Técnico (`TechnicalStudyModal.jsx`):**
  - Circunferência dos hidrantes adjacentes/cidade renderizada em linha tracejada preta (`dashArray: '6, 6'`).
  - Habilitados controles suaves de mapa (`scrollWheelZoom={true}`, `zoomControl={true}`, `dragging={true}`, `doubleClickZoom={true}`) para permitir o enquadramento perfeito para prints e relatórios técnicos.
  - Plotagem de todos os hidrantes da cidade (RA) do estudo com suas respectivas circunferências de área de cobertura.

### [17/08/2026] Etapa 34 Concluída: Integridade de Hidrantes, Padronização de Coordenadas, Badge de Status, Seleção de Texto e Nova Regra de Cálculo no Estudo Técnico
- **1. Integridade da Base de Dados e Ações de Cadastro/Edição (`src/App.jsx`, `xlsxParser.js`, `csvParser.js`):**
  - Todo hidrante carregado do banco de dados agora recebe um `_internalId` exclusivo e imutável como string (`hid_0`, `hid_1`, etc.).
  - A ação de salvar edição (`handleSaveEdit`) foi blindada para correspondência estrita por `_internalId`, impedindo que edições sobrescrevam hidrantes com códigos ou nomes coincidentes (como em Samambaia).
  - O cadastro de novo hidrante gera um `_internalId` novo e único, adicionando a entidade à base sem conflito com os registros existentes.
- **2. Padronização Global de Coordenadas Geográficas:**
  - Padronizada a exibição e manipulação de latitude e longitude para 6 casas decimais (`.toFixed(6)`) na Dialog do Hidrante, Tabela de Dados (CSV e tela), Estudo Técnico e Cadastro/Edição.
- **3. Badge de Status Destacado no Cabeçalho (`MapComponent.jsx`):**
  - O Badge de status (**● OPERANTE** / **● INOPERANTE**) foi reposicionado na mesma linha do código do hidrante alinhado à extrema direita no cabeçalho do popup/dialog (`flex justify-between items-center`), economizando espaço vertical na tela.
- **4. Habilitação de Seleção e Cópia de Texto em Todo o Sistema (`index.css`, `MapComponent.jsx`):**
  - Adicionadas regras globais com `user-select: text !important;` e `-webkit-user-select: text !important;` para popups Leaflet (`.leaflet-popup`, `.argos-popup`), blocos de listas, tabelas e dialogs, permitindo seleção nativa com o mouse para copiar e colar textos.
- **5. Estudo Técnico - Cores e Pinos no Mapa (`TechnicalStudyModal.jsx`):**
  - Hidrante Alvo: Marcador laranja com circunferência tracejada laranja (`dashArray: '6, 8'`).
  - Hidrantes Adjacentes: Marcador preto com circunferência tracejada preta (`dashArray: '6, 6'`).
  - Demais Hidrantes da Cidade (Não Adjacentes): Marcadores verdes tradicionais SEM circunferência tracejada, garantindo foco visual exclusivo nos equipamentos relevantes para a análise.
- **6. Estudo Técnico - Novas Regras de Cálculo Espacial e Parecer:**
  - **Regra de Adjacência (Opção 1):** Considera como adjacente todo hidrante a uma distância $d \le 2R$ do hidrante alvo (interseção geométrica entre as áreas de cobertura normativas).
  - **Regra de Cobertura Interna (Opção A - Amostragem Polar em Anéis Concêntricos):** Avalia ~85 pontos cobrindo o centro ($r=0$), anéis internos ($r=0.33R, 0.66R, 0.85R$) e perímetro ($r=1.0R$) do hidrante alvo. Se 100% dos pontos forem cobertos por hidrantes adjacentes, o pleito é aprovado; caso contrário, é reprovado por déficit de proteção.
  - **Equipamentos no Parecer:** A lista de equipamentos e a comparação no parecer consideram todos os hidrantes adjacentes e incluem explicitamente a **Distância (em metros) até o hidrante avaliado**, código, coordenadas com 6 casas decimais e endereço.

### [17/08/2026] Etapa 35 Concluída: Autocomplete de Hidrante no Estudo Técnico, Validação/Gestão de Coordenadas Inconsistentes e Tabela de Adjacentes no Parecer
- **1. Autocomplete e Busca Inteligente do Código do Hidrante Alvo (`TechnicalStudyModal.jsx`):**
  - Implementado dropdown suspenso com filtro em tempo real conforme o usuário digita no campo "Código do Hidrante Alvo".
  - A busca tolera partes do código, nome, variações de zeros e endereço (ex: `00101`, `GUA`, `GUA00101`).
  - Ao selecionar um hidrante na lista, o código é preenchido com precisão e a RA (Região Administrativa) correspondente é sincronizada automaticamente, exibindo um card de confirmação com resumo dos dados do hidrante alvo.
- **2. Pré-Tratamento Geográfico e Gestão de Coordenadas Inconsistentes (`geoUtils.js`, `MapComponent.jsx`, `InconsistentHydrantsModal.jsx`, `App.jsx`):**
  - Criada a função `isValidDFCoordinate` para validação matemática de coordenadas dentro dos limites operacionais do Distrito Federal e Entorno Integrado (RIDE), descartando coordenadas nulas `(0,0)`, invertidas ou no oceano.
  - O `MapComponent` agora filtra e omite a plotagem de hidrantes com coordenadas anômalas, protegendo a visualização tática e o cálculo de `fitBounds`/zoom no mapa principal e no estudo técnico.
  - Criado o modal exclusivo para Gestores e Administradores **"Hidrantes com Coordenadas Inconsistentes"** (acessível pelo Menu com badge de alerta em tempo real com contador de registros inconsistentes).
  - O painel permite ao Gestor/Adm: 1) **Editar Coordenadas / Dados** (abrindo o `EditHydrantModal` para reposicionar no mapa ou corrigir latitude/longitude) e 2) **Excluir Hidrante** permanentemente da base de dados com diálogo de confirmação.
- **3. Tabela Estruturada de Equipamentos Próximos e Adjacentes no Parecer Técnico (`TechnicalStudyModal.jsx`):**
  - A lista simples com marcadores (bullets) foi substituída por uma **TABELA** formal e elegante tanto na visualização em tela quanto no modo de impressão PDF e no HTML copiado para o SEI (`handleCopySEI`).
  - Colunas da tabela: **Código**, **Distância ao Alvo (metros)**, **Coordenadas Geográficas (Lat, Lng em 6 decimais)**, **Endereço / Localidade** e **Status Operacional (OPERANTE / INOPERANTE)** com estilização e destaque visual.

### [17/08/2026] Etapa 36 Concluída: Correção de Longitude na Edição de Hidrantes Inconsistentes e Satélite no Estudo Técnico
- **1. Correção de Longitude e Inicialização Segura de Coordenadas (`EditHydrantModal.jsx`):**
  - Ao abrir o modal de edição para qualquer hidrante com coordenadas anômalas, nulas ou fora do DF, o sistema inicializa automaticamente a posição do mapa e do formulário centrada na Região Administrativa correspondente do hidrante (ou Brasília).
  - A longitude mantém rigorosamente o sinal negativo e precisão decimal formatada (`.toFixed(6)`), impedindo inversões de sinal ou números corrompidos.
  - Campos de entrada de Lat e Lng suportam digitação flexível (com ponto ou vírgula) com tratamento no `onBlur` e reposicionamento instantâneo do pino ao clicar no mapa.
  - O mapa interno do modal de edição foi atualizado para a camada **Google Satélite Híbrido** com zoom e scroll suaves.
- **2. Mapa de Satélite Híbrido no Módulo de Estudo Técnico (`TechnicalStudyModal.jsx`):**
  - O mapa do Módulo de Estudo Técnico agora utiliza SEMPRE a camada de **Google Satélite Híbrido** (`https://mt0.google.com/vt/lyrs=y&hl=pt-BR&x={x}&y={y}&z={z}` com maxZoom 20), exatamente com as mesmas configurações de visualização do mapa da tela principal.
- **3. Preservação de Dados no Parser de Planilha (`xlsxParser.js`):**
  - Aprimorado o parser para recuperar coordenadas mesmo de linhas com colunas deslocadas e preservar 100% dos hidrantes na base de dados, permitindo que registros com inconsistências fiquem visíveis no painel para saneamento pelos gestores.

### [17/08/2026] Etapa 37 Concluída: Otimização de Performance Global, Plotagem Eficiente de 3.200 Pinos, Virtualização e Resiliência Offline
- **1. Renderização Ultra-Eficiente de 3.200 Pinos no Mapa (`MapComponent.jsx`):**
  - Configurado o `MarkerClusterGroup` com chunked loading otimizado: `chunkedLoading={true}`, `chunkInterval={100}`, `chunkDelay={50}`, `removeOutsideVisibleBounds={true}`, `maxClusterRadius={60}`, `spiderfyOnMaxZoom={true}` e `disableClusteringAtZoom={18}`.
  - Permite navegar, dar zoom e arrastar os 3.200 hidrantes do DF a 60 FPS estáveis sem travamentos de CPU ou gargalos no event loop.
- **2. Geração Sob Demanda de Links Externos (`DataTable.jsx`, `MapComponent.jsx`, `MissionRoutePanel.jsx`):**
  - Removida a pré-geração massiva de strings de URLs para Waze, Google Maps e Street View em loops de dados. Os links de navegação externa agora são calculados e abertos dinamicamente no clique do usuário (`onClick`) via `window.open`, economizando alocações de memória no Heap do JavaScript.
- **3. Identificação Colorida no Filtro de Cidade/RA (`FilterBar.jsx`):**
  - Adicionado destaque visual no seletor de RA com anel ciano/esmeralda com transições suaves e badge indicador: "🎯 Escolha a Cidade / RA".
  - Quando uma cidade é selecionada, exibe o badge "✓ Filtro Ativo", incentivando o foco tático e permitindo limpeza rápida com o botão "LIMPAR FILTROS".
- **4. Virtualização DOM e Paginação Fluida na Lista (`DataTable.jsx`):**
  - Implementada paginação em lotes de alto desempenho mantendo o número de nós DOM sempre sob controle (< 800 elementos), garantindo rolagem lisa e sem perda de fluidez.
- **5. Desmontagem Condicional Inteligente de Abas (`App.jsx`):**
  - Componentes de Tabela, Rota de Missão e Relatório não montam nem processam estruturas desnecessárias no DOM quando o usuário estiver exclusivamente na aba do Mapa, liberando ciclos de CPU.
- **6. Resiliência Offline Completa:**
  - Persistência no LocalStorage e IndexedDB garantindo que a base de hidrantes, vistorias e rotas permaneçam disponíveis mesmo com oscilações e queda completa de internet em viaturas.

### [18/08/2026] Etapa 38 Concluída: Plotagem de Pinos por Demanda de Cidade e Renderização em CircleMarker Canvas
- **1. Carga Inicial Condicional por Cidade/Filtro (`App.jsx`, `MapComponent.jsx`, `FilterBar.jsx`):**
  - No carregamento inicial do sistema / login, o mapa não plota os 3.200 pinos por padrão enquanto nenhuma cidade (RA) ou filtro tiver sido selecionado, mantendo a tela inicial limpa, instantânea e sem lag.
  - O seletor de RA no `FilterBar` exibe como opção padrão "🎯 Selecione uma Cidade / RA..." e inclui a opção explícita "🗺️ Todas as Cidades (Visão DF Completo)".
  - Ao escolher uma cidade (ex: Guará, Taguatinga, etc.), apenas os hidrantes daquela localidade são carregados (~50 a 150 pinos) e o mapa centraliza automaticamente na região com AutoFitBounds.
  - No mapa, quando nenhum filtro estiver ativo, é exibido um badge tático elegante orientando a seleção da cidade no filtro superior.
- **2. Renderização em CircleMarker Canvas Acelerado por GPU (`MapComponent.jsx`):**
  - Substituída a criação de DOM Markers por `CircleMarker` nativo acelerado via Canvas/GPU (`preferCanvas={true}`).
  - Cores e estilização tática de alto contraste (Verde Neon #00FF00 para Operante, Vermelho Neon #FF0000 para Inoperante, Ciano #00FFFF pulsante para selecionados na missão).
  - Todas as interações foram preservadas com 60 FPS lisos: clique para abrir popup completo, atalhos de Ctrl+Clique e duplo clique para missões.### [18/08/2026] Etapa 39 Concluída: Persistência de Memória dos Filtros Globais e Posicionamento do Mapa
- **1. Persistência dos Filtros Globais (`App.jsx`, `FilterBar.jsx`):**
  - Sincronização automática no `localStorage` (`netuno_saved_filters`) de todos os parâmetros de filtro: Cidade/RA (`ra`), Filtro de Ano/Período (`periodo`, `dataInicio`, `dataFim`), Status (`status`), Busca Textual (`buscaGeral`) e Problema (`problema`).
  - Ao reiniciar ou recarregar a página (F5 ou nova sessão), os filtros são automaticamente restaurados e aplicados à base de hidrantes, voltando para a mesma seleção de cidade e ano anterior.
  - Ao clicar no botão "LIMPAR FILTROS", o estado persistido é limpo no `localStorage` e retorna ao padrão.
- **2. Persistência de Centro e Zoom do Mapa (`MapComponent.jsx`):**
  - O centro geográfico (`lat`, `lng`) e o nível de `zoom` do mapa são salvos continuamente no `localStorage` (`netuno_map_state`) ao navegar e movimentar.
  - No carregamento inicial, o mapa restaura a posição e o nível de zoom exatamente onde o usuário havia deixado, sem ser sobrescrito pelo autoFitBounds padrão.
  - Alterações posteriores de Cidade/RA pelo FilterBar acionam o autoFitBounds suavemente para a nova região.

### [18/08/2026] Etapa 40 Concluída: Correção no Relatório de Manutenção CAESB e Trava Obrigatória de Motivo para Hidrantes Inoperantes
- **1. Correção no Relatório de Manutenção CAESB (`MissionReportPanel.jsx`):**
  - O filtro `sortedHidrantesCaesb` e a contagem de `topDefeitos` foram corrigidos para incluir todos os hidrantes com defeitos registrados (`problemasHidrante`), mesmo quando classificados com status operante (ex: Falta luva/cabeçote, vazamento no flange, problemas de tampa/tampão, etc.).
  - A contagem de registros agora reflete com 100% de fidelidade os filtros globais e a listagem (ex: os 218 hidrantes com falta de luva aparecem integralmente no relatório e na exportação da CAESB).
  - Cópia para o SEI, exportação em CSV e mensagens de WhatsApp foram alinhadas para apresentar com clareza o defeito registrado ou status inoperante.
- **2. Trava Obrigatória de Motivo para Hidrantes Inoperantes (`InspectionModal.jsx`):**
  - Substituída a antiga caixa de confirmação por uma trava estritamente impeditiva: é terminantemente proibido salvar uma vistoria com status INOPERANTE sem indicar a causa técnica.
  - Caso o vistoriador tente salvar como inoperante sem defeito assinalado nas perguntas objetivas ou no menu suspenso, o sistema bloqueia e emite o alerta obrigatório orientando a selecionar o problema na lista ou descrevê-lo nas observações.

### [18/08/2026] Etapa 41 Concluída: Otimização Seletiva do Mapa para Visão Global do DF e Preservação de Filtros Cruzados
- **1. Plotagem Condicional e Seletiva no Mapa (`App.jsx`, `MapComponent.jsx`):**
  - Quando o filtro de Cidade/RA estiver selecionado como "Todas as Cidades" (`ra === '__TODAS__'`) e nenhum outro filtro secundário estiver ativo (`buscaGeral`, `periodo`, `status`, `problema` limpos), o mapa **não plota** os 3.200 pinos simultâneos, eliminando qualquer risco de travamento de CPU ou saturação de memória no navegador.
  - O mapa exibe uma mensagem orientativa e amigável: *"🗺️ Visão do DF Completo ativa: A Lista e os Relatórios contêm todos os hidrantes. Selecione uma Cidade/RA específica no filtro acima para visualizar os hidrantes no mapa."*
  - Caso qualquer outro filtro secundário seja ativado (ex: filtrar por data/ano, status Operante/Inoperante, problema técnico específico ou busca textual), os pinos filtrados correspondentes são **plotados normalmente no mapa**, pois formam um subconjunto focado e leve.
  - Se uma cidade específica for selecionada (ex: Guará, Ceilândia, Plano Piloto), apenas os hidrantes daquela localidade são plotados com auto-fitBounds suave.
- **2. Preservação Total dos Relatórios, Dashboard e Lista (`DataTable.jsx`, `MissionReportPanel.jsx`):**
### [19/08/2026] Infraestrutura & CI/CD: Publicação na Vercel e Setup de Testes Mobile
- **1. Repositório Remoto e Versionamento GitHub:**
  - Repositório oficial conectado: `https://github.com/andrerfcampos-max/netuno.git`.
  - Branch de produção configurada: `main`.
  - `.gitignore` aprimorado com exclusão de backups compactados e arquivos sensíveis.
- **2. Pipeline de Deploy Contínuo (Vercel):**
  - Aplicação publicada com sucesso em ambiente de produção HTTPS: `https://netuno-eight.vercel.app/`.
  - Sincronização automática ativa: cada `git push` na branch `main` dispara o build e deploy imediato na nuvem em menos de 30 segundos.
- **3. Guia de QA para Testes Mobile em Campo (`QA_TESTING_GUIDE.md`):**
  - Inclusão da **ETAPA 6** dedicada à homologação de usabilidade em smartphones e tablets, validação de GPS, PWA/instalação offline e responsividade de toque.

### [19/08/2026] Etapa 42 Concluída: Reestruturação do Topo: Fixação dos Filtros Globais, Remoção do Botão 'Filtros' e Posicionamento dos Botões de Navegação Logo Abaixo
- **1. Filtros Fixos no Topo e Sempre Visíveis (`App.jsx`, `FilterBar.jsx`):**
  - O painel de filtros globais (`FilterBar`) agora fica posicionado permanentemente no topo da tela, logo abaixo do cabeçalho e abas de missões.
  - A barra de filtros está sempre visível tanto no Desktop quanto em telas móveis/smartphones (ocultando-se apenas quando o mapa estiver em modo tela cheia), permitindo ao usuário filtrar imediatamente por Cidade/RA, busca livre, status, período ou defeito sem precisar acionar botões intermediários.
- **2. Remoção do Botão 'Filtros' e Reorganização dos Controles de Navegação (`App.jsx`):**
  - O botão retrátil "Filtros" foi totalmente removido do conjunto de abas de visualização.
  - A barra de navegação foi reposicionada **logo abaixo da barra de filtros**.
  - Os botões disponíveis agora são exclusivamente: **Mapa**, **Lista**, **Rota (X)** e **Relatório** (para gestores e administradores), organizados em grade simétrica (`grid-cols-4` ou `grid-cols-3`).
- **3. Eliminação Total de Sobreposições e Conflitos de Layout:**
  - Corrigido o fluxo vertical do DOM, eliminando sobreposições entre os seletores suspensos dos filtros, a barra de botões e o mapa/lista.

### [19/08/2026] Etapa 43 Concluída: Fixação Definitiva do Topo: Filtros Compactos no Topo, Botões Imediatamente Abaixo e Ajuste de Viewport Mobile sem Sobreposição
- **1. Estrutura Fixa no Topo fora do Scroll (`App.jsx`):**
  - O `Header`, `MissionTabs`, `FilterBar` e a barra de botões de navegação (`Mapa`, `Lista`, `Rota`, `Relatório`) foram consolidados em um container fixo/estático superior (`flex-shrink-0`), posicionado fora da área rolável de conteúdo.
  - O container de conteúdo ativo (`main`) utiliza `flex-1 min-h-0 h-full w-full`, permitindo que o mapa e os demais blocos ocupem 100% da área visível restante sem gerar rolagem na página inteira e garantindo que os filtros e botões nunca sumam ao interagir com o mapa no mobile.
- **2. Refinamento e Compactação dos Filtros no Mobile (`FilterBar.jsx`):**
  - Reestruturado o `FilterBar` para ergonomia ultra-compacta no mobile e desktop: altura vertical contida (< 140px no mobile), tipografia limpa, labels concisos e controles responsivos (Seletor de RA com destaque tático, busca livre rápida, botões compactos de status, período e problemas com dropdowns livres de corte por overflow).
- **3. Barra de Navegação Exclusiva com 4 Botões Logo Abaixo dos Filtros (`App.jsx`):**
  - Mantidos exclusivamente os 4 botões: **Mapa**, **Lista**, **Rota (X)** e **Relatório** (para gestor/admin), em grade simétrica com touch targets ergonômicos e realce da aba ativa em verde esmeralda.
- **4. Eliminação Definitiva de Sobreposições e Ajuste do Mapa (`MapComponent.jsx`, `App.jsx`):**
  - Ajustado `MapComponent` para `h-full min-h-[300px] w-full`, adaptando-se perfeitamente à tela de qualquer smartphone sem rolagem vertical desnecessária.
  - Alinhada hierarquia de z-index: Header (z-30), MissionTabs (z-25), FilterBar (z-20), Botões (z-10), Modais (z-50) e Mapa (z-0).

### [20/08/2026] Etapa 44 Concluída: Gráficos Comparativos Multicidades no Relatório Geral e CAESB, Ctrl+Clique sem Dialog e Filtros em Cascata Dinâmica
- **1. Gráficos Comparativos Multicidades no Relatório Geral e CAESB (`MissionReportPanel.jsx`):**
  - Quando "Todas as Cidades" ou múltiplas RAs estão selecionadas:
    - **Relatório Geral (CBMDF)**: Exibe painel comparativo de barras empilhadas horizontais (*Stacked Bar Chart*) com todas as cidades do DF divididas em **🟢 Operantes (Verde)** e **🔴 Inoperantes (Vermelho)**, ordenadas por inoperância e criticidade com contagem e percentuais individuais. Adicionado painel de **Top Defeitos do DF** com indicação das top 4 cidades com maior incidência daquele problema específico.
    - **Relatório CAESB (Manutenção)**: Exibe o ranking de demandas de reparos por cidade e matriz detalhada dos principais defeitos com identificação das regiões onde a CAESB deve priorizar equipes e peças de reposição.
  - Quando apenas uma cidade está selecionada, o relatório mantém a visão simplificada e focada exclusivamente naquela localidade.
- **2. Seleção de Rota com Ctrl + Clique sem Abrir Dialog (`MapComponent.jsx`):**
  - Corrigido o evento de clique no mapa: ao clicar em um marcador segurando a tecla Ctrl (ou Cmd no Mac), o hidrante é adicionado/removido da Rota de Missão ativa e o popup/dialog é suprimido imediatamente (`closePopup`), sem abrir a dialog na tela.
- **3. Filtros em Cascata Dinâmica e Auto-Saneamento (`FilterBar.jsx`, `App.jsx`):**
  - O seletor de Anos e de Problemas agora calcula suas opções disponíveis dinamicamente com base na Cidade/RA e filtros antecedentes selecionados.
  - Implementado auto-reset inteligente: ao alterar a cidade ou o período, se a seleção anterior não existir no novo subconjunto, o campo é limpo automaticamente, eliminando qualquer retorno de tela com resultados vazios.

### [20/08/2026] Etapa 45 Concluída: Povoamento de Missões Mock na Central de Missões e Persistência Resiliente na Fase de Testes
- **1. Criação do Catálogo de Missões Mock (`mockMissions.js`):**
  - Todas as 34 pastas fixas de quartéis e grupamentos especializados foram povoadas com ordens de missão ricas e realistas. Missões configuradas com atribuições militares formais, códigos reais de hidrantes da respectiva RA e distribuição balanceada entre os 3 estados operacionais: **Planejadas / Não iniciadas**, **Em andamento** e **Concluídas (100%)**.
- **2. Mecanismo de Fusão Inteligente e Persistência Resiliente (`storage.js`):**
  - Implementada a fusão automática entre o catálogo de missões e o `localStorage`. Garante que em qualquer novo deploy, abertura em novos aparelhos ou limpeza de cache, todas as pastas e cards permaneçam preenchidos com dados completos para homologação.
  - Preserva integralmente qualquer vistoria cadastrada ou alteração feita pelo usuário nas missões mock, bem como novas missões criadas manualmente.

### [20/08/2026] Etapa 46 Concluída: Refatoração Ergonômica Mobile: Filtros Compactos com Bottom Sheet, Bottom Navigation Bar e Otimização de Espaço Vertical
- **1. Barra de Filtros Inteligente & Bottom Sheet no Mobile (`FilterBar.jsx`):**
  - **No Mobile (< md)**: Substituída a antiga pilha vertical de 5 filtros por uma barra compacta e elegante de 1 linha no topo (Seletor de RA com destaque esmeralda, Campo de Busca rápida e Botão de Filtros com badge numérico de filtros ativos). Ao tocar no botão "Filtros", abre uma gaveta deslizante inferior (*Bottom Sheet / Drawer*) com controles táteis amplos (Status, Período, Problemas e botões "Limpar" e "Aplicar Filtros").
  - **No Desktop (>= md)**: Preservada 100% a grade horizontal completa atual de filtros com todas as suas funcionalidades.
- **2. Barra de Navegação Inferior (Bottom Navigation Bar) no Mobile (`App.jsx`):**
  - No celular, os botões principais de alternância de visão (**Mapa**, **Lista**, **Rota**, **Relatório**) foram movidos para uma barra inferior fixa (*Bottom Nav*) acessível diretamente pela zona de alcance do polegar (*Thumb Zone*), com ícones limpos e badge de hidrantes na missão.
  - No Desktop, a barra intermediária logo abaixo dos filtros permanece inalterada.
  - O rodapé estático pesado foi ocultado no mobile e integrado de forma fluida aos indicadores das abas, liberando mais de 80% de área útil vertical da tela para o Mapa, Rota (Waze) e Relatórios.
- **3. Cards Táticos Responsivos na Aba "Lista" (`DataTable.jsx`):**
  - No mobile, a exibição de hidrantes foi transformada em **Cards Táticos Verticais** com badge de status, dados de endereço e botões de ação rápida (*Dialog*, *Waze*, *+ Vistoria*, *Editar*), eliminando problemas de rolagem horizontal e tabelas cortadas.
  - No Desktop, mantida a tabela tradicional completa com suporte à ordenação e exportação de relatórios CSV.

### [20/08/2026] Etapa 47 Concluída: Refinamento Ergonômico Mobile: Compactação da Dialog do Mapa, Inclusão de Cidade nos Filtros Avançados e Otimização de Densidade nas Listas e Rotas
- **1. Dialog / Popup do Hidrante Compacta no Mapa (`MapComponent.jsx`, `index.css`):**
  - Reduzida a altura e o padding da dialog no Leaflet para `max-h-[50vh]` com scroll interno suave, evitando sobreposição com os botões de zoom `[+]` e `[-]` do mapa.
  - Reorganizada a hierarquia visual em 2 linhas de ações táteis: linha principal com destaque para `[+ VISTORIA]`, `[Waze]` e `[WhatsApp]`; linha secundária compacta para `[Maps]`, `[360°]`, `[Rota +/-]` e `[Editar]`.
- **2. Inclusão de Cidade/RA e Busca nos Filtros Avançados (`FilterBar.jsx`):**
  - O *Bottom Sheet / Drawer* de Filtros Avançados no mobile agora inclui o seletor completo de Cidade/RA e a Busca Livre logo no topo, permitindo trocar e aplicar todos os filtros em um único local centralizado.
- **3. Otimização de Densidade no Painel de Rota (`MissionRoutePanel.jsx`):**
  - Corrigido o cabeçalho para evitar sobreposição e corte do nome da missão e badges.
  - Compactado o botão de navegação Waze do topo e ajustado o layout dos cards de hidrantes para separar claramente os dados de endereço/problemas dos botões de ação.
  - Reorganizados os 4 botões inferiores em grade harmônica 2x2 com altura padrão de 36-38px.
### [20/08/2026] Etapa 48 Concluída: Fixação Permanente da Barra Inferior, Eliminação do Termo Dialog, Otimização de Rolagem e Ações da Rota e Quebra de Linha nos Relatórios
- **1. Fixação Permanente da Bottom Navigation Bar (`App.jsx`, `MapComponent.jsx`):**
  - A barra inferior (`Mapa`, `Lista`, `Rota`, `Relatório`) no mobile foi fixada com `z-index: 40`, `backdrop-blur`, sombra e altura mínima garantida (`min-h-[52px]`), assegurando que permaneça permanentemente visível e acessível em todas as telas e abas, impedindo a sensação de erro ou travamento no sistema.
- **2. Substituição do Termo Técnico "Dialog" por "Detalhes" (`DataTable.jsx`):**
  - Nos cards mobile e na tabela desktop, o botão e tooltip foram renomeados de "Dialog" para **"Detalhes"** / **"Ver Detalhes e Ficha no Mapa"**, adequando o sistema ao vocabulário militar e operacional em campo.
- **3. Otimização de Rolagem, Ações da Rota e Modal de Salvar Rota (`MissionRoutePanel.jsx`):**
  - Reorganizadas as 4 ações do rodapé da rota (`WhatsApp`, `Salvar`, `Limpar`, `Relatório`) em uma grade horizontal tátil ultra-compacta em linha única (altura 34-36px), liberando altura vertical para a listagem dos hidrantes.
  - Adicionado `scroll-pt-2` e espaçamento de respiro no container de hidrantes da rota para evitar cortes do primeiro card ao rolar até o topo.
  - O mini-modal de "Salvar Rota" foi aprimorado com layout de diálogo centralizado, botão "X" de fechar, backdrop e foco responsivo compatível com abertura de teclado virtual.
- **4. Quebra de Linha e Padding nos Relatórios (`MissionReportPanel.jsx`):**
  - No ranking de "Principais Tipos de Defeitos para Intervenção CAESB" e nos Top Defeitos do CBMDF, os nomes técnicos dos defeitos agora quebram linha de forma limpa (`break-words leading-tight`), eliminando reticências no meio do texto.
  - Adicionado padding inferior estendido (`pb-36`) para que nenhum card de defeito ou tabela fique encoberto pelos botões de exportação ou pela barra de navegação inferior.
### [20/08/2026] Etapa 49 Concluída: Unificação de Ações de Rota, Menu Suspenso de Exportação no Relatório, Ajustes de KPIs e Correção da Barra de Progresso nas Missões
- **1. Despoluição do Topo e Unificação de Ações de Rota (`App.jsx`, `MissionRoutePanel.jsx`):**
  - Removida a renderização da barra de abas superiores (`MissionTabs`) do layout principal no `App.jsx`, liberando altura útil no topo e eliminando a duplicidade da aba "Rascunho de Hoje".
  - No `MissionRoutePanel.jsx`, o cabeçalho foi simplificado (mantendo o nome e badges de progresso/pasta) e a função de renomeação/salvamento foi unificada exclusivamente no botão principal "Salvar" do rodapé (com seleção de pasta de quartel).
- **2. Título Oficial e Identificação de RA no Cabeçalho do Relatório (`MissionReportPanel.jsx`):**
  - Título padronizado para **"Relatório de Vistoria"** (em substituição a "Relatório Tático").
  - Incluído no cabeçalho do Relatório Geral (CBMDF) o badge com as Regiões Administrativas filtradas (`Regiões Administrativas (RAs): {rasPresentes}`), garantindo paridade visual com o Relatório CAESB.
- **3. Ajuste Visual em KPIs e Gráficos de Defeitos (`MissionReportPanel.jsx`):**
  - Cards de Métricas (`Total`, `Operantes`, `Inoperantes`): Tipografia compacta nos títulos sem cortes por reticências, com números principais em destaque e percentuais posicionados de forma harmônica em badges coloridos.
  - Gráficos de Top Defeitos e Defeitos CAESB: Layout fluido com badges estilizados (`12 ocorr. (32.4%)`), evitando quebras verticais encavaladas no mobile.
- **4. Menu Suspenso de Exportação/Compartilhamento (`MissionReportPanel.jsx`):**
  - A barra flutuante horizontal fixa antiga que cobria o rodapé e sobrepunha modais foi substituída por um **Menu Suspenso / Botão de Ação Único** (`[📤 Exportar / Compartilhar ▾]`) com as 4 opções (*PDF*, *Copiar p/ SEI*, *WhatsApp*, *CSV*), acessível na toolbar superior e em botão flutuante discreto.
- **5. Correção do Overflow da Barra de Progresso na Central de Missões (`MissionManagerModal.jsx`):**
  - Aplicado `w-full min-w-0` e `overflow-hidden` no container da barra de progresso nos cards de missões, com limitador de percentual (`Math.min(100, Math.max(0, progress))`), impedindo que a barra extrapole a box do card no mobile.

### [24/08/2026] Etapa 50 Concluída: Bateria de Ajustes Mobile, Usabilidade, WhatsApp, Gestão de Missões e Persistência Resiliente no F5
- **1. Seleção Total na Lista Mobile (`DataTable.jsx`):**
  - Adicionado no topo da visualização em cards mobile o checkbox de controle rápido **"Selecionar Todos ({data.length})"**, permitindo incluir ou remover todos os hidrantes filtrados da Rota de Missão com 1 toque no smartphone.
- **2. Correção de Emojis no WhatsApp Desktop vs Mobile (`MissionReportPanel.jsx`, `MissionRoutePanel.jsx`, `MapComponent.jsx`):**
  - Substituída a rota intermediária com perda de codificação UTF-8 (`wa.me`) por detecção inteligente de ambiente: no Desktop direciona direto para `https://web.whatsapp.com/send?text=...`, preservando 100% dos emojis militares (🚒, 📋, 👤, 📊, ✅, ⏳, 🟢, 🔴, 🔗, 🌐, 📍) sem caracteres quebrados; no Mobile mantém abertura direta para o aplicativo nativo (`api.whatsapp.com`).
- **3. Feedback Visual Instantâneo na Busca com Filtros no Mobile (`FilterBar.jsx`, `App.jsx`):**
  - No Bottom Sheet de filtros avançados no mobile, adicionado contador de hidrantes reativo em tempo real logo abaixo do campo de busca livre (`🔍 {count} hidrante(s) encontrado(s)`), no cabeçalho do drawer e no botão dinâmico de rodapé (`✓ Aplicar e Ver {count} Hidrante(s)`).
- **4. Deslizar para Excluir com Confirmação na Central de Missões (`MissionManagerModal.jsx`):**
  - Implementado suporte ao gesto tátil de swipe para a esquerda nos cards de missões, abrindo diálogo modal de confirmação de exclusão (`Deseja realmente excluir a missão '{name}'?`) com opções explícitas para confirmar ou cancelar.
- **5. Limpeza de Busca no Botão "Início" (`MissionManagerModal.jsx`):**
  - Ao clicar no botão "Início" da barra de breadcrumbs, a pasta raiz é selecionada e o campo de busca por digitação é automaticamente limpo.
- **6. Busca por Digitação Exclusiva na Pasta Raiz (`MissionManagerModal.jsx`):**
  - A caixa de busca por texto é renderizada exclusivamente na pasta raiz da Central de Missões, ocultando-se ao navegar dentro de pastas de quartéis.
- **7. Busca na Raiz por Nome de Pastas e Missões (`MissionManagerModal.jsx`):**
  - O filtro de busca na raiz agora pesquisa simultaneamente os nomes das pastas de quartéis e das missões da raiz.
- **8. Remoção de Gestos de Arrastar para o Lado (`App.jsx`, `MissionReportPanel.jsx`):**
  - Removidos todos os atalhos de swipe horizontal para troca de abas principais e troca entre relatórios, eliminando transições acidentais de tela durante o manuseio.
- **9. Confirmação ao Salvar Alterações de Hidrante (`EditHydrantModal.jsx`):**
  - Adicionado diálogo de confirmação ao clicar em "Salvar Alterações", oferecendo as opções "Salvar Alterações", "Continuar Editando" e "Descartar Alterações".
- **10. Renomeação do Botão de Rota (`MissionRoutePanel.jsx`):**
  - Botão de salvamento de rota padronizado para **"Cadastrar nova rota de missão"** (e modal atualizado para **"Cadastrar Nova Rota de Missão"**).
- **11. Persistência Resiliente no F5 de Vistorias, Edições e Rotas (`storage.js`, `App.jsx`):**
  - Desenvolvido mecanismo estruturado de gravação em `localStorage` (`loadHydrantChanges`/`saveHydrantChanges` e `loadActiveMissionState`/`saveActiveMissionState`).
  - Na recarga de tela (F5), a base de dados funde automaticamente as vistorias realizadas, novos hidrantes cadastrados, edições e exclusões, além de manter ativas as abas de missões abertas.

### [24/08/2026] Etapa 52 Concluída: Ajustes de UI/UX, Navegação Rota ⇄ Missões, Correção de Loop no Mapa, Plotagem por Cidade e Refinamentos Gerais
- **1. Exclusão da Frase no Rodapé Inferior Desktop (`App.jsx`):**
  - Removido o texto `"Selecione ou crie uma Missão na Central"` do footer desktop quando nenhuma missão estiver ativa.
- **2. Atualização da Legenda do Mapa (`MapComponent.jsx`):**
  - Textos normatizados de `"Operante"` / `"Inoperante"` para **"Hidrante operante"** e **"Hidrante inoperante"**.
- **3. Confirmação ao Excluir Hidrante da Rota (`MissionRoutePanel.jsx`):**
  - Ao clicar no botão de exclusão (`X`), adicionado diálogo de confirmação explícito antes de remover o hidrante da rota de missão.
- **4. Asteriscos Vermelhos em Respostas Obrigatórias de Vistoria (`InspectionModal.jsx`):**
  - Adicionado asterisco vermelho (`*`) em destaque em todas as perguntas obrigatórias (Perguntas 1 a 5) do formulário de vistoria rápida.
- **5 & 6. Navegação Fluida Rota ⇄ Central de Missões e Correção do Botão Voltar (`MissionRoutePanel.jsx`, `MissionManagerModal.jsx`, `App.jsx`):**
  - Adicionado botão **"← Voltar"** no cabeçalho do painel de rota para retornar diretamente à Central de Missões e rever a listagem de missões do quartel.
  - Corrigido o botão **"← Voltar"** na Central de Missões para navegar hierarquicamente da subpasta atual para a pasta anterior/raiz em vez de fechar o modal. Ao estar na raiz, o botão fecha o modal.
- **7. Correção Definitiva do Bug de Loop/Piscamento de Dialog no Mapa (`MapComponent.jsx`):**
  - Eliminada a geração de `key` instável com `Date.now()` no `<Marker>` e removidos os timeouts recursivos em hooks `ref` e `add` que causavam destruição e recriação infinita de marcadores.
  - Popup de hidrante centralizado controlado via `useEffect` único com mapa de referências (`markerRefs`).
- **8. Novas Regras de Plotagem por Cidade e Remoção de 'Todas as Cidades' (`FilterBar.jsx`, `App.jsx`, `MapComponent.jsx`):**
  - Removida a opção `__TODAS__` (*Todas as Cidades / Visão DF Completo*) de todos os dropdowns de seleção de RA.
  - O mapa plota pinos exclusivamente quando uma Cidade/RA for selecionada (ou hidrante individual aberto), exibindo banner orientativo aos usuários.
  - A Lista (`DataTable`), Relatórios e Dashboard continuam recebendo e processando a totalidade dos hidrantes do DF quando o seletor estiver na opção padrão *"Escolha a Cidade / RA..."*.
### [24/08/2026] Etapa 53 Concluída: Ordenação Alfabética de Cidades, Sugestão de Endereço Estilo iFood, GPS no Cadastro de Hidrante, Descrição e Conexão de Busca Livre com Cidade
- **1. Ordenação Alfabética Estrita das Cidades / RAs (`src/utils/raList.js`, `EditHydrantModal.jsx`):**
  - Lista de RAs oficiais padronizada e ordenada rigorosamente em ordem alfabética (Águas Claras, Arniqueira, Brasília, Brazlândia, Candangolândia, Ceilândia, Cruzeiro, Fercal, Gama, Guará, Itapoã, Jardim Botânico, Lago Norte, Lago Sul, Núcleo Bandeirante, Paranoá, Park Way, Planaltina, Recanto das Emas, Riacho Fundo, Riacho Fundo II, Samambaia, Santa Maria, São Sebastião, SCIA/Estrutural, SIA, Sobradinho, Sobradinho II, Sol Nascente/Pôr do Sol, Sudoeste e Octogonal, Taguatinga, Varjão, Vicente Pires).
  - No formulário de cadastrar e editar hidrantes, o dropdown de RAs renderiza a lista em ordem alfabética.
- **2. Sugestão Pré-preenchida de Endereços Estilo iFood (`EditHydrantModal.jsx`):**
  - Implementado sistema de autocomplete com dropdown de sugestões em tempo real ao digitar no campo "Endereço".
  - Cruzamento de dados inteligente: consulta rápida na base de hidrantes (filtrando por RA selecionada com ponto de referência e coordenadas) e consulta via API de Geocodificação OpenStreetMap/Nominatim (limitada ao DF com debounce).
  - Ao clicar em uma sugestão, o endereço, ponto de referência, RA, código sequencial e coordenadas são automaticamente preenchidos, com o mapa de satélite voando suavemente para a posição.
  - Ao reposicionar o pino no mapa, um chip sugere o endereço do ponto clicado com 1 toque ("Usar este").
- **3. Localização do Usuário por GPS no Cadastro de Hidrante (`EditHydrantModal.jsx`):**
  - Ao abrir a tela "Cadastrar Novo Hidrante", o sistema solicita automaticamente o GPS do usuário, centralizando o mapa de satélite no local e posicionando o pino vermelho nas coordenadas exatas.
  - Se nenhuma RA tiver sido selecionada, o sistema calcula a distância geodésica e seleciona automaticamente a RA mais próxima, gerando o código sequencial posterior.
  - Adicionado botão flutuante no mapa (`[ 🎯 Minha Localização ]`) com feedback visual de carregamento para re-centralizar no GPS sob demanda.
- **4. Descrições Claras nos Campos de Busca Livre (`FilterBar.jsx`):**
  - Atualizados os placeholders dos inputs de busca livre no Desktop (`🔍 Buscar por Código (ex: GUA00101), Endereço, Rua, Bairro ou Ponto de Ref...`), Mobile (`🔍 Código, Rua, Endereço...`) e Drawer de filtros avançados (`🔍 Digite Código (ex: GUA00101), Endereço, Rua, Bairro ou Ponto de Ref...`).
- **5. Integração Perfeita entre Busca Livre e Filtro de Cidade com Contadores Reativos (`App.jsx`, `FilterBar.jsx`):**
  - A busca livre agora normaliza textos desacentuados (`normalizeSearchText`) e pesquisa em múltiplos termos contra Código, Nome, Endereço, Ponto de Referência, RA (Cidade) e Problemas.
  - Busca livre opera perfeitamente conectada e restrita à cidade selecionada (ou a todo o DF caso nenhuma esteja selecionada).
  - Adicionados badges de contagem reativa em tempo real no Desktop e Mobile, exibindo com precisão quantos hidrantes foram encontrados (ex: `12 hidrante(s) (Guará)` ou `✓ 12 hidrante(s) encontrado(s) no Guará`, ou `0 encontrados`).

### [24/08/2026] Etapa 54 Concluída: Bottom Sheet Tático do Hidrante no Mobile, Centralização com Map Offset Pan e Botões Touch-Friendly Padronizados
- **1. Painel Inferior Tático (Bottom Sheet) no Mobile (`MapComponent.jsx`):**
  - Substituído o popup flutuante tradicional do Leaflet por um **Bottom Sheet Tático** ancorado na base da tela (`inset-x-0 bottom-0 z-[1050]`), otimizado para navegação mobile com uma mão só.
  - O painel ocupa uma altura contida (~30% da tela), deixando a área superior do mapa totalmente desobstruída para visualização do pino e arruamento.
  - Cabeçalho limpo com Código em destaque, Foto em miniatura (expansível com zoom), RA, Badge de Status (`● OPERANTE` / `● INOPERANTE`) e botão `✕` de fechamento.
  - Informações essenciais organizadas: Endereço em destaque, Ponto de Referência, tarja de alerta em vermelho caso haja defeitos registrados e coordenadas/data da última vistoria em tipografia compacta.
- **2. Centralização Inteligente do Pino com Deslocamento Vertical (Map Offset Pan) (`MapComponent.jsx`):**
  - Ao selecionar um hidrante pelo mapa, tabela ou rota, o mapa calcula o deslocamento em pixels (`yOffset = 115px`) no espaço de projeção do Leaflet.
  - O pino do hidrante fica perfeitamente posicionado e centralizado na área útil visível do mapa (entre o topo e o Bottom Sheet), permitindo enxergar simultaneamente o hidrante, a rota e a ficha cadastral sem sobreposição.
- **3. Barra de Ações Ergonômicas Touch-Friendly (Botões de 48px de altura) (`MapComponent.jsx`):**
  - Botões táteis largos e padronizados para acionamento fácil em viatura:
    - **`+ VISTORIA`**: Botão primário largo verde esmeralda para cadastro rápido;
    - **`Waze`**: Botão azul tático com ícone de navegação e label;
    - **`Google Maps`**: Botão para rotas alternativas;
    - **`Street View 360°`**: Botão âmbar para inspeção visual da fachada/calçada;
    - **`WhatsApp`**: Botão para compartilhamento instantâneo com emojis operacionais;
    - **`+ Rota / ✕ Rota`** e **`Editar`**: Ações de missão e edição cadastral para gestor e administrador.
- **4. Interação Fluida no Mapa (`MapComponent.jsx`):**
  - Tocar no mapa fora do painel fecha o Bottom Sheet suavemente.
  - Adicionado suporte nativo a **Gesto de Arrastar/Deslizar para Baixo (Touch Swipe Down)** na barra de puxar e cabeçalho para minimizar e fechar a dialog com facilidade.
  - O botão de GPS e a legenda do mapa ajustam suas posições automaticamente quando o painel está aberto, evitando sobreposições.
- **5. Isolamento Visual do Pino Inspecionado vs. Selecionado para Rota (`MapComponent.jsx`):**
  - O anel azul-ciano (`#00FFFF`) pulsante é reservado **exclusivamente** para hidrantes adicionados à Rota de Missão (`isSelected`).
  - Ao clicar no pino para abrir a dialog, o hidrante não é adicionado à rota e recebe apenas uma borda branca de destaque (`isInspected`), eliminando falsas impressões de seleção.
- **6. Layout dos Botões de Ação em Duas Linhas Táticas (`MapComponent.jsx`):**
  - Linha 1: Botão largo de destaque **`+ CADASTRAR VISTORIA`** em verde esmeralda (100% da largura, touch-target confortável sem corte lateral de texto).
  - Linha 2: Grade fluida com 6 botões quadrados de ação rápida (`[Waze]`, `[Maps]`, `[360°]`, `[Zap]`, `[Rota +/-]`, `[Editar]`), cabendo perfeitamente em telas pequenas de 360px sem overflow.

### [24/08/2026] Etapa 55 Concluída: Módulo de Pré-Planejamento Operacional (PPO) - Estudo de Edificações para Operações de Incêndio (CBMDF)
- **1. Item no Menu Superior e Acesso Direto (`App.jsx`):**
  - Adicionado novo item de menu com título **"Estudo de edificações"** e descrição **"informações importantes para operações de incêndio"** com ícone tático `Building2`.
  - Suporte a abertura em nova guia via URL query param (`?modal=estudo-edificacoes` ou `?view=building-study`).
- **2. Mensagem Explicativa Orientativa (`BuildingStudiesModal.jsx`):**
  - Renderizada a faixa de instrução no topo: *"Escolha a cidade e verifique as informações pre cadastradas sobre as edificações para auxiliar na tomada de decisões das operações de incêndio."*
- **3. Filtros Rápidos por Cidade e Busca com Digitação (`BuildingStudiesModal.jsx`):**
  - Filtro por Cidade (Região Administrativa) utilizando a lista unificada `raList.js` e contadores de estudos cadastrados.
  - Busca livre instantânea desacentuada por nome do edifício, razão social, endereço, tipo de ocupação, produtos perigosos e áreas críticas.
  - Botão de ação `+ Novo Estudo` para cadastro ágil.
- **4. Campos e Estruturação de Dados Táticos (Doutrina CBMDF / SCI) (`buildingStudiesStorage.js`):**
  - **A. Identificação e Reconhecimento:** Nome fantasia, razão social, endereço padronizado, RA, CEP, Coordenadas (com captura automática de GPS), Classificação de Ocupação (NT/CBMDF), População (Fixa x Flutuante e alerta de evacuação prioritária) e Contatos de Emergência com botões de discagem rápida (`tel:`).
  - **B. Trem de Socorro e SCI:** Vias de acesso principal e alternativa, restrições viárias/gabaritos, posicionamento pré-definido para ABT (combate), AET/Plataforma (salvamento em altura com raio livre), Posto de Comando (PC) do SCI e Área de Concentração de Vítimas (ACV) / Triagem START.
  - **C. Abastecimento Hídrico:** Reserva Técnica de Incêndio (RTI em Litros/m³), Registro de Recalque (tipo passeio/fachada e localização), identificação dos 2 hidrantes urbanos CAESB mais próximos *(com geocálculo automático na base de dados do Netuno)* e mananciais alternativos.
  - **D. Sistemas de Proteção e Cortes:** Chave Geral de Energia Elétrica (QDG/Subestação), Válvula Geral de Gás (GLP/GN), Sprinklers (localização da VGA), Escadas de Emergência/Pressurização e Gerador de Emergência.
  - **E. Riscos Específicos e Carga de Incêndio:** Classificação da Carga (Baixa, Média, Alta), Produtos Perigosos/Químicos com classe ONU, Áreas Críticas internas e Risco de Colapso Estrutural.
  - **F. Arquivos Táticos Anexos:** Foto da Fachada Principal (com compressão automática via Canvas) e Croqui Tático Simplificado / Planta Baixa com visualizador em tela cheia e zoom.
- **5. Ficha Tática Operacional de Resposta Rápida e Despacho WhatsApp (`BuildingStudiesModal.jsx`):**
  - Modal de alto contraste para leitura sob luz solar/fumaça em campo.
  - Botão de compartilhamento formatado no padrão SCI para despacho operacional imediato via WhatsApp.
  - Botão para impressão/exportação da ficha tática PPO.

### [24/08/2026] Etapa 56 Concluída: Ajustes no Módulo de Estudo de Edificações (PPO): Ficha Completa PPO, 3 Hidrantes mais Próximos com Waze, Salvar e Continuar, e Auto-Scroll em Novo Contato
- **1. Renomeação do Botão Principal (`BuildingStudiesModal.jsx`):**
  - O botão de abertura da visão tática nos cards de edificações e nas ações correspondentes foi renomeado de **"Ficha Tática PPO"** para **"Ficha Completa PPO"**, preservando o ícone `Eye` e seu destaque visual com gradiente.
- **2. Exibição dos 3 Hidrantes mais Próximos com Navegação Waze (`BuildingStudiesModal.jsx`, `buildingStudiesStorage.js`):**
  - A função `findNearestHydrantsForBuilding` foi atualizada para calcular e retornar por padrão os **3 hidrantes urbanos mais próximos** (`limit = 3`) com coordenadas geográficas (`lat`, `lng`), código, endereço, status operacional e distância geodésica calculada.
  - Na visualização da **Ficha Completa PPO** (Seção C: Abastecimento Hídrico / Hidrantes Urbanos de Coluna Próximos), os 3 hidrantes mais próximos são apresentados em cards estruturados contendo código, status, endereço e um **botão rápido do Waze** (`https://waze.com/ul?ll=${lat},${lng}&navigate=yes`) para navegação tática direta da viatura até o hidrante urbano.
  - Na seção C do formulário de preenchimento, o botão de busca automática foi atualizado para **"Buscar 3 Mais Próximos Automaticamente"**, com botões de navegação Waze disponíveis para validação em campo.
- **3. Botão de Acesso Rápido "Salvar e Continuar" (`BuildingStudiesModal.jsx`):**
  - Adicionado no cabeçalho e na barra de navegação sticky do formulário de estudo de edificações o botão **"Salvar e Continuar"** / **"Salvar Rascunho"**.
  - O militar pode salvar as alterações preenchidas no `localStorage` a qualquer momento durante a digitação **sem fechar a tela** e sem perder a rolagem ou a seção ativa, com feedback visual em banner toast esmeralda (*"✅ Alterações salvas com sucesso!"*).
- **4. Auto-Scroll e Foco ao Adicionar Novo Contato (`BuildingStudiesModal.jsx`):**
  - No formulário de preenchimento (Seção A: Identificação e Contatos), ao clicar no botão **"+ Adicionar Contato"**, a tela realiza uma rolagem suave (`scrollIntoView`) até a nova linha criada e posiciona automaticamente o cursor/foco no primeiro campo de digitação, fornecendo feedback tátil imediato ao usuário.

### [31/08/2026] Etapa 58 Concluída: Novo Sistema de Seleção (Carrinho Flutuante) e Desacoplamento de Missões
- **1. Desacoplamento de Seleção e Missões:** A seleção avulsa de hidrantes no mapa e na tabela não altera as missões salvas e extingue a criação involuntária de rascunhos.
- **2. Balão Flutuante Móvel (Carrinho de Seleção):** Adicionado elemento flutuante móvel/arrastável com suporte a descarte (lixeira) e Bottom Sheet responsivo para criar nova missão, adicionar a existente ou limpar seleção.
- **3. Foco no Mapa e Ações Padronizadas:** Abertura fluida da dialog do hidrante a partir dos itens do carrinho e controle de acesso restrito a gestores e administradores.

### [31/08/2026] Etapa 59 Concluída: Regra de Missão Única Aberta e Validação com Aviso em Relatório de Missão Não Iniciada
- **1. Regra de Missão Única Aberta (Exclusividade de Rota Ativa) (`App.jsx`, `MissionManagerModal.jsx`):**
  - Em todo o sistema, apenas **1 única missão** permanece com status aberta por vez.
  - Ao criar uma nova missão (pelo carrinho de seleção, atalhos, importação de URL) ou ao clicar em "Abrir" na Central de Missões (`MissionManagerModal`), a nova missão assume como a única aberta (`setOpenMissionIds([mission.id])` e `activeMissionId = mission.id`), desmarcando as missões abertas anteriormente.
  - Na Central de Missões (`MissionManagerModal`), apenas a missão ativa exibe o status `"Já Aberta"`, enquanto todas as outras exibem normalmente o botão `"Abrir"`.
- **2. Validação com Aviso ao Gerar Relatório de Missão Não Iniciada (`App.jsx`, `MissionRoutePanel.jsx`):**
  - Ao clicar no botão **"Relatório da Missão"** na tela de Rota de Missão, o sistema valida se a missão atual foi iniciada (`completedIds.length > 0`).
  - Se a missão ainda não foi iniciada (0 vistorias concluídas), o sistema bloqueia o redirecionamento e dispara um alerta Toast claro e nítido: *"Esta missão ainda não foi iniciada. Realize ao menos uma vistoria para gerar o relatório."*

### [31/08/2026] Etapa 60 Concluída: Normalização de Base PREPOP, Confirmação de Relatório Parcial, Base Limpa CSV e Evidências Fotográficas CAESB
- **1. Processamento e Higienização da Base PREPOP (`scripts/process_prepop.cjs`, `public/prepop_estabelecimentos.json`):**
  - Processados 1.781 registros do levantamento operacional PREPOP (`oPERACIONALPREPOP-20260827032950.xlsx`).
  - Recuperados e higienizados 730 registros que não continham o nome do estabelecimento separado, extraindo nomes comerciais e residenciais dos endereços e expandindo siglas educacionais (EC, CEF, CEM, CAIC, UBS, Hospitais).
  - Unificada a nomenclatura operacional para **"Nome do estabelecimento"** (`nomeEstabelecimento`), eliminando a segregação desnecessária de razão social na operação.
  - Sanitizadas coordenadas geográficas e normalizadas RAs para o padrão do Netuno com compatibilidade offline e carregamento assíncrono em `BuildingStudiesModal.jsx`.
- **2. Confirmação de Relatório Parcial para Missão em Andamento (`App.jsx`):**
  - Ao clicar no botão "Relatório da Missão" quando a missão possuir vistorias concluídas mas ainda tiver hidrantes faltantes (`compIds.length < totalIds.length`), o sistema exibe diálogo de confirmação: *"Missão não concluída (x/y). Deseja gerar o relatório parcial dos x hidrantes vistoriados?"*.
  - Se o militar cancelar, permanece na rota; se confirmar, abre a visualização de relatório da missão.
- **3. Padronização da Base Limpa Oficial em CSV (`scripts/export_clean_database.cjs`, `xlsxParser.js`):**
  - Gerados os arquivos oficiais limpos e leves `public/hidrantes_df_oficial.csv` e `public/hidrantes_df_oficial.json` (3.400 hidrantes do DF).
  - O parser do Netuno agora carrega prioritariamente a base limpa oficial, mantendo compatibilidade de fallback com `base-de-dados.xlsx` para transição segura em produção.
### [31/08/2026] Etapa 61 Concluída: Padronização e Unificação da Identidade Visual (Netuno Design System) de Todos os Modais, Menus e Telas
- **1. Menu Principal Desacoplado do "Efeito Arco-Íris" (`App.jsx`):**
  - Padronizados todos os itens do menu dropdown suspenso em uma base escura elegante e tática (`bg-slate-900/95 backdrop-blur-md border-slate-700/80 rounded-2xl`).
  - Cada item agora possui estrutura uniforme em 2 linhas (Título semibold em branco e Subtítulo descritivo em slate-400), com ícone temático em caixa tonal suave e badges de alerta integrados.
- **2. Cabeçalho Universal de Modais e Telas Secundárias (`ModalHeader` Pattern):**
  - Implementado padrão de cabeçalho unificado em todos os 7 modais do sistema (`BuildingStudiesModal`, `TechnicalStudyModal`, `InconsistentHydrantsModal`, `MissionManagerModal`, `EditHydrantModal`, `InspectionModal`, `UserManagerModal`, `CloudConfigModal`):
    - Lado Esquerdo: Botão `← Voltar` (em `bg-slate-800 border-slate-700`) + Caixa de ícone gradiente esmeralda (`w-9 h-9 rounded-xl`) + Título hierárquico em branco com subtítulo e badges de contagem.
    - Lado Direito: Ações rápidas contextuais + Botão de fechar `X` do Lucide.
- **3. Unificação de Abas de Navegação (Segmented Control em `MissionReportPanel.jsx` e `MissionManagerModal.jsx`):**
  - Corrigida a discrepância no painel de relatórios onde a aba CBMDF ficava azul e a aba CAESB ficava verde: ambas as abas agora utilizam o Verde Netuno (`bg-emerald-600 text-white shadow-md font-bold`) quando ativas e tons neutros quando inativas.
- **4. Padronização de Botões de Ação Primária e Formulários (`EditHydrantModal.jsx`, `InspectionModal.jsx`):**
  - Substituídos botões laranjas e genéricos de salvamento pelo padrão Verde Esmeralda (`bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg shadow-lg`).
  - Inputs e selects harmonizados com anel de foco esmeralda (`focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500`).

### [31/08/2026] Etapa 62 Concluída: Ordenação Tática de Relatórios (Mais Recente para Mais Antiga e Rota de Missão por Proximidade)
- **1. Ordenação Cronológica de Vistorias Concluídas (`MissionReportPanel.jsx`):**
  - Nas tabelas e relatórios (Relatório Geral CBMDF, Relatório CAESB, PDF, SEI, CSV e WhatsApp), os hidrantes com vistoria realizada são ordenados da mais recente para a mais antiga (`parseDate(b.datHoraUltimaVistoria) - parseDate(a.datHoraUltimaVistoria)`).
- **2. Preservação da Sequência de Vistorias Pendentes:**
  - Hidrantes pendentes mantêm a sequência lógica de execução conforme a proximidade da rota de missão.

### [31/08/2026] Etapa 63 Concluída: Otimização de Rota Viária em Lotes (Chunking OSRM) para Cidades Grandes e Macro-Rotas (Taguatinga/Brasília)
- **1. Roteamento Viário em 2 Etapas para Grandes Volumes (`MissionRoutePanel.jsx`):**
  - Eliminada a trava rígida de 50 hidrantes. O sistema agora processa rotas com centenas ou milhares de hidrantes (ex: Taguatinga com ~400 hidrantes e Brasília com ~1.000 hidrantes) utilizando roteamento viário em 2 etapas.
  - **Passo 1 (Macro-Ordenação Espacial):** Executa pré-ordenação contínua por TSP Geodésico (Haversine) criando a espinha dorsal do trajeto a partir do GPS/ponto inicial sem saltos espaciais bruscos.
  - **Passo 2 (Micro-Otimização e Métricas em Lotes OSRM):** Segmenta a rota em blocos contíguos de 20 hidrantes, consultando a matriz viária OSRM (`/table/v1/driving/`) para cada lote com encadeamento contínuo do último ponto do lote para o início do seguinte.
- **2. Resiliência por Lote e Indicador Visual de Progresso (`MissionRoutePanel.jsx`):**
  - Caso algum lote individual sofra timeout ou rate limit, o sistema aplica fallback geodésico apenas para aquele lote específico, sem abortar a rota inteira nem os demais lotes calculados com sucesso.
  - Adicionado badge de progresso tático reativo no cabeçalho durante a otimização de grandes cidades (`Otimizando vias (X/Y)...`).
  - Todas as métricas de distância real (`km via trânsito`) e tempo de deslocamento (`~X min`) são preservadas e exibidas para todos os hidrantes calculados.

### [01/09/2026] Etapa 64 Concluída: Reformulação Tática da Rota de Missão: Eliminação de Sobreposições, Layout Compacto e Feedback Visual de Cálculo no Mobile
- **1. Feedback Visual de Status de Rota no Mobile (`MissionRoutePanel.jsx`):**
  - Removida a classe `hidden sm:inline-flex` que ocultava o status de cálculo de rotas em dispositivos móveis.
  - Adicionado badge de status dinâmico em tempo real visível no topo:
    * `🔄 Calculando...` com animação pulsante em âmbar enquanto o algoritmo TSP/OSRM processa em segundo plano.
    * `🚗 Trânsito` ou `⚡ Rota Pronta` quando a rota estiver calculada e pronta para navegação.
  - Adicionado botão compacto de 'Recalcular' (`RotateCcw`) no cabeçalho para forçar atualização instantânea da rota a partir da posição GPS atual do militar.
- **2. Eliminação de Sobreposições de Texto e Botões (`MissionRoutePanel.jsx`):**
  - Implementado helper `getShortRaName` para simplificar nomes institucionais longos de Regiões Administrativas (ex: `SCIA (SETOR COMPLEMENTAR DE INDUSTRIA E ABASTECIMENTO)` reduzido para `SCIA` no badge, com nome completo preservado no tooltip).
  - Reestruturado o cabeçalho do Super Card (1º Alvo) com alinhamento estrito `justify-between` e `min-w-0 / truncate`, impedindo qualquer colisão visual com os botões de ação (`[Mapa]`, `[Editar]`, `[X]`).
- **3. Reorganização e Compactação dos Cards Intermediários da Sequência:**
  - Reformulados os cards dos hidrantes 2, 3 em diante para um formato compacto de alta densidade:
    * Linha Superior: Sequência + Código + RA Curta + Distância/Tempo no lado esquerdo, e botões de atalho táticos (`[Mapa]`, `[Waze]`, `[+ VISTORIA]`, `[Editar]`, `[X]`) perfeitamente alinhados à direita.
    * Linha Inferior: Endereço completo em linha única truncada e alertas de problemas técnicos destacados (`⚠️ Defeito`).
  - Reduzida a altura vertical dos cards intermediários em ~40%, eliminando espaços vazios mortos e permitindo visualizar múltiplos hidrantes na tela do smartphone sem rolagem excessiva.

### [01/09/2026] Etapa 65 Concluída: Reestruturação Visual da Rota de Missão: 2 Linhas Táticas nos Cards Inferiores, Exibição Integral de Distância/Tempo, Super Card em Grade sem Espaços Vazios e Adequação por Perfil (Vistoriador vs Gestor)
- **1. Eliminação Definitiva do Truncamento de Distância e Tempo nos Cards Inferiores (`MissionRoutePanel.jsx`):**
  - Reestruturados os cards intermediários (2º, 3º, etc.) em **2 Linhas Táticas Independentes**:
    * **Linha 1 (Identificação & Telemetria):** Sequência + Thumbnail (se houver) + Código do hidrante + Sigla da RA alinhados à esquerda; no canto direito, a badge de Distância e Tempo estimada (`📍 232m • ~1min`, `📍 1.8km • ~3min`) com `shrink-0` e `whitespace-nowrap`, 100% visível em telas mobile estritas sem corte lateral.
    * **Linha 2 (Endereço & Ações Táticas):** Endereço com `line-clamp-1` à esquerda; à direita, a barra de ações touch-friendly contextuais.
- **2. Super Card Superior (1º Alvo) Estruturado em Grade sem Espaços Vazios:**
  - Linha 1: [1 (badge)] + Código do Hidrante + RA Curta à esquerda; botões de gestão/mapa (`[Mapa]`, `[Editar]`, `[X]`) alinhados no topo direito.
  - Linha 2: Faixa destacada de telemetria contendo `🎯 Próximo Alvo` e a badge `📍 Distância • ~Tempo` com alto contraste.
  - Linha 3: Bloco de endereço e referência legíveis com alerta de defeito destacado.
  - Linha 4: Botões grandes e ergonômicos de ação tática (`Navegar para o próximo` no Waze + `+ VISTORIA`).
- **3. Adequação Resiliente de UI para Perfis Vistoriador e Gestor:**
### [01/09/2026] Etapa 66 Concluída: Exclusão de Hidrante na Edição, Compactação e Largura Total do Relatório, Relatório de Missão para Vistoriador, Navegação por Perfil e Tabela de Campo do Gama
- **1. Exclusão de Hidrantes na Tela de Edição (`EditHydrantModal.jsx`, `App.jsx`):**
  - Adicionado botão de 'Excluir Hidrante' com destaque em vermelho e ícone `Trash2` na tela de cadastro/edição para hidrantes existentes, disponível para perfis `gestor` e `admin`.
  - Inserido modal de confirmação de segurança com aviso explícito de ação irreversível antes de efetivar a remoção da base de dados e sincronizar com nuvem.
- **2. Compactação e Otimização de Largura do Relatório de Vistoria (`MissionReportPanel.jsx`):**
  - Tabela consolidada expandida para 100% da largura útil da tela no Desktop, eliminando necessidade de scrollbar horizontal distante.
  - Fusão dos campos **Situação, Problemas e Observações** em uma única célula estilizada com badges de status, alerta de problemas técnicos e anotações em linha fluida.
  - Fusão do **Código do Hidrante e Data da Vistoria** na mesma célula (código em destaque mono e data logo abaixo).
  - Atualização dos exportadores SEI, PDF e CSV para refletir as colunas compactas.
- **3. Liberação do Relatório de Missão para o Perfil Vistoriador (`MissionRoutePanel.jsx`, `MissionReportPanel.jsx`):**
  - Habilitado o botão 'Relatório da Missão' no rodapé do painel de rotas para o perfil `vistoriador`.
  - Para o vistoriador, a visualização fica travada exclusivamente no **Relatório Geral (CBMDF)**, com ocultação das abas e botões institucionais da CAESB.
- **4. Sincronização Automática de Cidade (RA) ao Navegar da Rota para o Mapa (`App.jsx`):**
  - Ao clicar em `[📍 Mapa]` em qualquer hidrante na Rota de Missão, o filtro de localidade (`activeFilters.ra`) é atualizado instantaneamente para a cidade do hidrante selecionado, assegurando plotagem e abertura do pino no mapa sem conflito de filtros.
- **5. Mensagem Orientativa na Rota Vazia para Vistoriadores (`MissionRoutePanel.jsx`):**
  - Quando a rota estiver vazia para o perfil vistoriador, exibe a orientação: *"Para cumprir a missão de vistoria do seu quartel, clique na Central de Missões"*, com botão de atalho direto para a Central de Missões.
- **6. Navegação Adaptada por Perfil de Usuário (`App.jsx`):**
  - Para o perfil `vistoriador`, a aba/botão "Lista" foi substituída pelo acesso à "Central de Missões" tanto no Desktop quanto na Bottom Bar Mobile (`[🗺️ Mapa]`, `[🏢 Central de Missões]`, `[🧭 Rota de Missão]`).
  - Gestores e administradores continuam com a navegação completa de 4 botões (`[Mapa]`, `[Lista]`, `[Rota]`, `[Relatórios]`).
- **7. Novo Módulo: Ficha de Campo para Impressão com Rota Saindo do Gama (`FieldTableExportModal.jsx`, `App.jsx`):**
  - Criado modal dedicado no menu suspenso de Gestor/Admin: 'Tabela de Campo (Gama)'.
  - Ordenação automática dos hidrantes filtrados via algoritmo TSP/vizinho mais próximo com ponto de partida fixo no **Centro do Gama** (`lat: -16.015, lng: -48.065`).
  - Layout A4 pronto para impressão contendo Nº da sequência, Código/RA, Endereço com Ponto de Referência e coluna ampla pautada para anotações manuais à caneta "à moda antiga".
  - Botões de exportação integrados: Impressão / PDF, Exportar CSV, Compartilhar WhatsApp e Copiar Dados.




### [01/09/2026] Etapa 67 Concluída: Migração da Tabela de Campo: Botão 'Imprimir rascunho' Direto por Missão na Central de Missões com Rota Partindo do Gama
- **1. Botão 'Imprimir rascunho' Integrado nos Cards de Missões (`MissionManagerModal.jsx`):**
  - O botão 'Imprimir rascunho' (com ícone de impressora `Printer` e estilo tático touch-friendly) foi adicionado diretamente em todos os cards de ordens de missão na Central de Missões (e no mosaico de missões do Dashboard de Comando).
  - O recurso é acessível para **qualquer perfil** de usuário militar (Vistoriador, Gestor e Administrador).
- **2. Geração Imediata de PDF / Impressão Sem Telas Intermediárias (`draftPrintUtils.js`):**
  - Ao clicar no botão, o sistema **não abre modais ou janelas intermediárias**.
  - O algoritmo TSP de vizinho mais próximo calcula instantaneamente a rota otimizada dos hidrantes pertencentes àquela missão com ponto de partida fixo no **Centro do Gama** (`lat: -16.015, lng: -48.065`).
  - O diálogo de impressão nativo / PDF do navegador (`window.print()`) é disparado diretamente com layout A4 oficial do CBMDF contendo cabeçalho institucional, 4 colunas (Nº, Código com RA, Endereço + Ponto de Referência, e Anotações de Campo pautadas para escrita à caneta) e espaço para assinatura militar no rodapé.
- **3. Descontinuação do Menu Avulso Superior (`App.jsx`):**
  - Removido o item antigo 'Tabela de Campo (Gama)' do menu suspenso de gestores no topo de `App.jsx`, descentralizando a funcionalidade e acoplando-a diretamente ao contexto de cada missão.
  - Injetada a prop `hidrantes={hidrantes}` em `MissionManagerModal` para cruzamento de dados de geolocalização e cadastros da missão.

### [02/09/2026] Etapa 68 Concluída: Central de Missões em Bloco para Vistoriador, Estabilidade do Popup e Pinos no Mapa, PDFs Oficiais A4 Impecáveis e Sincronização Supabase em Tempo Real
- **1. Central de Missões como Bloco de Tela Integrado para Vistoriador (`App.jsx`, `MissionManagerModal.jsx`):**
  - O perfil `vistoriador` agora navega na Central de Missões como um bloco de tela nativo no `<main>` (`activeView === 'missions'`), exatamente idêntico aos blocos do Mapa e da Rota, sem popups sobrepostos bloqueando a visão.
  - Botões inferiores (Mobile) e superiores (Desktop) adaptados para alternar com um toque entre: `[🗺️ Mapa]`, `[🏢 Central de Missões]` e `[🧭 Rota de Missão]`, destacando a aba ativa com efeito esmeralda.
  - Ao clicar em "Abrir" em qualquer missão, a rota é carregada e a visão migra instantaneamente para `[🧭 Rota de Missão]`.
  - Botão "← Voltar" na rota para o vistoriador retorna suavemente para o bloco da Central de Missões.
- **2. Estabilidade da Dialog / Bottom Sheet do Hidrante no Mapa (`MapComponent.jsx`):**
  - Eliminado o fechamento involuntário da dialog após alguns segundos: removido o `useEffect` que resetava `selectedHydrant` a cada nova referência do array `hidrantes` provocado por re-renders ou pelo polling de 15s do Supabase.
  - A janela de detalhes agora permanece aberta de forma 100% estável até que o militar decida fechá-la pelo botão `✕`, toque no mapa aberto ou feche conscientemente o painel.
- **3. Garantia de Plotagem do Marcador / Pino no Mapa (`App.jsx`, `MapComponent.jsx`):**
  - Corrigida a divergência em que o pino não aparecia ao clicar em "Detalhes" a partir da tabela ou rota: `mapHidrantes` agora sempre inclui `mapCenterPosition`, mesmo que filtros restritivos secundários (busca livre ou status) estejam ativos.
  - `validHidrantes` em `MapComponent.jsx` agora garante que `selectedHydrant` seja sempre incluído na lista renderizada, assegurando que o pino e seu anel de destaque sejam plotados instantaneamente.
- **4. Documentos Oficiais Exportados em PDF com Padrão A4 Impecável (`officialPrintUtils.js`, `MissionReportPanel.jsx`, `BuildingStudiesModal.jsx`, `TechnicalStudyModal.jsx`):**
  - Descontinuada a impressão direta da DOM com fundo escuro e textos cortados.
  - Criado o módulo `src/utils/officialPrintUtils.js` contendo geradores dedicados que abrem em janela isolada de alta fidelidade com folhas A4 retrato brancas (`@page { size: A4; margin: 10mm; }` e `page-break-inside: avoid`):
    * **Relatório Geral CBMDF:** Cabeçalho oficial com brasão/título do CBMDF, cartões de KPIs em alto contraste, comparativo de operacionalidade por Região Administrativa, principais defeitos do DF, listagem técnica completa e campo oficial para assinatura militar com nome e matrícula.
    * **Relatório CAESB (Solicitação de Manutenção):** Documento formal com menção ao Termo de Cooperação Técnica CAESB/CBMDF (DODF 25/03/2019), matriz de demanda prioritária, tabela detalhada de hidrantes inoperantes com código, coordenadas GPS (6 casas decimais), defeitos normatizados, fotos de evidência de campo e assinatura do oficial responsável.
    * **Ficha Tática PPO (Pré-Planejamento Operacional):** Modelo oficial SCI/CBMDF contendo dados cadastrais, acessibilidade do trem de socorro (vias principais/alternativas e posicionamento de ABT/AET/PC), recursos hídricos (com distâncias e diâmetros dos 3 hidrantes públicos mais próximos), pontos de corte de emergência e riscos específicos.
    * **Parecer Técnico de Hidrantes (Padrão SEI):** Estrutura padronizada no formato SEI-GDF com fundamentação na ABNT NBR 12.218/2017, tabela técnica de hidrantes adjacentes e parecer conclusivo (Aprovado / Reprovado).
- **5. Sincronização em Nuvem em Tempo Real (Supabase) e Exclusão Global:**
  - Corrigido o fluxo de exclusão de missões: `deleteMissionFromCloud` agora apaga a linha de `netuno_missions` e registra uma mutação de exclusão (`deleted_mission`) na tabela em nuvem.
  - Ao sincronizar via polling ou Realtime WebSockets, todos os dispositivos (celular e computador) removem as missões deletadas de seu cache local, impedindo que missões apagadas reapareçam no desktop.
  - Persistência em nuvem estendida para Estudos de Edificações (PPO) e Estudos Técnicos via mutações `building_study` e `technical_study`.
  - Executada bateria automatizada de testes de ponta a ponta comprovando o ciclo de gravação, leitura, mutação e exclusão na nuvem.

### [02/09/2026] Etapa 69 Concluída: Paridade Visual do PDF (Gráfico Donut, Barras de Defeitos/Anos e Anexo Fotográfico) e Eliminação de Sobreposição na Tela Cheia do Relatório
- **1. Eliminação de Sobreposição e Ocultação do Seletor em Tela Cheia (`MissionReportPanel.jsx`):**
  - No modo tela cheia (`isMaximized === true`), os botões de alternância `[Relatório Geral (CBMDF)]` / `[Relatório de Alterações (CAESB)]` são completamente ocultados da visualização. A escolha do tipo de documento é realizada pelo militar na visualização padrão.
  - A barra superior em tela cheia foi condensada para uma faixa compacta e elegante com ~40px de altura (contendo o título com badge sutil do relatório ativo e botões de restaurar e fechar), eliminando 100% da sobreposição e impedindo que elementos flutuantes cubram títulos, KPIs e tabelas durante a rolagem no celular.
- **2. Gráfico Donut Vetorial de Operacionalidade Geral no PDF (`officialPrintUtils.js`):**
  - Implementado o gráfico de rosca (Donut) vetorial em SVG nativo de alta definição no documento PDF impresso do Relatório Geral CBMDF.
  - O donut renderiza a divisão exata com preenchimento circular proporcional em verde (`#10b981`) para hidrantes operantes e vermelho (`#ef4444`) para inoperantes, com percentual e indicador "OK" centralizados e legendas laterais estruturadas com pontos coloridos e quantitativos.
- **3. Barras de Progresso Gráficas nos Defeitos e Distribuição Temporal por Ano (`officialPrintUtils.js`):**
  - A seção de "Top Defeitos Registrados" (e a tabela de defeitos em visão multi-cidade) agora inclui barras horizontais proporcionais de impacto visual em vermelho para cada patologia técnica identificada.
  - Adicionada a seção "📅 Distribuição Temporal (Vistorias por Ano)" no PDF oficial, renderizando o volume anual de vistorias com barras gráficas proporcionais em verde esmeralda.
### [02/09/2026] Etapa 70 Concluída: Módulo de Edição de Vistoria Cadastrada (Pré-carregamento no InspectionModal, Isenção de GPS e Acesso no Mapa e na Lista)
- **1. Modo Edição no `InspectionModal.jsx` com Pré-carregamento Automático:**
  - Adicionado suporte à propriedade `isEditing` e cabeçalho tático com badge visual (`✏️ Editar Vistoria [EDIÇÃO]`).
  - Pré-carregamento inteligente e reverso de todas as respostas com base nos dados registrados do hidrante:
    * **Q1 (Chave T / Luva):** Detecta ausência de luva ou marca 'SIM'.
    * **Q2 (Registro):** Detecta se o registro estava soterrado, emperrado, com vazamento ou sem alteração.
    * **Q3 (Tampa da caixa):** Detecta se estava lacrada, quebrada, removida ou sem alteração.
    * **Q4 (Tampões):** Identifica se faltava 1 tampão, faltavam 2 tampões, faltavam todos ou se todos estavam presentes.
    * **Q5 (Operacionalidade):** Reflete o status `flgAtivo` salvo.
    * **Q6 (Outro problema da lista de 33):** Pré-seleciona a patologia correspondente na lista oficial caso tenha sido assinalada.
    * **Q7 (Observações):** Extrai o texto salvo no padrão `Obs: ...` ou `dscObservacao`.
    * **Foto da Vistoria:** Pré-carrega a foto existente (`fotoVistoria` ou `fotoUrl`) no visualizador, permitindo mantê-la ou substituí-la.
- **2. Isenção Total de Distância / GPS na Edição:**
  - O geofencing rígido (> 50m / 100m) foi configurado para validar presença em campo exclusivamente no cadastro de *novas* vistorias.
  - No modo de edição, a validação de GPS é completamente isenta, permitindo que o militar retifique dados de campo com tranquilidade na viatura ou no quartel sem travas indevidas.
- **3. Pontos de Acesso Exclusivos no Mapa e no Bloco de Lista (Conforme Diretriz do Usuário):**
  - **No Mapa (`MapComponent.jsx`):** Na janela de detalhes / bottom sheet do hidrante selecionado, quando o hidrante já possuir vistoria registrada, o sistema renderiza os botões ergonômicos lado a lado: `[✏️ EDITAR VISTORIA]` (destaque em âmbar) e `[+ NOVA VIST.]` (verde esmeralda).
  - **No Bloco de Lista (`DataTable.jsx`):** Na tabela de dados, linhas de hidrantes vistoriados exibem a ação direta `[✏️ EDIT. VIST.]` em âmbar e o atalho compacto `[+]` para nova vistoria.
  - **Restrição Estrita:** Nenhum botão de edição foi inserido no Relatório ou na Rota de Missão, preservando a interface desses módulos conforme solicitado.
- **4. Integridade de Dados, Histórico e Sincronização em Nuvem (`App.jsx`, `syncService.js`):**
### [02/09/2026] Etapa 71 Concluída: Padronização Institucional de Relatórios Oficiais (Brasões GDF/CBMDF, Coordenadas GPS, Diagramação Inteligente A4 e Hash de Autenticidade)
- **1. Brasões Oficiais Heráldicos Institucionais no Cabeçalho (`officialPrintUtils.js`, `MissionReportPanel.jsx`):**
  - Inseridos os dois Brasões Oficiais no cabeçalho dos documentos A4 e na visualização em tela:
    * **Brasão do Governo do Distrito Federal (GDF):** Escudo oficial com a Cruz de Brasília e colunas do Alvorada em SVG vetorial de alta precisão.
    * **Brasão Heráldico do CBMDF:** Escudo vermelho com machados cruzados de bombeiro, tocha e chama ardente em SVG vetorial.
  - Diagramação balanceada em 3 colunas (Brasão GDF à esquerda, Títulos institucionais centralizados e Brasão CBMDF à direita).
- **2. Coordenadas Geográficas (GPS) na Tabela Detalhada e no Anexo Fotográfico:**
  - Na coluna "Código / Data / GPS" da tabela oficial de hidrantes e no card de evidências do Anexo Fotográfico, adicionada a exibição das coordenadas com 6 casas decimais (`GPS: -15.XXXXXX, -48.XXXXXX`), permitindo localização imediata em campo.
- **3. Diagramação A4 e Quebra Inteligente de Página (Page-Break Condicional):**
  - Ajustadas as margens para `@page { size: A4 portrait; margin: 8mm 10mm 10mm 10mm; }`, maximizando o espaço útil da página.
  - Implementada quebra condicional: para relatórios curtos (ex: 1 ou 2 hidrantes, como no exemplo de Samambaia), a evidência fotográfica e a assinatura militar cabem harmonicamente na Página 1, extinguindo a geração de uma segunda página vazia com assinatura isolada.
- **4. Código de Controle / Hash de Autenticidade Discreto no Rodapé:**
  - Inserido hash documental gerado matematicamente (`NETUNO-DF-[HASH]`) em tipografia monospace discreta abaixo da assinatura militar, viabilizando rastreabilidade sem poluir o documento.
- **5. Paridade entre Tela e PDF:**
  - O painel em tela (`MissionReportPanel.jsx`) reflete com exatidão a identidade visual militar, os brasões e os dados de GPS da versão para impressão.

### [02/09/2026] Etapa 72 Concluída: Reformulação Tática da Dialog de Hidrantes (Linha 1 Waze 4x e Street View 3x, Linha 2 Secundários 1x Diferenciando Editar Vistoria de Editar Hidrante, Paridade Mobile/Desktop e Isolamento de Estado na Nova Vistoria)
- **1. Nova Disposição Tática em Duas Linhas na Dialog (`MapComponent.jsx`):**
  - **Linha 1 (Deslocamento Rápido em Trânsito):**
    * **Navegar no Waze (Proporção 4x - `flex-[4]`):** Botão principal com altura `h-12`, cor azul vibrante, ícone de navegação e texto em negrito, permitindo acionamento imediato para navegação ponto a ponto.
    * **Google Street View 360° (Proporção 3x - `flex-[3]`):** Botão com altura `h-12`, cor âmbar, ícone de alfinete e texto `STREET VIEW`, abrindo diretamente a visualização panorâmica da via.
  - **Linha 2 (Ações Secundárias em Tamanho Homogêneo 1x - `flex-1`):**
    * **`+ VISTORIA`:** Ação primária de vistoria técnica em verde esmeralda com ícone `Plus`.
    * **`EDIT VIST.`:** Ação de retificação de vistoria cadastrada em laranja âmbar com ícone `Edit3`, exibida quando o hidrante possui vistoria prévia.
    * **`EDIT HIDR.`:** Ação restrita a gestores para alteração dos dados cadastrais do hidrante (endereço, RA, coordenadas) em slate/ciano com ícone `Wrench` (chave de boca), diferenciando com clareza a edição cadastral da edição de vistoria.
    * **`Maps`:** Acesso ao Google Maps tradicional em tom slate neutro.
    * **`Zap`:** Compartilhamento direto no WhatsApp em verde.
    * **`Rota`:** Inclusão/remoção na Missão ativa (para gestores).
- **2. Paridade Visual Completa Mobile vs Desktop (`MapComponent.jsx`):**
  - No mobile (bottom sheet), foi adicionado o badge com emoji de caminhão de bombeiro (🚒) como fallback quando o hidrante não tem foto cadastrada, idêntico ao desktop.
  - No mobile, as informações de endereço, referência, alertas e coordenadas foram organizadas dentro de um sub-card estruturado de alto contraste, eliminando o texto solto anterior.
- **3. Isolamento Total de Estado no Cadastro de Vistoria (`InspectionModal.jsx`, `App.jsx`):**
  - O modo **Cadastrar nova vistoria** (`isEditing: false`) inicia estritamente em branco (`null` para todas as perguntas, campos de texto e fotos vazios).
  - Adicionado `useEffect` de reset de ciclo de vida e `key` única baseada no hidrante e no modo no `App.jsx`, impedindo qualquer retenção de memória ou pré-preenchimento vindo de vistorias anteriores.
  - O pré-preenchimento histórico permanece ativo exclusivamente para o modo **Editar Vistoria** (`isEditing: true`).
- **4. Padronização do Título da Tela de Vistoria (`InspectionModal.jsx`):**
  - O título do modal para novos cadastros foi atualizado pontualmente para **"Cadastrar nova vistoria"**.

### [09/09/2026] Etapa 75 Concluída: Otimização de Rota ATSP 2-Opt OSRM para Vias de Sentido Único e Recálculo Dinâmico (Botão de Recálculo, Novo Hidrante e Nova Vistoria)
- **1. Motor de Otimização ATSP Direcionado (`src/utils/routeOptimization.js`):**
  - Implementado o resolvedor para o *Asymmetric Traveling Salesperson Problem (ATSP)* utilizando matrizes direcionadas de durações e distâncias viárias do OSRM.
  - Heurística de construção por **Inserção Mais Barata Direcionada (Cheapest Directed Insertion)** combinada com refinamento local via **Or-Opt (Node Relocation / 1-Shift e 2-Shift)** e **2-Opt Direcionado**.
  - Respeito estrito a mãos únicas (`oneway`), canteiros centrais e alças de acesso (ex: circuito viário do Aeroporto de Brasília / DF-047), impedindo a geração de rotas em contrafluxo.
  - Fallback instantâneo euclidiano com métricas estimadas caso a rede fique offline.
- **2. Integração no Painel de Rota de Missão (`MissionRoutePanel.jsx`):**
  - Atualizado para processar lotes viários ampliados (até 30 hidrantes por requisição OSRM) e ordenar pelo motor ATSP.
  - Botão de recálculo (`RotateCcw`) acoplado à leitura de GPS fresco (`navigator.geolocation.getCurrentPosition`), permitindo reordenar imediatamente o trajeto a partir do ponto em que a viatura se encontra em caso de desvio de rota ou engarrafamento.
- **3. Recálculo Automático por Novos Hidrantes e Vistorias Intermediárias (`App.jsx`):**
  - Ao cadastrar um novo hidrante em campo durante uma missão ativa, o hidrante é automaticamente inserido na lista `selectedIds` da missão, acionando a re-otimização do percurso.
  - Ao realizar uma vistoria em qualquer hidrante durante o percurso (mesmo não previsto inicialmente), ele é incorporado à missão, marcado em `completedIds` e suas coordenadas definem o ponto de partida (`lastInspectedCoords`) para o recálculo do itinerário restante.
- **4. Validação e Qualidade:**
  - Validado caso de teste real do Aeroporto Internacional de Brasília confirmando a aderência ao sentido viário ascendente (`LAS00087` -> `LAS00084` -> `LAS00096` -> `LAS00086` -> `LAS00085` -> `LAS00083`).
  - Compilação do Vite validada com 100% de sucesso (`npm run build`).

### [09/09/2026] Plotagem Automática de Hidrantes da Rota e Zoom Tático nos Mais Próximos ao Voltar ao Mapa
- **1. Plotagem Automática Garantida dos Hidrantes da Rota (`App.jsx`):**
  - Integração da lista de hidrantes da missão ativa (`activeMissionHydrants`) diretamente no `mapHidrantes`, assegurando que todos os hidrantes do itinerário sejam sempre renderizados no mapa, independentemente do filtro de Região Administrativa (cidade) estar selecionado ou não.
- **2. Algoritmo de Zoom Tático de Proximidade (`RouteNearbyAutoFitter` em `MapComponent.jsx`):**
  - Ao abrir uma rota e retornar à tela do mapa (via botão de fechar rota, atalho "Ver no Mapa" ou abas de navegação), o mapa enquadra automaticamente a posição em tempo real do militar (`userLocation`) e os 4 a 5 hidrantes da rota mais próximos da viatura.
  - O enquadramento (`fitBounds`) utiliza padding inteligente responsivo e teto de zoom (`maxZoom: 17`), evitando aproximações excessivas que ocultem o traçado das vias vizinhas.
  - Fallback resiliente: caso o GPS ainda esteja em aquisição ou sem permissão, o enquadramento posiciona suavemente nos 5 primeiros hidrantes da rota planejada.
- **3. Marcadores de Rota com Numeração de Paradas e Traçado Viário (`MapComponent.jsx`):**
  - Marcadores de hidrantes pertencentes à rota ativa exibem anel ciano neon de alto contraste e numeração da parada (1, 2, 3...) de acordo com o itinerário otimizado.
  - Hidrantes da missão já vistoriados passam a exibir indicador verde esmeralda com símbolo de check (`✓`).
  - Renderização de polilinha tática (`Polyline`) conectando a sequência de paradas planejadas no mapa.
- **4. Controles Táticos Flutuantes no Mapa (`TacticalMapControls`):**
  - Adicionado botão flutuante com ícone de navegação (`Navigation`) sobre o mapa quando há uma rota ativa, permitindo ao operador em campo re-enquadrar sua posição e os hidrantes mais próximos a qualquer momento com um único toque.
  - Adicionado botão explícito "Ver no Mapa" no cabeçalho do `MissionRoutePanel`.

### [09/09/2026] Refinamento do Modo Rota no Mapa: Plotagem Condicional, Banner com Botão Fechar e Exclusão Dinâmica de Hidrantes Vistoriados
- **1. Plotagem Condicional Exclusiva para Rota Aberta (`App.jsx`, `MapComponent.jsx`):**
  - Criado o estado `isRouteActiveOnMap`: os hidrantes da rota e seu traçado são renderizados no mapa **estritamente quando a rota for aberta para visualização**.
  - Ao fechar a rota (pelo botão "X" do painel de rota, botão "Fechar Rota" no mapa ou ao fechar a missão), toda a plotagem especial é instantaneamente removida e o mapa retorna à navegação normal por filtros de cidade e busca.
- **2. Aviso Visual Claro de Rota Plotada com Ação de Fechamento (`MapComponent.jsx`):**
  - Implementado banner tático de alto contraste flutuante no topo do mapa (`Rota Ativa: [Nome] | [N] pendentes`).
  - Inclui botão de ação direta **"✕ Fechar Rota"** para o militar restaurar os filtros e a visualização padrão a qualquer momento com um toque.
  - Inclui botão **"Focar Próximos"** para re-enquadrar rapidamente na viatura e nos hidrantes vizinhos.
- **3. Exclusão Imediata de Hidrantes Vistoriados da Plotagem Especial (`App.jsx`):**
  - O seletor `pendingRouteHydrants` filtra exclusivamente os hidrantes da missão que ainda não foram concluídos (`completedIds`).
  - À medida que uma vistoria é realizada, o hidrante concluído é retirado na hora da plotagem especial da rota e do traçado (`Polyline`), mantendo o mapa limpo e o percurso atualizado apenas com as paradas faltantes.

### [09/09/2026] Exclusividade Mútua Estrita no Mapa: Separação Total entre Filtros Gerais e Rota de Missão com Header Tático de Comando
- **1. Exclusividade Mútua na Plotagem (`App.jsx`):**
  - O `mapHidrantes` foi desacoplado: quando o modo rota está ativo (`isRouteActiveOnMap === true`), o mapa renderiza **estrita e exclusivamente** os hidrantes da missão ativa (`allMissionRouteHydrants`), sem qualquer mesclagem com hidrantes de filtros externos de outras cidades/RAs.
  - Elimina completamente o cenário de confusão em que hidrantes de duas cidades distintas (ex: rota em Arniqueiras e filtro em Brazlândia) apareciam misturados no mesmo mapa.
- **2. Substituição da Barra de Filtros pelo Header Tático de Rota (`App.jsx`):**
  - No topo da tela (onde fica a `FilterBar`), a barra de filtros gerais de cidades é **substituída por um Header Tático de Rota** quando a rota está aberta no mapa.
  - O Header exibe o status de rota ativa em ciano neon com animação de pulso, o nome da missão, a contagem de hidrantes concluídos/faltantes, botão "Focar Próximos", botão "Lista da Rota" e botão em destaque **"✕ Sair da Rota / Ver Cidades"**.
  - Evita qualquer clique ou troca acidental de cidades durante a condução da rota de missão.
- **3. Auto-Desativação de Rota ao Interagir com Filtros Gerais (`App.jsx`):**
  - Em `handleFilterChange`: caso o usuário altere qualquer filtro geral (seja via URL, deep link ou seleção externa), a visualização da rota é desativada preventivamente (`isRouteActiveOnMap = false`), voltando a focar na cidade selecionada sem travar a interface.
  - Em `handleFocusHydrantOnMap`: ao centralizar um hidrante vindo da tabela geral (fora da rota), o sistema desativa automaticamente a rota no mapa para focar com precisão no hidrante solicitado.
- **4. Desduplicação do Banner em Tela Cheia (`MapComponent.jsx`):**
  - O banner flutuante interno do `MapComponent` foi condicionado exclusivamente ao modo de tela cheia (`isMapFullscreen`), mantendo a visão do mapa 100% limpa e desobstruída durante a navegação padrão onde o header tático já está acoplado no topo.




### [09/09/2026] Etapa 77 Concluída Automaticamente
- **Exportação Global de Dados (CSV Sanitizado) no Menu Principal** foi executada e validada com sucesso pelo agente.

### [09/09/2026] Etapa 78 Concluída: Controle Unificado de 1 Rota de Missão Ativa por Vez (Ciclo Abrir, Fechar, Plotar no Mapa, Estado Vazio e Badge Sincronizado)
- **1. Regra Estrita de 1 Rota Ativa por Vez (`App.jsx`, `MissionManagerModal.jsx`):**
  - O sistema agora opera estritamente no modelo de 1 rota ativa de trabalho por vez (ou nenhuma).
  - Ao abrir qualquer rota na Central de Missões (`handleOpenMission`), ela assume o posto de única rota ativa, fechando automaticamente qualquer rota anterior.
  - A Central de Missões agora exibe claramente o status da missão: a rota ativa recebe a tag **"Aberta"** com indicador pulsante verde, botão **"Ver Rota Aberta"** e botão de ação direta **"Fechar"**. As demais rotas exibem o botão **"Abrir Rota"**.
- **2. Descarregamento Real da Missão pelo Botão 'X' e Botão 'Fechar' (`App.jsx`, `MissionRoutePanel.jsx`):**
  - Criada a função unificada `handleCloseActiveMission` que redefine `activeMissionId = null`, `openMissionIds = []`, `isRouteActiveOnMap = false` e limpa o localStorage.
  - O botão 'X' no cabeçalho do `MissionRoutePanel` agora possui diálogo de confirmação claro e descarrega de fato a missão, eliminando o comportamento antigo onde a rota permanecia eternamente viva no mapa e na memória.
- **3. Estado Vazio (Em Branco) na Tela de Rota (`MissionRoutePanel.jsx`):**
  - Quando nenhuma rota estiver aberta (`!currentMission`), a tela de Rota agora exibe um **Empty State elegante e limpo** ("Nenhuma Rota de Missão Aberta"), sem cabeçalhos quebrados ou contadores fantasmas, com botão direto para navegar até a Central de Missões.
- **4. Sincronização Perfeita de Badges e Rodapé (`App.jsx`):**
  - O badge numérico da aba "Rota de Missão" na barra inferior só é exibido se houver uma missão ativa (`activeMissionId && selectedMissionIds.length > 0`). Ao fechar a rota, o badge zera e desaparece na hora.
  - O rodapé da tela desktop também só exibe os dados da missão quando uma rota estiver ativa.
- **5. Controle Transparente no Mapa e Eliminação de Loops (`App.jsx`):**
  - O `prevViewRef` foi corrigido para não forçar `isRouteActiveOnMap(true)` quando o militar não solicitou a rota.
  - Quando uma missão estiver aberta mas o militar optar por navegar livremente no mapa de cidades, o mapa exibe uma **barra de rota em 2º plano** informando o nome da missão e hidrantes com botões rápidos para **"Focar Rota no Mapa"** ou **"Fechar"**.

### [11/09/2026] Etapa 81 Concluída: Persistência em Nuvem da Pasta Favorita (Sobrevivência à Limpeza de Cache)
- **1. Sincronização de Preferências em Nuvem (`syncService.js`):**
  - Implementadas as funções `syncUserPreferencesToCloud(matricula, preferences)` e `fetchUserPreferencesFromCloud(matricula)` utilizando a infraestrutura de sincronização persistente do Supabase (`netuno_hydrant_mutations` com `type: 'user_preference'`).
  - Garante armazenamento seguro e isolado por matrícula militar (`pref_${matricula}`) contendo a pasta favorita (`defaultFolderId`), preservando dados em múltiplos dispositivos.
- **2. Restauração Automática ao Limpar Cache (`App.jsx` e `MissionManagerModal.jsx`):**
  - Adicionado hook de reidratação em `App.jsx` acionado pela autenticação do usuário (`currentUser.matricula`): caso o militar limpe o cache de navegação, a preferência da pasta favorita é automaticamente resgatada do Supabase e salva no LocalStorage.
  - No `MissionManagerModal.jsx`, ao favoritar ou desfavoritar uma pasta, a ação é imediatamente enviada à nuvem de forma assíncrona e propaga eventos `netuno_default_folder_changed`.
- **3. Atualização Reativa no Carrinho de Seleção (`SelectionCart.jsx`):**
  - Adicionado listener de evento para que o `SelectionCart` atualize instantaneamente a pasta de destino sugerida sem precisar recarregar a tela.

 
### [12/09/2026] Etapa 84 Conclu�da Automaticamente 
- **Fechamento Autom�tico de Popups ao Abrir Menu Principal** foi executada e validada com sucesso pelo agente orquestrador. 



### [14/09/2026] Etapa 85 Concluida: MVP de Fotos de Perfil dos Hidrantes de Arniqueiras (800x600 Sniper)
- 1. Extracao Sniper de Alta Resolucao (800x600): Script scripts/extract_arniqueiras.cjs com autocentralizacao via gemini-3.5-flash-lite. Fotos salvas em public/hidrantes/arniqueira/ (ARN00001 a ARN00004).
- 2. Sincronizacao Tripla de Dados: Gravacao em public/base-de-dados.xlsx, raiz base-de-dados.xlsx e regeneracao canonica em public/hidrantes_df_oficial.json e csv com a coluna fotoPerfil.
- 3. UI Hero Banner e Fallback Dinamico: Banner panoramico 120px e Lightbox fullscreen no MapComponent.jsx com fallback automatico para ARN e protecao anti-cache no xlsxParser.js.
- 4. Manual Tecnico Consolidado: Criado e atualizado STREETVIEW_PIPELINE.md com todas as instrucoes detalhadas para continuidade em novos chats.


### [15/09/2026] Fotos de Perfil dos Hidrantes de Águas Claras (800x600 Sniper)
- **1. Extração Sniper de Alta Resolução (800x600):** Script scripts/extract_aguas_claras.cjs com autocentralização via gemini-3.5-flash-lite. 40 hidrantes de Águas Claras (ACL00001 a ACL00049) extraídos com sucesso e salvos em public/hidrantes/aguas_claras/.
- **2. Sincronização Tripla de Dados:** Gravação simultânea na planilha pública public/base-de-dados.xlsx, na planilha raiz ase-de-dados.xlsx e regeneração canônica oficial em public/hidrantes_df_oficial.json e .csv com a coluna otoPerfil preenchida para todos os 40 hidrantes.
- **3. UI Hero Banner e Fallback Dinâmico (MapComponent.jsx):** Suporte nativo ao prefixo ACL com link relativo /hidrantes/aguas_claras/.jpeg integrado ao Hero Banner e modal Lightbox com visão 360°.
- **4. Atualização da Documentação Técnica:** Registro do script e do lote de Águas Claras no manual STREETVIEW_PIPELINE.md.

### Etapa 94 - Correcao Pipeline Lago Sul (Fallback GPS e Calibracao IA Sniper)
- **Contexto:** 55 hidrantes de Lago Sul falharam na captura original devido a camuflagem (cor cinza/envelhecida), vegetacao densa e exigencia de 80% de confianca da IA.
- **Implementacoes:**
  1. **Calibracao do Prompt Sniper:** Prompt ajustado para instruir a IA que no DF todos os hidrantes sao de coluna cilindrica (sem caixas subterraneas), com atencao a hidrantes cinzas, descascados ou parcialmente escondidos por folhagens.
  2. **Tolerancia Calibrada:** Confianca minima reduzida para 60% com varredura step-around.
  3. **Fallback GPS Resiliente:** Se a IA nao atingir confianca apos a varredura completa e step-around, o sistema aponta a camera diretamente para o azimute da coordenada cadastrada no GPS e grava tanto a imagem padrao (800x600) quanto a HD (1200x900).
  4. **Base Oficial Atualizada:** 100 hidrantes do Lago Sul agora contam com fotos de alta qualidade vinculadas no banco (fotoPerfil).
  5. **Mapeamento de Areas Restritas:** Apenas 6 hidrantes nao possuem cobertura Street View por estarem dentro de instalacoes militares restritas (VI COMAR, Base Aerea, Aeroporto e 11o GBM). Registrados em rascunho_falhas_streetview.md.

### [16/09/2026] Etapa 89 Concluída - Interface & Layout (UI/UX)
- **Interface & Layout (UI/UX) - Ajustes Imediatos** foi executada e validada com sucesso: 1) Aumento da área ocupada pelo mapa no cadastro de novo hidrante (EditHydrantModal); 2) Compactação de espaçamentos gerais nas perguntas de vistoria (InspectionModal) eliminando necessidade de rolagem; 3) Fechamento automático do dropdown de problemas ao selecionar opção (SearchableSelect); 4) Compactação dos cards do histórico de atividades (SystemHistoryModal) permitindo visualizar mais de dois cards simultaneamente.

### [16/09/2026] Etapa 90 Concluída - Lógica de Rotas & Geolocalização
- **Lógica de Rotas & Geolocalização - Ajustes Imediatos** foi executada e validada com sucesso: 1) Recálculo de rota blindado em 3 níveis (GPS com timeout estendido de 6s -> fallback no último hidrante se vistoriado há menos de 2 minutos -> aviso seguro sem embaralhar rota); 2) Ordenação das vistorias concluídas em ordem cronológica inversa (mais recente no topo) com botão direto de edição para vistorias finalizadas.

### Etapa 96 - Extracao de Fotos de Perfil dos Hidrantes de Brazlandia (Street View Sniper e Fallback GPS)
- **Data:** 16/09/2026
- **Contexto:** Extracao e vinculacao das fotos de perfil dos hidrantes da Regiao Administrativa de Brazlandia.
- **Implementacoes:**
  1. **Script Dedicado:** Criacao de scripts/extract_brazlandia.cjs com IA Sniper calibrada (prompt adaptado para coluna DF, tolerancia 60%, step-around de panoramas e fallback automatico de enquadramento GPS).
  2. **Cobertura Quase Total:** 41 de 42 hidrantes (97,6%) capturados com sucesso em resolucoes padrao (800x600) e HD (1200x900) na pasta public/hidrantes/brazlandia/.
  3. **Base Oficial Atualizada:** Sincronizacao de fotoPerfil em base-de-dados.xlsx, public/base-de-dados.xlsx, hidrantes_df_oficial.csv e hidrantes_df_oficial.json.
  4. **Sem Cobertura:** Apenas 1 hidrante (BRZ00042) nao possui cobertura Street View inicial do Google, devidamente catalogado em rascunho_falhas_streetview.md.

### [16/09/2026] Etapa 95 Concluída - Integração Direta Netuno-SEI (Envio e Assinatura Backend)
- **Integração Direta Netuno-SEI (Envio e Assinatura Backend)** foi executada e validada com sucesso:
  1. **Motor HTTP Headless (SeiClient):** Implementado em \src/services/seiService.js\ para automação nativa e ultrarrápida no SEI DF via requisições HTTP e Cheerio, com suporte a cookies de sessão e extração dinâmica de tokens \infra_hash\.
  2. **Ciclo Completo Mapeado:** Autenticação SIP/SEI, criação de processo de fiscalização (\	ipo 100000446\), upload e anexo do Relatório CAESB em PDF (\documento_receber\, série 2056), geração do Memorando ao GPCIU com Minuta de Ofício acoplada (\documento_gerar\, série 165), assinatura eletrônica do militar e tramitação direta para a SUTEC (\110037655\).
  3. **Backend Serverless e Dev Plugin:** Criado endpoint unificado \/api/sei/processar\ em \pi/sei/processar.js\ (compatível com Vercel Serverless Functions) e configurado middleware no \ite.config.js\ para testes locais.
  4. **Interface Mobile Integrada:** Criado \src/components/SeiIntegrationModal.jsx\ com fluxo em 2 toques no celular (login e senha de assinatura eletrônica) e botão de disparo integrado no painel de relatórios (\MissionReportPanel.jsx\).

### [16/09/2026] Etapa 91 Concluída - Histórico de Atividades & Contadores
- **Histórico de Atividades & Contadores - Ajustes Imediatos** foi executada e validada com sucesso: 1) Filtro por período de tempo (Todo Período, Hoje, 7 dias, 30 dias) acompanhado de contador dinâmico de resultados na tela de histórico; 2) Contador diário dedicado com badge de vistorias realizadas na data de hoje no topo; 3) Botão de acesso rápido nos registros de vistoria para abrir e editar a vistoria diretamente.

### [16/09/2026] Etapa 92 Concluída - Mapeamento & Dados
- **Mapeamento & Dados - Ajustes Imediatos**: 1) Marcadores do mapa com check vermelho para inoperantes concluídos (diferenciando de operantes em verde); 2) Integração Argos com getHydrantVistoriaDate evitando exibição indevida de 'Sem vistoria' nos detalhes.

### [16/09/2026] Etapa 93 Concluída - Performance & Carregamento (Banner Pós-Login)
- **Performance & Carregamento - Ajustes Imediatos** foi executada e validada com sucesso:
  1. **Utilitário Centralizado (`src/utils/hydrantPhotoUtils.js`):** Mapeamento dinâmico de fotos cobrindo 100% das 5 RAs com Street View (ARN, ACL, BRZ, CAN/CDG, LAS/LGS) e URLs de alta resolução (HD).
  2. **Pré-Carregamento Agressivo em Cache HTTP (0ms):** Disparo assíncrono via `Image()` e tags `<link rel="preload">` dos banners dos primeiros hidrantes da rota ativa logo no clique de autenticação e no carregamento de missões, eliminando delay percebido.
  3. **Eliminação de White Flash:** Adicionado background escuro nativo (`#0f172a`) diretamente no `<html>` e `<body>` de `index.html`, prevenindo clarão branco do navegador durante transições de estado.
  4. **Skeleton Placeholder e Prioridade de Rede:** Banners do 1º hidrante da rota (`MissionRoutePanel`) e do Hero Banner (`MapComponent`) agora contam com skeleton animado suave e atributos `loading="eager"`, `fetchPriority="high"` e `decoding="async"`. Feedback visual imediato com spinner no botão de login.

### [30/09/2026] Etapa 97 Concluída - Sincronização Total de Vistorias em Lote (Missões, Rotas e Histórico de Atividades)
- **Contexto Operacional:** Vistorias enviadas em lote pelo militar vistoriador Sgt Rrm Honorato (com equipe de apoio Sgt Freitas e Sgt Santiago pttc) passavam a atualizar apenas as planilhas e o banco de hidrantes, sem refletir no andamento de missões ativas nem gerar os logs detalhados individuais do Histórico de Atividades.
- **Implementações Realizadas:**
  1. **Motor de Ingestão em Lote Atualizado (`scripts/import_honorato_inspections.cjs`):**
     - Leitura resiliente com suporte a caminhos dinâmicos de arquivos JSON de vistoria.
     - Resolução canônica de códigos (5 dígitos, ex: `SAM00082`, `TAG00196`) e mapeamento reverso com `argosIdMap.json` para códigos numéricos legados.
     - Atualização simultânea quádrupla das bases físicas (`public/hidrantes_df_oficial.json`, `public/hidrantes_df_oficial.csv`, `public/base-de-dados.xlsx` e `base-de-dados.xlsx` na raiz).
  2. **Atualização em Tempo Real do Andamento das Missões (`netuno_missions` no Supabase):**
     - O script consulta todas as missões existentes e mapeia os hidrantes do lote.
     - Hidrantes vistoriados são imediatamente adicionados a `completed_ids` da respectiva missão (ex: Missão TAGUATINGA PTTC 2026 atualizada com 35 hidrantes concluídos de 173).
     - Atualização do timestamp `updated_at` disparando recálculo automático via Realtime WebSockets.
  3. **Histórico de Atividades / Auditoria Individual:**
     - Cada hidrante vistoriado gera um evento individual completo de auditoria no padrão de `logAuditEvent` (tipo `audit_event`, ação `create`, `entityType: 'vistoria'`) com coordenadas GPS, RA, endereço, militar vistoriador, equipe de apoio, status e catálogo de defeitos.
     - Envio em chunks otimizados (tamanho 25 a 50) prevenindo timeouts do Postgres no Supabase.
     - Evento de auditoria macro resumindo o volume da carga em lote.
  4. **Blindagem e Reconciliação no Frontend (`App.jsx` e `MissionManagerModal.jsx`):**
     - `App.jsx`: `completedMissionIds` e `pendingRouteHydrants` reconciliam automaticamente hidrantes que já contam com vistoria na base de dados, garantindo que o mapa e a rota de missão reconheçam os concluídos instantaneamente em qualquer dispositivo.
     - `MissionManagerModal.jsx`: `countCompletedInMission` atualizado para receber a lista de hidrantes e computar o progresso real sem defasagens.
     - `storage.js`: `mergeMissions` aprimorado com união de conjuntos para nunca perder IDs concluídos ao mesclar dados locais e da nuvem.
  5. **Diretrizes Atualizadas (`GEMINI.md`):**
     - Regra 8 atualizada com o protocolo operacional definitivo de ingestão em lote para as próximas vezes.

### [30/09/2026] Otimização de Performance de Rede: Delta Sync (Sincronização Incremental) e Redução de Polling
- **Problema Identificado:** Quando a aba do Netuno permanecia aberta, a aplicação transferia centenas de megabytes continuamente (ex: 418 MB e mais de 1.000 requisições em ~1h30). O tráfego ocorria devido a um `setInterval` de 15 segundos em `App.jsx` que baixava repetidamente a tabela inteira `netuno_hydrant_mutations` (~3 MB por requisição / 929 registros), gerando desperdício massivo de banda móvel 4G/5G, aquecimento de bateria e re-renderizações desnecessárias da lista de 12.000 hidrantes.
- **Implementações Realizadas:**
  1. **Delta Sync (Sincronização Incremental em `syncService.js`):**
     - Criados helpers de persistência de timestamp: `getLastMutationTimestamp()`, `setLastMutationTimestamp(ts)` e `resetMutationSyncTimestamp()`.
     - `fetchHydrantMutationsFromCloud(options)` agora aceita `{ since, forceFull }`.
     - Se `since` for informado, executa `.gt('updated_at', since)`. Se nenhuma mutação ocorreu, o banco retorna `[]` (0 linhas, ~100 bytes HTTP) em vez de 3 MB.
     - Tempo de consulta reduzido de 11.152ms (~11s) para **91ms** (ganho de 120x de velocidade e 100% de payload poupado).
  2. **Tratamento Inteligente no WebSocket Realtime (`subscribeToCloudRealtime`):**
     - O listener Realtime de `netuno_hydrant_mutations` agora utiliza delta sync para buscar apenas a mutação recente disparada no evento, repassando o objeto alterado diretamente ao `App.jsx` sem refazer queries de missões e pastas.
  3. **Refatoração do Ciclo de Polling e Heartbeat (`App.jsx`):**
     - Eliminado o polling destrutivo de 15 segundos incondicional.
     - Implementado heartbeat de segurança de 3 minutos (`HEARTBEAT_INTERVAL_MS = 180000ms`), ativo apenas se a aba estiver em primeiro plano (`!document.hidden`).
     - Adicionado listener de `visibilitychange` para executar checagem delta pontual apenas quando o militar retorna à aba após mais de 45 segundos de ausência.
  4. **Proteção contra Re-renderizações Fantasma:**
     - `applyCloudMutations` e `syncWithCloud` verificam se houve mutações antes de reprocessar os 12.000 hidrantes e chamar `saveHydrantChanges`, zerando custo de CPU quando o banco não tiver alterações.


### [05/10/2026] Correção Crítica: Missões Marcadas como 100% Concluídas Indevidamente
- **Problema Identificado:** Após a etapa 97, todas as missões (mesmo com andamento parcial ou recém-criadas) estavam aparecendo como 100% Concluídas na Central de Missões e na rota do mapa. Isso ocorria porque foi introduzido um fallback que considerava como concluído qualquer hidrante que possuísse `datHoraUltimaVistoria` ou `HISTORICO_VISTORIAS` na base de dados geral. Como praticamente todos os hidrantes do DF possuem registro histórico de vistorias legadas anteriores, a checagem marcava incorretamente todos os hidrantes de qualquer missão como concluídos.
- **Implementações Realizadas:**
  1. **Central de Missões (`MissionManagerModal.jsx`):**
     - Função `countCompletedInMission` restaurada para contabilizar exclusivamente os hidrantes que pertencem ao array `completedIds` da própria missão.
     - Removida a checagem espúria contra a lista global de hidrantes da base de dados.
  2. **Reconciliação e Rota Ativa (`App.jsx`):**
     - `completedMissionIds` restaurado para refletir fielmente `currentMission?.completedIds || []`.
     - `pendingRouteHydrants` voltou a exibir a quantidade real de hidrantes pendentes da missão, tanto na listagem de rota quanto nos marcadores do mapa.
  3. **Mesclagem em Nuvem e Local (`storage.js`):**
     - Sincronização e mesclagem de missões em `mergeMissions` restaurada para respeitar o timestamp mais recente (`updatedAt`), evitando propagação indevida de conclusões falsas entre abas e dispositivos.

### [06/10/2026] Etapa 99 Concluída Automaticamente
- **Correção de Mensagens e Registro de Histórico de Vistorias Offline** foi executada e validada com sucesso pelo agente orquestrador.

### [06/10/2026] Correção Crítica: Eliminação do Loop de Reconciliação Offline, Deduplicação de Vistorias e Higienização do Supabase
- **Problema Diagnosticado:** Ao abrir o aplicativo mobile, o usuário se deparava com alertas repetidos informando que 8 vistorias cadastradas estavam sendo enviadas como se fossem offline, mesmo após já terem sido registradas com sucesso no sistema pela manhã. A auditoria técnica no Supabase identificou um acúmulo de **3.643 registros duplicados** na tabela `netuno_inspections` (com apenas 156 vistorias únicas reais).
- **Causa Raiz Identificada:**
  1. `applyCloudMutations` salvava mutações vindas da nuvem diretamente em `loadHydrantChanges().updated`.
  2. `reconcileLocalChangesToCloud` varria cegamente `loadHydrantChanges().updated` assumindo que tudo era uma vistoria offline local a ser reenviada.
  3. `_doSyncInspectionToCloud` gerava um `id` aleatório (`insp_${Date.now()}_...`) com `.insert()`, criando uma nova linha duplicada a cada sincronização/abertura do app em vez de usar idempotência.
  4. Realtime WebSockets disparava nova atualização ao detectar o insert, recolocando os hidrantes no cache local e perpetuando o ciclo.
- **Implementações Realizadas:**
  1. **Idempotência Determinística em `_doSyncInspectionToCloud` (`syncService.js`):**
     - Criado helper `getInspectionCanonicalId(hidrante)` gerando chave imutável baseada no hidrante e timestamp da vistoria (`insp_${hidKey}_${dtKey}`).
     - Substituído `.insert()` por `.upsert(payload, { onConflict: 'id' })`. Mesmo se executado repetidas vezes, nunca cria linhas duplicadas.
  2. **Deduplicação de Tarefas na Fila Offline Real (`enqueueOfflineAction`):**
     - Evita enfileirar múltiplas tarefas para o mesmo hidrante na fila `netuno_offline_queue`.
  3. **Desacoplamento do Cache Local e Reconciliação (`syncService.js` e `App.jsx`):**
     - `reconcileLocalChangesToCloud` agora só sincroniza itens que estejam de fato na fila offline real ou marcados com `_pendingOfflineSync: true`.
     - `applyCloudMutations` higieniza e remove qualquer flag `_pendingOfflineSync` de mutações vindas da nuvem.
     - `handleSaveInspection` só adiciona `_pendingOfflineSync` se o dispositivo estiver offline.
     - Eliminados toasts indevidos na inicialização quando não houver tarefas pendentes (`res.count === 0`).
  4. **Higienização Completa do Banco de Dados Supabase (`scripts/cleanup_duplicates.cjs`):**
     - Removidas 3.643 duplicatas em `netuno_inspections`, preservando os 156 registros únicos mais completos com fotos e vistoriadores originais.
     - Removidos 256 eventos de auditoria redundantes em `netuno_hydrant_mutations`.

### [06/10/2026] Correção Crítica: Restauração do Histórico de Atividades e Reconciliação Geral das Vistorias do Lago Sul (TASK-185)
- **Problema Diagnosticado:** Após as atualizações de fotos do Lago Sul (TASK-182/184), o modal "Histórico e Notificações" do gestor ficou completamente zerado ("Hoje: 0 vistorias", "Todas 0", "Nenhum registro de auditoria"), e as vistorias realizadas no Lago Sul desapareceram do mapa.
- **Causa Raiz Identificada:**
  1. O script `export_clean_database.cjs` executado durante a extração de fotos reescreveu `public/hidrantes_df_oficial.json` a partir de `public/base-de-dados.xlsx` sem mapear o campo `HISTORICO_VISTORIAS`, limpando acidentalmente o histórico embutido de 265 hidrantes.
  2. As 156 vistorias técnicas reais (incluindo as 36 do Lago Sul, com 8 realizadas hoje pelo Sgt Roméro) estavam preservadas com segurança na nuvem (`netuno_inspections` e `netuno_hydrant_mutations`), porém a aplicação dependia exclusivamente do Delta Sync baseado em `netuno_last_mutation_timestamp`. Como esse timestamp avançou, o aplicativo móvel ignorou mutações anteriores.
  3. O modal `SystemHistoryModal.jsx` chamava `fetchHydrantMutationsFromCloud()` sem parâmetros (filtrando apenas `updated_at > lastMutationTimestamp`), retornando 0 eventos de auditoria quando o cache local estava vazio.
  4. Falha de parsing de data no helper `isToday` no formato brasileiro (`DD/MM/YYYY`), interpretando o dia como mês e zerando o contador de hoje.
- **Implementações Realizadas:**
  1. **Recuperação e Reconciliação Completa da Base Oficial (`scripts/reconcile_all_inspections.cjs`):**
     - Restaurados os 265 históricos de vistoria originais preservados no Git anterior.
     - Integradas todas as 156 vistorias técnicas do Supabase (`netuno_inspections`) e 380 mutações de `netuno_hydrant_mutations` diretamente em `public/hidrantes_df_oficial.json`, `.csv` e `base-de-dados.xlsx`.
     - 377 hidrantes com `HISTORICO_VISTORIAS` completo restabelecidos.
     - 106 hidrantes do Lago Sul com vistorias recentes ativos e visíveis no mapa e relatórios.
  2. **Blindagem do Script de Exportação (`scripts/export_clean_database.cjs`):**
     - O script agora preserva explicitamente `HISTORICO_VISTORIAS`, dados de vistoriador, equipe e datas da vistoria.
  3. **Consulta Direta e Resiliente de Auditoria (`fetchAuditLogsFromCloud`):**
     - Implementada a função dedicada `fetchAuditLogsFromCloud(limit)` em `syncService.js` buscando especificamente os últimos 250 eventos de auditoria sem interferência do Delta Sync.
     - `SystemHistoryModal.jsx` agora invoca `fetchAuditLogsFromCloud` em segundo plano sempre que aberto, garantindo exibição instantânea do histórico em qualquer aparelho.
  4. **Parser Universal de Datas (`parseAnyDate`):**
     - Criado parser robusto que interpreta tanto strings ISO (UTC/local) quanto formato brasileiro (`DD/MM/YYYY, HH:mm:ss`), corrigindo a contagem de "Hoje" e filtros por período.
  5. **Auto-Reconciliação no Carregamento (`App.jsx`):**
     - `syncWithCloud` agora busca `fetchInspectionsFromCloud()` e `fetchAuditLogsFromCloud()` para garantir que novos dispositivos e limpezas de cache reflitam imediatamente as vistorias e ações do sistema.

### [06/10/2026] Padronização Universal de Datas (DD/MM/AAAA) e Correção da Ordenação Cronológica de Vistorias (TASK-187)
- **Problema Diagnosticado:** Inconsistência recorrente de datas no sistema: no popup/dialog do hidrante no mapa exibia `10/06/2026,` com vírgula trailing e inversão dia/mês (junho em vez de outubro 06/10/2026), e na tela de lista de vistorias (`DataTable`) os hidrantes vistoriados hoje não apareciam no topo, exibindo primeiro vistorias antigas de setembro (22/09/2026).
- **Causa Raiz Identificada:**
  1. **Inversão PostgreSQL/Supabase:** Ao enviar `hidrante.datHoraUltimaVistoria` formatado como string brasileira `DD/MM/AAAA` para uma coluna `timestamptz` no Supabase (`netuno_inspections`), o PostgreSQL interpretava como `DateStyle = MDY` (formato americano), convertendo `06/10/2026` (6 de outubro) em `2026-06-10` (10 de junho). Ao ser lida pelo cliente, `toLocaleDateString('pt-BR')` gerava `10/06/2026`.
  2. **Inversão JavaScript Nativa:** Chamadas `new Date("DD/MM/YYYY")` em V8 tratam a primeira parte como mês se for <= 12, invertendo sistematicamente dias e meses para todos os dias de 1 a 12.
  3. **Vírgula Trailing:** O uso de `String(date).split(' ')[0]` gerava `DD/MM/AAAA,` porque o método `toLocaleString('pt-BR')` coloca vírgula entre a data e a hora (`06/10/2026, 09:58:48`).
  4. **Quebra da Ordenação da Tabela:** No `DataTable`, `parseDateToTimestamp` recebia a data invertida de junho (`10/06/2026`) ou falhava em strings sem sanitização. Como 22 de setembro é cronologicamente posterior a 10 de junho, o algoritmo descendente jogava as vistorias de hoje para trás de setembro!
- **Soluções Implementadas:**
  1. **Módulo Central de Datas (`src/utils/dateUtils.js`):**
     - Criado módulo universal com `parseDate`, `formatDateOnly`, `formatDateTimeDisplay`, `parseDateToTimestamp`, `dateToIsoString`, `getHydrantVistoriaDate` e `sortHydrantsByVistoriaDate`.
     - `parseDate`: Parser determinístico que prioriza o padrão brasileiro DD/MM/AAAA sem ambiguidades e detecta inversões automáticas.
     - `dateToIsoString`: Converte qualquer data para ISO-8601 estrito (`YYYY-MM-DDTHH:mm:ss.sssZ`), garantindo que o PostgreSQL no Supabase nunca inverta dia e mês.
     - `getHydrantVistoriaDate`: Fonte única de verdade sem vírgulas espúrias (`DD/MM/AAAA`).
  2. **Unificação dos Componentes:**
     - `MapComponent.jsx`: Utiliza `getHydrantVistoriaDate`, eliminando a vírgula trailing e exibindo `06/10/2026` com precisão no popup e nos detalhes.
     - `DataTable.jsx`: Ordenação cronológica precisa por timestamp numérico (`timeB - timeA`). Vistorias de hoje (`06/10/2026`) figuram no topo absoluto da lista (#1 a #15), seguidas pelas de 1 de outubro e depois pelas de setembro. Visualização em cards mobile e na tabela desktop sincronizadas via `getHydrantVistoriaDate`.
     - `syncService.js`: Envio estritamente em ISO-8601 para `netuno_inspections.data_hora_vistoria`.
     - `App.jsx`, `InspectionModal.jsx`, `InspectionHistoryModal.jsx`, `MissionRoutePanel.jsx`, `MissionReportPanel.jsx`, `officialPrintUtils.js` e `idMapping.js`: Todos integrados ao `dateUtils.js`.
  3. **Correção de Dados Existentes:**
     - Corrigidas 55 vistorias com datas invertidas diretamente na tabela `netuno_inspections` do Supabase via `scripts/fix_supabase_inspection_dates.cjs`.
     - Sanitizadas e normalizadas todas as datas em `public/hidrantes_df_oficial.json`, `public/hidrantes_df_oficial.csv`, `public/base-de-dados.xlsx` e raiz `base-de-dados.xlsx`.

### [14/10/2026] Eliminação Definitiva de Datas Futuras em Samambaia e Blindagem Universal Anti-Inversão (TASK-197)
- **Problema Diagnosticado:** Ao exportar dados ou inspecionar vistorias em Samambaia (Sgt Rrm Honorato), 16 hidrantes constavam com datas no futuro ("06/11/2026" e "05/12/2026"), mesmo com o sistema estando em outubro de 2026.
- **Causa Raiz Identificada:**
  1. **Inversão Histórica na Ingestão:** As vistorias reais realizadas em 11 de junho de 2026 (`11/06/2026`) e 12 de maio de 2026 (`12/05/2026`) foram interpretadas pela engine JavaScript/PostgreSQL legada como `MM/DD/AAAA`, gravando no Supabase (`netuno_inspections`) `2026-11-06` (6 de novembro) e `2026-12-05` (5 de dezembro).
  2. **Por que as correções anteriores (TASK-185 e TASK-187) não resolveram:**
     - O script `fix_supabase_inspection_dates.cjs` checava apenas se o dia/mês da vistoria correspondia ao `created_at` (criado em 06/10 para vistorias de 06/10 do Lago Sul). Como o lote de Samambaia foi criado no banco em 05/10/2026 com vistorias de maio/junho, a condição de igualdade não batia e o script ignorou as 16 linhas.
     - O script `sanitize_database_dates.cjs` tinha uma regra restrita `if (loc.includes('LAGO SUL'))`, ignorando Samambaia.
     - A cada inicialização do app, `App.jsx` chamava `fetchInspectionsFromCloud(500)` do Supabase e sobrescrevia os dados locais corretos com os registros corrompidos da nuvem.
- **Soluções Implementadas:**
  1. **Correção Direta no Supabase (`scripts/fix_samambaia_future_dates.cjs`):**
     - Atualizados os 16 registros de Samambaia em `netuno_inspections`: `2026-11-06` -> `2026-06-11T00:00:00+00:00` (11/06/2026) e `2026-12-05` -> `2026-05-12T00:00:00+00:00` (12/05/2026).
     - Zeradas as vistorias futuras em toda a base em nuvem (0 restantes).
  2. **Higienização das Bases Locais:**
     - Limpos os registros espúrios em `HISTORICO_VISTORIAS` de `public/hidrantes_df_oficial.json`, `.csv`, `base-de-dados.xlsx` e raiz `base-de-dados.xlsx` (16 hidrantes de Samambaia + duplicata em `GAM00146`).
  3. **Blindagem Heurística no `dateUtils.js` (`parseDate`):**
     - Adicionada detecção inteligente em formatos BR e ISO: se qualquer data projetar uma vistoria para meses futuros do ano corrente e a inversão dia/mês resultar em uma data já ocorrida válida, o sistema assume automaticamente a data passada real.
  4. **Proteção no `App.jsx` (`syncWithCloud`):**
     - Ignora sobrescritas vindas da nuvem caso a data recebida seja no futuro, e formata sem `00:00:00` desnecessário quando não houver hora específica.
  5. **Atualização dos Scripts Preventivos:**
     - `fix_supabase_inspection_dates.cjs` e `sanitize_database_dates.cjs` agora incluem detecção universal de datas futuras por inversão.

### [14/10/2026] Penalidade Tática de 40s para Manobra de Retorno 180° e Eliminação de Ping-Pong nas Rotas (TASK-206)
- **Problema Diagnosticado:** Ao planejar ou otimizar a rota de uma missão com múltiplos hidrantes na mesma via ou bairro, o algoritmo anterior gerava o efeito "ping-pong / zigue-zague": sugeria visitar um hidrante na calçada direita, depois mandava cruzar para a calçada esquerda (ou voltar atrás), exigindo que a viatura de vistoria fizesse meia-volta (manobra de 180°) no meio da via. Em viaturas operacionais do CBMDF, manobras de 180° em vias urbanas acarretam alto tempo de manobra (marcha à ré, esterçamento em 3 tempos, trânsito), risco desnecessário de abalroamento e perda de produtividade.
- **Causa Raiz Identificada:**
  1. No modo euclidiano (`optimizeRouteEuclidean`), o algoritmo do vizinho mais próximo avaliava apenas a distância em linha reta (Haversine), ignorando o vetor de aproximação e se o hidrante seguinte exigia inverter o sentido de marcha.
  2. No modo viário OSRM ATSP (`solveATSPRoute`), a matriz de tempos de condução modela vias de mão dupla sem penalidade para manobra física de esterçamento/retorno de 180° de um veículo estacionado.
- **Soluções Implementadas (`src/utils/routeOptimization.js`):**
  1. **Constante Oficial de Penalidade:** Definida `U_TURN_PENALTY_SECONDS = 40` (40 segundos de custo adicional para retorno de 180° solicitado pelo comando).
  2. **Cálculo Angular e Vetorial:** Implementadas as funções `calculateBearing(lat1, lon1, lat2, lon2)` (cálculo de azimute geodésico) e `calculateTurnAngle(bIn, bOut)` (diferença angular de 0° a 180°).
  3. **Penalidade Tática Proporcional (`getManeuverPenaltySeconds`):** Curva suave de penalização para desvios agudos (inicia em 115° e atinge os 40s completos para retornos >= 140°).
  4. **Modo ATSP (OSRM):** A função de custo total (`calculatePathCost`) e as etapas de construção (Cheapest Directed Insertion), refinamento local (Or-Opt 1-Shift/2-Shift) e 2-Opt Direcionado agora incorporam os 40s de penalidade a cada manobra de retorno. O algoritmo prefere manter o avanço linear contínuo no mesmo sentido da via e reservar os hidrantes do sentido oposto para a perna de volta.
  5. **Modo Fallback Euclidiano:** Converte a penalidade temporal em distância virtual equivalente (~333 metros a 30 km/h), eliminando manobras em zigue-zague mesmo sem rede.
  6. **Métricas de Condução:** As estimativas de tempo (`durSec`) exibidas no painel de rota agora contabilizam com precisão os 40s adicionais caso uma manobra de 180° seja inevitável.

### [26/10/2026] Etapa 108 Concluída: Compartilhamento de Card de Hidrante no WhatsApp com Foto de Perfil Anexada e Fallback Inteligente (TASK-251)
- **1. Envio Nativo de Foto de Perfil como Anexo Real no Mobile (`src/utils/hydrantPhotoUtils.js`, `src/components/MapComponent.jsx`):**
  - Implementada a função `shareHydrantOnWhatsApp(h, formattedVistoriaDate)` utilizando a **Web Share API Level 2** (`navigator.share({ files: [imageFile], title, text })`).
  - Em dispositivos móveis (Android/iOS), ao tocar no botão **Zap**, a foto de perfil do hidrante (`.jpeg`) é anexada como imagem real e todos os dados táticos (código, RA, status, última vistoria, problemas, endereço, link do Netuno e link do Waze) são preenchidos automaticamente como **legenda (caption)** da foto.
- **2. Pré-Carregamento em Memória (0ms) de Blobs de Imagem (`photoBlobCache`):**
  - Aprimorado `preloadHydrantPhoto` para pré-carregar e validar o `Blob` (`blob.type.startsWith('image/')`) em memória assim que o hidrante é selecionado no mapa, garantindo acionamento instantâneo na chamada de compartilhamento mobile e preservando a ativação de gesto do navegador (Safari iOS / Chrome Android).
- **3. Fallback Inteligente para Desktop (WhatsApp Web) e Link Direto Verificado:**
  - Quando aberto no Desktop (`web.whatsapp.com`) ou em navegadores sem suporte a anexo de arquivos via Web Share API, a mensagem inclui automaticamente o link público verificado da foto (`📸 *Foto de Perfil:*`), gerando o card de pré-visualização da imagem no WhatsApp.
  - Adicionado suporte ao prefixo `GAM` (`/hidrantes/gama/${nom}.jpeg`) na resolução de fotos de perfil.


### [27/11/2026] Etapas 109 e 110 Concluídas: Vistorias em Lote via IA no App (Admin) — Texto e Fotos (TASK-271)
- **Núcleo de regras compartilhado (`src/utils/batchInspectionCore.js`):** normalização de códigos (5 dígitos), tradução determinística relato -> Q1..Q7, defeitos restritos aos 33 oficiais, regra de inativadores (força INOPERANTE), validação de datas (ano incompleto, divergência com carimbo das mensagens, data futura), detecção de duplicados e aplicação idempotente por hidrante+data. Usado pelo app e pelo `scripts/import_honorato_inspections.cjs`.
- **Endpoint `api/vistorias/interpretar.js`:** Gemini (`GEMINI_API_KEY` só no servidor, `responseSchema` JSON, temperatura 0) apenas EXTRAI lotes/itens de texto e prints; protegido por `NETUNO_BATCH_ADMIN_CODE` (header `x-netuno-admin-code`) e limite de 8 req/min por IP.
- **`BatchInspectionModal.jsx` + menu admin "Vistorias em Lote (IA)" (`?modal=lote-ia`):** entrada de texto e até 10 fotos comprimidas no celular (1600px/JPEG), tela de revisão com cards editáveis e alertas; gravação só após confirmação.
- **Gravação:** estado/localStorage, `netuno_inspections`, mutação `update` por hidrante, auditoria individual com ID determinístico e conclusão em todas as missões que contenham o hidrante.

### [27/11/2026] Segurança: Remoção do Token do GitHub da URL do Remote e Autenticação via Git Credential Manager
- **Contexto:** a partir desta data, o desenvolvimento do projeto migra do Google Antigravity para o Claude (Claude Code), mantendo a mesma metodologia de fila, build, commit e push descrita no `GEMINI.md`.
- **Token removido do `.git/config`:** o token pessoal do GitHub que estava embutido na URL do remote foi retirado; o `origin` agora é a URL limpa `https://github.com/andrerfcampos-max/netuno.git` (verificado: nenhuma ocorrência de `ghp_` no `.git/config`).
- **Autenticação via Git Credential Manager (`credential.helper = manager`):** a credencial do GitHub (já existente no Gerenciador de Credenciais do Windows, escopo `repo`) foi validada na API do GitHub para o usuário `andrerfcampos-max`; nenhuma cópia em texto puro (`~/.git-credentials` inexistente, sem `~/.gitconfig` global).
- **Nova regra 10 no `GEMINI.md`:** "Segurança de Credenciais do GitHub (Git Credential Manager)", com a regra de ouro, verificação antes de push, procedimento de troca/revogação e conduta ao encontrar token exposto.

### [27/11/2026] Vistorias em Lote (IA): acesso admin sem senha extra e correção do schema do Gemini
- **Sem `NETUNO_BATCH_ADMIN_CODE`:** o `BatchInspectionModal` deixou de pedir código; envia a matrícula logada (`x-netuno-matricula`) e `api/vistorias/interpretar.js` confere no Supabase (`netuno_hydrant_mutations`, id `rbac_system_users`, cache de 60s) se o perfil é admin, com o mesmo fallback do login (1997400).
- **Proteções:** aceita só Origin do próprio host ou localhost (CORS `*` removido), limite de 8 req/min por IP e 12 req/min por matrícula. Limitação conhecida: o login ainda é validado só no cliente; o endpoint apenas extrai dados, então o risco residual é consumo da cota do Gemini.
- **Correção:** o `responseSchema` tinha `''` no enum de status, rejeitado pelo Gemini (todas as chamadas falhavam com 502). Agora usa `INDEFINIDO`, convertido para `''` antes de devolver ao cliente.
- Testado localmente: sem Origin/Origin externa → 403; vistoriador/matrícula vazia → 403; admin → 200 com lote extraído pelo `gemini-3.8-flash`.

### [01/12/2026] Concorrência entre conversas: CLAUDE.md, worktrees, fila compartilhada e commit isolado
- **Causa dos conflitos:** a regra de fila existia só no `GEMINI.md`, que o Claude Code não carrega (não havia `CLAUDE.md`); 11 tarefas tiveram o lock expirado aos 15 min (`timed_out`) e a próxima conversa entrou com a anterior ainda trabalhando; o `run_automation.js` fazia `git add .` e seguia mesmo sem conseguir o lock.
- **Novo `CLAUDE.md`:** remete ao `GEMINI.md` e traz as regras de concorrência (modo worktree x pasta principal, fila, integração, commit isolado).
- **Regra 7 do `GEMINI.md` reescrita:** 7.1 modo de trabalho (worktree preferido; na pasta principal o lock cobre a tarefa inteira), 7.2 fila com heartbeat, 7.3 integração na `main` (rebase, build, push, liberar), 7.4 commit só dos próprios arquivos (proibido `git add .`/`-A`/`commit -a`; alteração alheia → perguntar ao usuário).
- **`scripts/task_queue.cjs`:** fila movida para `.git/netuno_task_queue.json` (compartilhada entre worktrees, fora do versionamento; histórico migrado), trava entre processos nas gravações (testado: 20 enfileiramentos simultâneos → 20 IDs únicos), gravação atômica, novo comando `heartbeat` e expiração em 30 min sem heartbeat. `task_queue.json` saiu do Git (`.gitignore`).
- **`run_automation.js`:** aguarda a vez com `waitTurn` (antes executava mesmo com a fila ocupada), heartbeat a cada 5 min com o agente rodando de forma assíncrona, e commit apenas dos arquivos alterados pela etapa.

### [07/12/2026] Etapa 111 Concluída
- **Migração de Fotos de Vistoria para Supabase Storage e Fila Offline em IndexedDB**: buckets `vistorias-fotos` e `hidrantes-perfil` configurados em `supabase/schema.sql`, upload automático de Base64 para Storage em `syncService.js` (salvando apenas URLs no Postgres) e remoção de Base64 da fila offline do `localStorage` usando `IndexedDB` (`photoStorage.js`).

### [07/12/2026] Etapa 112 Concluída
- **Migração de Fotos de Perfil para Supabase Storage (hidrantes-perfil) e Remoção de Binários do Git/Vercel**: 1.446 fotos de perfil (padrão e HD) enviadas para o bucket `hidrantes-perfil`, `fotoPerfil` atualizado em `base-de-dados.xlsx` e `hidrantes_df_oficial.json/.csv`, `hydrantPhotoUtils.js`, `syncService.js` e `extract_hydrants_sniper.cjs` atualizados, e binários `.jpeg` removidos do controle do Git/Vercel.

### [07/12/2026] Etapa 113 Concluída (TASK-304)
- **Unificação do Menu SEI no Painel de Relatórios (`MissionReportPanel.jsx`):** removidos os dois itens antigos (`Enviar Direto ao SEI (1 Toque)` e `Instruções Manuais SEI`) e substituídos pelo botão unificado **`🏛️ Autuar Processo no SEI`**, conectado diretamente à extensão do Chrome no Desktop e ao aplicativo nativo no Android (além de atalho direto para download do `.apk`).
- **Extensão Netuno SEI Integrator v2.6 (`netuno-sei-extension/` & `public/sei/sei_automation.js`):**
  - `netuno-bridge.js` e `background.js`: foco automático na aba aberta do SEI DF (`netuno_dispatch_to_sei`) preservando os `hydrantIds` e metadados da RA enviados pelo Netuno para vínculo automático do nº do processo SEI gerado.
  - `content.js`: layout responsivo mobile, modal interno `<iframe>` same-origin para assinatura eletrônica no celular (evitando bloqueio de pop-up) com fechamento e tramitação automáticos pós-assinatura, e ponte bidirecional `window.NetunoAndroid`.
- **Aplicativo Android Dedicado M3 (`android-sei-app/` -> `public/downloads/Netuno-SEI.apk`):**
  - App Android nativo ultraleve (`60,7 KB`, assinado v2/v3, Android 8 a 15+) com barra superior de alternância instantânea (`🚒 Netuno` | `🏛️ SEI DF`), geração automática em segundo plano do PDF vetorial A4 do Relatório CAESB via `PdfDocument` Skia C++ (sem upload manual de PDF e sem corte de linhas de tabela), injeção automática com suporte OTA (`public/sei/sei_automation.js`) e retorno imediato do número do processo SEI criado para os hidrantes na aba Netuno.


### [11/12/2026] Etapa 114 Concluída (TASK-311)
- **Módulo de Diagnóstico de Áreas Urbanas Descobertas (`src/components/CoverageDiagnosisModal.jsx` + `public/data/diagnostico_cobertura_df.json`):**
  - Novo item no menu para Gestor e Admin (**`Diagnóstico de Áreas Descobertas`**, deep link `?modal=cobertura-df`), com identidade visual ciano/índigo e mapa exclusivo de leitura isolado do mapa operacional principal.
  - Base geoespacial simplificada carregada sob demanda (`public/data/diagnostico_cobertura_df.json`), consolidando as `37` poligonais oficiais de RAs e os `692` setores censitários urbanos descobertos (`160` bairros/localidades agrupadas) extraídos da IDE/DF (SEDUH) e OpenStreetMap, com indicador preliminar de presença de rede geral de água (`mo_agua_rg`) e exclusão de imóveis rurais isolados.
  - Mapa exclusivo com motor HTML5 Canvas (`CanvasCoverageLayer`) para ligar/desligar instantaneamente os ~3.000 raios de cobertura (`150 m`, `300 m`, `500 m`) a 60 FPS, chave `Mapa Limpo` / `Satélite`, delimitação poligonal de início/fim das RAs e bairros clicados, linhas tracejadas dinâmicas até os `3` hidrantes operantes mais próximos da borda da área e impressão oficial em PDF A4.

### [18/12/2026] Etapa 115 Concluída (TASK-316)
- **Novo Rito Final da Automação SEI v2.8 — 2º Memorando ao COESP + Bloco de Assinatura (`netuno-sei-extension/`, `public/sei/sei_automation.js`, `android-sei-app/`, `src/utils/seiMemorandoUtils.js`, `src/services/seiService.js`, `api/sei/processar.js`):**
  - Substituída a antiga etapa final de tramitação (`procedimento_enviar` para `GPCIU/CMD`) pela criação automática do **2º Memorando ao Comandante do COESP** (Série `165`, acesso Público) logo após a assinatura do 1º Memorando da SEHUR.
  - **Modelo Oficial COESP + Minuta de Ofício (`buildSeiMemorandoCoespEditorSections` & `generateSeiMemorandoCoespText`):** preenche automaticamente as 4 seções do CKEditor SEI-GDF (`Destinatário`, `Assunto`, `Corpo do Texto` e `Fecho`) referenciando dinamicamente o cabeçalho e Nº SEI do 1º Memorando (ex: `Memorando Nº 24/2026 - CBMDF/COESP/GPCIU/SEHUR (223082082)`) e o `Relatório de Vistoria da Fiscalização (<Nº SEI>)`, solicitando remessa ao `GABCG` e acoplando a `MINUTA DE OFÍCIO` à CAESB com fecho do Comandante-Geral do CBMDF.
  - **Inclusão e Disponibilização em Bloco de Assinatura (`acao=bloco_escolher` / `#frmBlocoEscolher`):** seleciona exclusivamente o 2º Memorando na tabela `#tblDocumentos`, executa o POST de seleção do bloco e submete `sbmIncluirDisponibilizar=Incluir e Disponibilizar` configurado em definitivo para o bloco **`5499811 - Comandante do GPCIU`** (disponibilizado em `CBMDF/GPCIU/CMD`), com reabertura automática via `bloco_cancelar_disponibilizacao` caso o bloco já esteja disponibilizado.
  - **Sincronização Completa Desktop + Mobile OTA/APK:** motor atualizado (`v2.9`), endpoint OTA (`public/sei/sei_automation.js`) e recompilado no `public/downloads/Netuno-SEI.apk` (`v2.8.2`, `versionCode 30`).

### [21/12/2026] Etapa 116 Concluída (TASK-319)
- **Parte 2 da Automação SEI + Controle Unificado de Ciclo Contínuo das 33 RAs (`CityInspectionPlanningModal.jsx`, `cityPlanningUtils.js`, `seiProcessesStorage.js`, `syncService.js`, `App.jsx`, `MainActivity.java`, `sei_automation.js` v3.0):**
  - **Persistência e Sincronização em Nuvem:** cada processo gerado pelo APK é salvo automaticamente em `seiProcessesStorage.js` e sincronizado no Supabase (`netuno_hydrant_mutations` `type: 'sei_process'`), vinculando automaticamente `processoSei` a todos os hidrantes do relatório CAESB.
  - **Conferência de Assinaturas & Envio ao `CBMDF/COESP/SEAAD` no APK (`Netuno-SEI.apk` v2.9.0):**
    - Conferência automática silenciosa ao navegar autenticado na aba SEI DF e conferência sob comando pelo botão **`Conferir Assinaturas`** (se ainda não estiver logado no SEI, a ação fica pendente e executa imediatamente após o login).
    - Envio individual ou em lote (**`Enviar Todos Assinados → COESP/SEAAD`**) via `procedimento_enviar` mantendo o processo aberto em `CBMDF/COESP/GPCIU/SEHUR` (`chkSinManterAberto = 'on'`), marcando o processo como `concluido`.
  - **Painel Unificado & Compacto (`CityInspectionPlanningModal.jsx`):** lista única contínua (`1º` ao `33º`) sem quebra em blocos altos, separação visual clara entre **Vistoria** (bolinha colorida) e **SEI** (`🏛️` escudo institucional com ano, ex.: `SEI 2026 • Bloco GPCIU`, `SEI 2026 • Assinado`, `SEI 2026 • Enviado SEAAD`), e marco contínuo de ciclo (`Ciclo #N • X/33 RAs` + botão `Iniciar Novo Ciclo` sem zerar a ordem).
  - **Limpeza de UI (`MissionReportPanel.jsx`):** removida a marcação manual individual/em lote no relatório CAESB, mantendo a edição individual completa de cada hidrante (inclusive `processoSei`) em `EditHydrantModal.jsx`.

### [21/12/2026] Etapa 117 Concluída
- **Módulo Mensagem ao Desenvolvedor (Dev Feedback) com Áudio estilo WhatsApp, Fila Offline e Transcrição Automática** implementado (`src/services/devFeedbackService.js`, `src/components/DevFeedbackModal.jsx`, integração em `src/App.jsx` e transcrição Gemini em `methodology/scripts/feedback_sync.cjs`), validado com `npm run build` e teste de conexão `feedback_sync.cjs pull`.

### [28/12/2026] Etapa 118 Concluída (TASK-336)
- **Motor de Diagnóstico de Cobertura v2 (`scripts/build_coverage_v2.cjs`, `public/data/diagnostico_malha_v2.json`, `src/components/CoverageDiagnosisModal.jsx`):**
  - Substituída a avaliação binária por setor inteiro pela **Malha Urbana Fina 100 m × 100 m** (`87.171` células no DF), cruzando malha viária urbana e condomínios do OpenStreetMap DF com os setores e 37 RAs da SEDUH/IBGE.
  - Captura automática de loteamentos/condomínios consolidados que estavam fora da malha urbana censitária (ex.: Privê Lago Norte, Quintas Amanhecer III, Bica do Der, Contagem), miolos descobertos de setores extensos (Taquari, Mansões de Sobradinho, Park Way, SMDB) e camada dedicada de **Polos Não-Residenciais** (`2.832` células em âmbar: UnB, SCES, comércio, hospitais e indústrias).
  - Novo motor em `CoverageDiagnosisModal.jsx` (`CanvasMeshV2Layer`) com spatial hash em tempo real contra os `activeHydrants` vivos do Netuno para `150 m`, `300 m` e `500 m`, seletores `Malha v2 (100m)` / `Setores v1` e `Polos Não-Res.`, validado com `npm run build` e `oxlint`.
