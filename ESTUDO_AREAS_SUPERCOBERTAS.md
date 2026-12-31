# Estudo futuro: áreas supercobertas

**Situação:** adiado por decisão do usuário em 31/12/2026 (mensagem DEV-201845). Nada aqui está em vigor no sistema.

## Pergunta do estudo

Onde há hidrantes demais, isto é, hidrantes cuja área já está inteira coberta por outros dentro do raio da norma (300, 600 ou 800 m)? O que fazer com eles?

## Regra adiada (antiga regra 7)

> Retirar todo hidrante cuja área já esteja inteira coberta por outros.

## O que analisar

1. Hidrantes **existentes** redundantes: quantos são e em quais RAs.
2. Destino de cada um: manter, remanejar para área descoberta ou deixar por último na fila de manutenção.
3. Projeções com pouca área exclusiva: vale executar todas ou rever caso a caso?
4. Efeito dos inoperantes: um hidrante só é redundante se os vizinhos que o cobrem funcionam.

## Dados já levantados (simulação de 31/12/2026, base local, sem as alterações da nuvem)

"Área exclusiva" é a que só aquela projeção cobre. Cada célula da malha tem cerca de 1 hectare.

| Conjunto | Projeções | Área com rede coberta |
|---|---|---|
| Motor atual | 782 | 94,2% |
| Sem as que não têm área exclusiva | 777 | 94,2% |
| Sem as de menos de 5 ha exclusivos | 598 | 93,5% |
| Sem as de menos de 10 ha exclusivos | 439 | 91,9% |

No plano completo simulado (1.106 projeções, 96,6% da área com rede), 515 têm menos de 5 ha exclusivos.

Os hidrantes **existentes** redundantes ainda não foram contados.

## Onde mexer

- Motor: `scripts/build_projections_nbr12218.cjs`
- Cálculo ao vivo da cobertura: `src/utils/projectionCoverage.js`
