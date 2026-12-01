---
name: sniper-v9
description: Extração de fotos de perfil de hidrantes pelo Street View com o Sniper V9 (mosaico 2x2, Gemini). Use quando o usuário pedir para extrair, refazer, retomar ou testar fotos de hidrantes de qualquer cidade/RA do Netuno, rodar lote do Sniper, ou perguntar sobre custo, flags e relatório da extração.
---

# Sniper V9 — extração de fotos de hidrantes

Modelo oficial desde 01/12/2026, para **qualquer cidade e qualquer conversa**. V6/V7/V8 estão aposentadas.
Script: `scripts/extract_hydrants_sniper.cjs`.

## Antes de rodar (obrigatório)
1. Leia `STREETVIEW_PIPELINE.md` (seção 0 em especial) e a regra 9 do `GEMINI.md`. Esta skill é só um atalho; a fonte da verdade é esse documento.
2. Siga a fila de tarefas do `CLAUDE.md` (`scripts/task_queue.cjs`): a extração grava planilhas e fotos, então entre na fila antes de alterar arquivos.
3. As chaves `GOOGLE_MAPS_API_KEY` e `GEMINI_API_KEY` vêm do `.env` (não versionado). Nunca coloque chaves no código.

## Comandos
```bash
node scripts/extract_hydrants_sniper.cjs --ra=gama --limit=30                 # lote pequeno, síncrono
node scripts/extract_hydrants_sniper.cjs --ra=ceilandia --lote                # cidade inteira, 50% mais barato
node scripts/extract_hydrants_sniper.cjs --ra=ceilandia --lote --nao-esperar  # envia e sai (PC pode desligar)
node scripts/extract_hydrants_sniper.cjs --retomar                            # continua o lote pendente mais recente
node scripts/extract_hydrants_sniper.cjs --ra=gama --skip-audited --report=relatorio_auditoria_sniper_lote2.json
node scripts/extract_hydrants_sniper.cjs --ra=gama --limit=5 --sem-gravar --debug-dir=<pasta>   # teste
```
- Cidade inteira: use `--lote` e rode em segundo plano. O estado fica em `.sniper_estado/<ra>_<data>.json`.
- Use `--sem-gravar` para testar sem alterar a base.
- Use `--skip-audited` para não repetir hidrantes já auditados.

## Regras que não mudam
- **Não filtrar** hidrantes soterrados ou com tampa concretada (decisão do usuário).
- Ignorar hidrantes "removido ou não encontrado" antes de buscar panorama.
- Mantenha o raciocínio normal do `gemini-3.8-flash`: desligá-lo ou usar modelos gratuitos derrubou o acerto para 66%. Não repetir esse teste.
- Fotos finais: `[ID].jpeg` (800x600) e `[ID]_hd.jpeg` (1200x900), em `public/hidrantes/<ra>/`.
- Custo: ~R$ 0,04 por hidrante no modo síncrono, ~R$ 0,02 com `--lote`, mais o Street View Static na conta do Google Maps Platform.
- Em erro 429, o script espera o tempo informado e tenta de novo; não abortar nem pular o hidrante.

## Depois da extração
1. Confira o relatório `public/hidrantes/<ra>/relatorio_auditoria_sniper*.json` (aprovados, rejeitados com causa, consumo).
2. **Olhe algumas fotos aprovadas** antes do commit.
3. Sincronize as três fontes: `public/base-de-dados.xlsx`, `base-de-dados.xlsx` da raiz e o JSON/CSV oficial. Rode `node scripts/export_clean_database.cjs`, senão as fotos não aparecem no app.
4. Commit só dos arquivos da tarefa, na `main`, conforme o `CLAUDE.md`.
