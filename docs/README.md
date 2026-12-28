# Documentação

Os documentos vivos (editáveis, com diagramas UML) ficam no Claude:

- **Especificação do produto** — camadas de análise, estoque e previsão 60d, saúde da conta,
  agentes, fases: https://claude.ai/artifact/Y1kLTyS8RubFjNiqKR2g9H
- **Arquitetura técnica** — componentes, UML de domínio e de sequência, ambientes, CI/CD,
  custos, integridade dos dados, passo a passo: https://claude.ai/artifact/PacWqQFpZixA8foJuaCNRo

Decisões técnicas registradas aqui no repositório: `docs/adr/`.

Nota: na arquitetura o conector aparece como `connectors/mercadolivre`; no código ele está em
`packages/connectors/ml` (pacote `@banah/connector-ml`).

## Promoções em massa

Tela para editar preço cheio e promoção de todos os anúncios ativos do Mercado Livre numa tabela
só. Fica em Promoções → **Editar promoções em massa** (`/clientes/[id]/promocoes/massa`), só para
admin.

### Como usar

1. Ache os anúncios pela busca (SKU, título ou MLB) ou pelos filtros. O **SKU** abre a edição do
   anúncio no Mercado Livre; o **título** abre o anúncio como o comprador vê.
2. Escolha a promoção na linha: desconto próprio, campanha tradicional ou campanha do vendedor.
3. Digite o desconto em %, em R$ ou o valor final. Os outros dois campos, quanto você recebe e a
   margem se calculam.
4. Para vários de uma vez, marque as linhas e use **Preencher os marcados**. Isso só preenche.
5. Envie com **Enviar só este** ou **Enviar ao Mercado Livre** e confirme. Só então algo muda no ML.

Linha enviada com sucesso é limpa; linha recusada continua preenchida, com o motivo ao lado.
Atualizar a página apaga o que foi digitado e não foi enviado.

### Regras

| Regra                                                                      | Onde vale                  |
| -------------------------------------------------------------------------- | -------------------------- |
| Desconto de 5% a menos de 80%, por até 14 dias contando início e fim       | Desconto próprio           |
| Valor final dentro da faixa que o ML informa para o anúncio                | Todas, quando o ML informa |
| As datas são as da campanha                                                | Campanhas                  |
| O anúncio precisa estar ativo; senão, nada é alterado                      | Todas                      |
| Se o preço cheio mudou no ML desde que a tela abriu, a linha não é enviada | Todas                      |

Relâmpago, oferta do dia e campanhas automáticas não são editadas aqui; use a Central de promoções.

### O que acontece no envio

- **Ordem:** confere tudo, troca o preço cheio (se pedido) e depois cria a promoção. Se o ML recusar
  a promoção depois da troca, o preço cheio novo **fica gravado**, e a linha avisa.
- **Subir o preço cheio** tira o anúncio das promoções em que ele está.
- **Substituir desconto próprio:** o ML não edita esse desconto, então o painel remove o antigo e
  cria o novo. Se o novo for recusado, tenta recriar o antigo e avisa se não conseguir.
- **Histórico:** o que chega a ser pedido ao ML é gravado em `acoes` (`ml.preco` e
  `ml.promocao.massa`), com sucesso ou erro. Linha barrada na conferência não é registrada.
- **Frete:** "você recebe" usa a tarifa oficial no preço promocional, mas o frete da última coleta.

### No código

| Parte                                 | Arquivo                                           |
| ------------------------------------- | ------------------------------------------------- |
| Contas e regras de desconto e período | `packages/core/src/promocoes.ts`                  |
| Chamadas ao ML e tradução dos erros   | `packages/connectors/ml/src/promocoes.ts`         |
| Sequência do envio de uma linha       | `apps/web/src/lib/promocoes-massa.ts`             |
| Tela e ações                          | `apps/web/src/app/clientes/[id]/promocoes/massa/` |

O desconto próprio vai para o ML como preço final (`deal_price`), não como porcentagem.
