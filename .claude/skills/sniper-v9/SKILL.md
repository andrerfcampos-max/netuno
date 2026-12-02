---
name: sniper-v9
description: Extração de fotos de perfil de hidrantes pelo Street View com o Sniper V9 (mosaico 2x2, Gemini, sempre em lote). Use quando o usuário pedir para extrair, salvar, refazer, continuar/retomar ou testar fotos de hidrantes de qualquer cidade/RA do Netuno, ou perguntar sobre custo, andamento e relatório da extração.
---

# Sniper V9 — extração de fotos de hidrantes

Modelo oficial desde 01/12/2026, para **qualquer cidade e qualquer conversa**. V6/V7/V8 estão aposentadas.
Script: `scripts/extract_hydrants_sniper.cjs`.

## Modo único (decisão do usuário)
Não existe modo a escolher: **toda extração vai em lote** pela API Batch do Gemini (50% mais barata), e **toda execução
primeiro termina sozinha os lotes pendentes** (PC desligado, sessão fechada, queda de internet) antes do trabalho novo.
Lote vencido ou com falha é reenviado sozinho; se falhar de novo, aquela etapa vai no modo síncrono sem perder o trabalho.
Não pergunte ao usuário qual modo usar.

## Antes de rodar (obrigatório)
1. Leia `STREETVIEW_PIPELINE.md` (seção 0) e a regra 9 do `GEMINI.md`. Esta skill é só um atalho; a fonte da verdade é esse documento.
2. **Não entre na fila antes de rodar.** O Google leva de minutos a horas para devolver o lote e a fila travaria as outras
   conversas. O próprio script entra na fila (`task_queue.cjs`) só na hora de gravar planilhas e JSON/CSV e **faz sozinho**
   build, commit dos arquivos do lote, push e `complete`. Se a conversa já tiver um lock por outro motivo, passe `--task=TASK-N`
   (aí a integração fica com a conversa). Outras conversas não esperam o Sniper: seguem a fila normalmente.
3. As chaves `GOOGLE_MAPS_API_KEY` e `GEMINI_API_KEY` vêm do `.env` (não versionado). Nunca coloque chaves no código.

## Comandos (sempre em segundo plano)
```bash
node scripts/extract_hydrants_sniper.cjs --ra=gama --limit=30      # 30 faltantes do Gama
node scripts/extract_hydrants_sniper.cjs --ra=ceilandia            # Ceilândia inteira
node scripts/extract_hydrants_sniper.cjs --missing                 # faltantes do DF inteiro
node scripts/extract_hydrants_sniper.cjs                           # "continue as fotos": só termina lotes pendentes
node scripts/extract_hydrants_sniper.cjs --ra=gama --skip-audited --report=relatorio_auditoria_sniper_lote2.json
node scripts/extract_hydrants_sniper.cjs --ra=gama --limit=5 --sem-gravar --debug-dir=<pasta>   # teste, não grava
```
- Avise o usuário que ele pode deixar o PC ligado ou desligar: se desligar, o próximo pedido de fotos retoma o lote.
- O estado dos lotes fica em `.sniper_estado/` (fora do Git). Não apague arquivos de lotes pendentes.

## Regras que não mudam
- **Não filtrar** hidrantes soterrados ou com tampa concretada (decisão do usuário).
- Ignorar hidrantes "removido ou não encontrado" antes de buscar panorama.
- Mantenha o raciocínio normal do `gemini-3.8-flash`: desligá-lo ou usar modelos gratuitos derrubou o acerto para 66%. Não repetir esse teste.
- Fotos finais: `[ID].jpeg` (800x600) e `[ID]_hd.jpeg` (1200x900), em `public/hidrantes/<ra>/`.
- Custo: ~R$ 0,02 por hidrante no Gemini, mais o Street View Static na conta do Google Maps Platform.

## Depois da extração (o script já fez build, commit, push e complete)
1. Confira o relatório `public/hidrantes/<ra>/relatorio_auditoria_sniper*.json` (aprovados, rejeitados com causa, consumo).
2. **Olhe algumas fotos aprovadas.** Foto ruim: corrija num commit novo, pela fila.
3. Se a saída disser que a integração falhou, o lock `TASK-N` ficou com você: termine build/commit (só os arquivos do lote)/push e `complete`.
4. Se disser que o lock foi perdido, a base não foi gravada: rode o script de novo (as respostas do Google estão salvas).
