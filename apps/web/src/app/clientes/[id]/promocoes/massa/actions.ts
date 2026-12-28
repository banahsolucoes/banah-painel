"use server";

import { mensagemDoErro } from "@banah/connector-ml";
import { calcularRecebimento } from "@banah/core";
import { acoes, anuncios, clientes, db, produtosCusto } from "@banah/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { contaMl, tarifasOficiais } from "@/lib/ml";
import {
  aplicarLinha,
  type EstadoItem,
  lerEstado,
  type PedidoMassa,
  type ResultadoMassa,
} from "@/lib/promocoes-massa";
import { exigirAdmin } from "@/lib/sessao";
import { impostoDoCliente } from "@/lib/vendas";

const LOTE_MAX = 25;

/** Token da conta e os anúncios pedidos, só os que são mesmo deste cliente. */
async function preparar(clienteId: string, itemIds: string[]) {
  const sessao = await exigirAdmin();
  const ml = await contaMl(clienteId);
  if (!ml) throw new Error("Conta do Mercado Livre não conectada.");
  const ids = itemIds.slice(0, LOTE_MAX);
  const lista = ids.length
    ? await db()
        .select()
        .from(anuncios)
        .where(
          and(
            eq(anuncios.clienteId, clienteId),
            eq(anuncios.contaId, ml.conta.id),
            inArray(anuncios.itemId, ids),
          ),
        )
    : [];
  return { sessao, token: ml.token, porItem: new Map(lista.map((a) => [a.itemId, a])) };
}

export type Leitura = { itemId: string; estado: EstadoItem | null; erro: string | null };

/** Promoções e faixa de preço aceita pelo ML para um lote de anúncios. */
export async function lerPromocoes(clienteId: string, itemIds: string[]): Promise<Leitura[]> {
  const { token, porItem } = await preparar(clienteId, itemIds);
  const saida: Leitura[] = [];
  const ids = [...porItem.keys()];
  for (let i = 0; i < ids.length; i += 5) {
    saida.push(
      ...(await Promise.all(
        ids.slice(i, i + 5).map(async (itemId) => {
          try {
            return { itemId, estado: await lerEstado(token, itemId), erro: null };
          } catch (e) {
            return { itemId, estado: null, erro: mensagemDoErro(e) };
          }
        }),
      )),
    );
  }
  return saida;
}

export type Simulacao = {
  itemId: string;
  finalCentavos: number;
  recebeCentavos: number | null;
  margemCentavos: number | null;
  margemPct: number | null;
};

/** Quanto entra por venda no preço promocional, com a tarifa oficial do ML nesse preço. */
export async function simular(
  clienteId: string,
  pedidos: { itemId: string; finalCentavos: number }[],
): Promise<Simulacao[]> {
  const lote = pedidos.slice(0, LOTE_MAX);
  const { token, porItem } = await preparar(
    clienteId,
    lote.map((p) => p.itemId),
  );
  const cliente = await db().query.clientes.findFirst({ where: eq(clientes.id, clienteId) });
  const impostoPct = impostoDoCliente(cliente?.config);
  const custos = new Map(
    (await db().select().from(produtosCusto).where(eq(produtosCusto.clienteId, clienteId))).map(
      (c) => [c.sku, c.custoCentavos],
    ),
  );
  const consulta = (p: (typeof lote)[number]) => {
    const a = porItem.get(p.itemId);
    return {
      precoCentavos: p.finalCentavos,
      tipo: a?.tipoAnuncio ?? null,
      categoria: a?.categoriaId ?? null,
      logistica: a?.logistica ?? null,
    };
  };
  const tarifaDe = await tarifasOficiais(token, lote.map(consulta));
  return lote.map((p) => {
    const a = porItem.get(p.itemId);
    return {
      ...p,
      ...calcularRecebimento({
        precoVendaCentavos: p.finalCentavos,
        tarifaCentavos: tarifaDe(consulta(p)),
        freteCentavos: a?.freteGratis === false ? 0 : (a?.freteCustoCentavos ?? null),
        custoCentavos: a?.sku ? (custos.get(a.sku) ?? null) : null,
        impostoPct,
      }),
    };
  });
}

/** Envia as linhas ao ML e registra cada uma em `acoes`, com sucesso ou erro. */
export async function enviarPromocoes(
  clienteId: string,
  pedidos: PedidoMassa[],
): Promise<ResultadoMassa[]> {
  const lote = pedidos.slice(0, LOTE_MAX);
  const { sessao, token, porItem } = await preparar(
    clienteId,
    lote.map((p) => p.itemId),
  );
  return Promise.all(
    lote.map(async (p) => {
      const a = porItem.get(p.itemId);
      if (!a)
        return {
          itemId: p.itemId,
          ok: false,
          mensagem: "Anúncio não encontrado neste cliente.",
          precoAlterado: null,
          descricao: null,
          estado: null,
        };
      const r = await aplicarLinha(token, p);
      const registro = {
        clienteId,
        agente: "humano",
        modoSeco: false,
        alvo: p.itemId,
        autor: sessao.email,
      };
      if (r.precoAlterado) {
        await db()
          .update(anuncios)
          .set({
            precoCheioCentavos: r.precoAlterado.para,
            // Sem promoção, o comprador já paga o preço novo; com ela, a coleta traz o valor.
            ...(a.precoCentavos === (a.precoCheioCentavos ?? a.precoCentavos)
              ? { precoCentavos: r.precoAlterado.para }
              : {}),
            atualizadoEm: sql`now()`,
          })
          .where(eq(anuncios.id, a.id));
        await db()
          .insert(acoes)
          .values({
            ...registro,
            tipo: "ml.preco",
            status: "ok",
            dados: { ...r.precoAlterado, sku: a.sku, titulo: a.titulo, origem: "massa" },
          });
      }
      const soPreco = p.finalCentavos === null;
      // O que só trocou preço já foi registrado acima; conferência que barrou não vira ação.
      if (r.descricao && !(soPreco && r.ok))
        await db()
          .insert(acoes)
          .values({
            ...registro,
            tipo: soPreco ? "ml.preco" : "ml.promocao.massa",
            status: r.ok ? "ok" : "erro",
            dados: {
              ...(soPreco
                ? { de: p.cheioVistoCentavos, para: p.cheioNovoCentavos }
                : { pedido: p }),
              titulo: a.titulo,
              descricao: r.descricao,
              ...(r.ok ? {} : { erro: r.mensagem }),
            },
          });
      return r;
    }),
  );
}
